import {
  resolveMetaGraphApiVersion,
  type CommentDmButton,
} from "@criativo/contracts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { resolveMetaCredentials } from "../engine/tools/meta-insights.ts";
import { redactMetaSecrets } from "../engine/tools/meta-trial-eligibility.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { VaultService } from "../vault/vault-service.ts";

export type MetaLoginMode = "instagram" | "facebook";

export interface MetaCommentResolvedCredentials {
  accessToken: string | null;
  accountId: string | null;
  contaId: string | null;
  pageId: string | null;
  appSecret: string | null;
  verifyToken: string | null;
  loginMode: MetaLoginMode;
  apiVersion: string;
  configured: boolean;
}

export interface DmOutboundPayload {
  text: string;
  buttons?: CommentDmButton[];
  quickReplies?: Array<{ title: string; payload: string }>;
  metadataTag: string;
}

export interface MetaGraphSendResult {
  ok: boolean;
  messageId?: string | null;
  commentId?: string | null;
  recipientId?: string | null;
  endpointUsed?: string;
  httpStatus?: number;
  erro?: string;
}

function readSecretFromStoreOrVault(
  vault: VaultService | undefined,
  nativeStore: NativeAppConnectionsStore | undefined,
  contaId: string | null | undefined,
  keys: string[]
): string | null {
  if (nativeStore) {
    const resolved = nativeStore.getResolvedCredentials("instagram", contaId);
    for (const key of keys) {
      const val = resolved.values[key]?.trim();
      if (val) return val;
    }
  }
  if (vault) {
    for (const key of keys) {
      const val = vault.getSecret(key)?.trim();
      if (val) return val;
    }
  }
  return null;
}

export function resolveMetaCommentCredentials(
  vault?: VaultService,
  nativeStore?: NativeAppConnectionsStore,
  contaId?: string | null
): MetaCommentResolvedCredentials {
  const base = resolveMetaCredentials(vault, nativeStore, contaId);
  const pageId = readSecretFromStoreOrVault(vault, nativeStore, base.contaId ?? contaId, [
    "IG_PAGE_ID",
    "FB_PAGE_ID",
    "META_PAGE_ID",
  ]);
  const appSecret = readSecretFromStoreOrVault(vault, nativeStore, base.contaId ?? contaId, [
    "IG_APP_SECRET",
    "META_APP_SECRET",
  ]);
  const verifyToken = readSecretFromStoreOrVault(vault, nativeStore, base.contaId ?? contaId, [
    "IG_WEBHOOK_VERIFY_TOKEN",
    "META_WEBHOOK_VERIFY_TOKEN",
  ]);
  const modeRaw = readSecretFromStoreOrVault(vault, nativeStore, base.contaId ?? contaId, [
    "IG_LOGIN_MODE",
  ]);

  const tokenTrimmed = base.accessToken?.trim() ?? "";
  const tokenLooksLikeFacebook = tokenTrimmed.startsWith("EAA");

  const loginMode: MetaLoginMode =
    modeRaw === "facebook"
      ? "facebook"
      : modeRaw === "instagram"
        ? "instagram"
        : tokenLooksLikeFacebook || Boolean(pageId)
          ? "facebook"
          : "instagram";

  const apiVersion = resolveMetaGraphApiVersion();
  const configured = Boolean(base.accessToken && base.accountId);

  return {
    accessToken: base.accessToken,
    accountId: base.accountId,
    contaId: base.contaId ?? contaId ?? null,
    pageId,
    appSecret,
    verifyToken,
    loginMode,
    apiVersion,
    configured,
  };
}

export function buildDmMessageBody(payload: DmOutboundPayload): Record<string, unknown> {
  const trimmedText = payload.text.trim().slice(0, 1000);
  const buttons = (payload.buttons ?? []).slice(0, 3);
  const quickReplies = (payload.quickReplies ?? []).slice(0, 13);

  if (buttons.length > 0) {
    return {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: trimmedText,
          buttons: buttons.map((btn) =>
            btn.kind === "web_url" && btn.url
              ? {
                  type: "web_url",
                  url: btn.url,
                  title: btn.label.slice(0, 20),
                }
              : {
                  type: "postback",
                  title: btn.label.slice(0, 20),
                  payload: btn.payload || `btn:${btn.id}`,
                }
          ),
        },
      },
      metadata: payload.metadataTag,
    };
  }

  const msg: Record<string, unknown> = {
    text: trimmedText,
    metadata: payload.metadataTag,
  };
  if (quickReplies.length > 0) {
    msg.quick_replies = quickReplies.map((qr) => ({
      content_type: "text",
      title: qr.title.slice(0, 20),
      payload: qr.payload,
    }));
  }
  return msg;
}

/**
 * Adaptador Dual-Endpoint oficial Meta (Instagram Login vs Facebook Page Login)
 * + resposta pública texto-only em comentários.
 */
export class MetaCommentDmClient {
  private readonly vault?: VaultService;
  private readonly nativeStore?: NativeAppConnectionsStore;
  private readonly fetchImpl: FetchLike;
  private readonly pageBindingCache = new Map<
    string,
    { pageId: string; pageName: string | null; pageAccessToken: string | null; expiresAt: number }
  >();

  constructor(deps: {
    vault?: VaultService;
    nativeStore?: NativeAppConnectionsStore;
    fetchImpl?: FetchLike;
  }) {
    this.vault = deps.vault;
    this.nativeStore = deps.nativeStore;
    this.fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  public getCredentials(contaId?: string | null): MetaCommentResolvedCredentials {
    return resolveMetaCommentCredentials(this.vault, this.nativeStore, contaId);
  }

  /**
   * Auto-descobre o Facebook Page ID e o Page Access Token vinculados ao IG_USER_ID
   * via `GET /me/accounts` quando o usuário utiliza token Meta Graph API (`EAA...`)
   * sem ter cadastrado `IG_PAGE_ID` manualmente.
   */
  public async resolveFacebookPageBinding(
    creds: MetaCommentResolvedCredentials,
    options?: { forceFetchPageToken?: boolean },
  ): Promise<{ pageId: string | null; pageName: string | null; pageAccessToken: string | null }> {
    if (creds.loginMode !== "facebook" || !creds.accessToken) {
      return { pageId: creds.pageId, pageName: null, pageAccessToken: creds.accessToken };
    }
    if (creds.pageId && !options?.forceFetchPageToken) {
      return { pageId: creds.pageId, pageName: null, pageAccessToken: creds.accessToken };
    }
    const cacheKey = `${creds.contaId ?? "principal"}:${creds.accountId ?? ""}`;
    const cached = this.pageBindingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        pageId: creds.pageId || cached.pageId,
        pageName: cached.pageName,
        pageAccessToken: cached.pageAccessToken || creds.accessToken,
      };
    }

    try {
      const url = `https://graph.facebook.com/${creds.apiVersion}/me/accounts?fields=id,name,access_token,instagram_business_account{id}&limit=50`;
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${creds.accessToken}` },
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          data?: Array<{
            id?: string;
            name?: string;
            access_token?: string;
            instagram_business_account?: { id?: string };
          }>;
        };
        const pages = Array.isArray(json.data) ? json.data : [];
        const matched =
          (creds.pageId ? pages.find((p) => p.id === creds.pageId) : undefined) ??
          pages.find((p) => p.instagram_business_account?.id === creds.accountId) ??
          pages.find((p) => Boolean(p.instagram_business_account?.id)) ??
          (pages.length === 1 ? pages[0] : undefined);

        if (matched?.id) {
          const entry = {
            pageId: matched.id,
            pageName: matched.name ?? null,
            pageAccessToken: matched.access_token ?? null,
            expiresAt: Date.now() + 30 * 60 * 1000,
          };
          this.pageBindingCache.set(cacheKey, entry);
          if (!creds.pageId && this.vault) {
            try {
              this.vault.setSecret("IG_PAGE_ID", matched.id);
            } catch {
              // ignora se cofre estiver somente leitura em testes
            }
          }
          return {
            pageId: entry.pageId,
            pageName: entry.pageName,
            pageAccessToken: entry.pageAccessToken || creds.accessToken,
          };
        }
      }
    } catch {
      // fallback gracioso abaixo
    }

    return { pageId: creds.pageId, pageName: null, pageAccessToken: creds.accessToken };
  }

  public resolveMessagingEndpoint(creds: MetaCommentResolvedCredentials): string {
    if (creds.loginMode === "facebook") {
      if (creds.pageId) {
        return `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.pageId)}/messages`;
      }
      if (creds.accountId) {
        return `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.accountId)}/messages`;
      }
      return `https://graph.facebook.com/${creds.apiVersion}/me/messages`;
    }
    return `https://graph.instagram.com/${creds.apiVersion}/me/messages`;
  }

  private async postMessagingWithAutoBinding(
    creds: MetaCommentResolvedCredentials,
    body: Record<string, unknown>,
  ): Promise<MetaGraphSendResult> {
    if (!creds.accessToken || !creds.configured) {
      return { ok: false, erro: "Credenciais Meta insuficientes para enviar DM." };
    }
    if (creds.loginMode === "facebook") {
      const binding = await this.resolveFacebookPageBinding(creds);
      const effectiveCreds: MetaCommentResolvedCredentials = {
        ...creds,
        pageId: binding.pageId ?? creds.pageId,
      };
      const primaryEndpoint = this.resolveMessagingEndpoint(effectiveCreds);
      const primaryToken = binding.pageAccessToken || creds.accessToken;
      const primaryRes = await this.postGraphJson(primaryEndpoint, primaryToken, body);
      if (primaryRes.ok) return primaryRes;

      // Se creds.pageId já existia mas o token salvo era User Token, busca Page Access Token via /me/accounts
      if (creds.pageId && primaryToken === creds.accessToken) {
        const enriched = await this.resolveFacebookPageBinding(creds, { forceFetchPageToken: true });
        if (enriched.pageAccessToken && enriched.pageAccessToken !== creds.accessToken) {
          const retryWithPageToken = await this.postGraphJson(primaryEndpoint, enriched.pageAccessToken, body);
          if (retryWithPageToken.ok) return retryWithPageToken;
        }
      }

      // Fallback automático: se /{pageId}/messages falhar, tenta /{igUserId}/messages com token original
      if (effectiveCreds.pageId && creds.accountId) {
        const igEndpoint = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.accountId)}/messages`;
        const fallbackRes = await this.postGraphJson(igEndpoint, creds.accessToken, body);
        if (fallbackRes.ok) return fallbackRes;
      }
      return primaryRes;
    }

    const endpoint = this.resolveMessagingEndpoint(creds);
    return await this.postGraphJson(endpoint, creds.accessToken, body);
  }

  public async sendPrivateReply(input: {
    contaId?: string | null;
    commentId: string;
    payload: DmOutboundPayload;
  }): Promise<MetaGraphSendResult> {
    const creds = this.getCredentials(input.contaId);
    if (!creds.accessToken || !creds.configured) {
      return { ok: false, erro: "Credenciais Meta insuficientes para Private Reply." };
    }
    const body = {
      recipient: { comment_id: input.commentId },
      message: buildDmMessageBody(input.payload),
    };
    return await this.postMessagingWithAutoBinding(creds, body);
  }

  /**
   * Assume o controle da conversa no Handover Protocol da Meta (`take_thread_control`)
   * quando o webhook chega em `standby` (ex.: Meta Inbox ou outro app anterior detém a thread).
   */
  public async takeThreadControl(input: {
    contaId?: string | null;
    recipientIgUserId: string;
  }): Promise<MetaGraphSendResult> {
    const creds = this.getCredentials(input.contaId);
    if (!creds.accessToken || !creds.configured || !input.recipientIgUserId.trim()) {
      return { ok: false, erro: "Credenciais ou destinatário ausentes para take_thread_control." };
    }
    const body = {
      recipient: { id: input.recipientIgUserId.trim() },
      metadata: "criativo_auto_handover",
    };
    if (creds.loginMode === "facebook") {
      const binding = await this.resolveFacebookPageBinding(creds, { forceFetchPageToken: true });
      const pageId = binding.pageId || creds.pageId;
      const pageToken = binding.pageAccessToken || creds.accessToken;
      if (pageId) {
        const pageEndpoint = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(pageId)}/take_thread_control`;
        const pageRes = await this.postGraphJson(pageEndpoint, pageToken, body);
        if (pageRes.ok) return pageRes;
      }
      if (creds.accountId) {
        const igEndpoint = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.accountId)}/take_thread_control`;
        const igRes = await this.postGraphJson(igEndpoint, creds.accessToken, body);
        if (igRes.ok) return igRes;
      }
      return { ok: false, erro: "Não foi possível assumir controle da thread via Handover Protocol." };
    }
    const igEndpoint = `https://graph.instagram.com/${creds.apiVersion}/me/take_thread_control`;
    return await this.postGraphJson(igEndpoint, creds.accessToken, body);
  }

  public async sendWindowDm(input: {
    contaId?: string | null;
    recipientIgUserId: string;
    payload: DmOutboundPayload;
    ensureThreadControl?: boolean;
  }): Promise<MetaGraphSendResult> {
    const creds = this.getCredentials(input.contaId);
    if (!creds.accessToken || !creds.configured) {
      return { ok: false, erro: "Credenciais Meta insuficientes para enviar DM na janela de 24h." };
    }
    if (input.ensureThreadControl) {
      await this.takeThreadControl({
        contaId: input.contaId,
        recipientIgUserId: input.recipientIgUserId,
      }).catch(() => undefined);
    }
    const body = {
      recipient: { id: input.recipientIgUserId },
      message: buildDmMessageBody(input.payload),
    };
    const firstRes = await this.postMessagingWithAutoBinding(creds, body);
    if (firstRes.ok || input.ensureThreadControl) {
      return firstRes;
    }
    // Se falhou por controle de thread / handover (ex.: conversa em standby), tenta take_thread_control e reenvia 1x
    const errText = (firstRes.erro ?? "").toLowerCase();
    if (/thread|handover|owner|standby|control|2022|10\b/.test(errText)) {
      const taken = await this.takeThreadControl({
        contaId: input.contaId,
        recipientIgUserId: input.recipientIgUserId,
      }).catch(() => ({ ok: false as const }));
      if (taken.ok) {
        return await this.postMessagingWithAutoBinding(creds, body);
      }
    }
    return firstRes;
  }

  public async sendPublicCommentReply(input: {
    contaId?: string | null;
    commentId: string;
    messageText: string;
  }): Promise<MetaGraphSendResult> {
    const creds = this.getCredentials(input.contaId);
    if (!creds.accessToken) {
      return { ok: false, erro: "Token Meta ausente para responder comentário público." };
    }
    // Regra oficial Meta: resposta pública em /{comment_id}/replies aceita apenas texto plano
    const plainText = input.messageText.replace(/<[^>]+>/g, "").trim().slice(0, 2200);
    if (!plainText) {
      return { ok: false, erro: "Texto da resposta pública vazio." };
    }
    const host = creds.loginMode === "facebook" ? "https://graph.facebook.com" : "https://graph.instagram.com";
    const endpoint = `${host}/${creds.apiVersion}/${encodeURIComponent(input.commentId)}/replies`;
    return await this.postGraphJson(endpoint, creds.accessToken, { message: plainText });
  }

  /** Oculta (ou reexibe) um comentário via Meta Graph API oficial (dual-host). */
  public async hideComment(input: {
    contaId?: string | null;
    commentId: string;
    hide?: boolean;
  }): Promise<MetaGraphSendResult> {
    const creds = this.getCredentials(input.contaId);
    if (!creds.accessToken || !input.commentId.trim()) {
      return { ok: false, erro: "Token Meta ou comment_id ausente para ocultar comentário." };
    }
    const host = creds.loginMode === "facebook" ? "https://graph.facebook.com" : "https://graph.instagram.com";
    const endpoint = `${host}/${creds.apiVersion}/${encodeURIComponent(input.commentId)}`;
    return await this.postGraphJson(endpoint, creds.accessToken, { hide: input.hide !== false });
  }

  /** Verifica se o usuário do Instagram segue a conta comercial (com Page Access Token + fallback dual-host). */
  public async checkUserFollowsBusiness(input: {
    contaId?: string | null;
    igUserId: string;
  }): Promise<{ status: "following" | "not_following" | "unknown"; error?: string | null }> {
    const creds = this.getCredentials(input.contaId);
    if (!creds.accessToken || !input.igUserId.trim()) {
      return { status: "unknown", error: "Credenciais Meta ou IGSID ausentes." };
    }
    const uid = encodeURIComponent(input.igUserId.trim());
    const attempts: Array<{ url: string; token: string }> = [];

    if (creds.loginMode === "facebook") {
      const binding = await this.resolveFacebookPageBinding(creds, { forceFetchPageToken: true });
      if (binding.pageAccessToken && binding.pageAccessToken !== creds.accessToken) {
        attempts.push({
          url: `https://graph.facebook.com/${creds.apiVersion}/${uid}?fields=is_user_follow_business`,
          token: binding.pageAccessToken,
        });
      }
      attempts.push({
        url: `https://graph.facebook.com/${creds.apiVersion}/${uid}?fields=is_user_follow_business`,
        token: creds.accessToken,
      });
      attempts.push({
        url: `https://graph.instagram.com/${creds.apiVersion}/${uid}?fields=is_user_follow_business`,
        token: creds.accessToken,
      });
    } else {
      attempts.push({
        url: `https://graph.instagram.com/${creds.apiVersion}/${uid}?fields=is_user_follow_business`,
        token: creds.accessToken,
      });
    }

    let lastError: string | null = null;
    for (const att of attempts) {
      try {
        const res = await this.fetchImpl(att.url, {
          method: "GET",
          headers: { Authorization: `Bearer ${att.token}` },
        });
        const raw = await res.text();
        let parsed: Record<string, unknown> = {};
        try { parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}; } catch { parsed = {}; }
        if (!res.ok) {
          const errObj = parsed.error as Record<string, unknown> | undefined;
          lastError = redactMetaSecrets((typeof errObj?.message === "string" && errObj.message) || raw || `HTTP ${res.status}`, att.token);
          continue;
        }
        if (parsed.is_user_follow_business === true) return { status: "following", error: null };
        if (parsed.is_user_follow_business === false) return { status: "not_following", error: null };
        lastError = "Campo is_user_follow_business ausente na resposta da Meta.";
      } catch (err) {
        lastError = redactMetaSecrets(err instanceof Error ? err.message : String(err), att.token);
      }
    }
    return { status: "unknown", error: lastError };
  }

  /**
   * Inscreve a Página do Facebook / Conta Instagram vinculada nos eventos de Webhook do App Meta
   * (`subscribed_apps`), etapa obrigatória para que comentários e DMs reais disparem Webhooks.
   */
  public async subscribeWebhookApp(contaId?: string | null): Promise<{
    ok: boolean;
    targetId?: string | null;
    subscribedFields?: string[];
    erro?: string | null;
  }> {
    const creds = this.getCredentials(contaId);
    if (!creds.accessToken || !creds.configured) {
      return { ok: false, erro: "Credenciais Meta ausentes para inscrever webhooks." };
    }
    const desiredIgFields = "comments,live_comments,messages,messaging_postbacks";
    if (creds.loginMode === "facebook") {
      const binding = await this.resolveFacebookPageBinding(creds, { forceFetchPageToken: true });
      const pageId = binding.pageId || creds.pageId;
      const pageToken = binding.pageAccessToken || creds.accessToken;
      // 1. Inscreve o nó da conta Instagram passando subscribed_fields via query string (padrão oficial Graph API)
      if (creds.accountId) {
        const igUrl = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.accountId)}/subscribed_apps?subscribed_fields=${encodeURIComponent(desiredIgFields)}`;
        const igRes = await this.postGraphJson(igUrl, creds.accessToken, {}).catch(() => ({
          ok: false as const,
          erro: undefined,
        }));
        if (igRes.ok) {
          const audit = await this.inspectWebhookSubscriptions(contaId).catch(() => null);
          const confirmed = audit
            ? Array.from(new Set([...audit.ig_apps, ...audit.page_apps].flatMap((a) => a.subscribed_fields)))
            : undefined;
          return { ok: true, targetId: creds.accountId, subscribedFields: confirmed, erro: null };
        }
      }
      if (!pageId) {
        return { ok: false, erro: "Facebook Page ID não encontrado para assinar webhooks da Página." };
      }
      const pageFields = "feed,messages,messaging_postbacks";
      const pageUrl = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=${encodeURIComponent(pageFields)}`;
      const pageRes = await this.postGraphJson(pageUrl, pageToken, {});
      const audit = pageRes.ok ? await this.inspectWebhookSubscriptions(contaId).catch(() => null) : null;
      const confirmed = audit
        ? Array.from(new Set([...audit.ig_apps, ...audit.page_apps].flatMap((a) => a.subscribed_fields)))
        : undefined;
      return {
        ok: pageRes.ok,
        targetId: pageId,
        subscribedFields: confirmed,
        erro: pageRes.ok ? null : (pageRes.erro ?? "Falha ao inscrever Página nos webhooks da Meta."),
      };
    }

    const igUrl = `https://graph.instagram.com/${creds.apiVersion}/me/subscribed_apps?subscribed_fields=${encodeURIComponent(desiredIgFields)}`;
    const igRes = await this.postGraphJson(igUrl, creds.accessToken, {});
    const audit = igRes.ok ? await this.inspectWebhookSubscriptions(contaId).catch(() => null) : null;
    const confirmed = audit
      ? Array.from(new Set(audit.ig_apps.flatMap((a) => a.subscribed_fields)))
      : undefined;
    return {
      ok: igRes.ok,
      targetId: creds.accountId,
      subscribedFields: confirmed,
      erro: igRes.ok ? null : (igRes.erro ?? "Falha ao inscrever conta Instagram nos webhooks."),
    };
  }

  /**
   * Consulta na Meta Graph API (`GET /subscribed_apps`) quais apps e campos (`comments`, `messages`, etc.)
   * estão efetivamente inscritos na conta Instagram e na Página do Facebook vinculada.
   */
  public async inspectWebhookSubscriptions(contaId?: string | null): Promise<{
    ok: boolean;
    login_mode: "instagram" | "facebook" | "none";
    ig_account_id: string | null;
    page_id: string | null;
    ig_apps: Array<{ id: string; name: string; subscribed_fields: string[] }>;
    page_apps: Array<{ id: string; name: string; subscribed_fields: string[] }>;
    comments_subscribed: boolean;
    messages_subscribed: boolean;
    ig_error: string | null;
    page_error: string | null;
  }> {
    const creds = this.getCredentials(contaId);
    if (!creds.accessToken || !creds.configured) {
      return {
        ok: false,
        login_mode: creds.loginMode,
        ig_account_id: creds.accountId,
        page_id: creds.pageId,
        ig_apps: [],
        page_apps: [],
        comments_subscribed: false,
        messages_subscribed: false,
        ig_error: "Credenciais Meta não configuradas.",
        page_error: null,
      };
    }

    const parseApps = (json: Record<string, unknown>) => {
      const list = Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>) : [];
      return list.map((item) => ({
        id: String(item.id ?? ""),
        name: String(item.name ?? "App Meta"),
        subscribed_fields: Array.isArray(item.subscribed_fields)
          ? item.subscribed_fields.map(String)
          : [],
      }));
    };

    const fetchSubscribed = async (endpoint: string, token: string) => {
      try {
        const res = await this.fetchImpl(endpoint, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        const raw = await res.text();
        let parsed: Record<string, unknown> = {};
        if (raw) {
          try {
            parsed = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            parsed = {};
          }
        }
        if (!res.ok) {
          const errObj = parsed.error as Record<string, unknown> | undefined;
          const msg =
            (typeof errObj?.message === "string" && errObj.message) || raw || `HTTP ${res.status}`;
          return { apps: [] as Array<{ id: string; name: string; subscribed_fields: string[] }>, error: redactMetaSecrets(msg, token) };
        }
        return { apps: parseApps(parsed), error: null };
      } catch (err) {
        return {
          apps: [] as Array<{ id: string; name: string; subscribed_fields: string[] }>,
          error: redactMetaSecrets(err instanceof Error ? err.message : String(err), token),
        };
      }
    };

    let igApps: Array<{ id: string; name: string; subscribed_fields: string[] }> = [];
    let pageApps: Array<{ id: string; name: string; subscribed_fields: string[] }> = [];
    let igError: string | null = null;
    let pageError: string | null = null;
    let resolvedPageId: string | null = creds.pageId;

    if (creds.loginMode === "facebook") {
      if (creds.accountId) {
        const igRes = await fetchSubscribed(
          `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.accountId)}/subscribed_apps`,
          creds.accessToken,
        );
        igApps = igRes.apps;
        igError = igRes.error;
      }
      const binding = await this.resolveFacebookPageBinding(creds, { forceFetchPageToken: true });
      resolvedPageId = binding.pageId || creds.pageId;
      if (resolvedPageId) {
        const pageRes = await fetchSubscribed(
          `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(resolvedPageId)}/subscribed_apps`,
          binding.pageAccessToken || creds.accessToken,
        );
        pageApps = pageRes.apps;
        pageError = pageRes.error;
      }
    } else {
      const igRes = await fetchSubscribed(
        `https://graph.instagram.com/${creds.apiVersion}/me/subscribed_apps`,
        creds.accessToken,
      );
      igApps = igRes.apps;
      igError = igRes.error;
    }

    const allFields = new Set(
      [...igApps, ...pageApps].flatMap((a) => a.subscribed_fields.map((f) => f.toLowerCase())),
    );
    return {
      ok: !igError || !pageError,
      login_mode: creds.loginMode,
      ig_account_id: creds.accountId,
      page_id: resolvedPageId,
      ig_apps: igApps,
      page_apps: pageApps,
      comments_subscribed: allFields.has("comments") || allFields.has("live_comments"),
      messages_subscribed: allFields.has("messages") || allFields.has("messaging_postbacks"),
      ig_error: igError,
      page_error: pageError,
    };
  }

  private async postGraphJson(
    endpoint: string,
    accessToken: string,
    body: Record<string, unknown>
  ): Promise<MetaGraphSendResult> {
    try {
      const res = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(body),
      });
      const rawText = await res.text();
      let parsed: Record<string, unknown> = {};
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
      }
      if (!res.ok) {
        const errObj = parsed.error as Record<string, unknown> | undefined;
        const rawErr =
          (typeof errObj?.message === "string" && errObj.message) ||
          rawText ||
          `HTTP ${res.status}`;
        return {
          ok: false,
          endpointUsed: endpoint,
          httpStatus: res.status,
          erro: redactMetaSecrets(rawErr, accessToken),
        };
      }
      return {
        ok: true,
        endpointUsed: endpoint,
        httpStatus: res.status,
        messageId: typeof parsed.message_id === "string" ? parsed.message_id : null,
        commentId: typeof parsed.id === "string" ? parsed.id : null,
        recipientId: typeof parsed.recipient_id === "string" ? parsed.recipient_id : null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        endpointUsed: endpoint,
        erro: redactMetaSecrets(msg, accessToken),
      };
    }
  }
}
