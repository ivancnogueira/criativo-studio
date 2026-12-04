import { createHmac, createPublicKey, timingSafeEqual, verify as cryptoVerify } from "node:crypto";
import type { OptionalConnectorWebhookEvent } from "@criativo/contracts";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function maskSecretValue(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function safeEqualStrings(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifySlackHmacSignature(
  secret: string | null,
  rawBody: string,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  nowMs = Date.now(),
): boolean {
  if (!secret || !timestampHeader || !signatureHeader) return false;
  const tsSeconds = Number(timestampHeader.trim());
  if (!Number.isFinite(tsSeconds)) return false;
  if (Math.abs(Math.floor(nowMs / 1000) - tsSeconds) > 300) return false;
  const sig = signatureHeader.trim();
  if (!sig.startsWith("v0=")) return false;
  const baseString = `v0:${timestampHeader.trim()}:${rawBody}`;
  const expected = `v0=${createHmac("sha256", secret).update(baseString, "utf8").digest("hex")}`;
  return safeEqualStrings(expected, sig);
}

export function verifyDiscordEd25519Signature(
  pubKeyRaw: string | null,
  rawBody: string,
  signatureHex: string | undefined,
  timestamp: string | undefined,
): boolean {
  if (!pubKeyRaw || !signatureHex || !timestamp) return false;
  try {
    const keyObj = pubKeyRaw.includes("BEGIN PUBLIC KEY")
      ? createPublicKey(pubKeyRaw)
      : createPublicKey({
          key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubKeyRaw.trim(), "hex")]),
          format: "der",
          type: "spki",
        });
    const message = Buffer.from(`${timestamp}${rawBody}`, "utf8");
    const signature = Buffer.from(signatureHex.trim(), "hex");
    return cryptoVerify(null, message, keyObj, signature);
  } catch {
    return false;
  }
}

export async function postSlackChatMessage(params: {
  token: string;
  channel: string;
  text: string;
  threadTs?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; ts?: string; erro?: string }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const payload: Record<string, unknown> = { channel: params.channel, text: params.text };
  if (params.threadTs) {
    payload.thread_ts = params.threadTs;
  }
  const resp = await fetchFn("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await resp.json()) as { ok?: boolean; ts?: string; error?: string };
  return data.ok
    ? { ok: true, ts: data.ts }
    : { ok: false, erro: data.error ?? `HTTP ${resp.status}` };
}

export async function postDiscordChannelMessage(params: {
  token: string;
  channelId: string;
  content: string;
  replyToMessageId?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; erro?: string }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const bodyPayload: Record<string, unknown> = {
    content: params.content.slice(0, 2000),
  };
  if (params.replyToMessageId) {
    bodyPayload.message_reference = { message_id: params.replyToMessageId };
  }
  const resp = await fetchFn(
    `https://discord.com/api/v10/channels/${encodeURIComponent(params.channelId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bot ${params.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(10_000),
    },
  );
  return resp.ok ? { ok: true } : { ok: false, erro: `Discord HTTP ${resp.status}` };
}

export async function testSlackAuthHelper(
  token: string | null,
  writeTeamName: (teamName: string | null) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: string; team?: string | null; user?: string | null; erro?: string }> {
  if (!token) {
    return { ok: false, status: "desconectado", erro: "Bot Token do Slack não configurado no Cofre." };
  }
  try {
    const resp = await fetchImpl("https://slack.com/api/auth.test", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      team?: string;
      user?: string;
      error?: string;
    };
    if (!resp.ok || !data.ok) {
      return { ok: false, status: "atencao", erro: data.error ?? `HTTP ${resp.status}` };
    }
    writeTeamName(data.team ?? null);
    return { ok: true, status: "conectado", team: data.team ?? null, user: data.user ?? null };
  } catch (err) {
    return { ok: false, status: "atencao", erro: err instanceof Error ? err.message : String(err) };
  }
}

export async function processSlackWebhookHelper(params: {
  isSignatureValid: boolean;
  rawBody: string;
  onTriggerWorkflow?: (event: OptionalConnectorWebhookEvent) => Promise<void> | void;
  onSlackVerifiedPayload?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
}): Promise<{
  ok: boolean;
  statusCode: number;
  body: Record<string, unknown>;
  event?: OptionalConnectorWebhookEvent;
}> {
  if (!params.isSignatureValid) {
    return { ok: false, statusCode: 401, body: { erro: "Assinatura do Slack inválida ou expirada." } };
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(params.rawBody) as Record<string, unknown>;
  } catch {
    return { ok: false, statusCode: 400, body: { erro: "JSON de webhook Slack inválido." } };
  }

  if (payload.type === "url_verification" && typeof payload.challenge === "string") {
    return { ok: true, statusCode: 200, body: { challenge: payload.challenge } };
  }

  const inner =
    payload.event && typeof payload.event === "object"
      ? (payload.event as Record<string, unknown>)
      : {};
  const evento = String(inner.type ?? payload.type ?? "event_callback");
  const canal = typeof inner.channel === "string" ? inner.channel : null;
  const autor = typeof inner.user === "string" ? inner.user : null;
  const texto = typeof inner.text === "string" ? inner.text : null;

  const event: OptionalConnectorWebhookEvent = {
    conector_id: "slack",
    evento,
    canal_ou_repo: canal,
    autor,
    texto,
    dados: payload,
    recebido_em: new Date().toISOString(),
  };

  if ((evento === "app_mention" || evento === "message") && params.onTriggerWorkflow) {
    await params.onTriggerWorkflow(event);
  }
  if ((evento === "app_mention" || evento === "message") && params.onSlackVerifiedPayload) {
    await params.onSlackVerifiedPayload(payload);
  }

  return { ok: true, statusCode: 200, body: { ok: true, evento }, event };
}

export async function testDiscordAuthHelper(input: {
  token: string | null;
  webhookUrl: string | null;
  writeBotUsername: (username: string | null) => void;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: string; username?: string | null; erro?: string }> {
  const fetchFn = input.fetchImpl ?? fetch;
  if (!input.token && !input.webhookUrl) {
    return {
      ok: false,
      status: "desconectado",
      erro: "Configure o Bot Token ou Webhook URL do Discord no Cofre.",
    };
  }
  try {
    if (input.token) {
      const resp = await fetchFn("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bot ${input.token}` },
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await resp.json()) as { username?: string; message?: string };
      if (!resp.ok) {
        return { ok: false, status: "atencao", erro: data.message ?? `HTTP ${resp.status}` };
      }
      input.writeBotUsername(data.username ?? null);
      return { ok: true, status: "conectado", username: data.username ?? null };
    }

    const parsed = new URL(input.webhookUrl!);
    if (
      parsed.protocol !== "https:" ||
      (parsed.hostname !== "discord.com" && parsed.hostname !== "discordapp.com")
    ) {
      return { ok: false, status: "atencao", erro: "URL de webhook Discord inválida." };
    }
    const resp = await fetchFn(input.webhookUrl!, { method: "GET", signal: AbortSignal.timeout(10_000) });
    if (!resp.ok) {
      return { ok: false, status: "atencao", erro: `Webhook Discord HTTP ${resp.status}` };
    }
    const info = (await resp.json()) as { name?: string };
    return { ok: true, status: "conectado", username: info.name ?? "Webhook Discord" };
  } catch (err) {
    return { ok: false, status: "atencao", erro: err instanceof Error ? err.message : String(err) };
  }
}

export async function processDiscordWebhookHelper(params: {
  isSignatureValid: boolean;
  rawBody: string;
  onTriggerWorkflow?: (event: OptionalConnectorWebhookEvent) => Promise<void> | void;
  onDiscordVerifiedPayload?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
}): Promise<{
  ok: boolean;
  statusCode: number;
  body: Record<string, unknown>;
  event?: OptionalConnectorWebhookEvent;
}> {
  if (!params.isSignatureValid) {
    return { ok: false, statusCode: 401, body: { erro: "Assinatura Ed25519 do Discord inválida." } };
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(params.rawBody) as Record<string, unknown>;
  } catch {
    return { ok: false, statusCode: 400, body: { erro: "JSON de interação Discord inválido." } };
  }

  if (payload.type === 1) {
    return { ok: true, statusCode: 200, body: { type: 1 } };
  }

  const memberObj = (payload.member ?? {}) as Record<string, unknown>;
  const userObj = (memberObj.user ?? payload.user ?? {}) as Record<string, unknown>;
  const dataObj = (payload.data ?? {}) as Record<string, unknown>;
  const evento =
    typeof dataObj.name === "string"
      ? `interaction:${dataObj.name}`
      : `interaction_type_${String(payload.type ?? "unknown")}`;

  const event: OptionalConnectorWebhookEvent = {
    conector_id: "discord",
    evento,
    canal_ou_repo: typeof payload.channel_id === "string" ? payload.channel_id : null,
    autor: typeof userObj.username === "string" ? userObj.username : null,
    texto: typeof dataObj.name === "string" ? `/${dataObj.name}` : null,
    dados: payload,
    recebido_em: new Date().toISOString(),
  };

  if (params.onTriggerWorkflow) {
    await params.onTriggerWorkflow(event);
  }
  if (params.onDiscordVerifiedPayload) {
    await params.onDiscordVerifiedPayload(payload);
  }

  return {
    ok: true,
    statusCode: 200,
    body: {
      type: 4,
      data: { content: "Interação recebida pelo CriativoOS." },
    },
    event,
  };
}

export async function sendDiscordSimpleMessageHelper(input: {
  webhookUrl: string | null;
  botToken: string | null;
  channelId?: string;
  content: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; erro?: string }> {
  const fetchFn = input.fetchImpl ?? fetch;
  if (input.webhookUrl && !input.channelId) {
    const resp = await fetchFn(input.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: input.content.slice(0, 2000) }),
      signal: AbortSignal.timeout(10_000),
    });
    return resp.ok ? { ok: true } : { ok: false, erro: `Discord HTTP ${resp.status}` };
  }

  if (!input.botToken || !input.channelId) {
    return { ok: false, erro: "Bot token/channelId ou Webhook URL do Discord ausentes." };
  }
  const resp = await fetchFn(
    `https://discord.com/api/v10/channels/${encodeURIComponent(input.channelId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bot ${input.botToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content: input.content.slice(0, 2000) }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  return resp.ok ? { ok: true } : { ok: false, erro: `Discord HTTP ${resp.status}` };
}

export function verifyGitHubHmacSignature(
  secret: string | null,
  rawBody: string,
  signatureHeader: string | undefined,
): boolean {
  if (!secret || !signatureHeader) return false;
  const provided = signatureHeader.trim();
  if (!provided.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
  return safeEqualStrings(expected, provided);
}

export async function testGitHubAuthHelper(
  token: string | null,
  writeUsername: (login: string | null) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: string; login?: string | null; erro?: string }> {
  if (!token) {
    return { ok: false, status: "desconectado", erro: "Token GitHub não configurado no Cofre." };
  }
  try {
    const resp = await fetchImpl("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "Criativo-AI-Studio",
      },
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await resp.json()) as { login?: string; message?: string };
    if (!resp.ok) {
      return { ok: false, status: "atencao", erro: data.message ?? `HTTP ${resp.status}` };
    }
    writeUsername(data.login ?? null);
    return { ok: true, status: "conectado", login: data.login ?? null };
  } catch (err) {
    return { ok: false, status: "atencao", erro: err instanceof Error ? err.message : String(err) };
  }
}

export async function processGitHubWebhookHelper(params: {
  isSignatureValid: boolean;
  rawBody: string;
  eventHeader?: string;
  onTriggerWorkflow?: (event: OptionalConnectorWebhookEvent) => Promise<void> | void;
}): Promise<{
  ok: boolean;
  statusCode: number;
  body: Record<string, unknown>;
  event?: OptionalConnectorWebhookEvent;
}> {
  if (!params.isSignatureValid) {
    return { ok: false, statusCode: 401, body: { erro: "Assinatura SHA-256 do GitHub inválida." } };
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(params.rawBody) as Record<string, unknown>;
  } catch {
    return { ok: false, statusCode: 400, body: { erro: "JSON de webhook GitHub inválido." } };
  }

  const evento = (params.eventHeader ?? "unknown").trim() || "unknown";
  const repoObj = (payload.repository ?? {}) as Record<string, unknown>;
  const senderObj = (payload.sender ?? {}) as Record<string, unknown>;
  const issueObj = (payload.issue ?? payload.pull_request ?? payload.release ?? {}) as Record<
    string,
    unknown
  >;

  const texto =
    typeof issueObj.title === "string"
      ? issueObj.title
      : typeof (payload.head_commit as Record<string, unknown> | undefined)?.message === "string"
        ? String((payload.head_commit as Record<string, unknown>).message)
        : null;

  const event: OptionalConnectorWebhookEvent = {
    conector_id: "github",
    evento,
    canal_ou_repo: typeof repoObj.full_name === "string" ? repoObj.full_name : null,
    autor: typeof senderObj.login === "string" ? senderObj.login : null,
    texto,
    dados: payload,
    recebido_em: new Date().toISOString(),
  };

  if (["push", "pull_request", "issues", "release"].includes(evento) && params.onTriggerWorkflow) {
    await params.onTriggerWorkflow(event);
  }

  return { ok: true, statusCode: 200, body: { ok: true, evento }, event };
}

export async function executeGitHubIssueActionHelper(params: {
  token: string | null;
  repo: string;
  action: "create_issue" | "comment_issue";
  title?: string;
  body: string;
  issueNumber?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; url?: string; erro?: string }> {
  if (!params.token || !params.repo || !/^[^/\s]+\/[^/\s]+$/.test(params.repo)) {
    return { ok: false, erro: "Token GitHub ou repositório owner/repo não configurados." };
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint =
    params.action === "comment_issue" && params.issueNumber
      ? `https://api.github.com/repos/${params.repo}/issues/${params.issueNumber}/comments`
      : `https://api.github.com/repos/${params.repo}/issues`;
  const payload =
    params.action === "comment_issue"
      ? { body: params.body }
      : { title: params.title?.trim() || "Ação do CriativoOS", body: params.body };

  const resp = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Criativo-AI-Studio",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await resp.json()) as { html_url?: string; message?: string };
  return resp.ok
    ? { ok: true, url: data.html_url }
    : { ok: false, erro: data.message ?? `GitHub HTTP ${resp.status}` };
}
