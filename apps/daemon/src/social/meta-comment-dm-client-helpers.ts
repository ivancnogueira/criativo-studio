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

export type MetaPageBindingResolution = {
  pageId: string | null;
  pageName: string | null;
  pageAccessToken: string | null;
};

export type ResolvePageBindingFn = (
  creds: MetaCommentResolvedCredentials,
  options?: { forceFetchPageToken?: boolean },
) => Promise<MetaPageBindingResolution>;

function readSecretFromStoreOrVault(
  vault: VaultService | undefined,
  nativeStore: NativeAppConnectionsStore | undefined,
  contaId: string | null | undefined,
  keys: string[],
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
  contaId?: string | null,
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
                },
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

export async function postMetaGraphJson(
  fetchImpl: FetchLike,
  endpoint: string,
  accessToken: string,
  body: Record<string, unknown>,
): Promise<MetaGraphSendResult> {
  try {
    const res = await fetchImpl(endpoint, {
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

export async function checkUserFollowsBusinessHelper(input: {
  fetchImpl: FetchLike;
  creds: MetaCommentResolvedCredentials;
  igUserId: string;
  resolvePageBinding: ResolvePageBindingFn;
}): Promise<{ status: "following" | "not_following" | "unknown"; error?: string | null }> {
  const { fetchImpl, creds, igUserId, resolvePageBinding } = input;
  if (!creds.accessToken || !igUserId.trim()) {
    return { status: "unknown", error: "Credenciais Meta ou IGSID ausentes." };
  }
  const uid = encodeURIComponent(igUserId.trim());
  const attempts: Array<{ url: string; token: string }> = [];

  if (creds.loginMode === "facebook") {
    const binding = await resolvePageBinding(creds, { forceFetchPageToken: true });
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
      const res = await fetchImpl(att.url, {
        method: "GET",
        headers: { Authorization: `Bearer ${att.token}` },
      });
      const raw = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        parsed = {};
      }
      if (!res.ok) {
        const errObj = parsed.error as Record<string, unknown> | undefined;
        lastError = redactMetaSecrets(
          (typeof errObj?.message === "string" && errObj.message) || raw || `HTTP ${res.status}`,
          att.token,
        );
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

export async function inspectWebhookSubscriptionsHelper(input: {
  fetchImpl: FetchLike;
  creds: MetaCommentResolvedCredentials;
  resolvePageBinding: ResolvePageBindingFn;
}): Promise<{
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
  const { fetchImpl, creds, resolvePageBinding } = input;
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
      const res = await fetchImpl(endpoint, {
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
        return {
          apps: [] as Array<{ id: string; name: string; subscribed_fields: string[] }>,
          error: redactMetaSecrets(msg, token),
        };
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
    const binding = await resolvePageBinding(creds, { forceFetchPageToken: true });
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

export async function subscribeWebhookAppHelper(input: {
  fetchImpl: FetchLike;
  creds: MetaCommentResolvedCredentials;
  contaId?: string | null;
  resolvePageBinding: ResolvePageBindingFn;
  inspectSubscriptions: (
    contaId?: string | null,
  ) => Promise<{
    ig_apps: Array<{ subscribed_fields: string[] }>;
    page_apps: Array<{ subscribed_fields: string[] }>;
  }>;
}): Promise<{
  ok: boolean;
  targetId?: string | null;
  subscribedFields?: string[];
  erro?: string | null;
}> {
  const { fetchImpl, creds, contaId, resolvePageBinding, inspectSubscriptions } = input;
  if (!creds.accessToken || !creds.configured) {
    return { ok: false, erro: "Credenciais Meta ausentes para inscrever webhooks." };
  }
  const desiredIgFields = "comments,live_comments,messages,messaging_postbacks";
  if (creds.loginMode === "facebook") {
    const binding = await resolvePageBinding(creds, { forceFetchPageToken: true });
    const pageId = binding.pageId || creds.pageId;
    const pageToken = binding.pageAccessToken || creds.accessToken;
    if (creds.accountId) {
      const igUrl = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.accountId)}/subscribed_apps?subscribed_fields=${encodeURIComponent(desiredIgFields)}`;
      const igRes = await postMetaGraphJson(fetchImpl, igUrl, creds.accessToken, {}).catch(() => ({
        ok: false as const,
        erro: undefined,
      }));
      if (igRes.ok) {
        const audit = await inspectSubscriptions(contaId).catch(() => null);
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
    const pageRes = await postMetaGraphJson(fetchImpl, pageUrl, pageToken, {});
    const audit = pageRes.ok ? await inspectSubscriptions(contaId).catch(() => null) : null;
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
  const igRes = await postMetaGraphJson(fetchImpl, igUrl, creds.accessToken, {});
  const audit = igRes.ok ? await inspectSubscriptions(contaId).catch(() => null) : null;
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
