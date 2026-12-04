import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ReleaseArtifactInfo, ReleaseManifest, UpdateBundlePayloadV2 } from "@criativo/contracts";
import { DADOS_DA_INSTANCIA_ITEMS } from "../config/app-paths.ts";

export interface UpdateBundlePayloadV1 {
  format: "criativo-update-bundle-v1";
  version: string;
  files: Record<string, string>;
}

function parseSemver(ver: string): [number, number, number] {
  const clean = String(ver || "0.0.0")
    .replace(/^v/i, "")
    .split("-")[0];
  const parts = clean.split(".").map((n) => Number(n) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isProtectedInstancePath(relPath: string): boolean {
  const normalized = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) return true;
  const topSegment = normalized.split("/")[0];
  return (DADOS_DA_INSTANCIA_ITEMS as readonly string[]).includes(topSegment);
}

export function writeSafeProductEntry(
  targetRoot: string,
  relPath: string,
  content: string | Buffer
): boolean {
  if (!relPath || isAbsolute(relPath) || isProtectedInstancePath(relPath)) {
    return false;
  }
  const dest = resolve(targetRoot, relPath);
  const relCheck = relative(targetRoot, dest);
  if (relCheck.startsWith("..") || isAbsolute(relCheck) || dest === targetRoot) {
    return false;
  }
  if (!dest.startsWith(targetRoot + sep)) {
    return false;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, content);
  return true;
}

export function readProductVersion(productRoot: string, fallback = "1.0.0"): string {
  try {
    const raw = readFileSync(join(productRoot, "produto.json"), "utf8");
    const parsed = JSON.parse(raw) as { versao?: string };
    return parsed.versao || fallback;
  } catch {
    return fallback;
  }
}

export function selectReleaseArtifactForRuntime(
  manifest: ReleaseManifest,
  isPackaged: boolean,
  preferredPlatform?: ReleaseArtifactInfo["platform"]
): ReleaseArtifactInfo | null {
  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  if (artifacts.length === 0) return null;

  if (preferredPlatform) {
    const exact = artifacts.find((a) => a.platform === preferredPlatform);
    if (exact) return exact;
  }

  const runtimeTarget: ReleaseArtifactInfo["platform"] = isPackaged
    ? (process.platform === "win32" || process.platform === "darwin" || process.platform === "linux"
        ? process.platform
        : "linux")
    : "vps-tarball";

  return (
    artifacts.find((a) => a.platform === runtimeTarget) ??
    artifacts.find((a) => a.platform === "vps-tarball") ??
    artifacts[0]
  );
}

export function tryApplyStagedHotBundle(stagedPath: string, targetRoot: string): boolean {
  try {
    const maybeText = readFileSync(stagedPath, "utf8");
    if (!maybeText.trimStart().startsWith("{")) return false;
    const parsed = JSON.parse(maybeText) as Partial<UpdateBundlePayloadV1 | UpdateBundlePayloadV2>;
    if (
      parsed.format === "criativo-update-bundle-v1" &&
      parsed.files &&
      typeof parsed.files === "object" &&
      !Array.isArray(parsed.files)
    ) {
      for (const [relPath, fileContent] of Object.entries(parsed.files)) {
        writeSafeProductEntry(targetRoot, relPath, String(fileContent));
      }
      return true;
    }
    if (parsed.format === "criativo-update-bundle-v2" && Array.isArray(parsed.files)) {
      for (const entry of parsed.files) {
        if (!entry || typeof entry.path !== "string" || typeof entry.content !== "string") continue;
        const data = entry.encoding === "base64" ? Buffer.from(entry.content, "base64") : entry.content;
        writeSafeProductEntry(targetRoot, entry.path, data);
      }
      return true;
    }
  } catch {
    if (!existsSync(stagedPath)) {
      rmSync(stagedPath, { force: true });
    }
  }
  return false;
}

/**
 * Calcula SHA-256 em streaming para pacotes de atualização em disco.
 */
export function computeFileSha256(filePath: string): string {
  const hash = createHash("sha256");
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(256 * 1024);
    let bytesRead = 0;
    while ((bytesRead = readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex").toLowerCase();
}

/**
 * Calcula percentual fluido de progresso durante o download do pacote de atualização:
 * - Quando `expectedTotalBytes > 0`: mapeamento linear entre 2% e 92%.
 * - Quando o servidor não informa tamanho: curva suave progressiva entre 5% e 85%.
 */
export function computeDownloadProgressPercent(
  receivedBytes: number,
  expectedTotalBytes: number,
): number {
  if (receivedBytes <= 0) return 2;
  if (expectedTotalBytes > 0) {
    const pct = Math.round(2 + (receivedBytes / expectedTotalBytes) * 90);
    return Math.min(92, Math.max(2, pct));
  }
  const mb = receivedBytes / (1024 * 1024);
  const pseudo = Math.round(5 + 80 * (1 - Math.exp(-mb / 40)));
  return Math.min(85, Math.max(5, pseudo));
}

/**
 * Remove instaladores antigos e scripts temporários da pasta `updates/`,
 * mantendo opcionalmente apenas o arquivo `keepFileName`.
 */
export function cleanupStaleUpdateFiles(
  updatesDir: string,
  keepFileName?: string | null,
): number {
  if (!updatesDir || !existsSync(updatesDir)) return 0;
  const keepLower = keepFileName ? basename(keepFileName).toLowerCase() : null;
  let removed = 0;
  let entries: string[] = [];
  try {
    entries = readdirSync(updatesDir);
  } catch {
    return 0;
  }

  for (const name of entries) {
    const lower = name.toLowerCase();
    if (keepLower && lower === keepLower) continue;

    const isTempLauncherOrPart =
      /^apply-update-.*\.(vbs|ps1|cmd)$/i.test(name) || lower.endsWith(".part");
    const isOldArtifact =
      /^(CriativoOS-Setup-|CriativoOS-|criativo-bundle-).*\.(exe|tar\.gz|dmg|zip|appimage|json)$/i.test(
        name,
      );

    if (!isTempLauncherOrPart && !isOldArtifact) continue;

    try {
      rmSync(join(updatesDir, name), { force: true });
      removed += 1;
    } catch {
      // ignora arquivo em uso
    }
  }
  return removed;
}
