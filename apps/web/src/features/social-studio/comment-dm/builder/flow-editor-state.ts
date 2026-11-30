import type {
  CommentDmFlowNode,
  CommentDmOpeningMessage,
  CommentDmRule,
  CreateCommentDmRuleInput,
  FlowGraphData,
} from "@criativo/contracts";
import {
  guidedDraftToRulePayload,
  ruleToGuidedDraft,
  type GuidedFlowDraftState,
} from "./guided-flow-serializer.ts";

export interface AuthoritativeGraphFlowState {
  opening_message: CommentDmOpeningMessage;
  flow_nodes: CommentDmFlowNode[];
  flow_graph: FlowGraphData | null;
}

const GUIDED_FLOW_BODY_KEYS = new Set<keyof GuidedFlowDraftState>([
  "welcome_enabled",
  "opening_text",
  "opening_button_label",
  "follow_gate_enabled",
  "follow_prompt_text",
  "follow_button_label",
  "follow_not_following_text",
  "collect_input_enabled",
  "collect_input_kind",
  "collect_prompt_text",
  "collect_crm_tags",
  "link_dm_text",
  "link_buttons",
  "followup_enabled",
  "followup_delay_minutes",
  "followup_text",
  "extra_nodes",
]);

function cloneFlow<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Inicializa o estado autoritativo de grafo quando a regra/template já traz
 * `opening_message` + nós ou estrutura visual própria, evitando qualquer
 * perda silenciosa de IDs, arestas ou campos exclusivos do Inspetor.
 */
export function createInitialGraphFlowState(
  rule: CommentDmRule | CreateCommentDmRuleInput | null,
): AuthoritativeGraphFlowState | null {
  if (!rule?.opening_message) return null;
  const hasNodes = Array.isArray(rule.flow_nodes) && rule.flow_nodes.length > 0;
  const hasGraph = Boolean(rule.flow_graph);
  if (!hasNodes && !hasGraph && rule.builder_mode !== "graph") {
    return null;
  }
  return {
    opening_message: cloneFlow(rule.opening_message),
    flow_nodes: cloneFlow(rule.flow_nodes ?? []),
    flow_graph: rule.flow_graph ? cloneFlow(rule.flow_graph) : null,
  };
}

/**
 * Identifica se um patch de formulário altera o corpo do fluxo Guiado
 * (passos de abertura, follow-gate, coleta, entrega ou lembrete).
 * Alterações apenas de metadados, gatilho, keywords, escopo de posts,
 * moderação ou troca de aba (`builder_mode`) NÃO invalidam o Grafo Visual.
 */
export function isGuidedFlowBodyPatch(patch: Partial<GuidedFlowDraftState>): boolean {
  return (Object.keys(patch) as Array<keyof GuidedFlowDraftState>).some((key) =>
    GUIDED_FLOW_BODY_KEYS.has(key),
  );
}

/**
 * Aplica uma edição vinda do Canvas/Inspetor Visual diretamente sobre o estado
 * autoritativo do grafo (sem renomear IDs nem reescrever arestas) e sincroniza
 * apenas os campos de prévia no `draft` para o iPhone Live Preview.
 */
export function applyGraphFlowChange(input: {
  draft: GuidedFlowDraftState;
  prevGraphFlow: AuthoritativeGraphFlowState | null;
  patch: {
    opening_message?: CommentDmOpeningMessage;
    flow_nodes?: CommentDmFlowNode[];
    flow_graph?: FlowGraphData;
  };
}): {
  nextDraft: GuidedFlowDraftState;
  nextGraphFlow: AuthoritativeGraphFlowState;
} {
  const basePayload = buildAuthoritativeRulePayload(input.draft, input.prevGraphFlow, {
    preserveRawEdits: true,
  });

  const nextGraphFlow: AuthoritativeGraphFlowState = {
    opening_message: input.patch.opening_message
      ? cloneFlow(input.patch.opening_message)
      : cloneFlow(basePayload.opening_message),
    flow_nodes: input.patch.flow_nodes
      ? cloneFlow(input.patch.flow_nodes)
      : cloneFlow(basePayload.flow_nodes ?? []),
    flow_graph:
      input.patch.flow_graph !== undefined
        ? cloneFlow(input.patch.flow_graph)
        : basePayload.flow_graph
          ? cloneFlow(basePayload.flow_graph)
          : null,
  };

  const mergedForPreview: CreateCommentDmRuleInput = {
    ...basePayload,
    opening_message: nextGraphFlow.opening_message,
    flow_nodes: nextGraphFlow.flow_nodes,
    flow_graph: nextGraphFlow.flow_graph,
  };
  const syncedDraft = ruleToGuidedDraft(mergedForPreview);
  syncedDraft.rule_id = input.draft.rule_id;
  syncedDraft.builder_mode = input.draft.builder_mode;
  syncedDraft.nome = input.draft.nome;
  syncedDraft.ativo = input.draft.ativo;

  return {
    nextDraft: syncedDraft,
    nextGraphFlow,
  };
}

function finalizeOpeningMessage(
  opening: CommentDmOpeningMessage,
  preserveRawEdits: boolean,
): CommentDmOpeningMessage {
  if (preserveRawEdits) return opening;
  return {
    ...opening,
    text: opening.text.trim(),
    button_label: (opening.button_label ?? "").trim(),
    button_payload: opening.button_payload?.trim() || undefined,
    quick_reply_mode: opening.quick_reply_mode ?? false,
    next_node_id: opening.next_node_id ?? null,
  };
}

function finalizeFlowNodes(
  nodes: CommentDmFlowNode[],
  preserveRawEdits: boolean,
): CommentDmFlowNode[] {
  if (preserveRawEdits) return nodes;
  return nodes.map((node) => ({
    ...node,
    label: node.label?.trim() || node.label,
    messages: node.messages?.map((m) => m.trim()).filter(Boolean),
    follow_prompt_text: node.follow_prompt_text?.trim() || node.follow_prompt_text,
    follow_button_label: node.follow_button_label?.trim() || node.follow_button_label,
    follow_not_following_text:
      node.follow_not_following_text?.trim() || node.follow_not_following_text,
    prompt_text: node.prompt_text?.trim() || node.prompt_text,
    invalid_retry_text: node.invalid_retry_text?.trim() || node.invalid_retry_text,
    branch_prompt: node.branch_prompt?.trim() || node.branch_prompt,
    followup_text: node.followup_text?.trim() || node.followup_text,
    buttons: node.buttons?.map((b) => ({
      ...b,
      label: b.label.trim(),
      url: b.url?.trim() || undefined,
      payload: b.payload?.trim() || undefined,
      target_node_id: b.target_node_id ?? null,
    })),
    followup_buttons: node.followup_buttons?.map((b) => ({
      ...b,
      label: b.label.trim(),
      url: b.url?.trim() || undefined,
      payload: b.payload?.trim() || undefined,
      target_node_id: b.target_node_id ?? null,
    })),
  }));
}

/**
 * Monta o payload final da regra combinando gatilho/metadados do `draft` com a
 * topologia lossless de `graphFlow` (quando ativa), sem jamais destruir IDs,
 * arestas customizadas ou propriedades exclusivas do Inspetor Visual.
 */
export function buildAuthoritativeRulePayload(
  draft: GuidedFlowDraftState,
  graphFlow: AuthoritativeGraphFlowState | null,
  options?: { preserveRawEdits?: boolean },
): CreateCommentDmRuleInput {
  const base = guidedDraftToRulePayload(draft, options);
  if (!graphFlow) return base;
  const preserveRaw = Boolean(options?.preserveRawEdits);
  return {
    ...base,
    opening_message: finalizeOpeningMessage(graphFlow.opening_message, preserveRaw),
    flow_nodes: finalizeFlowNodes(graphFlow.flow_nodes, preserveRaw),
    flow_graph: graphFlow.flow_graph,
  };
}

export function buildRuleForSimulator(
  ruleId: string,
  draft: GuidedFlowDraftState,
  snapshot: CreateCommentDmRuleInput,
): CommentDmRule {
  return {
    ...snapshot,
    rule_id: ruleId,
    conta_id: draft.conta_id ?? "principal",
    ativo: draft.ativo,
    post_scope: snapshot.post_scope ?? "all_posts",
    target_media_ids: snapshot.target_media_ids ?? [],
    keywords: snapshot.keywords ?? [],
    negative_keywords: snapshot.negative_keywords ?? [],
    include_comment_replies: snapshot.include_comment_replies ?? false,
    allow_live_comments: snapshot.allow_live_comments ?? false,
    reply_once_per_user_per_post: snapshot.reply_once_per_user_per_post ?? true,
    require_human_approval: snapshot.require_human_approval ?? false,
    public_replies: snapshot.public_replies ?? [],
    flow_nodes: snapshot.flow_nodes ?? [],
    crm_tags: snapshot.crm_tags ?? [],
    criado_em: "",
    atualizado_em: "",
  };
}
