import { randomUUID } from "node:crypto";
import type { CommentDmActionLog, CommentDmRule, CommentDmSession } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { MetaCommentDmClient } from "./meta-comment-dm-client.ts";
import { checkAndTouchDefaultReplyCooldownSql, mapSessionRow } from "./meta-comment-dm-helpers.ts";
import { evaluateDmOrStoryTrigger, normalizeMetaAccountScope, shouldHideComment } from "./meta-comment-dm-matcher.ts";
import type { IncomingDmEvent } from "./meta-comment-dm-node-runners.ts";

const DM_24H_WINDOW_MS = 24 * 60 * 60 * 1000;
const POSTBACK_DEDUPE_WINDOW_MS = 60 * 1000;
const DM_MID_TTL_MS = 10 * 60 * 1000;

const dmContactLocks = new Map<string, Promise<unknown>>();
const recentDmMids = new Map<string, number>();

/**
 * Serializa eventos concorrentes para o mesmo contato (ex.: webhook `standby` + `messaging` + poller híbrido)
 * evitando que dois handlers leiam o mesmo estado `awaiting_postback` e enviem a DM duplicada.
 */
export async function runSerializedForDmContact<T>(contactKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = dmContactLocks.get(contactKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = prev.then(() => current);
  dmContactLocks.set(contactKey, queued);
  try {
    await prev;
    return await fn();
  } finally {
    release();
    if (dmContactLocks.get(contactKey) === queued) {
      dmContactLocks.delete(contactKey);
    }
  }
}

export function claimDmMessageIdOnce(contaId: string, messageId?: string | null): boolean {
  const clean = (messageId ?? "").trim();
  if (!clean) return true;
  const now = Date.now();
  if (recentDmMids.size > 1500) {
    for (const [k, ts] of recentDmMids) {
      if (now - ts > DM_MID_TTL_MS) recentDmMids.delete(k);
    }
  }
  const key = `${contaId}:${clean}`;
  const seenAt = recentDmMids.get(key);
  if (seenAt !== undefined && now - seenAt < DM_MID_TTL_MS) {
    return false;
  }
  recentDmMids.set(key, now);
  return true;
}

export function closeOlderAwaitingPostbackSessionsSql(
  db: CriativoDatabase,
  input: { ruleId: string; igUserId: string; keepSessionId: string; lastMid?: string | null },
): void {
  const nowIso = new Date().toISOString();
  const rows = db.connection
    .prepare(
      `SELECT session_id, collected_data_json FROM meta_dm_flow_sessions
       WHERE rule_id = ? AND ig_user_id = ? AND status = 'awaiting_postback' AND session_id != ?;`,
    )
    .all(input.ruleId, input.igUserId, input.keepSessionId) as Array<{
    session_id: string;
    collected_data_json: string;
  }>;
  for (const r of rows) {
    let data: Record<string, string> = {};
    try {
      data = JSON.parse(r.collected_data_json || "{}") as Record<string, string>;
    } catch {
      data = {};
    }
    if (input.lastMid) data.__last_handled_mid = input.lastMid;
    db.connection
      .prepare(
        `UPDATE meta_dm_flow_sessions
         SET status = 'completed', current_node_id = NULL, waiting_for = NULL,
             collected_data_json = ?, atualizado_em = ?
         WHERE session_id = ?;`,
      )
      .run(JSON.stringify(data), nowIso, r.session_id);
  }
}

export interface ResolveDmSessionResult {
  session: CommentDmSession | null;
  suppressedDuplicate?: boolean;
}

/**
 * Localiza a sessão aberta do seguidor para um evento de DM/Postback (incluindo `standby`),
 * corrigindo divergências de IGSID entre webhook de comentário e Direct e protegendo contra
 * re-entregas duplicadas da Meta (`standby` + `messaging`, retries de postback e mensagens espelho do botão).
 */
export async function resolveIncomingDmSessionOrPostbackHelper(input: {
  db: CriativoDatabase;
  client: MetaCommentDmClient;
  rules: CommentDmRule[];
  normalizedContaId: string;
  event: IncomingDmEvent;
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
}): Promise<ResolveDmSessionResult> {
  const { db, client, rules, normalizedContaId, event, logAction } = input;
  const payloadToken = (event.postbackPayload ?? event.quickReplyPayload ?? "").trim();
  const postbackTitle = (event.postbackTitle ?? "").trim().toLowerCase();
  const incomingMid = (event.messageId ?? "").trim();
  const nowMs = Date.now();

  // 1. Busca direta por IGSID em sessões abertas
  const byUserRow = (db.connection
    .prepare(
      `SELECT * FROM meta_dm_flow_sessions
       WHERE conta_id = ? AND ig_user_id = ?
         AND status IN ('awaiting_postback', 'waiting_input', 'waiting_delay', 'running', 'handed_off')
       ORDER BY atualizado_em DESC LIMIT 1;`,
    )
    .get(normalizedContaId, event.senderIgId) ??
    db.connection
      .prepare(
        `SELECT * FROM meta_dm_flow_sessions
         WHERE ig_user_id = ?
           AND status IN ('awaiting_postback', 'waiting_input', 'waiting_delay', 'running', 'handed_off')
         ORDER BY atualizado_em DESC LIMIT 1;`,
      )
      .get(event.senderIgId)) as Record<string, unknown> | undefined;

  let session: CommentDmSession | null = byUserRow ? mapSessionRow(byUserRow) : null;

  // 2. Fallback para postbacks quando o IGSID do Direct difere do ID do comentário
  if (!session && payloadToken) {
    let fallbackRow: Record<string, unknown> | undefined;
    if (payloadToken.startsWith("dm_open:")) {
      const targetSessionId = payloadToken.slice("dm_open:".length).trim();
      if (targetSessionId) {
        fallbackRow = db.connection
          .prepare("SELECT * FROM meta_dm_flow_sessions WHERE session_id = ? LIMIT 1;")
          .get(targetSessionId) as Record<string, unknown> | undefined;
      }
    }
    if (!fallbackRow && (payloadToken.startsWith("msgbtn:") || payloadToken.startsWith("branch:"))) {
      const waitingKey = payloadToken.split(":").slice(0, 2).join(":");
      const since24h = new Date(nowMs - DM_24H_WINDOW_MS).toISOString();
      fallbackRow = db.connection
        .prepare(
          `SELECT * FROM meta_dm_flow_sessions
           WHERE status = 'waiting_input'
             AND waiting_for = ?
             AND criado_em >= ?
           ORDER BY atualizado_em DESC LIMIT 1;`,
        )
        .get(waitingKey, since24h) as Record<string, unknown> | undefined;
    }
    if (!fallbackRow) {
      const since24h = new Date(nowMs - DM_24H_WINDOW_MS).toISOString();
      fallbackRow = db.connection
        .prepare(
          `SELECT * FROM meta_dm_flow_sessions
           WHERE status = 'awaiting_postback'
             AND waiting_for = ?
             AND criado_em >= ?
           ORDER BY atualizado_em DESC LIMIT 1;`,
        )
        .get(payloadToken, since24h) as Record<string, unknown> | undefined;
    }
    if (fallbackRow) {
      const candidate = mapSessionRow(fallbackRow);
      const updatedMs = Date.parse(candidate.atualizado_em) || 0;
      const sameMid = Boolean(incomingMid && candidate.collected_data.__last_handled_mid === incomingMid);
      if (
        sameMid ||
        (candidate.status === "completed" && updatedMs > 0 && nowMs - updatedMs < POSTBACK_DEDUPE_WINDOW_MS)
      ) {
        return { session: null, suppressedDuplicate: true };
      }
      session = candidate;
      session.ig_user_id = event.senderIgId;
      if (session.status === "completed" || session.status === "expired") {
        session.status = "awaiting_postback";
      }
    }
  }

  // 3. Re-clique em botão de abertura ("Me envie o link" / payload da regra ativa) com debounce anti-duplicação
  if (!session && (payloadToken || postbackTitle)) {
    const matchedRule = rules.find((r) => {
      if (!r.ativo || r.deleted_at) return false;
      const rulePayload = (r.opening_message.button_payload ?? "").trim();
      const ruleLabel = (r.opening_message.button_label ?? "").trim().toLowerCase();
      if (payloadToken && rulePayload && rulePayload === payloadToken) return true;
      if (postbackTitle && ruleLabel && ruleLabel === postbackTitle) return true;
      return false;
    });
    if (matchedRule) {
      const recentSameRule = db.connection
        .prepare(
          `SELECT atualizado_em, collected_data_json FROM meta_dm_flow_sessions
           WHERE rule_id = ? AND ig_user_id = ?
           ORDER BY atualizado_em DESC LIMIT 1;`,
        )
        .get(matchedRule.rule_id, event.senderIgId) as
        | { atualizado_em?: string; collected_data_json?: string }
        | undefined;
      if (recentSameRule?.atualizado_em) {
        const updatedMs = Date.parse(recentSameRule.atualizado_em) || 0;
        if (updatedMs > 0 && nowMs - updatedMs < POSTBACK_DEDUPE_WINDOW_MS) {
          return { session: null, suppressedDuplicate: true };
        }
      }
      const nowIso = new Date().toISOString();
      const sessionId = `dmsess-${randomUUID().slice(0, 12)}`;
      const firstNodeId =
        matchedRule.opening_message.next_node_id ?? matchedRule.flow_nodes[0]?.node_id ?? null;
      session = {
        session_id: sessionId,
        rule_id: matchedRule.rule_id,
        conta_id: normalizedContaId,
        comment_id: `postback:${randomUUID().slice(0, 8)}`,
        media_id: matchedRule.target_media_ids[0] ?? "postback",
        ig_user_id: event.senderIgId,
        ig_username: event.senderUsername ?? null,
        anchor_spent: true,
        window_24h_expires_at: new Date(nowMs + DM_24H_WINDOW_MS).toISOString(),
        current_node_id: firstNodeId,
        waiting_for: payloadToken || "postback_reopen",
        collected_data: {},
        next_run_at: null,
        status: "awaiting_postback",
        criado_em: nowIso,
        atualizado_em: nowIso,
      };
      db.connection
        .prepare(
          `INSERT INTO meta_dm_flow_sessions (
             session_id, rule_id, conta_id, comment_id, media_id, ig_user_id, ig_username,
             anchor_spent, window_24h_expires_at, current_node_id, waiting_for,
             collected_data_json, next_run_at, status, criado_em, atualizado_em
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, '{}', NULL, 'awaiting_postback', ?, ?);`,
        )
        .run(
          session.session_id,
          session.rule_id,
          session.conta_id,
          session.comment_id,
          session.media_id,
          session.ig_user_id,
          session.ig_username,
          session.window_24h_expires_at,
          session.current_node_id,
          session.waiting_for,
          nowIso,
          nowIso,
        );
    }
  }

  // 3.5. Ignora mensagem de texto espelho do rótulo do botão enviada pela Meta logo após o clique (ex.: "Me envie o link")
  if (!session && !payloadToken && event.text?.trim()) {
    const cleanTextLower = event.text.trim().toLowerCase();
    const recentCompleted = db.connection
      .prepare(
        `SELECT rule_id, atualizado_em FROM meta_dm_flow_sessions
         WHERE ig_user_id = ? AND status = 'completed'
         ORDER BY atualizado_em DESC LIMIT 1;`,
      )
      .get(event.senderIgId) as { rule_id?: string; atualizado_em?: string } | undefined;
    if (recentCompleted?.rule_id && recentCompleted.atualizado_em) {
      const elapsed = nowMs - (Date.parse(recentCompleted.atualizado_em) || 0);
      if (elapsed >= 0 && elapsed < POSTBACK_DEDUPE_WINDOW_MS) {
        const recentRule = rules.find((r) => r.rule_id === recentCompleted.rule_id);
        const buttonLabels = new Set<string>(
          [
            recentRule?.opening_message.button_label ?? "",
            ...(recentRule?.flow_nodes ?? []).flatMap((n) => (n.buttons ?? []).map((b) => b.label)),
          ]
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        );
        if (buttonLabels.has(cleanTextLower)) {
          return { session: null, suppressedDuplicate: true };
        }
      }
    }
  }

  // 4. Se o evento veio via Handover Protocol (`standby`), tenta tomar controle da conversa antes de responder
  if (event.fromStandby && session) {
    const taken = await client
      .takeThreadControl({ contaId: normalizedContaId, recipientIgUserId: event.senderIgId })
      .catch((err) => ({ ok: false as const, erro: err instanceof Error ? err.message : String(err) }));
    logAction({
      conta_id: normalizedContaId,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "handover",
      outcome: taken.ok ? "sent" : "skipped",
      reason: taken.ok ? "standby_take_thread_control_ok" : (taken.erro ?? "standby_take_thread_control_failed"),
      details: { senderIgId: event.senderIgId, hasSession: true },
    });
    session.collected_data.__from_standby = "1";
  }

  if (session && incomingMid) {
    if (session.collected_data.__last_handled_mid === incomingMid) {
      return { session: null, suppressedDuplicate: true };
    }
    session.collected_data.__last_handled_mid = incomingMid;
  }

  return { session };
}

export async function maybeHideCommentFailOpenHelper(input: {
  client: MetaCommentDmClient;
  rule: CommentDmRule;
  contaId: string;
  commentId: string;
  commentText: string;
  replied: boolean;
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
}): Promise<void> {
  const { client, rule, contaId, commentId, commentText, replied, logAction } = input;
  const decision = shouldHideComment(commentText, rule.hide_rules, replied);
  if (!decision.shouldHide) return;

  try {
    const res = await client.hideComment({ contaId, commentId, hide: true });
    logAction({
      conta_id: contaId,
      rule_id: rule.rule_id,
      session_id: null,
      comment_id: commentId,
      event_kind: "comment_hide",
      outcome: res.ok ? "hidden" : "failed",
      reason: res.ok ? decision.reason : (res.erro ?? "hide_failed"),
      details: { ruleReason: decision.reason, httpStatus: res.httpStatus },
    });
  } catch (err) {
    logAction({
      conta_id: contaId,
      rule_id: rule.rule_id,
      session_id: null,
      comment_id: commentId,
      event_kind: "comment_hide",
      outcome: "failed",
      reason: err instanceof Error ? err.message : "hide_exception",
      details: { ruleReason: decision.reason },
    });
  }
}

export async function maybeHideSpamCommentAcrossRulesHelper(input: {
  client: MetaCommentDmClient;
  rules: CommentDmRule[];
  contaId: string;
  mediaId: string;
  commentId: string;
  commentText: string;
  activeDefaultAccountId?: string | null;
  activeDefaultContaId?: string | null;
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
}): Promise<boolean> {
  const evConta = normalizeMetaAccountScope(input.contaId);
  const defAcc = input.activeDefaultAccountId?.trim() || null;
  const defConta = input.activeDefaultContaId ? normalizeMetaAccountScope(input.activeDefaultContaId) : "principal";

  for (const rule of input.rules) {
    if (!rule.ativo || rule.deleted_at) continue;
    if ((rule.trigger_type ?? "comment") !== "comment") continue;
    if (!rule.hide_rules?.enabled) continue;
    const ruleConta = rule.conta_id ? normalizeMetaAccountScope(rule.conta_id) : null;
    if (ruleConta && ruleConta !== evConta) {
      const sameDefault =
        (ruleConta === defConta && Boolean(defAcc) && evConta === defAcc) ||
        (evConta === defConta && Boolean(defAcc) && ruleConta === defAcc);
      if (!sameDefault) continue;
    }
    if (rule.post_scope === "specific_posts" && !rule.target_media_ids.includes(input.mediaId)) {
      continue;
    }
    const decision = shouldHideComment(input.commentText, rule.hide_rules, false);
    if (!decision.shouldHide) continue;
    await maybeHideCommentFailOpenHelper({
      client: input.client,
      rule,
      contaId: input.contaId,
      commentId: input.commentId,
      commentText: input.commentText,
      replied: false,
      logAction: input.logAction,
    });
    return true;
  }
  return false;
}

export async function dispatchDmOrStoryEntryHelper(input: {
  db: CriativoDatabase;
  client: MetaCommentDmClient;
  rules: CommentDmRule[];
  normalizedContaId: string;
  senderIgId: string;
  senderUsername?: string | null;
  text?: string | null;
  isStoryReply?: boolean;
  isStoryMention?: boolean;
  storyId?: string | null;
  sendSafe24hText: (session: CommentDmSession, text: string) => Promise<void>;
  runFlowFromCurrentNode: (
    session: CommentDmSession,
    rule: CommentDmRule,
  ) => Promise<{ handled: boolean; outcome: string; sessionId: string }>;
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
}): Promise<{ handled: boolean; outcome: string; sessionId?: string | null }> {
  const {
    db,
    client,
    rules,
    normalizedContaId,
    senderIgId,
    senderUsername,
    text,
    isStoryReply,
    isStoryMention,
    storyId,
    sendSafe24hText,
    runFlowFromCurrentNode,
    logAction,
  } = input;

  const creds = client.getCredentials(normalizedContaId);
  const evalRes = evaluateDmOrStoryTrigger(
    { contaId: normalizedContaId, text, isStoryReply, isStoryMention },
    rules,
    { activeDefaultAccountId: creds.accountId, activeDefaultContaId: creds.contaId },
  );
  if (!evalRes.matched || !evalRes.rule) {
    return { handled: false, outcome: "no_active_session" };
  }

  const rule = evalRes.rule;
  if (rule.trigger_type === "default_reply") {
    const cd = checkAndTouchDefaultReplyCooldownSql(
      db,
      normalizedContaId,
      senderIgId,
      rule.cooldown_sec ?? 3600,
    );
    if (!cd.allowed) {
      logAction({
        conta_id: normalizedContaId,
        rule_id: rule.rule_id,
        session_id: null,
        comment_id: null,
        event_kind: "default_reply",
        outcome: "skipped",
        reason: "default_reply_cooldown",
        details: { remainingSec: cd.remainingSec, senderIgId },
      });
      return { handled: false, outcome: "default_reply_cooldown" };
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const sessionId = `dmsess-${randomUUID().slice(0, 12)}`;
  const firstNodeId = rule.opening_message.next_node_id ?? rule.flow_nodes[0]?.node_id ?? null;

  const session: CommentDmSession = {
    session_id: sessionId,
    rule_id: rule.rule_id,
    conta_id: normalizedContaId,
    comment_id: `dm:${storyId ?? randomUUID().slice(0, 8)}`,
    media_id: storyId ?? rule.trigger_type ?? "dm",
    ig_user_id: senderIgId,
    ig_username: senderUsername ?? null,
    anchor_spent: true,
    window_24h_expires_at: new Date(nowMs + DM_24H_WINDOW_MS).toISOString(),
    current_node_id: firstNodeId,
    waiting_for: null,
    collected_data: {},
    next_run_at: null,
    status: "running",
    criado_em: nowIso,
    atualizado_em: nowIso,
  };

  db.connection
    .prepare(
      `INSERT INTO meta_dm_flow_sessions (
         session_id, rule_id, conta_id, comment_id, media_id, ig_user_id, ig_username,
         anchor_spent, window_24h_expires_at, current_node_id, waiting_for,
         collected_data_json, next_run_at, status, criado_em, atualizado_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, '{}', NULL, 'running', ?, ?);`,
    )
    .run(
      session.session_id,
      session.rule_id,
      session.conta_id,
      session.comment_id,
      session.media_id,
      session.ig_user_id,
      session.ig_username,
      session.window_24h_expires_at,
      session.current_node_id,
      nowIso,
      nowIso,
    );

  if (rule.opening_message.text?.trim() && !rule.opening_message.quick_reply_mode) {
    await sendSafe24hText(session, rule.opening_message.text.trim());
  }

  logAction({
    conta_id: normalizedContaId,
    rule_id: rule.rule_id,
    session_id: sessionId,
    comment_id: null,
    event_kind: rule.trigger_type ?? "dm_keyword",
    outcome: "sent",
    reason: null,
    details: { storyId: storyId ?? null },
  });

  return await runFlowFromCurrentNode(session, rule);
}
