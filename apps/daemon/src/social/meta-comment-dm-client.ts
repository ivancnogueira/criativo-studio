import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { VaultService } from "../vault/vault-service.ts";
import {
  buildDmMessageBody,
  checkUserFollowsBusinessHelper,
  inspectWebhookSubscriptionsHelper,
  postMetaGraphJson,
  resolveMetaCommentCredentials,
  subscribeWebhookAppHelper,
  type DmOutboundPayload,
  type MetaCommentResolvedCredentials,
  type MetaGraphSendResult,
  type MetaLoginMode,
} from "./meta-comment-dm-client-helpers.ts";

export { buildDmMessageBody, resolveMetaCommentCredentials };
export type {
  DmOutboundPayload,
  MetaCommentResolvedCredentials,
  MetaGraphSendResult,
  MetaLoginMode,
};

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

      if (creds.pageId && primaryToken === creds.accessToken) {
        const enriched = await this.resolveFacebookPageBinding(creds, { forceFetchPageToken: true });
        if (enriched.pageAccessToken && enriched.pageAccessToken !== creds.accessToken) {
          const retryWithPageToken = await this.postGraphJson(primaryEndpoint, enriched.pageAccessToken, body);
          if (retryWithPageToken.ok) return retryWithPageToken;
        }
      }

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
   * quando o webhook chega em `standby`.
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

  /** Verifica se o usuário do Instagram segue a conta comercial. */
  public async checkUserFollowsBusiness(input: {
    contaId?: string | null;
    igUserId: string;
  }): Promise<{ status: "following" | "not_following" | "unknown"; error?: string | null }> {
    return await checkUserFollowsBusinessHelper({
      fetchImpl: this.fetchImpl,
      creds: this.getCredentials(input.contaId),
      igUserId: input.igUserId,
      resolvePageBinding: (c, o) => this.resolveFacebookPageBinding(c, o),
    });
  }

  /** Inscreve a Página do Facebook / Conta Instagram vinculada nos eventos de Webhook do App Meta. */
  public async subscribeWebhookApp(contaId?: string | null): Promise<{
    ok: boolean;
    targetId?: string | null;
    subscribedFields?: string[];
    erro?: string | null;
  }> {
    return await subscribeWebhookAppHelper({
      fetchImpl: this.fetchImpl,
      creds: this.getCredentials(contaId),
      contaId,
      resolvePageBinding: (c, o) => this.resolveFacebookPageBinding(c, o),
      inspectSubscriptions: (id) => this.inspectWebhookSubscriptions(id),
    });
  }

  /** Consulta na Meta Graph API (`GET /subscribed_apps`) quais apps e campos estão inscritos. */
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
    return await inspectWebhookSubscriptionsHelper({
      fetchImpl: this.fetchImpl,
      creds: this.getCredentials(contaId),
      resolvePageBinding: (c, o) => this.resolveFacebookPageBinding(c, o),
    });
  }

  private async postGraphJson(
    endpoint: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<MetaGraphSendResult> {
    return await postMetaGraphJson(this.fetchImpl, endpoint, accessToken, body);
  }
}
