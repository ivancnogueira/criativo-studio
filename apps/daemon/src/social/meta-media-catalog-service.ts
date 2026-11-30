import { isIP } from "node:net";
import type {
  MetaMediaCatalogItem,
  MetaMediaCatalogResponse,
  MetaProfileSnapshot,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { redactMetaSecrets } from "../engine/tools/meta-trial-eligibility.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { VaultService } from "../vault/vault-service.ts";
import {
  resolveMetaCommentCredentials,
  type MetaLoginMode,
} from "./meta-comment-dm-client.ts";

const MEDIA_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_META_CDN_SUFFIXES = [".cdninstagram.com", ".fbcdn.net"] as const;
const ALLOWED_META_CDN_EXACT = ["cdninstagram.com", "fbcdn.net"] as const;

export function resolveGraphHostForLoginMode(loginMode: MetaLoginMode): string {
  return loginMode === "facebook"
    ? "https://graph.facebook.com"
    : "https://graph.instagram.com";
}

/**
 * Validação estrita anti-SSRF para o proxy de thumbnails/avatares da Meta:
 * aceita exclusivamente HTTPS em domínios CDN oficiais da Meta (cdninstagram.com / fbcdn.net),
 * bloqueando IP literal, localhost, credenciais embutidas e portas customizadas.
 */
export function isAllowedMetaCdnUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== "443") return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".local")) return false;
  if (isIP(host) !== 0) return false;
  if (ALLOWED_META_CDN_EXACT.includes(host as (typeof ALLOWED_META_CDN_EXACT)[number])) {
    return true;
  }
  return ALLOWED_META_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function buildProxyThumbnailUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || !isAllowedMetaCdnUrl(rawUrl)) return null;
  return `/api/instagram/comment-dm/media-proxy?url=${encodeURIComponent(rawUrl.trim())}`;
}

function normalizeCatalogFormat(
  mediaType?: string,
  mediaProductType?: string,
): "feed" | "reels" | "carousel" {
  const product = String(mediaProductType ?? "").toUpperCase();
  const type = String(mediaType ?? "").toUpperCase();
  if (product === "REELS" || product === "REEL" || type === "VIDEO") return "reels";
  if (type === "CAROUSEL_ALBUM" || type === "CAROUSEL") return "carousel";
  return "feed";
}

interface RawGraphMediaItem {
  id?: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
}

interface RawGraphProfile {
  id?: string;
  username?: string;
  name?: string;
  profile_picture_url?: string;
  error?: { message?: string };
}

/**
 * Serviço dedicado da Fase 52 para listar posts/Reels reais da conta Instagram
 * (dual-host graph.instagram.com vs graph.facebook.com), persistir cache local
 * em `meta_media_catalog_cache` e servir thumbnails/avatares via proxy seguro anti-SSRF.
 */
export class MetaMediaCatalogService {
  private readonly db: CriativoDatabase;
  private readonly vault?: VaultService;
  private readonly nativeStore?: NativeAppConnectionsStore;
  private readonly fetchImpl: FetchLike;

  constructor(deps: {
    db: CriativoDatabase;
    vault?: VaultService;
    nativeStore?: NativeAppConnectionsStore;
    fetchImpl?: FetchLike;
  }) {
    this.db = deps.db;
    this.vault = deps.vault;
    this.nativeStore = deps.nativeStore;
    this.fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  public readCachedProfile(contaId = "principal"): MetaProfileSnapshot | null {
    const row = this.db.connection
      .prepare("SELECT cached_profile_json FROM meta_comment_connection_config WHERE conta_id = ? LIMIT 1;")
      .get(contaId) as { cached_profile_json?: string | null } | undefined;
    if (!row?.cached_profile_json) return null;
    try {
      const parsed = JSON.parse(row.cached_profile_json) as MetaProfileSnapshot;
      return {
        ...parsed,
        proxy_avatar_url: buildProxyThumbnailUrl(parsed.profile_picture_url),
      };
    } catch {
      return null;
    }
  }

  private saveCachedProfile(contaId: string, profile: MetaProfileSnapshot): void {
    const nowIso = new Date().toISOString();
    this.db.connection
      .prepare(
        `INSERT INTO meta_comment_connection_config (
           conta_id, reception_mode, poll_interval_sec, relay_enabled, cached_profile_json, atualizado_em
         ) VALUES (?, 'polling', 45, 0, ?, ?)
         ON CONFLICT(conta_id) DO UPDATE SET
           cached_profile_json = excluded.cached_profile_json,
           atualizado_em = excluded.atualizado_em;`,
      )
      .run(contaId, JSON.stringify(profile), nowIso);
  }

  public readCachedMedia(options?: {
    contaId?: string | null;
    type?: "all" | "posts" | "reels";
    limit?: number;
  }): { items: MetaMediaCatalogItem[]; newestSync: string | null; isFresh: boolean } {
    const safeLimit = Math.max(1, Math.min(200, Number(options?.limit ?? 100)));
    const contaFilter = options?.contaId?.trim();
    const rows = (
      contaFilter && contaFilter !== "principal" && contaFilter !== "default"
        ? this.db.connection
            .prepare(
              "SELECT * FROM meta_media_catalog_cache WHERE conta_id = ? ORDER BY COALESCE(published_at, sincronizado_em) DESC LIMIT ?;",
            )
            .all(contaFilter, safeLimit)
        : this.db.connection
            .prepare(
              "SELECT * FROM meta_media_catalog_cache ORDER BY COALESCE(published_at, sincronizado_em) DESC LIMIT ?;",
            )
            .all(safeLimit)
    ) as Array<Record<string, unknown>>;

    let newestSync: string | null = null;
    const allItems: MetaMediaCatalogItem[] = rows.map((row) => {
      const sync = String(row.sincronizado_em ?? "");
      if (!newestSync || sync > newestSync) newestSync = sync;
      const mediaType = String(row.media_type ?? "IMAGE");
      const productType = String(row.media_product_type ?? "FEED");
      const mediaUrl = row.media_url ? String(row.media_url) : null;
      const thumbUrl = row.thumbnail_url ? String(row.thumbnail_url) : null;
      const previewSource = thumbUrl || mediaUrl;
      return {
        media_id: String(row.media_id),
        conta_id: String(row.conta_id),
        media_type: mediaType,
        media_product_type: productType,
        formato: normalizeCatalogFormat(mediaType, productType),
        caption: String(row.caption ?? ""),
        media_url: mediaUrl,
        thumbnail_url: thumbUrl,
        proxy_thumbnail_url: buildProxyThumbnailUrl(previewSource),
        permalink: row.permalink ? String(row.permalink) : null,
        timestamp: row.published_at ? String(row.published_at) : null,
        like_count: row.like_count !== null && row.like_count !== undefined ? Number(row.like_count) : null,
        comments_count:
          row.comments_count !== null && row.comments_count !== undefined ? Number(row.comments_count) : null,
      };
    });

    const filtered = this.filterByType(allItems, options?.type ?? "all");
    const isFresh = newestSync !== null && Date.now() - Date.parse(newestSync) < MEDIA_CACHE_TTL_MS;
    return { items: filtered, newestSync, isFresh };
  }

  public getMediaCoverProxyUrl(mediaId: string): string | null {
    const row = this.db.connection
      .prepare("SELECT thumbnail_url, media_url FROM meta_media_catalog_cache WHERE media_id = ? LIMIT 1;")
      .get(mediaId) as { thumbnail_url?: string | null; media_url?: string | null } | undefined;
    if (!row) return null;
    return buildProxyThumbnailUrl(row.thumbnail_url || row.media_url || null);
  }

  public countCachedMedia(): number {
    const row = this.db.connection
      .prepare("SELECT COUNT(*) AS cnt FROM meta_media_catalog_cache;")
      .get() as { cnt?: number };
    return Number(row?.cnt ?? 0);
  }

  private filterByType(
    items: MetaMediaCatalogItem[],
    type: "all" | "posts" | "reels",
  ): MetaMediaCatalogItem[] {
    if (type === "reels") return items.filter((i) => i.formato === "reels");
    if (type === "posts") return items.filter((i) => i.formato !== "reels");
    return items;
  }

  public async fetchAndCacheMedia(options?: {
    contaId?: string | null;
    refresh?: boolean;
    limit?: number;
    type?: "all" | "posts" | "reels";
  }): Promise<MetaMediaCatalogResponse> {
    const requestedType = options?.type ?? "all";
    const safeLimit = Math.max(1, Math.min(200, Number(options?.limit ?? 100)));
    const contaKey = options?.contaId?.trim() || "principal";
    const cached = this.readCachedMedia({ contaId: options?.contaId, type: requestedType, limit: safeLimit });
    const cachedProfile = this.readCachedProfile(contaKey);

    if (!options?.refresh && cached.isFresh && cached.items.length > 0) {
      return {
        ok: true,
        from_cache: true,
        profile: cachedProfile,
        items: cached.items,
        avisos: [],
      };
    }

    const creds = resolveMetaCommentCredentials(this.vault, this.nativeStore, options?.contaId);
    if (!creds.accessToken || !creds.accountId) {
      return {
        ok: cached.items.length > 0,
        from_cache: true,
        profile: cachedProfile,
        items: cached.items,
        avisos: [
          "Credenciais Instagram / Meta não configuradas no Cofre. Configure em Credenciais Meta para carregar seus posts e Reels reais.",
        ],
        erro: cached.items.length === 0 ? "Credenciais Meta ausentes no Cofre." : null,
      };
    }

    const candidateModes: MetaLoginMode[] =
      creds.loginMode === "facebook" ? ["facebook", "instagram"] : ["instagram", "facebook"];
    const headers = { Authorization: `Bearer ${creds.accessToken}` };
    const avisos: string[] = [];
    let profile: MetaProfileSnapshot | null = cachedProfile;
    let effectiveMode: MetaLoginMode = creds.loginMode;
    let mediaJson: {
      data?: RawGraphMediaItem[];
      paging?: { next?: string };
      error?: { message?: string };
    } = {};
    let collectedRawList: RawGraphMediaItem[] = [];
    let exhaustedAllPages = false;
    let mediaOk = false;
    let lastHttpStatus = 0;

    for (const modeTry of candidateModes) {
      const host = resolveGraphHostForLoginMode(modeTry);
      const nodeTarget = modeTry === "instagram" ? "me" : encodeURIComponent(creds.accountId);
      const pageSize = Math.min(50, safeLimit);
      const mediaUrl =
        `${host}/${creds.apiVersion}/${nodeTarget}/media` +
        `?fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count` +
        `&limit=${pageSize}`;

      try {
        const mediaRes = await this.fetchImpl(mediaUrl, { method: "GET", headers });
        lastHttpStatus = mediaRes.status;
        const parsed = (await mediaRes.json().catch(() => ({}))) as {
          data?: RawGraphMediaItem[];
          paging?: { next?: string };
          error?: { message?: string };
        };
        if (mediaRes.ok) {
          effectiveMode = modeTry;
          mediaJson = parsed;
          collectedRawList = Array.isArray(parsed.data) ? [...parsed.data] : [];
          let nextPageUrl = parsed.paging?.next ?? null;
          let pageGuard = 1;
          while (nextPageUrl && collectedRawList.length < safeLimit && pageGuard < 5) {
            pageGuard += 1;
            const nextRes = await this.fetchImpl(nextPageUrl, { method: "GET", headers });
            if (!nextRes.ok) break;
            const nextJson = (await nextRes.json().catch(() => ({}))) as {
              data?: RawGraphMediaItem[];
              paging?: { next?: string };
            };
            const batch = Array.isArray(nextJson.data) ? nextJson.data : [];
            if (batch.length === 0) break;
            collectedRawList.push(...batch);
            nextPageUrl = nextJson.paging?.next ?? null;
          }
          exhaustedAllPages = !nextPageUrl && collectedRawList.length < safeLimit;
          collectedRawList = collectedRawList.slice(0, safeLimit);
          mediaOk = true;
          break;
        }
        mediaJson = parsed;
        const rawMsg = String(parsed.error?.message ?? "").toLowerCase();
        const shouldRetryAlternateHost =
          rawMsg.includes("cannot parse access token") ||
          rawMsg.includes("invalid oauth") ||
          mediaRes.status === 400 ||
          mediaRes.status === 401;
        if (!shouldRetryAlternateHost) {
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        mediaJson = { error: { message: msg } };
      }
    }

    // Atualiza snapshot do perfil usando o host que efetivamente funcionou
    try {
      const profileHost = resolveGraphHostForLoginMode(effectiveMode);
      const profileTarget =
        effectiveMode === "instagram" ? "me" : encodeURIComponent(creds.accountId);
      let profileRes = await this.fetchImpl(
        `${profileHost}/${creds.apiVersion}/${profileTarget}?fields=id,username,name,profile_picture_url`,
        { method: "GET", headers },
      );
      if (!profileRes.ok) {
        profileRes = await this.fetchImpl(
          `${profileHost}/${creds.apiVersion}/${profileTarget}?fields=id,username,profile_picture_url`,
          { method: "GET", headers },
        );
      }
      if (profileRes.ok) {
        const pJson = (await profileRes.json().catch(() => ({}))) as RawGraphProfile;
        if (pJson.id || pJson.username) {
          profile = {
            account_id: pJson.id || creds.accountId,
            username: pJson.username ?? null,
            name: pJson.name ?? null,
            profile_picture_url: pJson.profile_picture_url ?? null,
            proxy_avatar_url: buildProxyThumbnailUrl(pJson.profile_picture_url ?? null),
            login_mode: effectiveMode,
            atualizado_em: new Date().toISOString(),
          };
          this.saveCachedProfile(contaKey, profile);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      avisos.push(`Não foi possível atualizar o perfil Meta: ${redactMetaSecrets(msg, creds.accessToken)}`);
    }

    try {
      if (!mediaOk) {
        const errMsg = redactMetaSecrets(
          mediaJson.error?.message || `HTTP ${lastHttpStatus || 500} ao listar mídias na Meta Graph API`,
          creds.accessToken,
        );
        return {
          ok: cached.items.length > 0,
          from_cache: true,
          profile,
          items: cached.items,
          avisos: [...avisos, errMsg],
          erro: errMsg,
        };
      }

      const rawList = collectedRawList;
      const syncedAt = new Date().toISOString();
      const catalogAccount = profile?.account_id || creds.accountId;

      this.db.runInTransaction(() => {
        const stmt = this.db.connection.prepare(
          `INSERT INTO meta_media_catalog_cache (
             media_id, conta_id, media_type, media_product_type, caption,
             media_url, thumbnail_url, permalink, published_at, like_count,
             comments_count, raw_json, sincronizado_em
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(media_id) DO UPDATE SET
             conta_id = excluded.conta_id,
             media_type = excluded.media_type,
             media_product_type = excluded.media_product_type,
             caption = excluded.caption,
             media_url = excluded.media_url,
             thumbnail_url = excluded.thumbnail_url,
             permalink = excluded.permalink,
             published_at = excluded.published_at,
             like_count = excluded.like_count,
             comments_count = excluded.comments_count,
             raw_json = excluded.raw_json,
             sincronizado_em = excluded.sincronizado_em;`,
        );
        for (const item of rawList) {
          if (!item.id) continue;
          stmt.run(
            String(item.id),
            catalogAccount,
            String(item.media_type ?? "IMAGE"),
            String(item.media_product_type ?? "FEED"),
            String(item.caption ?? ""),
            item.media_url ?? null,
            item.thumbnail_url ?? null,
            item.permalink ?? null,
            item.timestamp ?? null,
            typeof item.like_count === "number" ? item.like_count : null,
            typeof item.comments_count === "number" ? item.comments_count : null,
            JSON.stringify(item),
            syncedAt,
          );
        }
        // Remove do cache publicações que foram deletadas/arquivadas quando a paginação percorreu todas as páginas
        if (exhaustedAllPages && rawList.length > 0) {
          this.db.connection
            .prepare("DELETE FROM meta_media_catalog_cache WHERE conta_id = ? AND sincronizado_em <> ?;")
            .run(catalogAccount, syncedAt);
        }
      });

      const items: MetaMediaCatalogItem[] = rawList
        .filter((it): it is RawGraphMediaItem & { id: string } => Boolean(it.id))
        .map((it) => {
          const mediaType = String(it.media_type ?? "IMAGE");
          const productType = String(it.media_product_type ?? "FEED");
          const previewSource = it.thumbnail_url || it.media_url || null;
          return {
            media_id: String(it.id),
            conta_id: catalogAccount,
            media_type: mediaType,
            media_product_type: productType,
            formato: normalizeCatalogFormat(mediaType, productType),
            caption: String(it.caption ?? ""),
            media_url: it.media_url ?? null,
            thumbnail_url: it.thumbnail_url ?? null,
            proxy_thumbnail_url: buildProxyThumbnailUrl(previewSource),
            permalink: it.permalink ?? null,
            timestamp: it.timestamp ?? null,
            like_count: typeof it.like_count === "number" ? it.like_count : null,
            comments_count: typeof it.comments_count === "number" ? it.comments_count : null,
          };
        });

      return {
        ok: true,
        from_cache: false,
        profile,
        items: this.filterByType(items, requestedType),
        avisos,
      };
    } catch (err) {
      const msg = redactMetaSecrets(
        err instanceof Error ? err.message : String(err),
        creds.accessToken,
      );
      return {
        ok: cached.items.length > 0,
        from_cache: true,
        profile,
        items: cached.items,
        avisos: [...avisos, msg],
        erro: msg,
      };
    }
  }

  public async fetchProxiedMetaImage(rawUrl: string): Promise<{
    ok: boolean;
    status: number;
    contentType?: string;
    buffer?: Buffer;
    erro?: string;
  }> {
    if (!isAllowedMetaCdnUrl(rawUrl)) {
      return {
        ok: false,
        status: 403,
        erro: "URL de imagem bloqueada pela política anti-SSRF (somente CDN oficial Meta HTTPS).",
      };
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      const res = await this.fetchImpl(rawUrl.trim(), {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
      } as RequestInit);
      clearTimeout(timeout);
      if (!res.ok) {
        return { ok: false, status: res.status || 502, erro: `CDN Meta respondeu HTTP ${res.status}` };
      }
      const contentType = res.headers?.get?.("content-type") || "image/jpeg";
      if (!contentType.toLowerCase().startsWith("image/")) {
        return { ok: false, status: 415, erro: "Resposta do CDN não é uma imagem válida." };
      }
      const arrayBuf = await (res as unknown as Response).arrayBuffer();
      if (arrayBuf.byteLength > MAX_PROXY_IMAGE_BYTES) {
        return { ok: false, status: 413, erro: "Imagem excede o limite máximo de 10 MB." };
      }
      return {
        ok: true,
        status: 200,
        contentType,
        buffer: Buffer.from(arrayBuf),
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        erro: err instanceof Error ? err.message : "Falha ao carregar imagem via proxy Meta.",
      };
    }
  }
}
