import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { redactMetaSecrets } from "../engine/tools/meta-trial-eligibility.ts";
import type { MetaCommentDmClient, MetaCommentResolvedCredentials } from "./meta-comment-dm-client.ts";
import type { MetaCommentDmEngine } from "./meta-comment-dm-engine.ts";
import { mapSessionRow, updateDmSessionSql } from "./meta-comment-dm-helpers.ts";

interface GraphParticipant {
  id?: string;
  username?: string;
  name?: string;
}

interface GraphConversationMsg {
  id?: string;
  message?: string;
  created_time?: string;
  from?: GraphParticipant;
}

interface GraphConversationStub {
  id?: string;
  updated_time?: string;
}

interface GraphHydratedConversation {
  id: string;
  updated_time?: string;
  participants: GraphParticipant[];
  messages: GraphConversationMsg[];
}

interface GraphJsonResponse {
  data?: Array<Record<string, unknown>>;
  participants?: { data?: GraphParticipant[] };
  messages?: { data?: GraphConversationMsg[] };
  error?: { message?: string; code?: number; error_subcode?: number };
}

interface PollAttemptDiag {
  step: string;
  status: number;
  ms: number;
  count?: number;
  err?: string | null;
}

const DM_FETCH_TIMEOUT_MS = 20_000;

function readCachedOwnUsername(db: CriativoDatabase, contaId: string): string | null {
  try {
    const row = db.connection
      .prepare(
        "SELECT cached_profile_json FROM meta_comment_connection_config WHERE conta_id IN (?, 'principal') ORDER BY CASE WHEN conta_id = ? THEN 0 ELSE 1 END LIMIT 1;",
      )
      .get(contaId, contaId) as { cached_profile_json?: string | null } | undefined;
    if (!row?.cached_profile_json) return null;
    const parsed = JSON.parse(row.cached_profile_json) as { username?: string | null };
    return parsed.username?.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}

async function fetchJsonSafe(
  fetchImpl: FetchLike,
  url: string,
  token: string,
): Promise<{ ok: boolean; status: number; ms: number; json: GraphJsonResponse; errorMsg: string | null }> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DM_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    } as RequestInit);
    const rawText = await res.text().catch(() => "");
    let json: GraphJsonResponse = {};
    if (rawText) {
      try {
        json = JSON.parse(rawText) as GraphJsonResponse;
      } catch {
        json = {};
      }
    }
    const ms = Date.now() - started;
    if (!res.ok) {
      const msg = json.error?.message || rawText.slice(0, 180) || `HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        ms,
        json,
        errorMsg: redactMetaSecrets(`HTTP ${res.status}: ${msg}`, token),
      };
    }
    return { ok: true, status: res.status, ms, json, errorMsg: null };
  } catch (err) {
    const ms = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, ms, json: {}, errorMsg: redactMetaSecrets(msg, token) };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchConversationMessagesLight(input: {
  fetchImpl: FetchLike;
  host: string;
  apiVersion: string;
  token: string;
  conv: GraphConversationStub;
  attempts: PollAttemptDiag[];
}): Promise<GraphHydratedConversation | null> {
  const convId = input.conv.id?.trim();
  if (!convId) return null;

  const msgUrl =
    `${input.host}/${input.apiVersion}/${encodeURIComponent(convId)}/messages` +
    `?fields=id,message,from,created_time&limit=5`;
  const msgRes = await fetchJsonSafe(input.fetchImpl, msgUrl, input.token);
  input.attempts.push({
    step: "conv_messages",
    status: msgRes.status,
    ms: msgRes.ms,
    count: Array.isArray(msgRes.json.data) ? msgRes.json.data.length : 0,
    err: msgRes.errorMsg,
  });
  if (msgRes.ok && Array.isArray(msgRes.json.data)) {
    const messages = msgRes.json.data as unknown as GraphConversationMsg[];
    return {
      id: convId,
      updated_time: input.conv.updated_time,
      participants: [],
      messages,
    };
  }

  const nodeUrl =
    `${input.host}/${input.apiVersion}/${encodeURIComponent(convId)}` +
    `?fields=participants,messages.limit(5){id,message,from,created_time}`;
  const nodeRes = await fetchJsonSafe(input.fetchImpl, nodeUrl, input.token);
  input.attempts.push({
    step: "conv_node",
    status: nodeRes.status,
    ms: nodeRes.ms,
    count: Array.isArray(nodeRes.json.messages?.data) ? nodeRes.json.messages.data.length : 0,
    err: nodeRes.errorMsg,
  });
  if (nodeRes.ok) {
    return {
      id: convId,
      updated_time: input.conv.updated_time,
      participants: Array.isArray(nodeRes.json.participants?.data) ? nodeRes.json.participants.data : [],
      messages: Array.isArray(nodeRes.json.messages?.data) ? nodeRes.json.messages.data : [],
    };
  }

  return null;
}

function maybeLogDmPollDiag(
  db: CriativoDatabase,
  engine: MetaCommentDmEngine,
  contaId: string,
  outcome: "failed" | "skipped",
  reason: string,
  attempts: PollAttemptDiag[],
): void {
  const recent = db.connection
    .prepare(
      `SELECT criado_em FROM meta_comment_action_logs
       WHERE conta_id = ? AND event_kind = 'dm_poll' AND outcome = ? AND reason = ?
       ORDER BY criado_em DESC LIMIT 1;`,
    )
    .get(contaId, outcome, reason) as { criado_em?: string } | undefined;
  if (recent?.criado_em && Date.now() - Date.parse(recent.criado_em) < 2 * 60_000) {
    return;
  }
  engine.logAction({
    conta_id: contaId,
    rule_id: null,
    session_id: null,
    comment_id: null,
    event_kind: "dm_poll",
    outcome,
    reason,
    details: { attempts: attempts.slice(0, 8) },
  });
}

/**
 * Polling complementar ultra-leve de conversas Instagram DM (Modo 1 — Polling Local Zero-Config):
 * 1) Tenta primeiro o fast lookup direto por `user_id` (`/{pageId}/conversations?platform=instagram&user_id={igUserId}`)
 *    que evita varrer o histórico inteiro da caixa de entrada na Meta Graph API.
 * 2) Caso o lookup direto não retorne conversa, lista apenas as 3 conversas mais recentes (`limit=3`)
 *    e busca as últimas 5 mensagens em `/{convId}/messages?fields=id,message,from,created_time&limit=5`.
 */
export async function pollPendingDmSessionsFromConversations(input: {
  db: CriativoDatabase;
  client: MetaCommentDmClient;
  engine: MetaCommentDmEngine;
  fetchImpl: FetchLike;
  creds: MetaCommentResolvedCredentials;
  activeConta: string;
  minSessionAgeMs?: number;
}): Promise<{ advanced: number; error: string | null }> {
  const { db, client, engine, fetchImpl, creds, activeConta, minSessionAgeMs = 0 } = input;
  if (!creds.accessToken || !creds.accountId) return { advanced: 0, error: null };

  const openRows = db.connection
    .prepare(
      `SELECT * FROM meta_dm_flow_sessions
       WHERE status IN ('awaiting_postback', 'waiting_input')
       ORDER BY criado_em DESC LIMIT 30;`,
    )
    .all() as Array<Record<string, unknown>>;

  const cutoffMs = minSessionAgeMs > 0 ? Date.now() - minSessionAgeMs : Number.POSITIVE_INFINITY;
  const eligibleRows =
    minSessionAgeMs > 0
      ? openRows.filter((r) => (Date.parse(String(r.criado_em ?? "")) || 0) <= cutoffMs)
      : openRows;
  if (eligibleRows.length === 0) return { advanced: 0, error: null };

  const allSessions = eligibleRows.map(mapSessionRow);
  const binding =
    creds.loginMode === "facebook"
      ? await client.resolveFacebookPageBinding(creds, { forceFetchPageToken: true })
      : { pageId: null, pageName: null, pageAccessToken: creds.accessToken };

  const host =
    creds.loginMode === "facebook" ? "https://graph.facebook.com" : "https://graph.instagram.com";
  const targetId =
    creds.loginMode === "facebook"
      ? binding.pageId || creds.pageId || creds.accountId
      : "me";
  const token =
    creds.loginMode === "facebook"
      ? binding.pageAccessToken || creds.accessToken
      : creds.accessToken;

  // Agrupa sessões abertas por seguidor
  const grouped = new Map<string, typeof allSessions>();
  for (const sess of allSessions) {
    const key = sess.ig_username?.trim().toLowerCase() || sess.ig_user_id;
    const arr = grouped.get(key) ?? [];
    arr.push(sess);
    grouped.set(key, arr);
  }

  const attempts: PollAttemptDiag[] = [];
  const hydratedById = new Map<string, GraphHydratedConversation>();
  let lastError: string | null = null;

  // Etapa 1: Fast lookup direto por user_id para cada seguidor com sessão aberta (máx 5 por ciclo)
  const uniqueGroups = Array.from(grouped.values()).slice(0, 5);
  for (const userSessions of uniqueGroups) {
    const sess = userSessions[0]!;
    if (!sess.ig_user_id || !/^\d+$/.test(sess.ig_user_id)) continue;
    const directUrl =
      `${host}/${creds.apiVersion}/${encodeURIComponent(targetId)}/conversations` +
      `?platform=instagram&user_id=${encodeURIComponent(sess.ig_user_id)}`;
    const directRes = await fetchJsonSafe(fetchImpl, directUrl, token);
    const foundStubs = Array.isArray(directRes.json.data)
      ? (directRes.json.data as unknown as GraphConversationStub[])
      : [];
    attempts.push({
      step: "lookup_user_id",
      status: directRes.status,
      ms: directRes.ms,
      count: foundStubs.length,
      err: directRes.errorMsg,
    });
    if (directRes.ok && foundStubs[0]?.id) {
      const hydrated = await fetchConversationMessagesLight({
        fetchImpl,
        host,
        apiVersion: creds.apiVersion,
        token,
        conv: foundStubs[0],
        attempts,
      });
      if (hydrated) hydratedById.set(hydrated.id, hydrated);
    } else if (directRes.errorMsg) {
      lastError = directRes.errorMsg;
    }
  }

  // Etapa 2: Fallback leve listando no máximo 3 conversas recentes se o lookup direto não encontrou nenhuma
  if (hydratedById.size === 0) {
    const listUrl =
      `${host}/${creds.apiVersion}/${encodeURIComponent(targetId)}/conversations` +
      `?platform=instagram&limit=3`;
    const listRes = await fetchJsonSafe(fetchImpl, listUrl, token);
    const stubs = Array.isArray(listRes.json.data)
      ? (listRes.json.data as unknown as GraphConversationStub[])
      : [];
    attempts.push({
      step: "list_recent_3",
      status: listRes.status,
      ms: listRes.ms,
      count: stubs.length,
      err: listRes.errorMsg,
    });
    if (listRes.ok) {
      for (const stub of stubs.slice(0, 3)) {
        if (!stub.id || hydratedById.has(stub.id)) continue;
        const hydrated = await fetchConversationMessagesLight({
          fetchImpl,
          host,
          apiVersion: creds.apiVersion,
          token,
          conv: stub,
          attempts,
        });
        if (hydrated) hydratedById.set(hydrated.id, hydrated);
      }
    } else if (listRes.errorMsg) {
      lastError = listRes.errorMsg;
    }
  }

  const hydratedConvs = Array.from(hydratedById.values());
  if (hydratedConvs.length === 0) {
    if (lastError) {
      maybeLogDmPollDiag(db, engine, activeConta, "failed", lastError, attempts);
      return { advanced: 0, error: lastError };
    }
    return { advanced: 0, error: null };
  }

  const ownUsername = readCachedOwnUsername(db, activeConta);
  const ownIds = new Set<string>(
    [creds.accountId, binding.pageId ?? "", creds.pageId ?? ""].filter(Boolean),
  );
  for (const conv of hydratedConvs) {
    for (const p of conv.participants) {
      if (ownUsername && p.id && p.username?.trim().toLowerCase() === ownUsername) {
        ownIds.add(p.id);
      }
    }
    for (const m of conv.messages) {
      if (ownUsername && m.from?.id && m.from.username?.trim().toLowerCase() === ownUsername) {
        ownIds.add(m.from.id);
      }
    }
  }

  const isOwnParticipant = (p?: GraphParticipant): boolean => {
    if (!p) return false;
    if (p.id && ownIds.has(p.id.trim())) return true;
    if (ownUsername && p.username && p.username.trim().toLowerCase() === ownUsername) return true;
    return false;
  };

  const nowMs = Date.now();
  let advanced = 0;

  for (const userSessions of grouped.values()) {
    const session = userSessions[0]!;
    const recentSessionTimes = userSessions
      .map((s) => Date.parse(s.criado_em) || 0)
      .filter((t) => t > 0 && nowMs - t <= 24 * 60 * 60 * 1000);
    const earliestWindowMs =
      recentSessionTimes.length > 0 ? Math.min(...recentSessionTimes) : Date.parse(session.criado_em) || 0;

    const processedMsgIds = new Set<string>(
      userSessions
        .flatMap((s) => [s.collected_data.__last_polled_dm_msg_id, s.collected_data.__last_handled_mid])
        .filter((id): id is string => Boolean(id)),
    );
    // Coleta também os `mid`s já tratados via webhook em sessões concluídas recentes do mesmo seguidor
    const recentUserRows = db.connection
      .prepare(
        `SELECT collected_data_json, atualizado_em, status FROM meta_dm_flow_sessions
         WHERE ig_user_id = ? ORDER BY atualizado_em DESC LIMIT 10;`,
      )
      .all(session.ig_user_id) as Array<{ collected_data_json?: string; atualizado_em?: string; status?: string }>;
    let latestCompletedMs = 0;
    for (const r of recentUserRows) {
      if (r.status === "completed" && r.atualizado_em) {
        const ts = Date.parse(r.atualizado_em) || 0;
        if (ts > latestCompletedMs) latestCompletedMs = ts;
      }
      try {
        const d = JSON.parse(r.collected_data_json || "{}") as Record<string, string>;
        if (d.__last_handled_mid) processedMsgIds.add(d.__last_handled_mid);
        if (d.__last_polled_dm_msg_id) processedMsgIds.add(d.__last_polled_dm_msg_id);
      } catch {
        // ignora JSON inválido
      }
    }
    const expectedUsername = session.ig_username?.trim().toLowerCase() || null;

    const conv = hydratedConvs.find((c) => {
      const matchPart = c.participants.some(
        (p) =>
          !isOwnParticipant(p) &&
          ((p.id && p.id === session.ig_user_id) ||
            (expectedUsername && p.username && p.username.trim().toLowerCase() === expectedUsername)),
      );
      if (matchPart) return true;
      return c.messages.some(
        (m) =>
          !isOwnParticipant(m.from) &&
          ((m.from?.id && m.from.id === session.ig_user_id) ||
            (expectedUsername && m.from?.username?.trim().toLowerCase() === expectedUsername)),
      );
    });
    if (!conv) continue;

    const msgs = [...conv.messages].sort((a, b) => {
      const ta = a.created_time ? Date.parse(a.created_time) : 0;
      const tb = b.created_time ? Date.parse(b.created_time) : 0;
      return ta - tb;
    });

    const followerMsgs = msgs.filter((m) => {
      if (!m.id || processedMsgIds.has(m.id)) return false;
      if (!m.from?.id || isOwnParticipant(m.from)) return false;
      const msgMs = m.created_time ? Date.parse(m.created_time) : 0;
      if (msgMs > 0 && earliestWindowMs > 0 && msgMs < earliestWindowMs - 60_000) return false;
      if (session.status === "waiting_input") {
        return Boolean(m.message && m.message.trim().length > 0);
      }
      return true;
    });

    const incoming = followerMsgs[followerMsgs.length - 1];
    if (!incoming || !incoming.id || !incoming.from?.id) continue;

    // Se a última mensagem do seguidor é mais antiga que uma sessão concluída recentemente, não reaproveita clique antigo
    const incomingMs = incoming.created_time ? Date.parse(incoming.created_time) : 0;
    if (latestCompletedMs > 0 && incomingMs > 0 && incomingMs <= latestCompletedMs + 5_000) {
      continue;
    }

    // Re-verifica no SQLite se a sessão ainda está pendente (evita corrida se o webhook acabou de concluí-la)
    const freshRow = db.connection
      .prepare("SELECT status FROM meta_dm_flow_sessions WHERE session_id = ? LIMIT 1;")
      .get(session.session_id) as { status?: string } | undefined;
    if (!freshRow || (freshRow.status !== "awaiting_postback" && freshRow.status !== "waiting_input")) {
      continue;
    }

    if (incoming.from.id !== session.ig_user_id) {
      db.connection
        .prepare("UPDATE meta_dm_flow_sessions SET ig_user_id = ? WHERE session_id = ?;")
        .run(incoming.from.id, session.session_id);
      session.ig_user_id = incoming.from.id;
    }

    session.collected_data.__last_polled_dm_msg_id = incoming.id;
    updateDmSessionSql(db, session);

    const out = await engine.handleIncomingDmInteraction({
      contaId: activeConta,
      senderIgId: session.ig_user_id,
      senderUsername: incoming.from.username ?? session.ig_username,
      messageId: incoming.id,
      text: incoming.message ?? null,
      postbackPayload:
        session.status === "awaiting_postback" ? session.waiting_for || "open_flow" : null,
      timestamp: incoming.created_time || new Date().toISOString(),
    });

    if (out.handled) {
      advanced += 1;
      const nowIso = new Date().toISOString();
      for (const older of userSessions.slice(1)) {
        if (older.rule_id === session.rule_id && older.status === "awaiting_postback") {
          older.status = "completed";
          older.current_node_id = null;
          older.waiting_for = null;
          older.collected_data.__last_polled_dm_msg_id = incoming.id;
          older.atualizado_em = nowIso;
          updateDmSessionSql(db, older);
        }
      }
    }
  }

  return { advanced, error: null };
}
