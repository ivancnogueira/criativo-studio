import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { redactMetaSecrets } from "../engine/tools/meta-trial-eligibility.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { VaultService } from "../vault/vault-service.ts";
import {
  resolveMetaCommentCredentials,
  type MetaCommentDmClient,
} from "./meta-comment-dm-client.ts";
import type { MetaCommentDmEngine } from "./meta-comment-dm-engine.ts";
import { normalizeMetaAccountScope } from "./meta-comment-dm-matcher.ts";
import type { MetaCommentDmService } from "./meta-comment-dm-service.ts";
import { pollPendingDmSessionsFromConversations } from "./meta-dm-conversation-poller.ts";
import {
  resolveGraphHostForLoginMode,
  type MetaMediaCatalogService,
} from "./meta-media-catalog-service.ts";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface GraphCommentItem {
  id?: string;
  text?: string;
  timestamp?: string;
  parent_id?: string;
  from?: { id?: string; username?: string };
  replies?: { data?: GraphCommentItem[] };
}

export interface PollingScanResult {
  processed: number;
  recovered: number;
  mediaScanned: number;
  dmAdvanced?: number;
  dmError?: string | null;
  error?: string | null;
}

/**
 * Scanner periódico local (Modo 1 - Polling zero-config) saneado na Fase 52:
 * - Usa `meta_media_catalog_cache` (sem coluna `timestamp` inexistente em `meta_posts_cache`)
 * - Sincroniza mídias automaticamente da Meta API quando o cache estiver vazio
 * - Respeita dual-host (`graph.instagram.com` vs `graph.facebook.com`)
 * - Persiste `last_poll_at` / `last_poll_error` e registra logs observáveis em falhas.
 */
export class MetaCommentPollingWorker {
  private readonly db: CriativoDatabase;
  private readonly vault?: VaultService;
  private readonly nativeStore?: NativeAppConnectionsStore;
  private readonly engine: MetaCommentDmEngine;
  private readonly service: MetaCommentDmService;
  private readonly client?: MetaCommentDmClient;
  private readonly mediaCatalog?: MetaMediaCatalogService;
  private readonly getRelayHealth?: () => { sseConnected: boolean; offlineDurationMs: number };
  private readonly fetchImpl: FetchLike;
  private timer: NodeJS.Timeout | null = null;
  private bootTimer: NodeJS.Timeout | null = null;
  private sweeping = false;
  private dmPollBackoffUntilMs = 0;

  constructor(deps: {
    db: CriativoDatabase;
    vault?: VaultService;
    nativeStore?: NativeAppConnectionsStore;
    engine: MetaCommentDmEngine;
    service: MetaCommentDmService;
    client?: MetaCommentDmClient;
    mediaCatalog?: MetaMediaCatalogService;
    getRelayHealth?: () => { sseConnected: boolean; offlineDurationMs: number };
    fetchImpl?: FetchLike;
  }) {
    this.db = deps.db;
    this.vault = deps.vault;
    this.nativeStore = deps.nativeStore;
    this.engine = deps.engine;
    this.service = deps.service;
    this.client = deps.client;
    this.mediaCatalog = deps.mediaCatalog;
    this.getRelayHealth = deps.getRelayHealth;
    this.fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  public start(intervalMs?: number): void {
    this.dispose();
    const configuredSec = this.service.getConnectionConfig("principal").poll_interval_sec || 45;
    const effectiveMs = Math.max(15_000, intervalMs ?? configuredSec * 1000);
    // Executa 1ª varredura rápida após boot para não ficar aguardando 45s
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      void this.scanOnce();
    }, 5_000);
    this.bootTimer.unref?.();
    this.timer = setInterval(() => {
      void this.scanOnce();
    }, effectiveMs);
    this.timer.unref?.();
  }

  public dispose(): void {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async scanOnce(
    contaIdOverride?: string,
    options?: { forceIgnoreMode?: boolean },
  ): Promise<PollingScanResult> {
    if (this.sweeping) return { processed: 0, recovered: 0, mediaScanned: 0 };
    this.sweeping = true;
    const contaId = normalizeMetaAccountScope(contaIdOverride);
    try {
      const rules = this.service
        .listRules(contaIdOverride)
        .filter((r) => r.ativo && !r.deleted_at && (r.trigger_type ?? "comment") === "comment");
      if (rules.length === 0) {
        this.service.recordPollStatus(contaId, { ok: true });
        return { processed: 0, recovered: 0, mediaScanned: 0 };
      }

      const activeConta = normalizeMetaAccountScope(contaIdOverride || rules[0]?.conta_id);
      const cfg = this.service.getConnectionConfig(activeConta);
      if (!contaIdOverride && !options?.forceIgnoreMode && cfg.reception_mode !== "polling") {
        // No Modo 2 (Relay SSE), NÃO faz polling enquanto o SSE estiver online nem se o fallback estiver desligado.
        // Só ativa automaticamente o Modo 1 (direto na Meta API, zero carga no Painel) se o usuário habilitou o
        // fallback opcional E o Relay SSE estiver offline há >= 60s.
        const relayHealth = this.getRelayHealth?.();
        const fallbackActive =
          cfg.reception_mode === "painel_relay" &&
          cfg.relay_fallback_to_polling === true &&
          Boolean(relayHealth && !relayHealth.sseConnected && relayHealth.offlineDurationMs >= 60_000);
        if (!fallbackActive) {
          return { processed: 0, recovered: 0, mediaScanned: 0 };
        }
      }

      const creds = resolveMetaCommentCredentials(this.vault, this.nativeStore, activeConta);
      if (!creds.accessToken || !creds.accountId) {
        const msg = "Credenciais Meta ausentes para varredura de comentários.";
        this.service.recordPollStatus(activeConta, { ok: false, error: msg });
        return { processed: 0, recovered: 0, mediaScanned: 0, dmAdvanced: 0, dmError: null, error: msg };
      }

      const mediaList = await this.resolveTargetMediaIds(activeConta, rules);
      const host = resolveGraphHostForLoginMode(creds.loginMode);
      let processed = 0;
      let recovered = 0;
      let lastHttpError: string | null = null;

      for (const media of mediaList) {
        const cursorRow = this.db.connection
          .prepare(
            "SELECT last_seen_comment_ts FROM meta_comment_sync_cursors WHERE conta_id = ? AND media_id = ? LIMIT 1;",
          )
          .get(activeConta, media.mediaId) as { last_seen_comment_ts: string | null } | undefined;
        const lastSeenMs = cursorRow?.last_seen_comment_ts ? Date.parse(cursorRow.last_seen_comment_ts) : 0;

        let nextUrl: string | null =
          `${host}/${creds.apiVersion}/${encodeURIComponent(media.mediaId)}/comments?fields=id,text,timestamp,parent_id,from{id,username},replies{id,text,timestamp,from{id,username}}&limit=50`;
        let newestTs = cursorRow?.last_seen_comment_ts ?? null;
        let pageGuard = 0;

        while (nextUrl && pageGuard < 5) {
          pageGuard += 1;
          const res = await this.fetchImpl(nextUrl, {
            headers: { Authorization: `Bearer ${creds.accessToken}` },
          });
          if (!res.ok) {
            const rawErr = await res.text().catch(() => `HTTP ${res.status}`);
            lastHttpError = redactMetaSecrets(
              `Falha ao ler comentários da mídia ${media.mediaId}: HTTP ${res.status} ${rawErr.slice(0, 140)}`,
              creds.accessToken,
            );
            this.engine.logAction({
              conta_id: activeConta,
              rule_id: null,
              session_id: null,
              comment_id: null,
              event_kind: "polling",
              outcome: "failed",
              reason: lastHttpError,
              details: { mediaId: media.mediaId, httpStatus: res.status, host },
            });
            break;
          }
          const json = (await res.json().catch(() => ({}))) as {
            data?: GraphCommentItem[];
            paging?: { next?: string };
          };
          const rootItems = Array.isArray(json.data) ? json.data : [];
          const flattened: Array<GraphCommentItem & { resolvedParentId: string | null }> = [];
          for (const root of rootItems) {
            flattened.push({ ...root, resolvedParentId: root.parent_id ?? null });
            const childReplies = Array.isArray(root.replies?.data) ? root.replies.data : [];
            for (const rep of childReplies) {
              flattened.push({ ...rep, resolvedParentId: rep.parent_id ?? root.id ?? null });
            }
          }

          for (const item of flattened) {
            if (!item.id || !item.text) continue;
            const senderIgId = item.from?.id?.trim() || item.from?.username?.trim() || `commenter_${item.id}`;
            const tsIso = item.timestamp || new Date().toISOString();
            const tsMs = Date.parse(tsIso);
            if (Number.isFinite(tsMs) && Date.now() - tsMs > SEVEN_DAYS_MS) continue;
            if (!options?.forceIgnoreMode && lastSeenMs > 0 && Number.isFinite(tsMs) && tsMs <= lastSeenMs) {
              continue;
            }

            const out = await this.engine.handleIncomingComment({
              contaId: activeConta,
              commentId: item.id,
              mediaId: media.mediaId,
              mediaCreatedAt: media.createdAt,
              parentId: item.resolvedParentId,
              senderIgId,
              senderUsername: item.from?.username ?? null,
              text: item.text,
              timestamp: tsIso,
              isLive: false,
              sourceMode: "polling",
            });
            if (out.reason === "duplicate_comment_id") continue;

            processed += 1;
            if (out.handled) recovered += 1;
            if (out.outcome === "failed" && out.reason) {
              lastHttpError = out.reason;
            } else if (!newestTs || Date.parse(tsIso) > Date.parse(newestTs)) {
              newestTs = tsIso;
            }
          }
          nextUrl = json.paging?.next ?? null;
        }

        if (newestTs) {
          this.db.connection
            .prepare(
              `INSERT INTO meta_comment_sync_cursors (conta_id, media_id, last_seen_comment_ts, last_cursor, atualizado_em)
               VALUES (?, ?, ?, NULL, ?)
               ON CONFLICT(conta_id, media_id) DO UPDATE SET
                 last_seen_comment_ts = excluded.last_seen_comment_ts,
                 atualizado_em = excluded.atualizado_em;`,
            )
            .run(activeConta, media.mediaId, newestTs, new Date().toISOString());
        }
      }

      let dmAdvanced = 0;
      let dmError: string | null = null;
      const shouldRunDmPoll =
        Boolean(this.client) &&
        (Boolean(options?.forceIgnoreMode) || Date.now() >= this.dmPollBackoffUntilMs);
      if (this.client && shouldRunDmPoll) {
        const dmPoll = await pollPendingDmSessionsFromConversations({
          db: this.db,
          client: this.client,
          engine: this.engine,
          fetchImpl: this.fetchImpl,
          creds,
          activeConta,
        });
        dmAdvanced = dmPoll.advanced;
        dmError = dmPoll.error;
        if (dmError) {
          this.dmPollBackoffUntilMs = Date.now() + 60_000;
        } else {
          this.dmPollBackoffUntilMs = 0;
        }
        recovered += dmPoll.advanced;
      }

      this.service.recordPollStatus(activeConta, {
        ok: lastHttpError === null,
        error: lastHttpError,
      });
      return {
        processed,
        recovered,
        mediaScanned: mediaList.length,
        dmAdvanced,
        dmError,
        error: lastHttpError,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.service.recordPollStatus(contaId, { ok: false, error: msg });
      this.engine.logAction({
        conta_id: contaId,
        rule_id: null,
        session_id: null,
        comment_id: null,
        event_kind: "polling",
        outcome: "failed",
        reason: msg,
        details: {},
      });
      return { processed: 0, recovered: 0, mediaScanned: 0, dmAdvanced: 0, dmError: null, error: msg };
    } finally {
      this.sweeping = false;
    }
  }

  private async resolveTargetMediaIds(
    contaId: string,
    rules: ReturnType<MetaCommentDmService["listRules"]>,
  ): Promise<Array<{ mediaId: string; createdAt: string | null }>> {
    const map = new Map<string, string | null>();
    for (const r of rules) {
      for (const mid of r.target_media_ids) {
        if (mid.trim()) map.set(mid.trim(), null);
      }
    }

    if (rules.some((r) => r.post_scope !== "specific_posts")) {
      let catalogRows = this.db.connection
        .prepare(
          "SELECT media_id, published_at FROM meta_media_catalog_cache ORDER BY COALESCE(published_at, sincronizado_em) DESC LIMIT 25;",
        )
        .all() as Array<{ media_id: string; published_at?: string | null }>;

      if (catalogRows.length === 0 && this.mediaCatalog) {
        await this.mediaCatalog.fetchAndCacheMedia({ contaId, refresh: true, limit: 20 });
        catalogRows = this.db.connection
          .prepare(
            "SELECT media_id, published_at FROM meta_media_catalog_cache ORDER BY COALESCE(published_at, sincronizado_em) DESC LIMIT 25;",
          )
          .all() as Array<{ media_id: string; published_at?: string | null }>;
      }

      for (const row of catalogRows) {
        if (row.media_id) map.set(row.media_id, row.published_at ?? null);
      }

      // Fallback secundário seguro em meta_posts_cache lendo apenas payload_json (sem coluna `timestamp`)
      if (catalogRows.length === 0) {
        const legacyRows = this.db.connection
          .prepare("SELECT media_id, payload_json FROM meta_posts_cache ORDER BY sincronizado_em DESC LIMIT 20;")
          .all() as Array<{ media_id: string; payload_json?: string | null }>;
        for (const row of legacyRows) {
          if (!row.media_id || map.has(row.media_id)) continue;
          let ts: string | null = null;
          if (row.payload_json) {
            try {
              const parsed = JSON.parse(row.payload_json) as { timestamp?: string };
              ts = typeof parsed.timestamp === "string" ? parsed.timestamp : null;
            } catch {
              ts = null;
            }
          }
          map.set(row.media_id, ts);
        }
      }
    }

    return Array.from(map.entries()).map(([mediaId, createdAt]) => ({ mediaId, createdAt }));
  }
}
