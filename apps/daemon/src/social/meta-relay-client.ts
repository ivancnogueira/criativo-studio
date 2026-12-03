import { createHmac, timingSafeEqual } from "node:crypto";
import type { VaultService } from "../vault/vault-service.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { resolveMetaCommentCredentials } from "./meta-comment-dm-client.ts";
import type { MetaCommentDmEngine } from "./meta-comment-dm-engine.ts";
import { normalizeMetaAccountScope } from "./meta-comment-dm-matcher.ts";
import type { MetaCommentDmService } from "./meta-comment-dm-service.ts";

export interface RelayEventEnvelope {
  id: string;
  raw_body: string;
  signature_header?: string | null;
  received_at?: string;
}

function normalizeWebhookTimestamp(raw: unknown): string {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num)) {
        return new Date(num < 1e12 ? num * 1000 : num).toISOString();
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

export function verifyMetaWebhookHmac(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string | null | undefined,
): boolean {
  if (!appSecret || !signatureHeader) return false;
  const sig = signatureHeader.trim();
  if (!sig.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sig, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function dispatchParsedMetaWebhookPayload(
  payload: Record<string, unknown>,
  engine: MetaCommentDmEngine,
  contaId: string,
  sourceMode: "direct_webhook" | "painel_relay",
): Promise<number> {
  const normalizedContaId = normalizeMetaAccountScope(contaId);
  const entries = Array.isArray(payload.entry) ? (payload.entry as Array<Record<string, unknown>>) : [];
  let dispatched = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? (entry.changes as Array<Record<string, unknown>>) : [];
    for (const ch of changes) {
      const field = String(ch.field ?? "");
      if (field !== "comments" && field !== "live_comments") continue;
      const val = (ch.value ?? {}) as Record<string, unknown>;
      const from = (val.from ?? {}) as Record<string, unknown>;
      const media = (val.media ?? {}) as Record<string, unknown>;
      const commentId = String(val.id ?? val.comment_id ?? "").trim();
      const text = String(val.text ?? "").trim();
      const senderIgId = String(from.id ?? "").trim() || String(from.username ?? "").trim();
      const mediaId = String(media.id ?? val.media_id ?? "unknown-media").trim();
      if (!commentId || !senderIgId) continue;

      dispatched += 1;
      await engine.handleIncomingComment({
        contaId: normalizedContaId,
        commentId,
        mediaId,
        parentId: typeof val.parent_id === "string" ? val.parent_id : null,
        senderIgId,
        senderUsername: typeof from.username === "string" ? from.username : null,
        text,
        timestamp: normalizeWebhookTimestamp(val.timestamp ?? entry.time),
        isLive: field === "live_comments",
        sourceMode,
      });
    }

    const messaging = Array.isArray(entry.messaging) ? (entry.messaging as Array<Record<string, unknown>>) : [];
    const standby = Array.isArray(entry.standby) ? (entry.standby as Array<Record<string, unknown>>) : [];
    const taggedEvents: Array<{ evt: Record<string, unknown>; fromStandby: boolean }> = [
      ...messaging.map((evt) => ({ evt, fromStandby: false })),
      ...standby.map((evt) => ({ evt, fromStandby: true })),
    ];
    for (const { evt: msgEvt, fromStandby } of taggedEvents) {
      const sender = (msgEvt.sender ?? {}) as Record<string, unknown>;
      const senderIgId = String(sender.id ?? "").trim();
      if (!senderIgId) continue;
      const postback = msgEvt.postback as Record<string, unknown> | undefined;
      const message = msgEvt.message as Record<string, unknown> | undefined;
      if (!postback && !message) continue;
      if (message?.is_echo === true) continue;
      const quickReply = message?.quick_reply as Record<string, unknown> | undefined;
      const replyTo = message?.reply_to as Record<string, unknown> | undefined;
      const replyStory = replyTo?.story as Record<string, unknown> | undefined;
      const attachments = Array.isArray(message?.attachments)
        ? (message.attachments as Array<Record<string, unknown>>)
        : [];
      const mentionAttachment = attachments.find((a) => String(a?.type ?? "") === "story_mention");
      const mentionPayload = mentionAttachment?.payload as Record<string, unknown> | undefined;
      const storyId =
        (typeof replyStory?.id === "string" && replyStory.id) ||
        (typeof mentionPayload?.id === "string" && mentionPayload.id) ||
        null;
      const messageId =
        (typeof postback?.mid === "string" && postback.mid.trim()) ||
        (typeof message?.mid === "string" && message.mid.trim()) ||
        null;

      dispatched += 1;
      await engine.handleIncomingDmInteraction({
        contaId: normalizedContaId,
        senderIgId,
        messageId,
        text: typeof message?.text === "string" ? message.text : null,
        postbackPayload: typeof postback?.payload === "string" ? postback.payload : null,
        postbackTitle: typeof postback?.title === "string" ? postback.title : null,
        quickReplyPayload: typeof quickReply?.payload === "string" ? quickReply.payload : null,
        fromStandby,
        isStoryReply: Boolean(replyStory),
        isStoryMention: Boolean(mentionAttachment),
        storyId,
        isEcho: message?.is_echo === true,
        metadata: typeof message?.metadata === "string" ? message.metadata : null,
        timestamp: normalizeWebhookTimestamp(msgEvt.timestamp ?? entry.time),
      });
    }
  }

  return dispatched;
}

function describeWebhookEventTag(parsed: Record<string, unknown>): string {
  const entries = Array.isArray(parsed.entry) ? (parsed.entry as Array<Record<string, unknown>>) : [];
  const tags = new Set<string>();
  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? (entry.changes as Array<Record<string, unknown>>) : [];
    for (const ch of changes) {
      tags.add(String(ch.field ?? "change"));
    }
    const messaging = Array.isArray(entry.messaging) ? (entry.messaging as Array<Record<string, unknown>>) : [];
    const standby = Array.isArray(entry.standby) ? (entry.standby as Array<Record<string, unknown>>) : [];
    for (const m of messaging) {
      if (m.postback) tags.add("messaging_postbacks");
      else if ((m.message as Record<string, unknown> | undefined)?.is_echo === true) tags.add("echo_ignored");
      else if ((m.message as Record<string, unknown> | undefined)?.quick_reply) tags.add("quick_reply");
      else if (m.message) tags.add("messages");
      else if (m.read) tags.add("seen_ignored");
      else if (m.reaction) tags.add("reaction_ignored");
      else if (m.pass_thread_control || m.take_thread_control || m.request_thread_control) tags.add("handover");
    }
    if (standby.length > 0) tags.add("standby");
  }
  return tags.size > 0 ? `webhook:${Array.from(tags).join(",")}` : "webhook:instagram";
}

export interface RelayClientStatus {
  sse_connected: boolean;
  last_sse_error: string | null;
  last_pull_error: string | null;
  last_event_at: string | null;
  total_received: number;
  offline_duration_ms?: number;
  reconnect_attempt?: number;
}

export function computeRelayReconnectDelayMs(attempt: number, rng: () => number = Math.random): number {
  const safeAttempt = Math.max(0, Math.min(6, Math.floor(attempt)));
  const baseMs = Math.min(300_000, 10_000 * Math.pow(2, safeAttempt));
  const jitterFactor = 0.75 + rng() * 0.5;
  return Math.round(baseMs * jitterFactor);
}

/**
 * Cliente local em Tempo Real (Modo 2 — Webhook Relay Painel):
 * - Conecta via SSE (`GET /api/relay/meta/stream`) para receber eventos da Meta em <200ms (funciona em PC e VPS).
 * - Executa resgate único via `GET /api/relay/meta/pull` ao conectar/reconectar (fila de 24h pós-offline), sem pull periódico.
 * - Em caso de queda do Painel, reconecta o SSE com backoff exponencial + jitter (10s -> 5min) evitando efeito manada.
 * - Valida `X-Hub-Signature-256` localmente com o Cofre AES-256-GCM e envia ACK após processar.
 */
export class MetaRelayClient {
  private readonly vault?: VaultService;
  private readonly nativeStore?: NativeAppConnectionsStore;
  private readonly engine: MetaCommentDmEngine;
  private readonly service: MetaCommentDmService;
  private readonly fetchImpl: FetchLike;
  private sseReconnectTimer: NodeJS.Timeout | null = null;
  private sseAbort: AbortController | null = null;
  private sseConnected = false;
  private sseDisconnectedSinceMs: number | null = null;
  private reconnectAttempt = 0;
  private lastSseError: string | null = null;
  private lastPullError: string | null = null;
  private lastEventAt: string | null = null;
  private totalReceived = 0;
  private disposed = false;
  private running = false;
  private readonly recentIds = new Set<string>();

  constructor(deps: {
    vault?: VaultService;
    nativeStore?: NativeAppConnectionsStore;
    engine: MetaCommentDmEngine;
    service: MetaCommentDmService;
    fetchImpl?: FetchLike;
  }) {
    this.vault = deps.vault;
    this.nativeStore = deps.nativeStore;
    this.engine = deps.engine;
    this.service = deps.service;
    this.fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  public isSseConnected(): boolean {
    return this.sseConnected;
  }

  public getOfflineDurationMs(): number {
    if (this.sseConnected || this.sseDisconnectedSinceMs === null) return 0;
    return Math.max(0, Date.now() - this.sseDisconnectedSinceMs);
  }

  public getStatus(): RelayClientStatus {
    return {
      sse_connected: this.sseConnected,
      last_sse_error: this.lastSseError,
      last_pull_error: this.lastPullError,
      last_event_at: this.lastEventAt,
      total_received: this.totalReceived,
      offline_duration_ms: this.getOfflineDurationMs(),
      reconnect_attempt: this.reconnectAttempt,
    };
  }

  public start(_legacyPullMs?: number): void {
    this.dispose();
    this.disposed = false;
    this.reconnectAttempt = 0;
    this.sseDisconnectedSinceMs = null;
    void this.connectSseStream("principal");
  }

  public dispose(): void {
    this.disposed = true;
    this.sseConnected = false;
    if (this.sseAbort) {
      this.sseAbort.abort();
      this.sseAbort = null;
    }
    if (this.sseReconnectTimer) {
      clearTimeout(this.sseReconnectTimer);
      this.sseReconnectTimer = null;
    }
  }

  private getRelayConnectionSecrets(contaId: string): {
    baseUrl: string;
    channelId: string;
    channelSecret: string;
  } | null {
    const cfg = this.service.getConnectionConfig(contaId);
    if (cfg.reception_mode !== "painel_relay" || !cfg.relay_enabled) {
      return null;
    }
    const baseUrl = this.vault?.getSecret("META_RELAY_BASE_URL")?.replace(/\/+$/, "");
    const channelId = this.vault?.getSecret("META_RELAY_CHANNEL_ID") || cfg.relay_channel_id;
    const channelSecret = this.vault?.getSecret("META_RELAY_CHANNEL_SECRET");
    if (!baseUrl || !channelId || !channelSecret) {
      return null;
    }
    return { baseUrl, channelId, channelSecret };
  }

  private scheduleSseReconnect(contaId: string, delayMs: number): void {
    if (this.disposed || this.sseReconnectTimer) return;
    this.sseReconnectTimer = setTimeout(() => {
      this.sseReconnectTimer = null;
      void this.connectSseStream(contaId);
    }, delayMs);
    this.sseReconnectTimer.unref?.();
  }

  private async connectSseStream(contaId: string): Promise<void> {
    if (this.disposed || this.sseAbort) return;
    const creds = this.getRelayConnectionSecrets(contaId);
    if (!creds) return;

    const controller = new AbortController();
    this.sseAbort = controller;
    try {
      const res = await this.fetchImpl(`${creds.baseUrl}/api/relay/meta/stream`, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "x-relay-channel-id": creds.channelId,
          "x-relay-secret": creds.channelSecret,
        },
        signal: controller.signal,
      } as RequestInit);

      const bodyStream = (res as unknown as Response).body;
      if (!res.ok || !bodyStream || typeof bodyStream.getReader !== "function") {
        const errBody = await res.text().catch(() => "");
        this.lastSseError = !res.ok
          ? `HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ""}`
          : "Stream SSE indisponível na resposta do Painel.";
        this.sseConnected = false;
        if (this.sseDisconnectedSinceMs === null) {
          this.sseDisconnectedSinceMs = Date.now();
        }
        this.sseAbort = null;
        this.scheduleSseReconnect(contaId, computeRelayReconnectDelayMs(this.reconnectAttempt++));
        return;
      }

      this.sseConnected = true;
      this.sseDisconnectedSinceMs = null;
      this.reconnectAttempt = 0;
      this.lastSseError = null;
      // Drena eventos que chegaram enquanto o PC/VPS estava offline (1 única vez na reconexão)
      void this.pullOnce(contaId);

      const reader = bodyStream.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let currentEvent = "message";

      while (!this.disposed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let splitIdx = buffer.indexOf("\n\n");
        while (splitIdx !== -1) {
          const rawBlock = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          splitIdx = buffer.indexOf("\n\n");

          const lines = rawBlock.split(/\r?\n/);
          const dataLines: string[] = [];
          currentEvent = "message";
          for (const line of lines) {
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (currentEvent === "meta_webhook" && dataLines.length > 0) {
            try {
              const envelope = JSON.parse(dataLines.join("\n")) as RelayEventEnvelope;
              await this.processEnvelopes(contaId, creds, [envelope]);
            } catch {
              // ignora frame malformado
            }
          }
        }
      }
    } catch (err) {
      if (!this.disposed) {
        this.lastSseError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      this.sseConnected = false;
      if (this.sseDisconnectedSinceMs === null) {
        this.sseDisconnectedSinceMs = Date.now();
      }
      if (this.sseAbort === controller) {
        this.sseAbort = null;
      }
      if (!this.disposed && this.getRelayConnectionSecrets(contaId)) {
        this.scheduleSseReconnect(contaId, computeRelayReconnectDelayMs(this.reconnectAttempt++));
      }
    }
  }

  private async processEnvelopes(
    contaId: string,
    relayCreds: { baseUrl: string; channelId: string; channelSecret: string },
    items: RelayEventEnvelope[],
  ): Promise<{ received: number; accepted: number; rejected: number }> {
    const creds = resolveMetaCommentCredentials(this.vault, this.nativeStore, contaId);
    const ackIds: string[] = [];
    let accepted = 0;
    let rejected = 0;

    for (const item of items) {
      if (!item?.id) continue;
      ackIds.push(item.id);
      if (this.recentIds.has(item.id)) continue;
      this.recentIds.add(item.id);
      if (this.recentIds.size > 250) {
        const first = this.recentIds.values().next().value;
        if (first) this.recentIds.delete(first);
      }

      // Suporte ao Ping administrativo do Painel (testa o túnel SSE sem disparar DM real)
      let parsedForPing: Record<string, unknown> | null = null;
      try {
        parsedForPing = JSON.parse(item.raw_body) as Record<string, unknown>;
      } catch {
        parsedForPing = null;
      }
      if (parsedForPing?.criativo_relay_ping === true) {
        // Exige assinatura HMAC com channelSecret ou appSecret para aceitar ping do Painel
        const pingValid =
          verifyMetaWebhookHmac(item.raw_body, item.signature_header, relayCreds.channelSecret) ||
          (Boolean(creds.appSecret) && verifyMetaWebhookHmac(item.raw_body, item.signature_header, creds.appSecret));
        if (!pingValid) {
          rejected += 1;
          continue;
        }
        accepted += 1;
        this.totalReceived += 1;
        this.lastEventAt = new Date().toISOString();
        this.engine.logAction({
          conta_id: normalizeMetaAccountScope(contaId),
          rule_id: null,
          session_id: null,
          comment_id: null,
          event_kind: "relay",
          outcome: "sent",
          reason: "painel_ping_ok",
          details: { eventId: item.id, mode: this.sseConnected ? "sse_realtime" : "pull" },
        });
        continue;
      }

      // Fail-closed: exige IG_APP_SECRET configurado e assinatura X-Hub-Signature-256 válida (SEC-A05)
      if (!creds.appSecret || !verifyMetaWebhookHmac(item.raw_body, item.signature_header, creds.appSecret)) {
        rejected += 1;
        this.engine.logAction({
          conta_id: normalizeMetaAccountScope(contaId),
          rule_id: null,
          session_id: null,
          comment_id: null,
          event_kind: "relay",
          outcome: "failed",
          reason: "hmac_signature_mismatch",
          details: { eventId: item.id, hasSignatureHeader: Boolean(item.signature_header) },
        });
        continue;
      }
      try {
        const parsed = parsedForPing ?? (JSON.parse(item.raw_body) as Record<string, unknown>);
        const eventTag = describeWebhookEventTag(parsed);
        const dispatched = await dispatchParsedMetaWebhookPayload(parsed, this.engine, contaId, "painel_relay");
        accepted += 1;
        this.totalReceived += 1;
        this.lastEventAt = new Date().toISOString();
        this.engine.logAction({
          conta_id: normalizeMetaAccountScope(contaId),
          rule_id: null,
          session_id: null,
          comment_id: null,
          event_kind: "relay",
          outcome: "sent",
          reason: eventTag,
          details: { eventId: item.id, dispatched, mode: this.sseConnected ? "sse_realtime" : "pull" },
        });
      } catch (err) {
        rejected += 1;
        this.engine.logAction({
          conta_id: normalizeMetaAccountScope(contaId),
          rule_id: null,
          session_id: null,
          comment_id: null,
          event_kind: "relay",
          outcome: "failed",
          reason: err instanceof Error ? err.message : "relay_payload_parse_error",
          details: { eventId: item.id },
        });
      }
    }

    if (ackIds.length > 0) {
      await this.fetchImpl(`${relayCreds.baseUrl}/api/relay/meta/ack`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-relay-channel-id": relayCreds.channelId,
          "x-relay-secret": relayCreds.channelSecret,
        },
        body: JSON.stringify({ ids: ackIds }),
      }).catch(() => undefined);
    }

    return { received: items.length, accepted, rejected };
  }

  public async provisionChannel(input: {
    painelBaseUrl: string;
    licenseKey: string;
    contaId?: string;
    verifyToken?: string;
  }): Promise<{ ok: boolean; channel_id?: string; verify_token?: string; webhook_url?: string; erro?: string }> {
    const base = input.painelBaseUrl.replace(/\/+$/, "");
    const res = await this.fetchImpl(`${base}/api/relay/meta/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        license_key: input.licenseKey,
        verify_token: input.verifyToken,
      }),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || !data.ok) {
      return { ok: false, erro: String(data.error || data.message || `HTTP ${res.status}`) };
    }
    const channelId = String(data.channel_id);
    const channelSecret = String(data.channel_secret);
    const verifyToken = String(data.verify_token);
    const contaId = input.contaId?.trim() || "principal";

    this.vault?.setSecret("META_RELAY_BASE_URL", base);
    this.vault?.setSecret("META_RELAY_CHANNEL_ID", channelId);
    this.vault?.setSecret("META_RELAY_CHANNEL_SECRET", channelSecret);
    this.vault?.setSecret("META_RELAY_VERIFY_TOKEN", verifyToken);
    this.service.saveConnectionConfig({
      conta_id: contaId,
      reception_mode: "painel_relay",
      relay_channel_id: channelId,
      relay_verify_token: verifyToken,
      relay_enabled: true,
    });

    return {
      ok: true,
      channel_id: channelId,
      verify_token: verifyToken,
      webhook_url: `${base}/api/webhooks/meta-relay/${encodeURIComponent(channelId)}`,
    };
  }

  public async pullOnce(contaId = "principal"): Promise<{ received: number; accepted: number; rejected: number }> {
    if (this.running) return { received: 0, accepted: 0, rejected: 0 };
    const relayCreds = this.getRelayConnectionSecrets(contaId);
    if (!relayCreds) {
      return { received: 0, accepted: 0, rejected: 0 };
    }

    this.running = true;
    try {
      const res = await this.fetchImpl(`${relayCreds.baseUrl}/api/relay/meta/pull`, {
        headers: {
          "x-relay-channel-id": relayCreds.channelId,
          "x-relay-secret": relayCreds.channelSecret,
        },
      });
      if (!res.ok) {
        this.lastPullError = `HTTP ${res.status} ao consultar fila Relay`;
        return { received: 0, accepted: 0, rejected: 0 };
      }
      this.lastPullError = null;
      const body = (await res.json()) as { items?: RelayEventEnvelope[] };
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) return { received: 0, accepted: 0, rejected: 0 };
      return await this.processEnvelopes(contaId, relayCreds, items);
    } finally {
      this.running = false;
    }
  }
}
