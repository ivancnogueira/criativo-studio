import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, relative, resolve } from "node:path";
import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { assertSafePublicHttpsUrl } from "./deliverable-url-guard.ts";
import type { DeliverablePublisherService } from "./deliverable-publisher-service.ts";

export const DEFAULT_PUBLIC_MEDIA_TTL_MS = 15 * 60_000;

const ALLOWED_LOCAL_MEDIA_SUBDIRS = ["saidas", "previas", "recursos"] as const;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const VIDEO_MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
};

interface HostedMediaEntry {
  token: string;
  filePath: string;
  mimeType: string;
  expiresAt: number;
}

const hostedMediaRegistry = new Map<string, HostedMediaEntry>();

function purgeExpiredHostedMedia(now = Date.now()): void {
  for (const [token, entry] of hostedMediaRegistry.entries()) {
    if (entry.expiresAt <= now) {
      hostedMediaRegistry.delete(token);
    }
  }
}

export function registerHostedPublicMediaToken(
  filePath: string,
  mimeType: string,
  ttlMs = DEFAULT_PUBLIC_MEDIA_TTL_MS,
): string {
  purgeExpiredHostedMedia();
  const token = randomBytes(24).toString("hex");
  hostedMediaRegistry.set(token, {
    token,
    filePath,
    mimeType,
    expiresAt: Date.now() + Math.max(5_000, ttlMs),
  });
  return token;
}

export function resolveHostedPublicMediaToken(
  token: string,
): { filePath: string; mimeType: string } | null {
  purgeExpiredHostedMedia();
  const clean = String(token ?? "").trim();
  if (!/^[a-f0-9]{24,64}$/i.test(clean)) return null;
  const entry = hostedMediaRegistry.get(clean);
  if (!entry || entry.expiresAt <= Date.now()) {
    hostedMediaRegistry.delete(clean);
    return null;
  }
  if (!existsSync(entry.filePath) || !statSync(entry.filePath).isFile()) {
    hostedMediaRegistry.delete(clean);
    return null;
  }
  return { filePath: entry.filePath, mimeType: entry.mimeType };
}

export function revokeHostedPublicMediaToken(token: string): void {
  hostedMediaRegistry.delete(token);
}

export function clearHostedPublicMediaTokens(): void {
  hostedMediaRegistry.clear();
}

export function resolvePublicBaseUrlFromConfig(
  db?: CriativoDatabase,
  explicitBaseUrl?: string | null,
): string | null {
  const candidates: string[] = [];
  if (explicitBaseUrl?.trim()) candidates.push(explicitBaseUrl.trim());
  if (process.env.CRIATIVO_PUBLIC_BASE_URL?.trim()) {
    candidates.push(process.env.CRIATIVO_PUBLIC_BASE_URL.trim());
  }
  if (db) {
    for (const key of ["public_base_url", "vps_public_base_url", "showcase_public_base_url"]) {
      const row = db.connection
        .prepare("SELECT valor_json FROM projecao_studio_config WHERE chave = ? LIMIT 1;")
        .get(key) as { valor_json?: string } | undefined;
      if (row?.valor_json) {
        try {
          const parsed = JSON.parse(row.valor_json) as unknown;
          if (typeof parsed === "string" && parsed.trim()) {
            candidates.push(parsed.trim());
          }
        } catch {
          if (row.valor_json.trim().startsWith("https://")) {
            candidates.push(row.valor_json.trim());
          }
        }
      }
    }
  }

  for (const raw of candidates) {
    try {
      const safe = assertSafePublicHttpsUrl(raw);
      return safe.origin;
    } catch {
      // Ignora valor inválido ou URL não pública
    }
  }
  return null;
}

function normalizeLocalStudioMediaReference(
  rawPath: string,
  db?: CriativoDatabase,
): string {
  const cleaned = String(rawPath ?? "").trim().replace(/^file:\/\//i, "");
  let candidatePath = cleaned;

  const extractStudioApiPath = (rawUrlOrPath: string): string | null => {
    try {
      const parsed = new URL(rawUrlOrPath, "http://127.0.0.1");
      if (parsed.pathname === "/api/arquivos/raw") {
        const qPath = parsed.searchParams.get("path");
        if (qPath && qPath.trim()) return qPath.trim();
      }
      const idMatch = parsed.pathname.match(/^\/api\/arquivos\/([^/]+)\/raw$/i);
      if (idMatch && db) {
        const row = db.connection
          .prepare("SELECT caminho_relativo FROM projecao_arquivos WHERE arquivo_id = ? LIMIT 1;")
          .get(decodeURIComponent(idMatch[1]!)) as { caminho_relativo?: string } | undefined;
        if (row?.caminho_relativo) return row.caminho_relativo.trim();
      }
    } catch {
      // ignora URL inválida
    }
    return null;
  };

  if (
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/api\/arquivos\//i.test(cleaned) ||
    cleaned.startsWith("/api/arquivos/")
  ) {
    const resolvedFromApi = extractStudioApiPath(cleaned);
    if (resolvedFromApi) {
      candidatePath = resolvedFromApi;
    }
  }
  return candidatePath;
}

export function resolveSafeLocalMetaMediaPath(
  rawPath: string,
  workspaceRoot: string,
  db?: CriativoDatabase,
): { localPath: string; ext: string; fileSize: number; isVideo: boolean; mimeType: string } {
  const cleaned = normalizeLocalStudioMediaReference(rawPath, db);
  const resolvedCandidate = isAbsolute(cleaned)
    ? resolve(cleaned)
    : resolve(workspaceRoot, cleaned);
  if (!existsSync(resolvedCandidate) || !statSync(resolvedCandidate).isFile()) {
    throw new Error(`Arquivo de mídia local não encontrado: '${rawPath}'.`);
  }

  const realRoot = existsSync(workspaceRoot) ? realpathSync(workspaceRoot) : resolve(workspaceRoot);
  const realFile = realpathSync(resolvedCandidate);
  const allowedMatch = ALLOWED_LOCAL_MEDIA_SUBDIRS.some((subdir) => {
    const dirAbs = resolve(realRoot, subdir);
    const rel = relative(dirAbs, realFile);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });

  if (!allowedMatch) {
    throw new Error(
      `BLOQUEIO DE SEGURANÇA: mídia local para Meta deve residir em saidas/, previas/ ou recursos/ (recebido: '${rawPath}').`,
    );
  }

  const ext = extname(realFile).toLowerCase();
  const imgMime = IMAGE_MIME_BY_EXT[ext];
  const vidMime = VIDEO_MIME_BY_EXT[ext];
  if (!imgMime && !vidMime) {
    throw new Error(
      `Extensão de mídia não suportada pela Meta Graph API: '${ext}' (${basename(realFile)}). Use PNG, JPG, WEBP ou MP4/MOV.`,
    );
  }

  return {
    localPath: realFile,
    ext,
    fileSize: statSync(realFile).size,
    isVideo: Boolean(vidMime),
    mimeType: (vidMime ?? imgMime)!,
  };
}

export type ResolvedMetaMediaItem =
  | { kind: "public_url"; url: string; isVideo: boolean; cleanupToken?: string }
  | { kind: "resumable_local"; localPath: string; fileSize: number; mimeType: string; isVideo: true };

export async function resolveMetaMediaInputs(input: {
  mediaUrls: string[];
  mediaType: "IMAGE" | "CAROUSEL" | "REELS" | "STORIES";
  workspaceRoot: string;
  publicBaseUrl?: string | null;
  deliverablePublisher?: DeliverablePublisherService;
  db?: CriativoDatabase;
  fetchImpl?: FetchLike;
  waitForLiveMs?: number;
  pollIntervalMs?: number;
}): Promise<{ items: ResolvedMetaMediaItem[]; cleanupTokens: string[] }> {
  if (!Array.isArray(input.mediaUrls) || input.mediaUrls.length === 0) {
    throw new Error("Informe pelo menos 1 URL ou caminho de mídia local em media_urls.");
  }

  const publicOrigin = resolvePublicBaseUrlFromConfig(input.db, input.publicBaseUrl);
  const items: ResolvedMetaMediaItem[] = new Array(input.mediaUrls.length);
  const cleanupTokens: string[] = [];
  const pendingGhImages: Array<{ index: number; localPath: string; fileName: string }> = [];

  for (let i = 0; i < input.mediaUrls.length; i += 1) {
    const raw = String(input.mediaUrls[i] ?? "").trim();
    if (!raw) {
      throw new Error(`Item #${i + 1} de media_urls está vazio.`);
    }

    if (/^https?:\/\//i.test(raw) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/api\/arquivos\//i.test(raw)) {
      const safeUrl = assertSafePublicHttpsUrl(raw).toString();
      const lowerPath = new URL(safeUrl).pathname.toLowerCase();
      items[i] = {
        kind: "public_url",
        url: safeUrl,
        isVideo: /\.(mp4|mov|m4v)$/.test(lowerPath),
      };
      continue;
    }

    const localMeta = resolveSafeLocalMetaMediaPath(raw, input.workspaceRoot, input.db);

    if (localMeta.isVideo && input.mediaType === "REELS") {
      items[i] = {
        kind: "resumable_local",
        localPath: localMeta.localPath,
        fileSize: localMeta.fileSize,
        mimeType: localMeta.mimeType,
        isVideo: true,
      };
      continue;
    }

    if (localMeta.isVideo) {
      if (publicOrigin) {
        const tok = registerHostedPublicMediaToken(localMeta.localPath, localMeta.mimeType);
        cleanupTokens.push(tok);
        items[i] = {
          kind: "public_url",
          url: `${publicOrigin}/public-media/${tok}`,
          isVideo: true,
          cleanupToken: tok,
        };
        continue;
      }
      throw new Error(
        `Vídeos locais fora de REELS exigem URL HTTPS pública (use media_type='REELS' para envio Resumable direto ou configure CRIATIVO_PUBLIC_BASE_URL HTTPS).`,
      );
    }

    if (publicOrigin) {
      const tok = registerHostedPublicMediaToken(localMeta.localPath, localMeta.mimeType);
      cleanupTokens.push(tok);
      items[i] = {
        kind: "public_url",
        url: `${publicOrigin}/public-media/${tok}`,
        isVideo: false,
        cleanupToken: tok,
      };
    } else {
      pendingGhImages.push({
        index: i,
        localPath: localMeta.localPath,
        fileName: `${i + 1}-${basename(localMeta.localPath)}`,
      });
    }
  }

  if (pendingGhImages.length > 0) {
    if (!input.deliverablePublisher) {
      throw new Error(
        "Mídia local requer hospedagem pública HTTPS para ingestão da Meta API. Conecte o GitHub Pages em Conexões ou configure CRIATIVO_PUBLIC_BASE_URL HTTPS na VPS.",
      );
    }
    const slugHash = createHash("sha256");
    for (const item of pendingGhImages) {
      slugHash.update(item.fileName);
      slugHash.update(":");
      slugHash.update(readFileSync(item.localPath));
      slugHash.update("\0");
    }
    const deterministicSlug = `meta-${slugHash.digest("hex").slice(0, 12)}`;
    const publishedBatch = await input.deliverablePublisher.publishLocalMediaFilesForMeta(
      pendingGhImages.map((item) => ({ localPath: item.localPath, fileName: item.fileName })),
      deterministicSlug,
      {
        waitForLiveMs: input.waitForLiveMs,
        pollIntervalMs: input.pollIntervalMs,
      },
    );
    for (let j = 0; j < pendingGhImages.length; j += 1) {
      const target = pendingGhImages[j]!;
      items[target.index] = {
        kind: "public_url",
        url: publishedBatch.urls[j]!,
        isVideo: false,
      };
    }
  }

  return { items, cleanupTokens };
}
