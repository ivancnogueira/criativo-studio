import type {
  CommentDmFlowNode,
  CommentDmOpeningMessage,
  CreateCommentDmRuleInput,
  DmFlowNodeType,
  FlowGraphData,
  FlowGraphEdge,
  FlowGraphNodePosition,
} from "@criativo/contracts";

export const GRAPH_TRIGGER_NODE_ID = "__trigger__";
export const GRAPH_OPENING_NODE_ID = "__opening__";

const COL_GAP_X = 330;
const ROW_GAP_Y = 200;
const ORIGIN_X = 48;
const ORIGIN_Y = 72;

export function deriveGraphEdges(
  opening: CommentDmOpeningMessage,
  nodes: CommentDmFlowNode[],
): FlowGraphEdge[] {
  const edges: FlowGraphEdge[] = [
    {
      edge_id: `e:${GRAPH_TRIGGER_NODE_ID}->${GRAPH_OPENING_NODE_ID}`,
      source: GRAPH_TRIGGER_NODE_ID,
      source_handle: "trigger",
      target: GRAPH_OPENING_NODE_ID,
    },
  ];

  const nodeIds = new Set(nodes.map((n) => n.node_id));
  const firstTarget =
    opening.next_node_id !== undefined
      ? opening.next_node_id || null
      : (nodes[0]?.node_id ?? null);

  if (firstTarget && nodeIds.has(firstTarget)) {
    edges.push({
      edge_id: `e:${GRAPH_OPENING_NODE_ID}:cta->${firstTarget}`,
      source: GRAPH_OPENING_NODE_ID,
      source_handle: "cta",
      target: firstTarget,
    });
  }

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    if (node.type === "branch_buttons" || node.type === "send_message") {
      for (const btn of node.buttons ?? []) {
        if (btn.kind === "postback" && btn.target_node_id && nodeIds.has(btn.target_node_id)) {
          edges.push({
            edge_id: `e:${node.node_id}:btn:${btn.id}->${btn.target_node_id}`,
            source: node.node_id,
            source_handle: `btn:${btn.id}`,
            target: btn.target_node_id,
          });
        }
      }
      if (node.type === "branch_buttons") {
        if (node.next_node_id && nodeIds.has(node.next_node_id)) {
          edges.push({
            edge_id: `e:${node.node_id}:next->${node.next_node_id}`,
            source: node.node_id,
            source_handle: "next",
            target: node.next_node_id,
          });
        }
        continue;
      }
    }

    const nextTarget =
      node.next_node_id !== undefined
        ? node.next_node_id || null
        : (nodes[i + 1]?.node_id ?? null);

    if (nextTarget && nodeIds.has(nextTarget)) {
      edges.push({
        edge_id: `e:${node.node_id}:next->${nextTarget}`,
        source: node.node_id,
        source_handle: "next",
        target: nextTarget,
      });
    }
  }

  return edges;
}

export function computeTidyInstagramGraph(
  opening: CommentDmOpeningMessage,
  nodes: CommentDmFlowNode[],
  existingGraph?: FlowGraphData | null,
): FlowGraphData {
  const edges = deriveGraphEdges(opening, nodes);
  const allNodeIds = [GRAPH_TRIGGER_NODE_ID, GRAPH_OPENING_NODE_ID, ...nodes.map((n) => n.node_id)];

  const adj = new Map<string, string[]>();
  for (const id of allNodeIds) adj.set(id, []);
  for (const edge of edges) {
    adj.get(edge.source)?.push(edge.target);
  }

  const depth = new Map<string, number>();
  depth.set(GRAPH_TRIGGER_NODE_ID, 0);
  const queue: string[] = [GRAPH_TRIGGER_NODE_ID];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curDepth = depth.get(cur) ?? 0;
    for (const nxt of adj.get(cur) ?? []) {
      if (!depth.has(nxt)) {
        depth.set(nxt, curDepth + 1);
        queue.push(nxt);
      }
    }
  }

  // Nós órfãos ficam na coluna seguinte à profundidade máxima alcançada
  let maxDepth = 1;
  for (const d of depth.values()) {
    if (d > maxDepth) maxDepth = d;
  }
  for (const id of allNodeIds) {
    if (!depth.has(id)) {
      depth.set(id, maxDepth + 1);
    }
  }

  const colBuckets = new Map<number, string[]>();
  for (const id of allNodeIds) {
    const col = depth.get(id) ?? 0;
    const list = colBuckets.get(col) ?? [];
    list.push(id);
    colBuckets.set(col, list);
  }

  const positions: FlowGraphNodePosition[] = [];
  for (const [col, ids] of colBuckets.entries()) {
    ids.forEach((nodeId, rowIdx) => {
      positions.push({
        node_id: nodeId,
        x: ORIGIN_X + col * COL_GAP_X,
        y: ORIGIN_Y + rowIdx * ROW_GAP_Y,
      });
    });
  }

  return {
    positions,
    edges,
    viewport: existingGraph?.viewport ?? { x: 0, y: 0, zoom: 1 },
  };
}

export function buildGraphFromRuleNodes(
  opening: CommentDmOpeningMessage,
  nodes: CommentDmFlowNode[],
  existingGraph?: FlowGraphData | null,
): FlowGraphData {
  const tidy = computeTidyInstagramGraph(opening, nodes, existingGraph);
  if (!existingGraph || !Array.isArray(existingGraph.positions) || existingGraph.positions.length === 0) {
    return tidy;
  }

  const savedById = new Map(existingGraph.positions.map((p) => [p.node_id, p]));
  const mergedPositions: FlowGraphNodePosition[] = tidy.positions.map((autoPos) => {
    const saved = savedById.get(autoPos.node_id);
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      return { node_id: autoPos.node_id, x: saved.x, y: saved.y };
    }
    return autoPos;
  });

  return {
    positions: mergedPositions,
    edges: tidy.edges,
    viewport: existingGraph.viewport ?? { x: 0, y: 0, zoom: 1 },
  };
}

export function applyGraphEdgeToNodes(
  opening: CommentDmOpeningMessage,
  nodes: CommentDmFlowNode[],
  edge: { source: string; source_handle: string; target: string | null },
): { opening: CommentDmOpeningMessage; nodes: CommentDmFlowNode[] } {
  if (edge.source === GRAPH_TRIGGER_NODE_ID) {
    return { opening, nodes };
  }

  if (edge.source === GRAPH_OPENING_NODE_ID) {
    return {
      opening: { ...opening, next_node_id: edge.target },
      nodes,
    };
  }

  const nextNodes = nodes.map((node) => {
    if (node.node_id !== edge.source) return node;
    if (edge.source_handle.startsWith("btn:")) {
      const btnId = edge.source_handle.slice("btn:".length);
      return {
        ...node,
        buttons: (node.buttons ?? []).map((b) =>
          b.id === btnId ? { ...b, target_node_id: edge.target } : b,
        ),
      };
    }
    return {
      ...node,
      next_node_id: edge.target,
    };
  });

  return { opening, nodes: nextNodes };
}

export function removeGraphEdgeFromNodes(
  opening: CommentDmOpeningMessage,
  nodes: CommentDmFlowNode[],
  edge: Pick<FlowGraphEdge, "source" | "source_handle">,
): { opening: CommentDmOpeningMessage; nodes: CommentDmFlowNode[] } {
  return applyGraphEdgeToNodes(opening, nodes, {
    source: edge.source,
    source_handle: edge.source_handle,
    target: null,
  });
}

export const GRAPH_NODE_PALETTE: Array<{ type: DmFlowNodeType; label: string }> = [
  { type: "send_message", label: "Mensagem com Botões/Link" },
  { type: "branch_buttons", label: "Ramificar por Botões" },
  { type: "follow_gate", label: "Verificar Seguidor" },
  { type: "collect_input", label: "Coletar E-mail / WhatsApp" },
  { type: "delay_followup", label: "DM de Lembrete (Follow-up)" },
  { type: "delay", label: "Aguardar (Delay curto)" },
  { type: "send_deliverable_card", label: "Entregável HTTPS" },
  { type: "trigger_workflow", label: "Disparar Fluxo Criativo" },
  { type: "handoff_agent", label: "Transferir para Criativo IA" },
];

export function createDefaultFlowNode(type: DmFlowNodeType): CommentDmFlowNode {
  const id = `node_${type}_${Date.now().toString(36).slice(-5)}`;
  switch (type) {
    case "branch_buttons":
      return {
        node_id: id,
        type,
        label: "Ramificar por Botões",
        branch_prompt: "Escolha uma das opções abaixo:",
        buttons: [
          { id: "opt1", label: "Opção 1", kind: "postback", target_node_id: null },
          { id: "opt2", label: "Opção 2", kind: "postback", target_node_id: null },
        ],
      };
    case "follow_gate":
      return {
        node_id: id,
        type,
        label: "Verificar Seguidor",
        follow_prompt_text: "Siga nosso perfil e confirme no botão abaixo para liberar o acesso!",
        follow_button_label: "Já estou seguindo",
        follow_not_following_text: "Toque em Seguir no topo do perfil e clique novamente.",
        follow_check_mode: "api_with_fallback",
      };
    case "collect_input":
      return {
        node_id: id,
        type,
        label: "Capturar E-mail",
        input_kind: "email",
        prompt_text: "Qual é o seu melhor e-mail?",
        invalid_retry_text: "Por favor, informe um e-mail válido.",
        crm_tags: ["lead_instagram"],
      };
    case "delay_followup":
      return {
        node_id: id,
        type,
        label: "DM de Lembrete",
        followup_delay_minutes: 60,
        followup_text: "Oi! Vi que você ainda não acessou o link. Posso te ajudar?",
        cancel_if_clicked: true,
        cancel_if_replied: true,
      };
    case "delay":
      return { node_id: id, type, label: "Aguardar 5s", delay_seconds: 5 };
    case "send_deliverable_card":
      return { node_id: id, type, label: "Entregável Público", card_title: "Seu material exclusivo", button_text: "Acessar Material" };
    case "trigger_workflow":
      return { node_id: id, type, label: "Fluxo Criativo" };
    case "handoff_agent":
      return { node_id: id, type, label: "Atendimento Criativo IA" };
    default:
      return { node_id: id, type: "send_message", label: "Mensagem DM", messages: ["Aqui está o link solicitado:"], buttons: [] };
  }
}

export interface CompiledNodeOutput {
  handleId: string;
  label: string;
  style?: "button" | "url_button" | "next";
  connectable?: boolean;
}

export interface CompiledNodeDescriptor {
  id: string;
  kind: "trigger" | "opening" | DmFlowNodeType;
  title: string;
  subtitle: string;
  previewText: string;
  outputs: CompiledNodeOutput[];
  allowInput: boolean;
  rawNode?: CommentDmFlowNode;
}

function getFriendlyNodeSubtitle(type: DmFlowNodeType): string {
  switch (type) {
    case "send_message": return "Enviar Mensagem";
    case "branch_buttons": return "Menu de Botões";
    case "follow_gate": return "Verificar Seguidor";
    case "collect_input": return "Capturar Dados (CRM)";
    case "delay_followup": return "Lembrete Inteligente";
    case "delay": return "Aguardar";
    case "send_deliverable_card": return "Cartão de Entregável";
    case "trigger_workflow": return "Fluxo Criativo";
    case "handoff_agent": return "Atendimento IA";
    default: return type;
  }
}

export function describeFlowGraphNodes(ruleSnapshot: CreateCommentDmRuleInput): CompiledNodeDescriptor[] {
  const nodes = ruleSnapshot.flow_nodes ?? [];
  const opening = ruleSnapshot.opening_message;
  const trigSummary =
    ruleSnapshot.trigger_type === "story_mention"
      ? "Menção em Story"
      : ruleSnapshot.trigger_type === "story_reply"
        ? "Resposta em Story"
        : ruleSnapshot.trigger_type === "dm_keyword"
          ? `Palavra DM: ${(ruleSnapshot.keywords ?? []).join(", ") || "qualquer"}`
          : ruleSnapshot.trigger_type === "default_reply"
            ? "Resposta Padrão da DM"
            : `Comentário (${ruleSnapshot.match_mode === "any" ? "qualquer" : (ruleSnapshot.keywords ?? []).join(", ")})`;

  const items: CompiledNodeDescriptor[] = [
    {
      id: GRAPH_TRIGGER_NODE_ID,
      kind: "trigger",
      title: "Gatilho Instagram",
      subtitle: ruleSnapshot.post_scope === "specific_posts" ? "Post específico" : "Escopo amplo",
      previewText: trigSummary,
      outputs: [{ handleId: "trigger", label: "Próximo passo", style: "next", connectable: true }],
      allowInput: false,
    },
    {
      id: GRAPH_OPENING_NODE_ID,
      kind: "opening",
      title: "Abertura DM (7 dias)",
      subtitle: "Private Reply · Abre janela 24h",
      previewText: opening.text,
      outputs: [{ handleId: "cta", label: opening.button_label || "Me envie o link", style: "button", connectable: true }],
      allowInput: true,
    },
  ];

  for (const n of nodes) {
    let preview = "";
    let outputs: CompiledNodeOutput[] = [{ handleId: "next", label: "Próximo passo", style: "next", connectable: true }];
    if (n.type === "send_message") {
      preview = n.messages?.[0] ?? "";
      const buttonOutputs: CompiledNodeOutput[] = (n.buttons ?? []).map((b) => ({
        handleId: `btn:${b.id}`,
        label: b.label || (b.kind === "web_url" ? "Abrir link" : "Botão"),
        style: b.kind === "web_url" ? "url_button" : "button",
        connectable: b.kind === "postback",
      }));
      outputs = [
        ...buttonOutputs,
        { handleId: "next", label: "Próximo passo", style: "next", connectable: true },
      ];
    } else if (n.type === "branch_buttons") {
      preview = n.branch_prompt ?? "Ramificar por botões";
      const buttonOutputs: CompiledNodeOutput[] = (n.buttons ?? []).map((b) => ({
        handleId: `btn:${b.id}`,
        label: b.label || "Opção",
        style: b.kind === "web_url" ? "url_button" : "button",
        connectable: b.kind === "postback",
      }));
      outputs =
        buttonOutputs.length > 0
          ? [...buttonOutputs, { handleId: "next", label: "Próximo passo", style: "next", connectable: true }]
          : [{ handleId: "next", label: "Próximo passo", style: "next", connectable: true }];
    } else if (n.type === "follow_gate") {
      preview = n.follow_prompt_text ?? "Verificar se segue o perfil";
      outputs = [
        { handleId: "follow_preview", label: n.follow_button_label || "Já estou seguindo", style: "button", connectable: false },
        { handleId: "next", label: "Se segue → próximo passo", style: "next", connectable: true },
      ];
    } else if (n.type === "collect_input") {
      preview = n.prompt_text ?? `Capturar ${n.input_kind ?? "dado"}`;
      outputs = [{ handleId: "next", label: "Após salvar no CRM", style: "next", connectable: true }];
    } else if (n.type === "delay_followup") {
      preview = `Após ${n.followup_delay_minutes ?? 60} min: ${n.followup_text ?? ""}`;
    } else if (n.type === "delay") {
      preview = `Aguardar ${n.delay_seconds ?? 5} segundos`;
    } else if (n.type === "send_deliverable_card") {
      preview = n.card_title || n.deliverable_url || "Cartão de entregável HTTPS";
      outputs = [
        { handleId: "deliv_preview", label: n.button_text || "Acessar Material", style: "url_button", connectable: false },
        { handleId: "next", label: "Próximo passo", style: "next", connectable: true },
      ];
    } else if (n.type === "trigger_workflow") {
      preview = n.workflow_id ? `Workflow: ${n.workflow_id}` : "Selecionar Fluxo Criativo";
    } else if (n.type === "handoff_agent") {
      preview = n.handoff_agent_id ? `Criativo IA: ${n.handoff_agent_id}` : "Selecionar Criativo IA";
      outputs = [];
    }
    items.push({
      id: n.node_id,
      kind: n.type,
      title: n.label || getFriendlyNodeSubtitle(n.type),
      subtitle: getFriendlyNodeSubtitle(n.type),
      previewText: preview,
      outputs,
      allowInput: true,
      rawNode: n,
    });
  }
  return items;
}
