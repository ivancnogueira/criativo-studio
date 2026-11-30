import { randomUUID } from "node:crypto";
import type {
  CommentDmActionLog,
  CommentDmButton,
  CommentDmFlowNode,
  CommentDmRule,
  CommentDmSession,
  DryRunSimulationInput,
  DryRunSimulationResult,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import type { MetaCommentDmClient } from "./meta-comment-dm-client.ts";
import {
  consumeRateQuotaSql,
  currentHourBucketUtc,
  insertPendingApprovalSql,
  isValidEmailInput,
  isValidWhatsappInput,
  logCommentDmActionSql,
  mapRuleRow,
  mapSessionRow,
  pickRandomMessage,
  simulateCommentDmFlow,
  updateDmSessionSql,
} from "./meta-comment-dm-helpers.ts";
import {
  evaluateCommentTrigger,
  normalizeMetaAccountScope,
  type IncomingCommentEvent,
} from "./meta-comment-dm-matcher.ts";
import {
  claimDmMessageIdOnce,
  closeOlderAwaitingPostbackSessionsSql,
  dispatchDmOrStoryEntryHelper,
  maybeHideCommentFailOpenHelper,
  maybeHideSpamCommentAcrossRulesHelper,
  resolveIncomingDmSessionOrPostbackHelper,
  runSerializedForDmContact,
} from "./meta-comment-dm-triggers.ts";
import {
  executeDeliverableCardStep,
  executeDueFollowupNode,
  executeFollowGateNode,
  handleCollectInputStep,
  handleFollowGatePostback,
  sanitizeOutboundButtons,
  type CrmAndHandoffHooks,
  type DeliverableResolveHooks,
  type IncomingDmEvent,
} from "./meta-comment-dm-node-runners.ts";

export { currentHourBucketUtc, isValidEmailInput, isValidWhatsappInput, mapRuleRow, mapSessionRow };
export type { CrmAndHandoffHooks, DeliverableResolveHooks, IncomingDmEvent };

export const HOURLY_DM_RATE_LIMIT = 200;
const COMMENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DM_24H_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Motor determinístico, idempotente e auditável de Automação Comentário -> Direct (Fase 47). */
export class MetaCommentDmEngine {
  private readonly db: CriativoDatabase;
  private readonly client: MetaCommentDmClient;
  private readonly wsHub?: WebSocketHub;
  private deliverableHooks?: DeliverableResolveHooks;
  private crmHooks?: CrmAndHandoffHooks;

  constructor(deps: {
    db: CriativoDatabase;
    client: MetaCommentDmClient;
    wsHub?: WebSocketHub;
    deliverableHooks?: DeliverableResolveHooks;
    crmHooks?: CrmAndHandoffHooks;
  }) {
    this.db = deps.db;
    this.client = deps.client;
    this.wsHub = deps.wsHub;
    this.deliverableHooks = deps.deliverableHooks;
    this.crmHooks = deps.crmHooks;
  }

  public attachDeliverableHooks(hooks: DeliverableResolveHooks): void {
    this.deliverableHooks = hooks;
  }

  public attachCrmHooks(hooks: CrmAndHandoffHooks): void {
    this.crmHooks = hooks;
  }

  public consumeRateQuota(contaId: string): { allowed: boolean; used: number; limit: number } {
    return consumeRateQuotaSql(this.db, contaId, HOURLY_DM_RATE_LIMIT);
  }

  public getHourlyUsage(contaId: string): number {
    const row = this.db.connection
      .prepare("SELECT request_count FROM meta_comment_rate_buckets WHERE conta_id = ? AND hour_bucket_utc = ? LIMIT 1;")
      .get(contaId, currentHourBucketUtc()) as { request_count: number } | undefined;
    return Number(row?.request_count ?? 0);
  }

  public logAction(input: Omit<CommentDmActionLog, "log_id" | "criado_em">): void {
    logCommentDmActionSql(this.db, input);
  }

  public listActiveRules(): CommentDmRule[] {
    const rows = this.db.connection
      .prepare("SELECT * FROM meta_comment_rules WHERE ativo = 1 AND deleted_at IS NULL ORDER BY atualizado_em DESC;")
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapRuleRow);
  }

  public async handleIncomingComment(event: IncomingCommentEvent): Promise<{
    handled: boolean;
    outcome: string;
    sessionId?: string | null;
    reason?: string | null;
  }> {
    const normalizedEvent: IncomingCommentEvent = {
      ...event,
      contaId: normalizeMetaAccountScope(event.contaId),
    };
    const defaultCreds = this.client.getCredentials(normalizedEvent.contaId);
    const commentMs = Date.parse(normalizedEvent.timestamp);
    if (Number.isFinite(commentMs) && Date.now() - commentMs > COMMENT_WINDOW_MS) {
      this.logAction({
        conta_id: normalizedEvent.contaId,
        rule_id: null,
        session_id: null,
        comment_id: normalizedEvent.commentId,
        event_kind: "comment",
        outcome: "skipped",
        reason: "comment_older_than_7d",
        details: { timestamp: normalizedEvent.timestamp },
      });
      return { handled: false, outcome: "skipped", reason: "comment_older_than_7d" };
    }

    const receiptRes = this.db.connection
      .prepare(
        `INSERT OR IGNORE INTO meta_comment_receipts (
           receipt_id, conta_id, comment_id, media_id, sender_ig_id, rule_id, source_mode, status, created_at
         ) VALUES (?, ?, ?, ?, ?, NULL, ?, 'received', ?);`
      )
      .run(
        `rcpt-${randomUUID().slice(0, 12)}`,
        normalizedEvent.contaId,
        normalizedEvent.commentId,
        normalizedEvent.mediaId,
        normalizedEvent.senderIgId,
        normalizedEvent.sourceMode,
        new Date().toISOString()
      );
    if (Number(receiptRes.changes ?? 0) === 0) {
      const existing = this.db.connection
        .prepare("SELECT status FROM meta_comment_receipts WHERE conta_id = ? AND comment_id = ? LIMIT 1;")
        .get(normalizedEvent.contaId, normalizedEvent.commentId) as { status?: string } | undefined;
      if (existing?.status === "failed") {
        this.updateReceiptStatus(normalizedEvent.contaId, normalizedEvent.commentId, "received", null);
      } else {
        return { handled: false, outcome: "skipped", reason: "duplicate_comment_id" };
      }
    }

    const activeRules = this.listActiveRules();
    const evaluation = evaluateCommentTrigger(normalizedEvent, activeRules, {
      activeDefaultAccountId: defaultCreds.accountId,
      activeDefaultContaId: defaultCreds.contaId,
    });
    if (!evaluation.matched || !evaluation.rule) {
      await maybeHideSpamCommentAcrossRulesHelper({
        client: this.client, rules: activeRules, contaId: normalizedEvent.contaId,
        mediaId: normalizedEvent.mediaId, commentId: normalizedEvent.commentId, commentText: normalizedEvent.text,
        activeDefaultAccountId: defaultCreds.accountId, activeDefaultContaId: defaultCreds.contaId,
        logAction: (e) => this.logAction(e),
      });
      this.updateReceiptStatus(normalizedEvent.contaId, normalizedEvent.commentId, "skipped", null);
      this.logAction({
        conta_id: normalizedEvent.contaId,
        rule_id: null,
        session_id: null,
        comment_id: normalizedEvent.commentId,
        event_kind: "comment",
        outcome: "skipped",
        reason: evaluation.skipReason,
        details: { text: normalizedEvent.text.slice(0, 120), isCommentReply: evaluation.isCommentReply },
      });
      return { handled: false, outcome: "skipped", reason: evaluation.skipReason };
    }

    const rule = evaluation.rule;
    if (rule.reply_once_per_user_per_post) {
      const prior = this.db.connection
        .prepare(
          `SELECT receipt_id FROM meta_comment_receipts
           WHERE conta_id = ? AND media_id = ? AND sender_ig_id = ?
             AND comment_id <> ? AND status IN ('sent', 'pending_approval') LIMIT 1;`
        )
        .get(normalizedEvent.contaId, normalizedEvent.mediaId, normalizedEvent.senderIgId, normalizedEvent.commentId);
      if (prior) {
        this.updateReceiptStatus(normalizedEvent.contaId, normalizedEvent.commentId, "skipped", rule.rule_id);
        this.logAction({
          conta_id: normalizedEvent.contaId,
          rule_id: rule.rule_id,
          session_id: null,
          comment_id: normalizedEvent.commentId,
          event_kind: "comment",
          outcome: "skipped",
          reason: "already_replied_user_in_post",
          details: { mediaId: normalizedEvent.mediaId, senderIgId: normalizedEvent.senderIgId },
        });
        return { handled: false, outcome: "skipped", reason: "already_replied_user_in_post" };
      }
    }

    if (rule.require_human_approval) {
      await this.maybeHideCommentFailOpen(rule, normalizedEvent.contaId, normalizedEvent.commentId, normalizedEvent.text, false);
      const publicReply = evaluation.livePrivateReplyOnly ? null : pickRandomMessage(rule.public_replies, "") || null;
      const approvalId = insertPendingApprovalSql(this.db, {
        ruleId: rule.rule_id,
        contaId: normalizedEvent.contaId,
        commentId: normalizedEvent.commentId,
        mediaId: normalizedEvent.mediaId,
        senderIgId: normalizedEvent.senderIgId,
        senderUsername: normalizedEvent.senderUsername ?? null,
        commentText: normalizedEvent.text,
        publicReply,
        openingText: rule.opening_message.text,
      });
      this.updateReceiptStatus(normalizedEvent.contaId, normalizedEvent.commentId, "pending_approval", rule.rule_id);
      this.logAction({
        conta_id: normalizedEvent.contaId,
        rule_id: rule.rule_id,
        session_id: null,
        comment_id: normalizedEvent.commentId,
        event_kind: "comment",
        outcome: "pending_approval",
        reason: "human_approval_required",
        details: { approvalId },
      });
      this.wsHub?.broadcast("comment_dm:updated", { tipo: "approval_pending", approval_id: approvalId, rule_id: rule.rule_id });
      return { handled: true, outcome: "pending_approval" };
    }

    return await this.dispatchOpeningStage({
      rule,
      contaId: normalizedEvent.contaId,
      commentId: normalizedEvent.commentId,
      mediaId: normalizedEvent.mediaId,
      senderIgId: normalizedEvent.senderIgId,
      senderUsername: normalizedEvent.senderUsername ?? null,
      commentText: normalizedEvent.text,
      livePrivateReplyOnly: evaluation.livePrivateReplyOnly,
    });
  }

  public async dispatchOpeningStage(input: {
    rule: CommentDmRule;
    contaId: string;
    commentId: string;
    mediaId: string;
    senderIgId: string;
    senderUsername: string | null;
    commentText: string;
    livePrivateReplyOnly: boolean;
  }): Promise<{ handled: boolean; outcome: string; sessionId?: string | null; reason?: string | null }> {
    const quota = this.consumeRateQuota(input.contaId);
    if (!quota.allowed) {
      this.logAction({
        conta_id: input.contaId,
        rule_id: input.rule.rule_id,
        session_id: null,
        comment_id: input.commentId,
        event_kind: "private_reply",
        outcome: "deferred_rate_limit",
        reason: "hourly_limit_200_reached",
        details: quota,
      });
      return { handled: false, outcome: "deferred_rate_limit", reason: "hourly_limit_200_reached" };
    }

    const sessionId = `dmsess-${randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const btnPayload = input.rule.opening_message.button_payload?.trim() || `dm_open:${sessionId}`;

    const dmRes = await this.client.sendPrivateReply({
      contaId: input.contaId,
      commentId: input.commentId,
      payload: {
        text: input.rule.opening_message.text,
        ...(input.rule.opening_message.quick_reply_mode
          ? { quickReplies: [{ title: input.rule.opening_message.button_label, payload: btnPayload }] }
          : {
              buttons: [{ id: "open", label: input.rule.opening_message.button_label, kind: "postback", payload: btnPayload }],
            }),
        metadataTag: `criativo_dm:${sessionId}:opening`,
      },
    });

    if (!dmRes.ok) {
      this.updateReceiptStatus(input.contaId, input.commentId, "failed", input.rule.rule_id);
      this.logAction({
        conta_id: input.contaId,
        rule_id: input.rule.rule_id,
        session_id: null,
        comment_id: input.commentId,
        event_kind: "private_reply",
        outcome: "failed",
        reason: dmRes.erro ?? "meta_send_failed",
        details: { endpoint: dmRes.endpointUsed, httpStatus: dmRes.httpStatus },
      });
      return { handled: false, outcome: "failed", reason: dmRes.erro ?? "meta_send_failed" };
    }

    const firstNodeId = input.rule.opening_message.next_node_id ?? input.rule.flow_nodes[0]?.node_id ?? null;
    const resolvedRecipientIgId = dmRes.recipientId?.trim() || input.senderIgId;
    this.db.connection
      .prepare(
        `INSERT INTO meta_dm_flow_sessions (
           session_id, rule_id, conta_id, comment_id, media_id, ig_user_id, ig_username,
           anchor_spent, window_24h_expires_at, current_node_id, waiting_for,
           collected_data_json, next_run_at, status, criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, '{}', NULL, 'awaiting_postback', ?, ?);`
      )
      .run(sessionId, input.rule.rule_id, input.contaId, input.commentId, input.mediaId, resolvedRecipientIgId, input.senderUsername, firstNodeId, btnPayload, nowIso, nowIso);

    if (!input.livePrivateReplyOnly) {
      const publicReply = pickRandomMessage(input.rule.public_replies, "");
      if (publicReply) {
        await this.client.sendPublicCommentReply({ contaId: input.contaId, commentId: input.commentId, messageText: publicReply });
      }
      await this.maybeHideCommentFailOpen(input.rule, input.contaId, input.commentId, input.commentText, true);
    }

    if (input.rule.crm_tags.length > 0 && this.crmHooks?.syncLead) {
      await Promise.resolve(
        this.crmHooks.syncLead({
          contaId: input.contaId,
          igUserId: input.senderIgId,
          igUsername: input.senderUsername,
          tags: input.rule.crm_tags,
          ruleName: input.rule.nome,
          commentText: input.commentText,
        })
      );
    }

    this.updateReceiptStatus(input.contaId, input.commentId, "sent", input.rule.rule_id);
    this.logAction({
      conta_id: input.contaId,
      rule_id: input.rule.rule_id,
      session_id: sessionId,
      comment_id: input.commentId,
      event_kind: "private_reply",
      outcome: "sent",
      reason: null,
      details: { endpoint: dmRes.endpointUsed, messageId: dmRes.messageId },
    });
    this.wsHub?.broadcast("comment_dm:updated", { tipo: "session_started", session_id: sessionId });
    return { handled: true, outcome: "sent", sessionId };
  }

  public async handleIncomingDmInteraction(event: IncomingDmEvent): Promise<{ handled: boolean; outcome: string; sessionId?: string | null }> {
    if (event.isEcho || (event.metadata && event.metadata.startsWith("criativo_dm:"))) {
      return { handled: false, outcome: "ignored_echo" };
    }
    const normalizedContaId = normalizeMetaAccountScope(event.contaId);
    return await runSerializedForDmContact(`${normalizedContaId}:${event.senderIgId}`, async () => {
      if (!claimDmMessageIdOnce(normalizedContaId, event.messageId)) {
        return { handled: false, outcome: "duplicate_dm_mid" };
      }
      const resolved = await resolveIncomingDmSessionOrPostbackHelper({
        db: this.db,
        client: this.client,
        rules: this.listActiveRules(),
        normalizedContaId,
        event,
        logAction: (entry) => this.logAction(entry),
      });
      if (resolved.suppressedDuplicate) {
        return { handled: false, outcome: "duplicate_postback_suppressed" };
      }
      const session = resolved.session;
      if (!session) {
        return await this.tryDispatchDmOrStoryEntry(event, normalizedContaId);
      }
      return await this.processResolvedDmSession(session, event);
    });
  }

  private async processResolvedDmSession(
    session: CommentDmSession,
    event: IncomingDmEvent,
  ): Promise<{ handled: boolean; outcome: string; sessionId?: string | null }> {

    const rule = this.getRuleById(session.rule_id);
    if (!rule) return { handled: false, outcome: "rule_not_found", sessionId: session.session_id };

    session.window_24h_expires_at = new Date(Date.now() + DM_24H_WINDOW_MS).toISOString();
    if (session.status === "waiting_delay" && session.waiting_for?.startsWith("followup:")) {
      session.collected_data.__replied_during_followup = "1";
    }
    this.updateSession(session);

    const payloadToken = (event.postbackPayload ?? event.quickReplyPayload ?? "").trim();

    if (session.status === "handed_off" && session.waiting_for?.startsWith("agent:") && this.crmHooks?.handoffToAgent) {
      const res = await this.crmHooks.handoffToAgent({
        agentId: session.waiting_for.slice("agent:".length),
        session,
        rule,
        incomingText: event.text ?? payloadToken,
      });
      return { handled: res.ok, outcome: res.ok ? "handoff_replied" : (res.erro ?? "handoff_failed"), sessionId: session.session_id };
    }

    // 1. Follow-Gate postback ("Já estou seguindo")
    if (payloadToken.startsWith("follow_check:") || session.waiting_for?.startsWith("follow_check:")) {
      const nodeId = payloadToken.startsWith("follow_check:")
        ? payloadToken.slice("follow_check:".length)
        : (session.waiting_for ?? "").slice("follow_check:".length);
      const followNode = rule.flow_nodes.find((n) => n.node_id === nodeId);
      if (followNode) {
        const decision = await handleFollowGatePostback({
          client: this.client,
          session,
          rule,
          node: followNode,
          sendSafe24hText: (s, t, b) => this.sendSafe24hText(s, t, b),
          updateSession: (s) => this.updateSession(s),
          logAction: (entry) => this.logAction(entry),
        });
        if (decision === "retry") {
          return { handled: true, outcome: "follow_gate_retry", sessionId: session.session_id };
        }
        session.current_node_id = this.resolveNextNodeId(rule.flow_nodes, followNode);
        session.waiting_for = null;
        session.status = "running";
        this.updateSession(session);
        return await this.runFlowFromCurrentNode(session, rule);
      }
    }

    // 2. Botões de ramificação (branch_buttons / msgbtn) ou postback de abertura
    if (
      session.status === "awaiting_postback" ||
      payloadToken.startsWith("branch:") ||
      payloadToken.startsWith("msgbtn:")
    ) {
      if (payloadToken.startsWith("branch:") || payloadToken.startsWith("msgbtn:")) {
        const [, nodeId, btnId] = payloadToken.split(":");
        const branchNode = rule.flow_nodes.find((n) => n.node_id === nodeId);
        const picked = branchNode?.buttons?.find((b) => b.id === btnId);
        if (picked && this.deliverableHooks?.recordPostbackClick) {
          this.deliverableHooks.recordPostbackClick({
            contaId: session.conta_id,
            ruleId: rule.rule_id,
            sessionId: session.session_id,
            buttonLabel: picked.label,
          });
        }
        session.current_node_id = picked?.target_node_id ?? branchNode?.next_node_id ?? null;
      }
      session.waiting_for = null;
      session.status = "running";
      this.updateSession(session);
      closeOlderAwaitingPostbackSessionsSql(this.db, {
        ruleId: rule.rule_id,
        igUserId: session.ig_user_id,
        keepSessionId: session.session_id,
        lastMid: event.messageId,
      });
      return await this.runFlowFromCurrentNode(session, rule);
    }

    // 3. Coleta de dados CRM (collect_input)
    if (session.status === "waiting_input") {
      const currentNode = rule.flow_nodes.find((n) => n.node_id === session.current_node_id);
      if (currentNode?.type !== "collect_input") {
        return { handled: true, outcome: "awaiting_button_click", sessionId: session.session_id };
      }
      const collected = await handleCollectInputStep({
        session,
        rule,
        currentNode,
        userAnswer: (event.text ?? "").trim(),
        senderUsername: event.senderUsername,
        sendSafe24hText: (s, t, b) => this.sendSafe24hText(s, t, b),
        syncLead: this.crmHooks?.syncLead,
      });
      if (!collected.ok) {
        return { handled: true, outcome: "input_retry_requested", sessionId: session.session_id };
      }
      session.current_node_id = currentNode?.next_node_id ?? this.findSequentialNextId(rule.flow_nodes, currentNode?.node_id);
      session.waiting_for = null;
      session.status = "running";
      this.updateSession(session);
      return await this.runFlowFromCurrentNode(session, rule);
    }

    return { handled: true, outcome: "window_24h_refreshed", sessionId: session.session_id };
  }

  public async runFlowFromCurrentNode(session: CommentDmSession, rule: CommentDmRule): Promise<{ handled: boolean; outcome: string; sessionId: string }> {
    // Retomada de follow-up agendado (verifica janela 24h + cancelamento por clique/resposta)
    if (session.waiting_for?.startsWith("followup:") && session.current_node_id) {
      const followupNode = rule.flow_nodes.find((n) => n.node_id === session.current_node_id);
      session.waiting_for = null;
      if (followupNode && followupNode.type === "delay_followup") {
        const res = await executeDueFollowupNode({
          db: this.db,
          session,
          node: followupNode,
          hooks: this.deliverableHooks,
          sendSafe24hText: (s, t, b) => this.sendSafe24hText(s, t, b),
          logAction: (entry) => this.logAction(entry),
        });
        if (res.outcome === "expired") {
          session.status = "expired";
          this.updateSession(session);
          return { handled: false, outcome: "followup_skipped_window_closed", sessionId: session.session_id };
        }
        session.current_node_id = this.resolveNextNodeId(rule.flow_nodes, followupNode);
        this.updateSession(session);
      }
    }

    if (!session.window_24h_expires_at || Date.parse(session.window_24h_expires_at) <= Date.now()) {
      session.status = "expired";
      this.updateSession(session);
      return { handled: false, outcome: "window_24h_closed", sessionId: session.session_id };
    }

    let guard = 0;
    while (session.current_node_id && guard < 30) {
      guard += 1;
      const node = rule.flow_nodes.find((n) => n.node_id === session.current_node_id);
      if (!node) break;

      if (node.type === "delay") {
        const delayMs = Math.max(1, Math.min(3600, Number(node.delay_seconds ?? 5))) * 1000;
        session.next_run_at = new Date(Date.now() + delayMs).toISOString();
        session.status = "waiting_delay";
        session.current_node_id = this.resolveNextNodeId(rule.flow_nodes, node);
        this.updateSession(session);
        return { handled: true, outcome: "scheduled_delay", sessionId: session.session_id };
      }
      if (node.type === "delay_followup") {
        const delayMinutes = Math.max(1, Math.min(23 * 60, Number(node.followup_delay_minutes ?? 60)));
        session.next_run_at = new Date(Date.now() + delayMinutes * 60_000).toISOString();
        session.status = "waiting_delay";
        session.waiting_for = `followup:${node.node_id}`;
        this.updateSession(session);
        return { handled: true, outcome: "scheduled_followup", sessionId: session.session_id };
      }
      if (node.type === "follow_gate") {
        const decision = await executeFollowGateNode({
          client: this.client,
          session,
          node,
          sendSafe24hText: (s, t, b) => this.sendSafe24hText(s, t, b),
          updateSession: (s) => this.updateSession(s),
          logAction: (entry) => this.logAction(entry),
        });
        if (decision === "wait") {
          return { handled: true, outcome: "waiting_follow_gate", sessionId: session.session_id };
        }
        session.current_node_id = this.resolveNextNodeId(rule.flow_nodes, node);
        continue;
      }
      if (node.type === "collect_input") {
        await this.sendSafe24hText(session, node.prompt_text?.trim() || "Por favor, informe seus dados:");
        session.status = "waiting_input";
        session.waiting_for = node.input_kind ?? "text";
        this.updateSession(session);
        return { handled: true, outcome: "waiting_input", sessionId: session.session_id };
      }
      if (node.type === "branch_buttons") {
        const { safeButtons } = sanitizeOutboundButtons({
          buttons: node.buttons,
          nodeId: node.node_id,
          payloadPrefix: "branch",
          session,
          hooks: this.deliverableHooks,
        });
        await this.sendSafe24hText(session, node.branch_prompt?.trim() || "Escolha uma opção:", safeButtons);
        session.status = "waiting_input";
        session.waiting_for = `branch:${node.node_id}`;
        this.updateSession(session);
        return { handled: true, outcome: "waiting_branch", sessionId: session.session_id };
      }
      if (node.type === "send_message") {
        const msg = pickRandomMessage(node.messages ?? [], "");
        const { safeButtons, blockedUrls } = sanitizeOutboundButtons({
          buttons: node.buttons,
          nodeId: node.node_id,
          payloadPrefix: "msgbtn",
          session,
          hooks: this.deliverableHooks,
        });
        if (blockedUrls.length > 0) {
          this.logAction({
            conta_id: session.conta_id,
            rule_id: rule.rule_id,
            session_id: session.session_id,
            comment_id: session.comment_id,
            event_kind: "send_message_button",
            outcome: "blocked",
            reason: "unsafe_or_ip_button_url",
            details: { nodeId: node.node_id, blockedCount: blockedUrls.length },
          });
        }
        if (msg || safeButtons.length > 0) {
          await this.sendSafe24hText(
            session,
            msg || "Acesse pelo botão abaixo:",
            safeButtons.length > 0 ? safeButtons : undefined,
          );
          if (safeButtons.some((b) => b.kind === "postback")) {
            session.status = "waiting_input";
            session.waiting_for = `msgbtn:${node.node_id}`;
            this.updateSession(session);
            return { handled: true, outcome: "waiting_message_button", sessionId: session.session_id };
          }
        }
      } else if (node.type === "send_deliverable_card") {
        await executeDeliverableCardStep({
          session, rule, node, hooks: this.deliverableHooks,
          sendSafe24hText: (s, t, b) => this.sendSafe24hText(s, t, b),
          logAction: (entry) => this.logAction(entry),
        });
      } else if (node.type === "trigger_workflow" && node.workflow_id && this.crmHooks?.triggerWorkflow) {
        await this.crmHooks.triggerWorkflow({ workflowId: node.workflow_id, session, rule });
      } else if (node.type === "handoff_agent" && node.handoff_agent_id) {
        session.status = "handed_off";
        session.waiting_for = `agent:${node.handoff_agent_id}`;
        session.current_node_id = null;
        this.updateSession(session);
        await this.crmHooks?.handoffToAgent?.({ agentId: node.handoff_agent_id, greeting: node.handoff_greeting, session, rule, incomingText: null });
        return { handled: true, outcome: "handed_off", sessionId: session.session_id };
      }
      session.current_node_id = this.resolveNextNodeId(rule.flow_nodes, node);
    }

    session.status = "completed";
    session.current_node_id = null;
    this.updateSession(session);
    return { handled: true, outcome: "flow_completed", sessionId: session.session_id };
  }

  public simulateFlow(rule: CommentDmRule, input: DryRunSimulationInput): DryRunSimulationResult {
    return simulateCommentDmFlow(rule, input);
  }

  private async sendSafe24hText(session: CommentDmSession, text: string, buttons?: CommentDmButton[]): Promise<void> {
    const quota = this.consumeRateQuota(session.conta_id);
    if (!quota.allowed) {
      this.logAction({
        conta_id: session.conta_id,
        rule_id: session.rule_id,
        session_id: session.session_id,
        comment_id: session.comment_id,
        event_kind: "dm_24h",
        outcome: "deferred_rate_limit",
        reason: "hourly_limit_200_reached",
        details: quota,
      });
      return;
    }
    const metadataTag = `criativo_dm:${session.session_id}:${session.current_node_id ?? "step"}`;
    const ensureThreadControl = session.collected_data.__from_standby === "1";
    let dmRes = await this.client.sendWindowDm({
      contaId: session.conta_id,
      recipientIgUserId: session.ig_user_id,
      payload: { text, buttons, metadataTag },
      ensureThreadControl,
    });
    let fallbackPlainText = false;
    if (!dmRes.ok && buttons && buttons.length > 0) {
      const linkLines = buttons
        .filter((b) => b.kind === "web_url" && b.url)
        .map((b) => `${b.label}: ${b.url}`);
      const fallbackBody = linkLines.length > 0 ? `${text}\n\n${linkLines.join("\n")}` : text;
      const retryRes = await this.client.sendWindowDm({
        contaId: session.conta_id,
        recipientIgUserId: session.ig_user_id,
        payload: { text: fallbackBody, metadataTag },
      });
      if (retryRes.ok) {
        dmRes = retryRes;
        fallbackPlainText = true;
      }
    }
    this.logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "dm_24h",
      outcome: dmRes.ok ? "sent" : "failed",
      reason: dmRes.ok ? null : (dmRes.erro ?? "meta_send_failed"),
      details: {
        endpoint: dmRes.endpointUsed,
        httpStatus: dmRes.httpStatus,
        messageId: dmRes.messageId,
        ...(fallbackPlainText ? { fallbackPlainText: true } : {}),
      },
    });
  }

  private resolveNextNodeId(nodes: CommentDmFlowNode[], current: CommentDmFlowNode): string | null {
    return current.next_node_id !== undefined ? current.next_node_id || null : this.findSequentialNextId(nodes, current.node_id);
  }

  private findSequentialNextId(nodes: CommentDmFlowNode[], currentId?: string | null): string | null {
    if (!currentId) return null;
    const idx = nodes.findIndex((n) => n.node_id === currentId);
    return idx < 0 || idx + 1 >= nodes.length ? null : nodes[idx + 1]!.node_id;
  }

  private updateReceiptStatus(contaId: string, commentId: string, status: string, ruleId: string | null): void {
    this.db.connection
      .prepare("UPDATE meta_comment_receipts SET status = ?, rule_id = COALESCE(?, rule_id) WHERE conta_id = ? AND comment_id = ?;")
      .run(status, ruleId, contaId, commentId);
  }

  private getRuleById(ruleId: string): CommentDmRule | null {
    const row = this.db.connection.prepare("SELECT * FROM meta_comment_rules WHERE rule_id = ? LIMIT 1;").get(ruleId) as Record<string, unknown> | undefined;
    return row ? mapRuleRow(row) : null;
  }

  private updateSession(session: CommentDmSession): void {
    updateDmSessionSql(this.db, session);
  }

  private async maybeHideCommentFailOpen(rule: CommentDmRule, contaId: string, commentId: string, commentText: string, replied: boolean): Promise<void> {
    await maybeHideCommentFailOpenHelper({ client: this.client, rule, contaId, commentId, commentText, replied, logAction: (e) => this.logAction(e) });
  }

  private async tryDispatchDmOrStoryEntry(event: IncomingDmEvent, normalizedContaId: string): Promise<{ handled: boolean; outcome: string; sessionId?: string | null }> {
    return await dispatchDmOrStoryEntryHelper({
      db: this.db, client: this.client, rules: this.listActiveRules(), normalizedContaId,
      senderIgId: event.senderIgId, senderUsername: event.senderUsername, text: event.text,
      isStoryReply: event.isStoryReply, isStoryMention: event.isStoryMention, storyId: event.storyId,
      sendSafe24hText: (s, t) => this.sendSafe24hText(s, t),
      runFlowFromCurrentNode: (s, r) => this.runFlowFromCurrentNode(s, r),
      logAction: (e) => this.logAction(e),
    });
  }
}
