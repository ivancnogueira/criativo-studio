import type {
  CommentDmActionLog,
  CommentDmButton,
  CommentDmFlowNode,
  CommentDmRule,
  CommentDmSession,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { MetaCommentDmClient } from "./meta-comment-dm-client.ts";
import { pickRandomMessage } from "./meta-comment-dm-helpers.ts";
import { closeOlderAwaitingPostbackSessionsSql } from "./meta-comment-dm-triggers.ts";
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

const DM_24H_WINDOW_MS = 24 * 60 * 60 * 1000;

export function findSequentialDmNodeId(
  nodes: CommentDmFlowNode[],
  currentId?: string | null,
): string | null {
  if (!currentId) return null;
  const idx = nodes.findIndex((n) => n.node_id === currentId);
  return idx < 0 || idx + 1 >= nodes.length ? null : nodes[idx + 1]!.node_id;
}

export function resolveNextDmNodeId(
  nodes: CommentDmFlowNode[],
  current: CommentDmFlowNode,
): string | null {
  return current.next_node_id !== undefined
    ? current.next_node_id || null
    : findSequentialDmNodeId(nodes, current.node_id);
}

export async function sendSafe24hTextHelper(input: {
  client: MetaCommentDmClient;
  session: CommentDmSession;
  text: string;
  buttons?: CommentDmButton[];
  consumeRateQuota: (contaId: string) => { allowed: boolean; used: number; limit: number };
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
}): Promise<void> {
  const { client, session, text, buttons, consumeRateQuota, logAction } = input;
  const quota = consumeRateQuota(session.conta_id);
  if (!quota.allowed) {
    logAction({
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
  let dmRes = await client.sendWindowDm({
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
    const retryRes = await client.sendWindowDm({
      contaId: session.conta_id,
      recipientIgUserId: session.ig_user_id,
      payload: { text: fallbackBody, metadataTag },
    });
    if (retryRes.ok) {
      dmRes = retryRes;
      fallbackPlainText = true;
    }
  }
  logAction({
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

export async function processResolvedDmSessionHelper(input: {
  db: CriativoDatabase;
  client: MetaCommentDmClient;
  session: CommentDmSession;
  event: IncomingDmEvent;
  getRuleById: (ruleId: string) => CommentDmRule | null;
  updateSession: (session: CommentDmSession) => void;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
  runFlowFromCurrentNode: (
    session: CommentDmSession,
    rule: CommentDmRule,
  ) => Promise<{ handled: boolean; outcome: string; sessionId: string }>;
  deliverableHooks?: DeliverableResolveHooks;
  crmHooks?: CrmAndHandoffHooks;
}): Promise<{ handled: boolean; outcome: string; sessionId?: string | null }> {
  const {
    db,
    client,
    session,
    event,
    getRuleById,
    updateSession,
    sendSafe24hText,
    logAction,
    runFlowFromCurrentNode,
    deliverableHooks,
    crmHooks,
  } = input;

  const rule = getRuleById(session.rule_id);
  if (!rule) return { handled: false, outcome: "rule_not_found", sessionId: session.session_id };

  session.window_24h_expires_at = new Date(Date.now() + DM_24H_WINDOW_MS).toISOString();
  if (session.status === "waiting_delay" && session.waiting_for?.startsWith("followup:")) {
    session.collected_data.__replied_during_followup = "1";
  }
  updateSession(session);

  const payloadToken = (event.postbackPayload ?? event.quickReplyPayload ?? "").trim();

  if (session.status === "handed_off" && session.waiting_for?.startsWith("agent:") && crmHooks?.handoffToAgent) {
    const res = await crmHooks.handoffToAgent({
      agentId: session.waiting_for.slice("agent:".length),
      session,
      rule,
      incomingText: event.text ?? payloadToken,
    });
    return { handled: res.ok, outcome: res.ok ? "handoff_replied" : (res.erro ?? "handoff_failed"), sessionId: session.session_id };
  }

  if (payloadToken.startsWith("follow_check:") || session.waiting_for?.startsWith("follow_check:")) {
    const nodeId = payloadToken.startsWith("follow_check:")
      ? payloadToken.slice("follow_check:".length)
      : (session.waiting_for ?? "").slice("follow_check:".length);
    const followNode = rule.flow_nodes.find((n) => n.node_id === nodeId);
    if (followNode) {
      const decision = await handleFollowGatePostback({
        client,
        session,
        rule,
        node: followNode,
        sendSafe24hText,
        updateSession,
        logAction,
      });
      if (decision === "retry") {
        return { handled: true, outcome: "follow_gate_retry", sessionId: session.session_id };
      }
      session.current_node_id = resolveNextDmNodeId(rule.flow_nodes, followNode);
      session.waiting_for = null;
      session.status = "running";
      updateSession(session);
      return await runFlowFromCurrentNode(session, rule);
    }
  }

  if (
    session.status === "awaiting_postback" ||
    payloadToken.startsWith("branch:") ||
    payloadToken.startsWith("msgbtn:")
  ) {
    if (payloadToken.startsWith("branch:") || payloadToken.startsWith("msgbtn:")) {
      const [, nodeId, btnId] = payloadToken.split(":");
      const branchNode = rule.flow_nodes.find((n) => n.node_id === nodeId);
      const picked = branchNode?.buttons?.find((b) => b.id === btnId);
      if (picked && deliverableHooks?.recordPostbackClick) {
        deliverableHooks.recordPostbackClick({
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
    updateSession(session);
    closeOlderAwaitingPostbackSessionsSql(db, {
      ruleId: rule.rule_id,
      igUserId: session.ig_user_id,
      keepSessionId: session.session_id,
      lastMid: event.messageId,
    });
    return await runFlowFromCurrentNode(session, rule);
  }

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
      sendSafe24hText,
      syncLead: crmHooks?.syncLead,
    });
    if (!collected.ok) {
      return { handled: true, outcome: "input_retry_requested", sessionId: session.session_id };
    }
    session.current_node_id = currentNode?.next_node_id ?? findSequentialDmNodeId(rule.flow_nodes, currentNode?.node_id);
    session.waiting_for = null;
    session.status = "running";
    updateSession(session);
    return await runFlowFromCurrentNode(session, rule);
  }

  return { handled: true, outcome: "window_24h_refreshed", sessionId: session.session_id };
}

export async function runDmFlowLoopHelper(input: {
  db: CriativoDatabase;
  client: MetaCommentDmClient;
  session: CommentDmSession;
  rule: CommentDmRule;
  updateSession: (session: CommentDmSession) => void;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  logAction: (entry: Omit<CommentDmActionLog, "log_id" | "criado_em">) => void;
  deliverableHooks?: DeliverableResolveHooks;
  crmHooks?: CrmAndHandoffHooks;
}): Promise<{ handled: boolean; outcome: string; sessionId: string }> {
  const { db, client, session, rule, updateSession, sendSafe24hText, logAction, deliverableHooks, crmHooks } = input;

  if (session.waiting_for?.startsWith("followup:") && session.current_node_id) {
    const followupNode = rule.flow_nodes.find((n) => n.node_id === session.current_node_id);
    session.waiting_for = null;
    if (followupNode && followupNode.type === "delay_followup") {
      const res = await executeDueFollowupNode({
        db,
        session,
        node: followupNode,
        hooks: deliverableHooks,
        sendSafe24hText,
        logAction,
      });
      if (res.outcome === "expired") {
        session.status = "expired";
        updateSession(session);
        return { handled: false, outcome: "followup_skipped_window_closed", sessionId: session.session_id };
      }
      session.current_node_id = resolveNextDmNodeId(rule.flow_nodes, followupNode);
      updateSession(session);
    }
  }

  if (!session.window_24h_expires_at || Date.parse(session.window_24h_expires_at) <= Date.now()) {
    session.status = "expired";
    updateSession(session);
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
      session.current_node_id = resolveNextDmNodeId(rule.flow_nodes, node);
      updateSession(session);
      return { handled: true, outcome: "scheduled_delay", sessionId: session.session_id };
    }
    if (node.type === "delay_followup") {
      const delayMinutes = Math.max(1, Math.min(23 * 60, Number(node.followup_delay_minutes ?? 60)));
      session.next_run_at = new Date(Date.now() + delayMinutes * 60_000).toISOString();
      session.status = "waiting_delay";
      session.waiting_for = `followup:${node.node_id}`;
      updateSession(session);
      return { handled: true, outcome: "scheduled_followup", sessionId: session.session_id };
    }
    if (node.type === "follow_gate") {
      const decision = await executeFollowGateNode({
        client,
        session,
        node,
        sendSafe24hText,
        updateSession,
        logAction,
      });
      if (decision === "wait") {
        return { handled: true, outcome: "waiting_follow_gate", sessionId: session.session_id };
      }
      session.current_node_id = resolveNextDmNodeId(rule.flow_nodes, node);
      continue;
    }
    if (node.type === "collect_input") {
      await sendSafe24hText(session, node.prompt_text?.trim() || "Por favor, informe seus dados:");
      session.status = "waiting_input";
      session.waiting_for = node.input_kind ?? "text";
      updateSession(session);
      return { handled: true, outcome: "waiting_input", sessionId: session.session_id };
    }
    if (node.type === "branch_buttons") {
      const { safeButtons } = sanitizeOutboundButtons({
        buttons: node.buttons,
        nodeId: node.node_id,
        payloadPrefix: "branch",
        session,
        hooks: deliverableHooks,
      });
      await sendSafe24hText(session, node.branch_prompt?.trim() || "Escolha uma opção:", safeButtons);
      session.status = "waiting_input";
      session.waiting_for = `branch:${node.node_id}`;
      updateSession(session);
      return { handled: true, outcome: "waiting_branch", sessionId: session.session_id };
    }
    if (node.type === "send_message") {
      const msg = pickRandomMessage(node.messages ?? [], "");
      const { safeButtons, blockedUrls } = sanitizeOutboundButtons({
        buttons: node.buttons,
        nodeId: node.node_id,
        payloadPrefix: "msgbtn",
        session,
        hooks: deliverableHooks,
      });
      if (blockedUrls.length > 0) {
        logAction({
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
        await sendSafe24hText(
          session,
          msg || "Acesse pelo botão abaixo:",
          safeButtons.length > 0 ? safeButtons : undefined,
        );
        if (safeButtons.some((b) => b.kind === "postback")) {
          session.status = "waiting_input";
          session.waiting_for = `msgbtn:${node.node_id}`;
          updateSession(session);
          return { handled: true, outcome: "waiting_message_button", sessionId: session.session_id };
        }
      }
    } else if (node.type === "send_deliverable_card") {
      await executeDeliverableCardStep({
        session,
        rule,
        node,
        hooks: deliverableHooks,
        sendSafe24hText,
        logAction,
      });
    } else if (node.type === "trigger_workflow" && node.workflow_id && crmHooks?.triggerWorkflow) {
      await crmHooks.triggerWorkflow({ workflowId: node.workflow_id, session, rule });
    } else if (node.type === "handoff_agent" && node.handoff_agent_id) {
      session.status = "handed_off";
      session.waiting_for = `agent:${node.handoff_agent_id}`;
      session.current_node_id = null;
      updateSession(session);
      await crmHooks?.handoffToAgent?.({ agentId: node.handoff_agent_id, greeting: node.handoff_greeting, session, rule, incomingText: null });
      return { handled: true, outcome: "handed_off", sessionId: session.session_id };
    }
    session.current_node_id = resolveNextDmNodeId(rule.flow_nodes, node);
  }

  session.status = "completed";
  session.current_node_id = null;
  updateSession(session);
  return { handled: true, outcome: "flow_completed", sessionId: session.session_id };
}
