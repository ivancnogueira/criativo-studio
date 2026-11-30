import type {
  CommentDmFlowNode,
  CommentDmRule,
  CreateCommentDmRuleInput,
} from "@criativo/contracts";
import { isSafeHttpsUrl } from "../builder/guided-flow-serializer.ts";
import {
  deriveGraphEdges,
  GRAPH_OPENING_NODE_ID,
  GRAPH_TRIGGER_NODE_ID,
} from "./flow-graph-compiler.ts";

export interface FlowValidationIssue {
  node_id: string;
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface FlowValidationReport {
  valid: boolean;
  errors: FlowValidationIssue[];
  warnings: FlowValidationIssue[];
}

function detectCycles(nodes: CommentDmFlowNode[], edges: Array<{ source: string; target: string }>): string[] {
  const nodeMap = new Map(nodes.map((n) => [n.node_id, n]));
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.source === GRAPH_TRIGGER_NODE_ID || e.source === GRAPH_OPENING_NODE_ID) continue;
    const list = adj.get(e.source) ?? [];
    list.push(e.target);
    adj.set(e.source, list);
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const cycleNodes: string[] = [];

  const dfs = (u: string) => {
    state.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      if (!nodeMap.has(v)) continue;
      const st = state.get(v) ?? 0;
      if (st === 1) {
        cycleNodes.push(u);
      } else if (st === 0) {
        dfs(v);
      }
    }
    state.set(u, 2);
  };

  for (const node of nodes) {
    if ((state.get(node.node_id) ?? 0) === 0) {
      dfs(node.node_id);
    }
  }
  return Array.from(new Set(cycleNodes));
}

export function validateInstagramFlow(
  rule: CreateCommentDmRuleInput | CommentDmRule,
): FlowValidationReport {
  const errors: FlowValidationIssue[] = [];
  const warnings: FlowValidationIssue[] = [];
  const nodes = Array.isArray(rule.flow_nodes) ? rule.flow_nodes : [];
  const triggerType = rule.trigger_type ?? "comment";

  // 1. Gatilho
  if (
    triggerType === "comment" &&
    rule.post_scope === "specific_posts" &&
    (rule.target_media_ids?.length ?? 0) === 0
  ) {
    errors.push({
      node_id: GRAPH_TRIGGER_NODE_ID,
      severity: "error",
      code: "missing_target_post",
      message: "Selecione pelo menos uma publicação/Reel ou mude o escopo para 'qualquer publicação'.",
    });
  }

  if (
    triggerType !== "story_mention" &&
    triggerType !== "default_reply" &&
    rule.match_mode !== "any" &&
    (rule.keywords?.filter((k) => k.trim()).length ?? 0) === 0
  ) {
    errors.push({
      node_id: GRAPH_TRIGGER_NODE_ID,
      severity: "error",
      code: "missing_keywords",
      message: "Informe ao menos uma palavra-chave ou escolha 'qualquer palavra'.",
    });
  }

  // 2. Mensagem de abertura (Private Reply / Etapa 1)
  const openingText = rule.opening_message?.text?.trim() ?? "";
  const openingBtn = rule.opening_message?.button_label?.trim() ?? "";
  if (!openingText) {
    errors.push({
      node_id: GRAPH_OPENING_NODE_ID,
      severity: "error",
      code: "empty_opening_text",
      message: "A mensagem de abertura da DM não pode estar vazia.",
    });
  } else if (openingText.length > 1000) {
    errors.push({
      node_id: GRAPH_OPENING_NODE_ID,
      severity: "error",
      code: "opening_text_too_long",
      message: `A mensagem de abertura excede o limite oficial da Meta de 1000 caracteres (${openingText.length}).`,
    });
  }

  if (!openingBtn) {
    errors.push({
      node_id: GRAPH_OPENING_NODE_ID,
      severity: "error",
      code: "empty_opening_button",
      message: "O texto do botão CTA de abertura é obrigatório.",
    });
  } else if (openingBtn.length > 20) {
    errors.push({
      node_id: GRAPH_OPENING_NODE_ID,
      severity: "error",
      code: "opening_button_too_long",
      message: `O botão CTA de abertura excede 20 caracteres (${openingBtn.length}/20).`,
    });
  }

  // 3. Validação por nó
  for (const node of nodes) {
    const label = node.label || node.type;
    const textCandidates: string[] = [];
    if (node.messages?.length) textCandidates.push(...node.messages);
    if (node.branch_prompt) textCandidates.push(node.branch_prompt);
    if (node.follow_prompt_text) textCandidates.push(node.follow_prompt_text);
    if (node.follow_not_following_text) textCandidates.push(node.follow_not_following_text);
    if (node.followup_text) textCandidates.push(node.followup_text);
    if (node.prompt_text) textCandidates.push(node.prompt_text);

    for (const txt of textCandidates) {
      if (txt.length > 1000) {
        errors.push({
          node_id: node.node_id,
          severity: "error",
          code: "node_text_too_long",
          message: `O bloco "${label}" possui texto acima de 1000 caracteres (${txt.length}).`,
        });
        break;
      }
    }

    if (node.type === "follow_gate" && (node.follow_button_label?.length ?? 0) > 20) {
      errors.push({
        node_id: node.node_id,
        severity: "error",
        code: "follow_button_too_long",
        message: `O botão do bloco "${label}" excede o limite Meta de 20 caracteres.`,
      });
    }

    const buttons = node.type === "delay_followup" ? (node.followup_buttons ?? []) : (node.buttons ?? []);
    if (buttons.length > 3) {
      errors.push({
        node_id: node.node_id,
        severity: "error",
        code: "too_many_buttons",
        message: `O bloco "${label}" tem ${buttons.length} botões (limite oficial da Meta: 3).`,
      });
    }
    for (const btn of buttons) {
      if (!btn.label?.trim()) {
        errors.push({
          node_id: node.node_id,
          severity: "error",
          code: "empty_button_label",
          message: `Existe um botão sem texto no bloco "${label}".`,
        });
      } else if (btn.label.trim().length > 20) {
        errors.push({
          node_id: node.node_id,
          severity: "error",
          code: "button_label_too_long",
          message: `Botão "${btn.label}" no bloco "${label}" excede 20 caracteres (${btn.label.trim().length}/20).`,
        });
      }
      if (btn.kind === "web_url" && !isSafeHttpsUrl(btn.url ?? "")) {
        errors.push({
          node_id: node.node_id,
          severity: "error",
          code: "unsafe_button_url",
          message: `URL inválida ou insegura no botão "${btn.label || btn.id}" (use HTTPS público, sem IP bruto).`,
        });
      }
    }

    if (node.type === "send_deliverable_card" && node.deliverable_url && !isSafeHttpsUrl(node.deliverable_url)) {
      errors.push({
        node_id: node.node_id,
        severity: "error",
        code: "unsafe_deliverable_url",
        message: `URL do entregável no bloco "${label}" precisa ser HTTPS pública sem IP literal.`,
      });
    }

    if (node.type === "branch_buttons") {
      const hasAnyAction = (node.buttons ?? []).some(
        (b) => (b.kind === "web_url" && Boolean(b.url)) || Boolean(b.target_node_id),
      );
      if (!hasAnyAction && !node.next_node_id) {
        warnings.push({
          node_id: node.node_id,
          severity: "warning",
          code: "branch_without_targets",
          message: `Bloco "${label}" não possui botões conectados a destinos ou links.`,
        });
      }
    }
  }

  // 4. Detecção de ciclos infinitos e nós órfãos
  const edges = deriveGraphEdges(rule.opening_message, nodes);
  const cycleNodeIds = detectCycles(nodes, edges);
  for (const cid of cycleNodeIds) {
    errors.push({
      node_id: cid,
      severity: "error",
      code: "infinite_cycle",
      message: `Ciclo infinito detectado envolvendo o bloco "${cid}". Remova a conexão circular.`,
    });
  }

  const reachable = new Set<string>([GRAPH_TRIGGER_NODE_ID, GRAPH_OPENING_NODE_ID]);
  const queue = [GRAPH_OPENING_NODE_ID];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.source === cur && !reachable.has(e.target)) {
        reachable.add(e.target);
        queue.push(e.target);
      }
    }
  }
  for (const node of nodes) {
    if (!reachable.has(node.node_id)) {
      warnings.push({
        node_id: node.node_id,
        severity: "warning",
        code: "orphan_node",
        message: `O bloco "${node.label || node.type}" está desconectado do fluxo principal.`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
