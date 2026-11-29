import { basename } from "node:path";
import { downloadAndStageStandaloneArchive, isLinuxMuslHost } from "./provider-runtime-archive.ts";
import {
  type ResolvedProviderRuntime,
  getDefaultAppDataDir,
  resolveManagedProviderRuntime,
} from "./provider-runtime-locate.ts";

export const CLAUDE_NPM_REGISTRY_BASE = "https://registry.npmjs.org";

const inFlightClaudeInstalls = new Map<
  string,
  Promise<ResolvedProviderRuntime & { installedNow: boolean; error?: string }>
>();

export interface ClaudeNpmPlatformPackageSpec {
  packageName: string;
  archFolder: string;
  binName: string;
}

/**
 * Mapeia SO e arquitetura para o pacote npm nativo oficial do Claude Code
 * (`@anthropic-ai/claude-code-<plat>`), cobrindo as 8 combinações suportadas.
 */
export function resolveClaudeNpmPlatformPackage(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): ClaudeNpmPlatformPackageSpec | null {
  const isArm = arch === "arm64";
  if (platform === "win32") {
    return isArm
      ? {
          packageName: "@anthropic-ai/claude-code-win32-arm64",
          archFolder: "win32-arm64",
          binName: "claude.exe",
        }
      : {
          packageName: "@anthropic-ai/claude-code-win32-x64",
          archFolder: "win32-x64",
          binName: "claude.exe",
        };
  }
  if (platform === "darwin") {
    return isArm
      ? {
          packageName: "@anthropic-ai/claude-code-darwin-arm64",
          archFolder: "darwin-arm64",
          binName: "claude",
        }
      : {
          packageName: "@anthropic-ai/claude-code-darwin-x64",
          archFolder: "darwin-x64",
          binName: "claude",
        };
  }
  if (platform === "linux") {
    const muslSuffix = isLinuxMuslHost(platform) ? "-musl" : "";
    if (isArm) {
      return {
        packageName: `@anthropic-ai/claude-code-linux-arm64${muslSuffix}`,
        archFolder: "linux-arm64",
        binName: "claude",
      };
    }
    if (arch === "x64") {
      return {
        packageName: `@anthropic-ai/claude-code-linux-x64${muslSuffix}`,
        archFolder: "linux-x64",
        binName: "claude",
      };
    }
  }
  return null;
}

/**
 * Converte o campo `dist.integrity` do npm registry (ex.: `sha512-<base64>`) para hex lowercase.
 */
export function decodeNpmIntegrityToHex(integrity?: string | null): {
  sha512?: string;
  sha256?: string;
} {
  const raw = String(integrity ?? "").trim();
  if (!raw) return {};
  const m512 = /^sha512-([A-Za-z0-9+/=]+)$/i.exec(raw);
  if (m512?.[1]) {
    return { sha512: Buffer.from(m512[1], "base64").toString("hex").toLowerCase() };
  }
  const m256 = /^sha256-([A-Za-z0-9+/=]+)$/i.exec(raw);
  if (m256?.[1]) {
    return { sha256: Buffer.from(m256[1], "base64").toString("hex").toLowerCase() };
  }
  return {};
}

/**
 * Baixa e extrai o binário nativo standalone oficial do Claude Code diretamente do
 * tarball `@anthropic-ai/claude-code-<plat>` no npm registry, sem depender de Node ou npm.
 */
export async function installClaudeStandaloneBinary(options?: {
  appDataDir?: string;
  timeoutMs?: number;
  forceInstall?: boolean;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  extractImpl?: (
    archivePath: string,
    destDir: string,
    archiveKind: "zip" | "tar.gz"
  ) => Promise<void>;
}): Promise<ResolvedProviderRuntime & { installedNow: boolean; error?: string }> {
  const resolvedAppData = getDefaultAppDataDir(options?.appDataDir);
  const targetPlatform = options?.platform ?? process.platform;
  const targetArch = options?.arch ?? process.arch;

  if (!options?.forceInstall) {
    const existing = resolveManagedProviderRuntime("claude", {
      appDataDir: resolvedAppData,
      includeSystemPaths: false,
    });
    if (existing.executable && !/\.(cmd|bat)$/i.test(existing.executable)) {
      return { ...existing, installedNow: false };
    }
  }

  if (
    !options?.fetchImpl &&
    (process.env.CRIATIVO_SKIP_LOCAL_PROBE === "1" ||
      process.env.CRIATIVO_DISABLE_AUTO_INSTALL === "1")
  ) {
    return { executable: null, version: null, installedNow: false };
  }

  const spec = resolveClaudeNpmPlatformPackage(targetPlatform, targetArch);
  if (!spec) {
    return {
      executable: null,
      version: null,
      installedNow: false,
      error: `Plataforma sem binário standalone suportado para Claude Code (${targetPlatform}/${targetArch}).`,
    };
  }

  const flightKey = `${resolvedAppData}:${spec.archFolder}:claude`;
  const pending = inFlightClaudeInstalls.get(flightKey);
  if (pending) return pending;

  const fetcher = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 180_000;

  const runInstall = async (): Promise<
    ResolvedProviderRuntime & { installedNow: boolean; error?: string }
  > => {
    const metaUrl = `${CLAUDE_NPM_REGISTRY_BASE}/${encodeURIComponent(spec.packageName)}/latest`;
    let metaRes: Response;
    try {
      metaRes = await fetcher(metaUrl, {
        headers: { Accept: "application/json" },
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

    if (!metaRes.ok) {
      return {
        executable: null,
        version: null,
        installedNow: false,
        error: `Registro npm do Claude Code retornou HTTP ${metaRes.status} para ${spec.packageName}.`,
      };
    }

    const metaJson = (await metaRes.json().catch(() => null)) as {
      version?: unknown;
      dist?: { tarball?: unknown; integrity?: unknown; shasum?: unknown };
    } | null;

    const tarballUrl = typeof metaJson?.dist?.tarball === "string" ? metaJson.dist.tarball.trim() : "";
    if (!/^https?:\/\//i.test(tarballUrl)) {
      return {
        executable: null,
        version: null,
        installedNow: false,
        error: `Metadados do pacote ${spec.packageName} não informaram tarball oficial.`,
      };
    }

    const version =
      typeof metaJson?.version === "string" && metaJson.version.trim()
        ? metaJson.version.trim().replace(/^v/i, "")
        : null;
    const integrity = typeof metaJson?.dist?.integrity === "string" ? metaJson.dist.integrity : null;
    const shasum = typeof metaJson?.dist?.shasum === "string" ? metaJson.dist.shasum.trim() : null;
    const sha = decodeNpmIntegrityToHex(integrity);
    const urlPath = tarballUrl.split("?")[0] ?? tarballUrl;
    const assetName = basename(urlPath) || "claude-code.tgz";

    return downloadAndStageStandaloneArchive({
      label: "Claude Code",
      folder: "claude",
      appDataDir: resolvedAppData,
      platform: targetPlatform,
      timeoutMs,
      downloadUrl: tarballUrl,
      explicitVersion: version,
      expectedSha512: sha.sha512 ?? null,
      expectedSha256: sha.sha256 ?? null,
      expectedSha1: !sha.sha512 && !sha.sha256 ? shasum : null,
      assetName,
      archFolder: spec.archFolder,
      binName: spec.binName,
      candidateBinNames: [spec.binName],
      archiveKind: "tar.gz",
      fetchImpl: fetcher,
      extractImpl: options?.extractImpl,
    });
  };

  const promise = runInstall().finally(() => {
    inFlightClaudeInstalls.delete(flightKey);
  });
  inFlightClaudeInstalls.set(flightKey, promise);
  return promise;
}
