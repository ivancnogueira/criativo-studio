import type {
  AutomationBuilderMode,
  AutomationTriggerType,
  CommentDmButton,
  CommentDmFlowNode,
  CommentDmRule,
  CommentHideRules,
  CommentRuleScope,
  CommentTriggerMatchMode,
  CreateCommentDmRuleInput,
  DmCollectInputKind,
  FlowGraphData,
} from "@criativo/contracts";

export const GUIDED_NODE_IDS = {
  followGate: "guided_follow_gate",
  collectInput: "guided_collect_input",
  linkDelivery: "guided_link_delivery",
  delayFollowup: "guided_delay_followup",
} as const;

export interface GuidedFlowDraftState {
  rule_id: string | null;
  conta_id: string | null;
  nome: string;
  ativo: boolean;
  folder_id: string | null;
  trigger_type: AutomationTriggerType;
  builder_mode: AutomationBuilderMode;
  post_scope: CommentRuleScope;
  target_media_ids: string[];
  match_mode: CommentTriggerMatchMode;
  keywords: string[];
  negative_keywords: string[];
  public_replies_enabled: boolean;
  public_replies: string[];
  welcome_enabled: boolean;
  opening_text: string;
  opening_button_label: string;
  follow_gate_enabled: boolean;
  follow_prompt_text: string;
  follow_button_label: string;
  follow_not_following_text: string;
  collect_input_enabled: boolean;
  collect_input_kind: DmCollectInputKind;
  collect_prompt_text: string;
  collect_crm_tags: string[];
  link_dm_text: string;
  link_buttons: CommentDmButton[];
  followup_enabled: boolean;
  followup_delay_minutes: number;
  followup_text: string;
  include_comment_replies: boolean;
  allow_live_comments: boolean;
  reply_once_per_user_per_post: boolean;
  require_human_approval: boolean;
  crm_tags: string[];
  cooldown_sec: number;
  hide_rules: CommentHideRules | null;
  flow_graph: FlowGraphData | null;
  cover_thumbnail_url: string | null;
  extra_nodes: CommentDmFlowNode[];
}

export const DEFAULT_PUBLIC_REPLIES = [
  "Obrigado! Por favor, veja suas DMs.",
  "Te enviei uma mensagem agora no Direct!",
  "Que bom! Confira sua caixa de mensagens.",
];

export function isSafeHttpsUrl(raw: string): boolean {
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

export function ruleToGuidedDraft(
  rule: CommentDmRule | CreateCommentDmRuleInput | null,
): GuidedFlowDraftState {
  const full = rule && "rule_id" in rule ? rule : null;
  const nodes = Array.isArray(rule?.flow_nodes) ? rule.flow_nodes : [];

  const consumedIds = new Set<string>();
  const followNode =
    nodes.find((n) => n.node_id === GUIDED_NODE_IDS.followGate) ??
    nodes.find((n) => n.type === "follow_gate") ??
    null;
  if (followNode) consumedIds.add(followNode.node_id);

  const collectNode =
    nodes.find((n) => n.node_id === GUIDED_NODE_IDS.collectInput) ??
    nodes.find((n) => n.type === "collect_input") ??
    null;
  if (collectNode) consumedIds.add(collectNode.node_id);

  const linkNode =
    nodes.find((n) => n.node_id === GUIDED_NODE_IDS.linkDelivery) ??
    nodes.find((n) => n.type === "send_message") ??
    null;
  if (linkNode) consumedIds.add(linkNode.node_id);

  const followupNode =
    nodes.find((n) => n.node_id === GUIDED_NODE_IDS.delayFollowup) ??
    nodes.find((n) => n.type === "delay_followup") ??
    null;
  if (followupNode) consumedIds.add(followupNode.node_id);

  const extraNodes = nodes.filter((n) => !consumedIds.has(n.node_id));
  const rawPublicReplies = rule?.public_replies ?? [];

  return {
    rule_id: full?.rule_id ?? null,
    conta_id: rule?.conta_id ?? null,
    nome: rule?.nome ?? "Auto-DM de links dos comentários",
    ativo: rule?.ativo ?? false,
    folder_id: rule?.folder_id ?? null,
    trigger_type: rule?.trigger_type ?? "comment",
    builder_mode: rule?.builder_mode ?? "guided",
    post_scope: rule?.post_scope ?? "specific_posts",
    target_media_ids: [...(rule?.target_media_ids ?? [])],
    match_mode: rule?.match_mode ?? "contains",
    keywords: [...(rule?.keywords ?? ["eu quero"])],
    negative_keywords: [...(rule?.negative_keywords ?? [])],
    public_replies_enabled: rawPublicReplies.length > 0,
    public_replies: rawPublicReplies.length > 0 ? [...rawPublicReplies] : [...DEFAULT_PUBLIC_REPLIES],
    welcome_enabled: rule?.opening_message ? !rule.opening_message.quick_reply_mode : true,
    opening_text:
      rule?.opening_message?.text ??
      "Olá! Muito obrigado pelo seu interesse.\n\nClique abaixo e eu envio o link para você em instantes.",
    opening_button_label: rule?.opening_message?.button_label ?? "Me envie o link",
    follow_gate_enabled: Boolean(followNode),
    follow_prompt_text:
      followNode?.follow_prompt_text ??
      "Antes de liberar o link, siga nosso perfil e toque no botão abaixo para confirmar!",
    follow_button_label: followNode?.follow_button_label ?? "Já estou seguindo",
    follow_not_following_text:
      followNode?.follow_not_following_text ??
      "Ainda não identifiquei seu perfil nos seguidores. Toque em Seguir e confirme novamente!",
    collect_input_enabled: Boolean(collectNode),
    collect_input_kind: collectNode?.input_kind ?? "email",
    collect_prompt_text:
      collectNode?.prompt_text ?? "Qual é o seu melhor e-mail para enviarmos o material completo?",
    collect_crm_tags: [...(collectNode?.crm_tags ?? ["lead_instagram"])],
    link_dm_text:
      linkNode?.messages?.[0] ?? "Aqui está o link que você pediu. Toque no botão abaixo para acessar:",
    link_buttons: (linkNode?.buttons ?? []).slice(0, 3).map((b) => ({ ...b })),
    followup_enabled: Boolean(followupNode),
    followup_delay_minutes: followupNode?.followup_delay_minutes ?? 60,
    followup_text:
      followupNode?.followup_text ??
      "Oi! Vi que você ainda não acessou o link que te enviei. Ainda precisa de ajuda?",
    include_comment_replies: rule?.include_comment_replies ?? false,
    allow_live_comments: rule?.allow_live_comments ?? false,
    reply_once_per_user_per_post: rule?.reply_once_per_user_per_post ?? true,
    require_human_approval: rule?.require_human_approval ?? false,
    crm_tags: [...(rule?.crm_tags ?? [])],
    cooldown_sec: rule?.cooldown_sec ?? 0,
    hide_rules: rule?.hide_rules ? { ...rule.hide_rules } : null,
    flow_graph: rule?.flow_graph ?? null,
    cover_thumbnail_url: rule?.cover_thumbnail_url ?? null,
    extra_nodes: extraNodes.map((n) => ({ ...n })),
  };
}

export function guidedDraftToRulePayload(
  draft: GuidedFlowDraftState,
  options?: { preserveRawEdits?: boolean },
): CreateCommentDmRuleInput {
  const raw = options?.preserveRawEdits === true;
  const orderedNodes: CommentDmFlowNode[] = [];

  if (draft.follow_gate_enabled) {
    orderedNodes.push({
      node_id: GUIDED_NODE_IDS.followGate,
      type: "follow_gate",
      label: "Verificar seguidor",
      follow_prompt_text: raw ? draft.follow_prompt_text : draft.follow_prompt_text.trim(),
      follow_button_label: raw
        ? draft.follow_button_label
        : draft.follow_button_label.trim().slice(0, 20) || "Já estou seguindo",
      follow_not_following_text: raw ? draft.follow_not_following_text : draft.follow_not_following_text.trim(),
      follow_check_mode: "api_with_fallback",
    });
  }

  if (draft.collect_input_enabled) {
    orderedNodes.push({
      node_id: GUIDED_NODE_IDS.collectInput,
      type: "collect_input",
      label: draft.collect_input_kind === "phone_whatsapp" ? "Coletar WhatsApp" : "Coletar E-mail",
      input_kind: draft.collect_input_kind,
      prompt_text: raw ? draft.collect_prompt_text : draft.collect_prompt_text.trim(),
      invalid_retry_text:
        draft.collect_input_kind === "phone_whatsapp"
          ? "Por favor, envie um número com DDD válido."
          : "Por favor, informe um endereço de e-mail válido.",
      crm_tags: draft.collect_crm_tags.filter(Boolean),
    });
  }

  if (raw || draft.link_dm_text.trim() || draft.link_buttons.length > 0) {
    orderedNodes.push({
      node_id: GUIDED_NODE_IDS.linkDelivery,
      type: "send_message",
      label: "DM com link",
      messages: [raw ? draft.link_dm_text : draft.link_dm_text.trim() || "Aqui está o link:"],
      buttons: draft.link_buttons.slice(0, 3).map((b, idx) => ({
        id: b.id || `link_${idx + 1}`,
        label: raw ? b.label : b.label.trim().slice(0, 20) || "Abrir link",
        kind: b.kind === "postback" ? "postback" : "web_url",
        url: raw ? b.url : b.url?.trim(),
        payload: b.payload,
        target_node_id: b.target_node_id ?? null,
      })),
    });
  }

  if (draft.followup_enabled) {
    orderedNodes.push({
      node_id: GUIDED_NODE_IDS.delayFollowup,
      type: "delay_followup",
      label: "DM de lembrete",
      followup_delay_minutes: Math.max(5, Math.min(1380, Number(draft.followup_delay_minutes) || 60)),
      followup_text: raw ? draft.followup_text : draft.followup_text.trim(),
      cancel_if_clicked: true,
      cancel_if_replied: true,
    });
  }

  for (const extra of draft.extra_nodes) {
    orderedNodes.push({ ...extra });
  }

  for (let i = 0; i < orderedNodes.length; i += 1) {
    const current = orderedNodes[i]!;
    const next = orderedNodes[i + 1];
    if (
      current.node_id === GUIDED_NODE_IDS.followGate ||
      current.node_id === GUIDED_NODE_IDS.collectInput ||
      current.node_id === GUIDED_NODE_IDS.linkDelivery ||
      current.node_id === GUIDED_NODE_IDS.delayFollowup
    ) {
      current.next_node_id = next ? next.node_id : null;
    }
  }

  const firstNodeId = orderedNodes[0]?.node_id ?? null;
  const normalizedPublicReplies = draft.public_replies_enabled
    ? draft.public_replies.map((r) => r.trim()).filter(Boolean)
    : [];

  return {
    conta_id: draft.conta_id ?? null,
    nome: draft.nome.trim() || "Automação Instagram",
    ativo: draft.ativo,
    trigger_type: draft.trigger_type,
    builder_mode: draft.builder_mode,
    folder_id: draft.folder_id,
    match_mode: draft.match_mode,
    keywords: draft.match_mode === "any" ? [] : draft.keywords.map((k) => k.trim()).filter(Boolean),
    negative_keywords: draft.negative_keywords.map((k) => k.trim()).filter(Boolean),
    post_scope: draft.post_scope,
    target_media_ids:
      draft.post_scope === "specific_posts"
        ? draft.target_media_ids.map((id) => id.trim()).filter(Boolean)
        : [],
    include_comment_replies: draft.include_comment_replies,
    allow_live_comments: draft.allow_live_comments,
    reply_once_per_user_per_post: draft.reply_once_per_user_per_post,
    require_human_approval: draft.require_human_approval,
    public_replies: normalizedPublicReplies,
    opening_message: {
      text: raw
        ? draft.welcome_enabled
          ? draft.opening_text
          : draft.link_dm_text
        : draft.welcome_enabled
          ? draft.opening_text.trim() || "Clique abaixo para receber:"
          : draft.link_dm_text.trim() || draft.opening_text.trim() || "Aqui está o link:",
      button_label: raw
        ? draft.welcome_enabled
          ? draft.opening_button_label
          : (draft.link_buttons[0]?.label ?? "")
        : (draft.welcome_enabled
            ? draft.opening_button_label.trim()
            : draft.link_buttons[0]?.label?.trim() || "Acessar"
          ).slice(0, 20) || "Me envie o link",
      button_payload: "open_flow",
      quick_reply_mode: !draft.welcome_enabled,
      next_node_id: firstNodeId,
    },
    flow_nodes: orderedNodes,
    crm_tags: draft.crm_tags.map((t) => t.trim()).filter(Boolean),
    hide_rules: draft.hide_rules,
    flow_graph: draft.flow_graph,
    cooldown_sec: draft.cooldown_sec,
    cover_thumbnail_url: draft.cover_thumbnail_url,
  };
}

export function getGuidedDraftReadinessWarnings(draft: GuidedFlowDraftState): string[] {
  const warnings: string[] = [];
  if (
    draft.trigger_type === "comment" &&
    draft.post_scope === "specific_posts" &&
    draft.target_media_ids.length === 0
  ) {
    warnings.push("Selecione ao menos uma publicação/Reel ou escolha 'qualquer publicação'.");
  }
  if (draft.match_mode !== "any" && draft.keywords.filter((k) => k.trim()).length === 0) {
    warnings.push("Informe pelo menos uma palavra-chave ou escolha 'qualquer palavra'.");
  }
  if (!draft.welcome_enabled && !draft.link_dm_text.trim() && draft.link_buttons.length === 0) {
    warnings.push("Preencha o texto ou adicione um link na DM de entrega.");
  }
  return warnings;
}
