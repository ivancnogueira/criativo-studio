import type {
  CommentDmButton,
  CommentDmFlowNode,
  CommentDmRule,
  CommentDmSession,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { MetaCommentDmClient } from "./meta-comment-dm-client.ts";
import { isValidEmailInput, isValidWhatsappInput } from "./meta-comment-dm-helpers.ts";

export interface IncomingDmEvent {
  contaId: string;
  senderIgId: string;
  senderUsername?: string | null;
  messageId?: string | null;
  text?: string | null;
  postbackPayload?: string | null;
  postbackTitle?: string | null;
  quickReplyPayload?: string | null;
  fromStandby?: boolean;
  isStoryReply?: boolean;
  isStoryMention?: boolean;
  storyId?: string | null;
  isEcho?: boolean;
  metadata?: string | null;
  timestamp: string;
}

export interface DeliverableResolveHooks {
  resolveSafeDeliverableUrl: (input: {
    deliverableId?: string | null;
    explicitUrl?: string | null;
  }) => { ok: boolean; url?: string; title?: string; erro?: string };
  wrapTrackedUrl?: OutboundButtonHooks["wrapTrackedUrl"];
  recordPostbackClick?: (input: {
    contaId: string;
    ruleId: string;
    sessionId: string;
    buttonLabel?: string | null;
  }) => void;
}

export interface CrmAndHandoffHooks {
  syncLead?: (input: {
    contaId: string;
    igUserId: string;
    igUsername?: string | null;
    email?: string | null;
    phoneWhatsapp?: string | null;
    freeText?: string | null;
    tags: string[];
    ruleName: string;
    commentText?: string;
  }) => Promise<void> | void;
  triggerWorkflow?: (input: {
    workflowId: string;
    session: CommentDmSession;
    rule: CommentDmRule;
  }) => Promise<{ ok: boolean; erro?: string }>;
  handoffToAgent?: (input: {
    agentId: string;
    greeting?: string | null;
    session: CommentDmSession;
    rule: CommentDmRule;
    incomingText?: string | null;
  }) => Promise<{ ok: boolean; replyText?: string | null; erro?: string }>;
}

export interface OutboundButtonHooks {
  resolveSafeDeliverableUrl?: (input: {
    deliverableId?: string | null;
    explicitUrl?: string | null;
  }) => { ok: boolean; url?: string; title?: string; erro?: string };
  wrapTrackedUrl?: (input: {
    contaId: string;
    ruleId: string;
    sessionId: string;
    nodeId: string;
    buttonLabel: string;
    destinationUrl: string;
  }) => string;
}

export function isSafePublicHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local")) return false;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
    if (host.startsWith("[") || host.includes(":")) return false;
    return host.includes(".");
  } catch {
    return false;
  }
}

export function sanitizeOutboundButtons(input: {
  buttons?: CommentDmButton[];
  nodeId: string;
  payloadPrefix: "msgbtn" | "branch" | "followup";
  session: CommentDmSession;
  hooks?: OutboundButtonHooks;
}): { safeButtons: CommentDmButton[]; blockedUrls: string[] } {
  const safeButtons: CommentDmButton[] = [];
  const blockedUrls: string[] = [];

  for (const btn of (input.buttons ?? []).slice(0, 3)) {
    const label = (btn.label ?? "").trim().slice(0, 20);
    if (!label) continue;

    if (btn.kind === "web_url") {
      const rawUrl = (btn.url ?? "").trim();
      const validated = input.hooks?.resolveSafeDeliverableUrl
        ? input.hooks.resolveSafeDeliverableUrl({ explicitUrl: rawUrl })
        : { ok: isSafePublicHttpsUrl(rawUrl), url: rawUrl };

      if (!validated.ok || !validated.url || !isSafePublicHttpsUrl(validated.url)) {
        blockedUrls.push(rawUrl || btn.id);
        continue;
      }

      const finalUrl = input.hooks?.wrapTrackedUrl
        ? input.hooks.wrapTrackedUrl({
            contaId: input.session.conta_id,
            ruleId: input.session.rule_id,
            sessionId: input.session.session_id,
            nodeId: input.nodeId,
            buttonLabel: label,
            destinationUrl: validated.url,
          })
        : validated.url;

      safeButtons.push({
        ...btn,
        label,
        kind: "web_url",
        url: finalUrl,
      });
    } else {
      safeButtons.push({
        ...btn,
        label,
        kind: "postback",
        payload: `${input.payloadPrefix}:${input.nodeId}:${btn.id}`,
      });
    }
  }

  return { safeButtons, blockedUrls };
}

export function hasSessionLinkClick(db: CriativoDatabase, sessionId: string): boolean {
  const row = db.connection
    .prepare(
      `SELECT 1 AS hit FROM meta_dm_link_clicks
       WHERE session_id = ? AND clicks_count > 0 LIMIT 1;`,
    )
    .get(sessionId) as { hit: number } | undefined;
  return Boolean(row?.hit);
}

export async function executeFollowGateNode(input: {
  client: MetaCommentDmClient;
  session: CommentDmSession;
  node: CommentDmFlowNode;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  updateSession: (session: CommentDmSession) => void;
  logAction: (entry: {
    conta_id: string;
    rule_id: string | null;
    session_id: string | null;
    comment_id: string | null;
    event_kind: string;
    outcome: string;
    reason: string | null;
    details: Record<string, unknown>;
  }) => void;
}): Promise<"advance" | "wait"> {
  const { client, session, node, sendSafe24hText, updateSession, logAction } = input;
  let initialStatus: "following" | "not_following" | "unknown" = "unknown";
  let initialError: string | null = null;
  if (node.follow_check_mode !== "button_confirm") {
    const check = await client.checkUserFollowsBusiness({
      contaId: session.conta_id,
      igUserId: session.ig_user_id,
    });
    initialStatus = check.status;
    initialError = check.error ?? null;
    if (check.status === "following") {
      logAction({
        conta_id: session.conta_id,
        rule_id: session.rule_id,
        session_id: session.session_id,
        comment_id: session.comment_id,
        event_kind: "follow_gate",
        outcome: "passed",
        reason: "already_following_api",
        details: { nodeId: node.node_id },
      });
      return "advance";
    }
  }

  const prompt =
    node.follow_prompt_text?.trim() ||
    "Antes de liberar o link, siga nosso perfil e toque no botão abaixo para confirmar!";
  const btnLabel = (node.follow_button_label?.trim() || "Já estou seguindo").slice(0, 20);

  await sendSafe24hText(session, prompt, [
    {
      id: "follow_confirm",
      kind: "postback",
      label: btnLabel,
      payload: `follow_check:${node.node_id}`,
    },
  ]);

  logAction({
    conta_id: session.conta_id,
    rule_id: session.rule_id,
    session_id: session.session_id,
    comment_id: session.comment_id,
    event_kind: "follow_gate",
    outcome: "waiting",
    reason: initialStatus === "not_following" ? "not_following_api" : (initialError ?? "awaiting_follow_confirm"),
    details: { nodeId: node.node_id, status: initialStatus },
  });

  session.status = "waiting_input";
  session.waiting_for = `follow_check:${node.node_id}`;
  updateSession(session);
  return "wait";
}

export async function handleFollowGatePostback(input: {
  client: MetaCommentDmClient;
  session: CommentDmSession;
  rule: CommentDmRule;
  node: CommentDmFlowNode;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  updateSession: (session: CommentDmSession) => void;
  logAction: (entry: {
    conta_id: string;
    rule_id: string | null;
    session_id: string | null;
    comment_id: string | null;
    event_kind: string;
    outcome: string;
    reason: string | null;
    details: Record<string, unknown>;
  }) => void;
}): Promise<"advance" | "retry"> {
  const { client, session, node, sendSafe24hText, updateSession, logAction } = input;
  const retryKey = `__follow_retries_${node.node_id}`;
  const retries = Number(session.collected_data[retryKey] ?? "0");

  if (node.follow_check_mode === "button_confirm") {
    logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "follow_gate",
      outcome: "passed",
      reason: "button_confirm_mode",
      details: { nodeId: node.node_id, retries },
    });
    return "advance";
  }

  const check = await client.checkUserFollowsBusiness({
    contaId: session.conta_id,
    igUserId: session.ig_user_id,
  });
  const checkStatus = check.status;

  if (checkStatus === "following") {
    logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "follow_gate",
      outcome: "passed",
      reason: "verified_following",
      details: { nodeId: node.node_id, retries },
    });
    return "advance";
  }

  // Se a Meta retornou `not_following` de fato, NUNCA libera automaticamente — exige seguir o perfil!
  // Se a API ficou indisponível (`unknown`), exige pelo menos 1 nova confirmação antes do fallback para não liberar no 1º clique.
  if (checkStatus === "unknown" && retries >= 1) {
    logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "follow_gate",
      outcome: "passed",
      reason: "fallback_api_unavailable",
      details: { nodeId: node.node_id, retries, apiError: check.error ?? null },
    });
    return "advance";
  }

  session.collected_data[retryKey] = String(retries + 1);
  updateSession(session);

  const retryText =
    node.follow_not_following_text?.trim() ||
    "Ainda não identifiquei você nos seguidores. Toque em Seguir e confirme novamente!";
  const btnLabel = (node.follow_button_label?.trim() || "Já estou seguindo").slice(0, 20);

  await sendSafe24hText(session, retryText, [
    {
      id: "follow_confirm",
      kind: "postback",
      label: btnLabel,
      payload: `follow_check:${node.node_id}`,
    },
  ]);

  logAction({
    conta_id: session.conta_id,
    rule_id: session.rule_id,
    session_id: session.session_id,
    comment_id: session.comment_id,
    event_kind: "follow_gate",
    outcome: "retry_requested",
    reason: checkStatus === "not_following" ? "not_following_yet" : (check.error ?? "api_check_unknown_retry"),
    details: { nodeId: node.node_id, retries: retries + 1, status: checkStatus },
  });
  return "retry";
}

export async function executeDueFollowupNode(input: {
  db: CriativoDatabase;
  session: CommentDmSession;
  node: CommentDmFlowNode;
  hooks?: OutboundButtonHooks;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  logAction: (entry: {
    conta_id: string;
    rule_id: string | null;
    session_id: string | null;
    comment_id: string | null;
    event_kind: string;
    outcome: string;
    reason: string | null;
    details: Record<string, unknown>;
  }) => void;
}): Promise<{ outcome: "sent" | "cancelled" | "expired" }> {
  const { db, session, node, hooks, sendSafe24hText, logAction } = input;

  if (!session.window_24h_expires_at || Date.parse(session.window_24h_expires_at) <= Date.now()) {
    logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "delay_followup",
      outcome: "skipped",
      reason: "followup_skipped_window_closed",
      details: { nodeId: node.node_id },
    });
    return { outcome: "expired" };
  }

  const clicked = node.cancel_if_clicked !== false && hasSessionLinkClick(db, session.session_id);
  const replied =
    node.cancel_if_replied !== false && session.collected_data.__replied_during_followup === "1";

  if (clicked || replied) {
    logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "delay_followup",
      outcome: "skipped",
      reason: "followup_cancelled_converted",
      details: { nodeId: node.node_id, clicked, replied },
    });
    return { outcome: "cancelled" };
  }

  const text = node.followup_text?.trim();
  if (text) {
    const { safeButtons } = sanitizeOutboundButtons({
      buttons: node.followup_buttons,
      nodeId: node.node_id,
      payloadPrefix: "followup",
      session,
      hooks,
    });
    await sendSafe24hText(session, text, safeButtons.length > 0 ? safeButtons : undefined);
    logAction({
      conta_id: session.conta_id,
      rule_id: session.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "delay_followup",
      outcome: "sent",
      reason: null,
      details: { nodeId: node.node_id },
    });
  }
  return { outcome: "sent" };
}

export async function handleCollectInputStep(input: {
  session: CommentDmSession;
  rule: CommentDmRule;
  currentNode?: CommentDmFlowNode;
  userAnswer: string;
  senderUsername?: string | null;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  syncLead?: (lead: {
    contaId: string;
    igUserId: string;
    igUsername?: string | null;
    email?: string | null;
    phoneWhatsapp?: string | null;
    freeText?: string | null;
    tags: string[];
    ruleName: string;
  }) => Promise<void> | void;
}): Promise<{ ok: boolean }> {
  const { session, rule, currentNode, userAnswer, senderUsername, sendSafe24hText, syncLead } = input;
  const kind = currentNode?.input_kind ?? "text";
  const valid =
    kind === "email"
      ? isValidEmailInput(userAnswer)
      : kind === "phone_whatsapp"
        ? isValidWhatsappInput(userAnswer)
        : userAnswer.length > 0;
  if (!valid) {
    await sendSafe24hText(
      session,
      currentNode?.invalid_retry_text?.trim() || "Formato inválido. Por favor, envie novamente:",
    );
    return { ok: false };
  }
  session.collected_data[kind] = userAnswer;
  if (syncLead) {
    await Promise.resolve(
      syncLead({
        contaId: session.conta_id,
        igUserId: session.ig_user_id,
        igUsername: senderUsername ?? session.ig_username,
        email: kind === "email" ? userAnswer : undefined,
        phoneWhatsapp: kind === "phone_whatsapp" ? userAnswer : undefined,
        freeText: kind === "text" ? userAnswer : undefined,
        tags: [...rule.crm_tags, ...(currentNode?.crm_tags ?? [])],
        ruleName: rule.nome,
      }),
    );
  }
  return { ok: true };
}

export async function executeDeliverableCardStep(input: {
  session: CommentDmSession;
  rule: CommentDmRule;
  node: CommentDmFlowNode;
  hooks?: OutboundButtonHooks;
  sendSafe24hText: (session: CommentDmSession, text: string, buttons?: CommentDmButton[]) => Promise<void>;
  logAction: (entry: {
    conta_id: string;
    rule_id: string | null;
    session_id: string | null;
    comment_id: string | null;
    event_kind: string;
    outcome: string;
    reason: string | null;
    details: Record<string, unknown>;
  }) => void;
}): Promise<void> {
  const { session, rule, node, hooks, sendSafe24hText, logAction } = input;
  const resolved = hooks?.resolveSafeDeliverableUrl?.({
    deliverableId: node.deliverable_id,
    explicitUrl: node.deliverable_url,
  }) ?? {
    ok: Boolean(node.deliverable_url && isSafePublicHttpsUrl(node.deliverable_url)),
    url: node.deliverable_url ?? undefined,
    title: node.card_title,
  };

  if (!resolved.ok || !resolved.url) {
    logAction({
      conta_id: session.conta_id,
      rule_id: rule.rule_id,
      session_id: session.session_id,
      comment_id: session.comment_id,
      event_kind: "deliverable_card",
      outcome: "blocked",
      reason: resolved.erro ?? "unsafe_or_missing_https_url",
      details: { nodeId: node.node_id },
    });
    return;
  }

  const finalUrl = hooks?.wrapTrackedUrl
    ? hooks.wrapTrackedUrl({
        contaId: session.conta_id,
        ruleId: rule.rule_id,
        sessionId: session.session_id,
        nodeId: node.node_id,
        buttonLabel: node.button_text?.slice(0, 20) || "Acessar Material",
        destinationUrl: resolved.url,
      })
    : resolved.url;

  const text = [node.card_title || resolved.title || "Material liberado", node.card_subtitle]
    .filter(Boolean)
    .join("\n");
  await sendSafe24hText(session, text, [
    {
      id: "dl",
      kind: "web_url",
      label: node.button_text?.slice(0, 20) || "Acessar Material",
      url: finalUrl,
    },
  ]);
}

