import { createHash, randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  downloadAndStageStandaloneArchive,
  extractArchiveNative,
  findFileRecursive,
  runProcessQuiet,
} from "./provider-runtime-archive.ts";
import {
  type ResolvedProviderRuntime,
  getDefaultAppDataDir,
  isCodexStandaloneRuntimeComplete,
  resolveManagedProviderRuntime,
} from "./provider-runtime-locate.ts";

export const CODEX_LATEST_RELEASE_API = "https://api.github.com/repos/openai/codex/releases/latest";

const inFlightCodexInstalls = new Map<
  string,
  Promise<ResolvedProviderRuntime & { installedNow: boolean; error?: string }>
>();

export interface CodexReleaseAssetItem {
  name?: string;
  browser_download_url?: string;
  digest?: string;
  size?: number;
}

export function selectCodexReleaseAsset(
  assets: CodexReleaseAssetItem[],
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): {
  asset: CodexReleaseAssetItem;
  archiveKind: "zip" | "tar.gz" | "raw";
  candidateBinNames: string[];
  binName: string;
  preservePackageTree?: boolean;
} | null {
  let targetPatterns: RegExp[];
  let candidateBinNames: string[];
  let binName: string;
  const pkg = (triple: string) => new RegExp(`^codex-package-${triple}\\.tar\\.gz$`, "i");

  if (platform === "win32") {
    const targetTriple = arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
    targetPatterns = [
      pkg(targetTriple),
      new RegExp(`^codex-${targetTriple}\\.exe\\.zip$`, "i"),
      new RegExp(`^codex-${targetTriple}\\.(?:zip|tar\\.gz)$`, "i"),
      new RegExp(`^codex-${targetTriple}\\.exe$`, "i"),
    ];
    binName = "codex.exe";
    candidateBinNames = [
      `codex-${targetTriple}.exe`,
      "codex.exe",
    ];
  } else if (platform === "darwin") {
    const targetTriple = arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
    targetPatterns = [
      pkg(targetTriple),
      new RegExp(`^codex-${targetTriple}\\.tar\\.gz$`, "i"),
      new RegExp(`^codex-${targetTriple}\\.zip$`, "i"),
    ];
    binName = "codex";
    candidateBinNames = [`codex-${targetTriple}`, "codex"];
  } else {
    const isArm = arch === "arm64";
    const muslTriple = isArm ? "aarch64-unknown-linux-musl" : "x86_64-unknown-linux-musl";
    const gnuTriple = isArm ? "aarch64-unknown-linux-gnu" : "x86_64-unknown-linux-gnu";
    targetPatterns = [
      pkg(muslTriple),
      pkg(gnuTriple),
      new RegExp(`^codex-${muslTriple}\\.tar\\.gz$`, "i"),
      new RegExp(`^codex-${gnuTriple}\\.tar\\.gz$`, "i"),
    ];
    binName = "codex";
    candidateBinNames = [`codex-${muslTriple}`, `codex-${gnuTriple}`, "codex"];
  }

  for (const pat of targetPatterns) {
    const found = assets.find(
      (a) => typeof a?.name === "string" && typeof a?.browser_download_url === "string" && pat.test(a.name)
    );
    if (found?.name) {
      const lower = found.name.toLowerCase();
      const archiveKind = lower.endsWith(".zip")
        ? "zip"
        : lower.endsWith(".tar.gz") || lower.endsWith(".tgz")
          ? "tar.gz"
          : "raw";
      const preservePackageTree = lower.startsWith("codex-package-");
      // No pacote em árvore o binário principal fica em bin/codex(.exe).
      const names = preservePackageTree ? [binName, ...candidateBinNames] : candidateBinNames;
      return { asset: found, archiveKind, candidateBinNames: names, binName, preservePackageTree };
    }
  }
  return null;
}

function resolveCodexTriple(platform: NodeJS.Platform, arch: string): string[] {
  const isArm = arch === "arm64";
  if (platform === "win32") return [isArm ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc"];
  if (platform === "darwin") return [isArm ? "aarch64-apple-darwin" : "x86_64-apple-darwin"];
  return isArm
    ? ["aarch64-unknown-linux-musl", "aarch64-unknown-linux-gnu"]
    : ["x86_64-unknown-linux-musl", "x86_64-unknown-linux-gnu"];
}

/** Localiza o asset complementar `codex-code-mode-host-<triple>` para releases sem pacote em árvore. */
export function selectCodexCodeModeHostAsset(
  assets: CodexReleaseAssetItem[],
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): CodexReleaseAssetItem | null {
  for (const triple of resolveCodexTriple(platform, arch)) {
    const pat = new RegExp(`^codex-code-mode-host-${triple}\\.(?:exe\\.zip|tar\\.gz|zip|exe)$`, "i");
    const found = assets.find(
      (a) => typeof a?.name === "string" && typeof a?.browser_download_url === "string" && pat.test(a.name)
    );
    if (found) return found;
  }
  return null;
}

function resolveCodexArchFolder(platform: NodeJS.Platform, arch: string): string {
  const isArm = arch === "arm64";
  if (platform === "win32") return isArm ? "win32-arm64" : "win32-x64";
  if (platform === "darwin") return isArm ? "darwin-arm64" : "darwin-x64";
  return isArm ? "linux-arm64" : "linux-x64";
}

async function installCodeModeHostInto(
  destBinDir: string,
  hostAsset: CodexReleaseAssetItem,
  hostName: string,
  opts: { appDataDir: string; platform: NodeJS.Platform; timeoutMs: number; fetchImpl: typeof fetch }
): Promise<void> {
  if (!hostAsset.browser_download_url || !hostAsset.name) return;
  const tmpDir = join(opts.appDataDir, "CriativoStudio", "provider-runtimes", "codex", "_tmp", `host-${randomUUID().slice(0, 8)}`);
  const extractDir = join(tmpDir, "extract");
  try {
    mkdirSync(extractDir, { recursive: true });
    const res = await opts.fetchImpl(hostAsset.browser_download_url, {
      redirect: "follow",
      signal: AbortSignal.timeout(Math.min(90_000, opts.timeoutMs)),
    });
    if (!res.ok) return;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0) return;
    const shaMatch = typeof hostAsset.digest === "string" ? /^sha256:([a-f0-9]{64})$/i.exec(hostAsset.digest.trim()) : null;
    if (shaMatch && createHash("sha256").update(buf).digest("hex").toLowerCase() !== shaMatch[1].toLowerCase()) return;
    const archivePath = join(tmpDir, hostAsset.name);
    writeFileSync(archivePath, buf);
    const lower = hostAsset.name.toLowerCase();
    let found: string | null = archivePath;
    if (lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
      await extractArchiveNative(archivePath, extractDir, lower.endsWith(".zip") ? "zip" : "tar.gz", opts.timeoutMs);
      const baseNoArchive = hostAsset.name.replace(/\.(?:zip|tar\.gz|tgz)$/i, "");
      found = findFileRecursive(extractDir, hostName) ?? findFileRecursive(extractDir, baseNoArchive);
    }
    if (!found || !existsSync(found)) return;
    const targetPath = join(destBinDir, hostName);
    copyFileSync(found, targetPath);
    if (opts.platform !== "win32") {
      chmodSync(targetPath, 0o755);
      if (opts.platform === "darwin" && process.platform === "darwin") {
        await runProcessQuiet("xattr", ["-d", "com.apple.quarantine", targetPath], 5_000).catch(() => {});
      }
    }
  } catch {
    // fallback complementar não bloqueia a instalação principal
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignora */ }
  }
}

/**
 * Baixa e extrai o binário nativo standalone oficial da Codex CLI (`openai/codex`)
 * para `<AppData>/CriativoStudio/provider-runtimes/codex/<arch>/<versao>/bin/`, sem exigir Node/npm.
 */
export async function installCodexStandaloneBinary(options?: {
  appDataDir?: string;
  timeoutMs?: number;
  forceInstall?: boolean;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  extractImpl?: (archivePath: string, destDir: string, archiveKind: "zip" | "tar.gz") => Promise<void>;
}): Promise<ResolvedProviderRuntime & { installedNow: boolean; error?: string }> {
  const resolvedAppData = getDefaultAppDataDir(options?.appDataDir);
  const targetPlatform = options?.platform ?? process.platform;
  const targetArch = options?.arch ?? process.arch;
  if (!options?.forceInstall) {
    const existing = resolveManagedProviderRuntime("codex", {
      appDataDir: resolvedAppData,
      includeSystemPaths: false,
    });
    // Instalação standalone sem `codex-code-mode-host` segue para reinstalação completa.
    if (existing.executable && isCodexStandaloneRuntimeComplete(existing.executable, targetPlatform)) {
      return { ...existing, installedNow: false };
    }
  }

  const archFolder = resolveCodexArchFolder(targetPlatform, targetArch);
  const flightKey = `${resolvedAppData}:${archFolder}:codex`;
  const pending = inFlightCodexInstalls.get(flightKey);
  if (pending) return pending;

  const fetcher = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 180_000;

  const runInstall = async (): Promise<ResolvedProviderRuntime & { installedNow: boolean; error?: string }> => {
    let releaseRes: Response;
    try {
      releaseRes = await fetcher(CODEX_LATEST_RELEASE_API, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "CriativoStudio-RuntimeInstaller" },
        signal: AbortSignal.timeout(Math.min(20_000, timeoutMs)),
      });
    } catch (err) {
      return {
        executable: null,
        version: null,
        installedNow: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (!releaseRes.ok) {
      return {
        executable: null,
        version: null,
        installedNow: false,
        error: `GitHub Releases do Codex retornou HTTP ${releaseRes.status}.`,
      };
    }

    const releaseJson = (await releaseRes.json().catch(() => null)) as {
      tag_name?: string;
      assets?: CodexReleaseAssetItem[];
    } | null;

    const assets = Array.isArray(releaseJson?.assets) ? releaseJson.assets : [];
    const selected = selectCodexReleaseAsset(assets, targetPlatform, targetArch);
    if (!selected?.asset.browser_download_url || !selected.asset.name) {
      return {
        executable: null,
        version: null,
        installedNow: false,
        error: `Asset nativo oficial do Codex não encontrado para ${targetPlatform}/${targetArch}.`,
      };
    }

    const rawTag = String(releaseJson?.tag_name ?? "").trim();
    const explicitVersion = rawTag.replace(/^(?:rust-)?v/i, "").trim() || null;
    const sha256Match =
      typeof selected.asset.digest === "string"
        ? /^sha256:([a-f0-9]{64})$/i.exec(selected.asset.digest.trim())
        : null;

    const res = await downloadAndStageStandaloneArchive({
      label: "Codex CLI",
      folder: "codex",
      appDataDir: resolvedAppData,
      platform: targetPlatform,
      timeoutMs,
      downloadUrl: selected.asset.browser_download_url,
      explicitVersion,
      expectedSha256: sha256Match?.[1] ?? null,
      preservePackageTree: true,
      assetName: selected.asset.name,
      archFolder,
      binName: selected.binName,
      candidateBinNames: selected.candidateBinNames,
      archiveKind: selected.archiveKind,
      fetchImpl: fetcher,
      extractImpl: options?.extractImpl,
    });

    // Fallback complementar: release sem pacote em árvore precisa do host baixado à parte.
    if (res.executable && !options?.extractImpl) {
      const hostName = targetPlatform === "win32" ? "codex-code-mode-host.exe" : "codex-code-mode-host";
      const hostAsset = existsSync(join(dirname(res.executable), hostName))
        ? null
        : selectCodexCodeModeHostAsset(assets, targetPlatform, targetArch);
      if (hostAsset?.browser_download_url && hostAsset.name) {
        await installCodeModeHostInto(dirname(res.executable), hostAsset, hostName, {
          appDataDir: resolvedAppData,
          platform: targetPlatform,
          timeoutMs,
          fetchImpl: fetcher,
        });
      }
    }
    return res;
  };

  const promise = runInstall().finally(() => {
    inFlightCodexInstalls.delete(flightKey);
  });
  inFlightCodexInstalls.set(flightKey, promise);
  return promise;
}
