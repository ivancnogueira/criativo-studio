import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  applyGraphEdgeToNodes,
  buildGraphFromRuleNodes,
  computeTidyInstagramGraph,
  GRAPH_OPENING_NODE_ID,
} from "../src/features/social-studio/comment-dm/graph/flow-graph-compiler.ts";
import { validateInstagramFlow } from "../src/features/social-studio/comment-dm/graph/flow-graph-validator.ts";
import { INSTAGRAM_AUTOMATION_TEMPLATES } from "../src/features/social-studio/comment-dm/automation-templates.ts";
import {
  applyGraphFlowChange,
  buildAuthoritativeRulePayload,
  createInitialGraphFlowState,
  isGuidedFlowBodyPatch,
} from "../src/features/social-studio/comment-dm/builder/flow-editor-state.ts";
import { ruleToGuidedDraft } from "../src/features/social-studio/comment-dm/builder/guided-flow-serializer.ts";

const WEB_ROOT = resolve(import.meta.dirname, "..");

test("IG55-01: Compilador de grafo deriva arestas por botao, organiza Tidy e sincroniza edges para target_node_id", () => {
  const opening = {
    text: "Oi! Clique abaixo:",
    button_label: "Comecar",
    next_node_id: "fg_1",
  };
  const nodes = [
    { node_id: "fg_1", type: "follow_gate", label: "Seguir", next_node_id: "br_1" },
    {
      node_id: "br_1",
      type: "branch_buttons",
      label: "Escolha",
      branch_prompt: "Qual material?",
      buttons: [
        { id: "b1", label: "Guia", kind: "postback", target_node_id: "m_1" },
        { id: "b2", label: "Video", kind: "postback", target_node_id: null },
      ],
    },
    { node_id: "m_1", type: "send_message", label: "Entrega Guia", messages: ["Aqui o guia!"], next_node_id: "fup_1" },
    { node_id: "m_2", type: "send_message", label: "Entrega Video", messages: ["Aqui o video!"], next_node_id: null },
    { node_id: "fup_1", type: "delay_followup", label: "Lembrete", followup_delay_minutes: 60, followup_text: "Lembrete!" },
  ];

  const tidy = computeTidyInstagramGraph(opening, nodes);
  assert.equal(tidy.positions.length, 7); // __trigger__, __opening__ + 5 nos
  assert.ok(tidy.edges.some((e) => e.source === GRAPH_OPENING_NODE_ID && e.target === "fg_1"));
  assert.ok(tidy.edges.some((e) => e.source === "br_1" && e.source_handle === "btn:b1" && e.target === "m_1"));

  // Conecta b2 -> m_2
  const updated = applyGraphEdgeToNodes(opening, nodes, {
    source: "br_1",
    source_handle: "btn:b2",
    target: "m_2",
  });
  const brNode = updated.nodes.find((n) => n.node_id === "br_1");
  assert.equal(brNode?.buttons?.find((b) => b.id === "b2")?.target_node_id, "m_2");

  const rebuilt = buildGraphFromRuleNodes(updated.opening, updated.nodes, tidy);
  assert.ok(rebuilt.edges.some((e) => e.source === "br_1" && e.source_handle === "btn:b2" && e.target === "m_2"));
});

test("IG55-06: Validador bloqueia limites Meta (>20 chars botao, >1000 texto), URL IP/HTTP e ciclo infinito, aceitando fluxo valido", () => {
  const invalidRule = {
    nome: "Fluxo Invalido",
    match_mode: "contains",
    keywords: ["link"],
    post_scope: "specific_posts",
    target_media_ids: [],
    opening_message: {
      text: "A".repeat(1005),
      button_label: "Texto muito maior que vinte caracteres",
      next_node_id: "n1",
    },
    flow_nodes: [
      {
        node_id: "n1",
        type: "send_message",
        messages: ["Oi"],
        buttons: [
          { id: "x1", label: "Abrir", kind: "web_url", url: "https://127.0.0.1:3117/leak" },
        ],
        next_node_id: "n2",
      },
      {
        node_id: "n2",
        type: "send_message",
        messages: ["Loop"],
        next_node_id: "n1",
      },
    ],
  };

  const badReport = validateInstagramFlow(invalidRule);
  assert.equal(badReport.valid, false);
  const codes = new Set(badReport.errors.map((e) => e.code));
  assert.ok(codes.has("missing_target_post"));
  assert.ok(codes.has("opening_text_too_long"));
  assert.ok(codes.has("opening_button_too_long"));
  assert.ok(codes.has("unsafe_button_url"));
  assert.ok(codes.has("infinite_cycle"));

  const validRule = {
    nome: "Fluxo Valido",
    match_mode: "contains",
    keywords: ["link"],
    post_scope: "all_posts",
    target_media_ids: [],
    opening_message: {
      text: "Oi! Clique abaixo para receber o link.",
      button_label: "Quero o link",
      next_node_id: "ok1",
    },
    flow_nodes: [
      {
        node_id: "ok1",
        type: "send_message",
        messages: ["Aqui está:"],
        buttons: [{ id: "b1", label: "ACESSAR", kind: "web_url", url: "https://seusite.com/guia" }],
        next_node_id: null,
      },
    ],
  };
  const okReport = validateInstagramFlow(validRule);
  assert.equal(okReport.valid, true);
  assert.equal(okReport.errors.length, 0);
});

test("IG55-02 + IG55-03: Canvas Visual, Inspetor completo de branch_buttons e integracao no Editor Shell sem <select> e <= 500L", () => {
  const shellSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder/InstagramAutomationEditorShell.tsx"),
    "utf8"
  );
  assert.match(shellSrc, /InstagramFlowGraphCanvas/);
  assert.match(shellSrc, /validateInstagramFlow/);

  const inspectorSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/graph/InstagramFlowInspector.tsx"),
    "utf8"
  );
  const inspectorBtnsSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/graph/InstagramFlowInspectorButtons.tsx"),
    "utf8"
  );
  assert.match(inspectorSrc, /branch_buttons/);
  assert.match(inspectorBtnsSrc, /target_node_id/);
  assert.match(inspectorSrc, /follow_gate/);
  assert.match(inspectorSrc, /delay_followup/);

  const graphDir = resolve(WEB_ROOT, "src/features/social-studio/comment-dm/graph");
  for (const file of readdirSync(graphDir)) {
    if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
    const src = readFileSync(resolve(graphDir, file), "utf8");
    assert.equal(/<select[\s>]/i.test(src), false, `Uso proibido de <select> em ${file}`);
    const lines = src.split(/\r?\n/).length;
    assert.ok(lines <= 500, `Arquivo ${file} excedeu 500L (${lines}L)`);
  }
});

test("BLOCKER-1 + WARNING-5: Estado lossless preserva Template 5 (dm_keyword_assistant), IDs, arestas e campos do Inspetor + botao Simular no Editor Shell", () => {
  const tpl5 = INSTAGRAM_AUTOMATION_TEMPLATES.find((t) => t.id === "dm_keyword_assistant");
  assert.ok(tpl5, "Template dm_keyword_assistant deve existir");

  const tpl5Payload = tpl5.buildPayload(null);
  const draft = ruleToGuidedDraft(tpl5Payload);
  const initialGraph = createInitialGraphFlowState(tpl5Payload);
  assert.ok(initialGraph, "Template com nos deve inicializar estado autoritativo do grafo");

  // 1. Snapshot inicial preserva 100% da topologia original sem renomear para guided_*
  const snap0 = buildAuthoritativeRulePayload(draft, initialGraph);
  assert.equal(snap0.opening_message.next_node_id, "node_branch_1");
  assert.ok(snap0.flow_nodes?.some((n) => n.node_id === "node_planos"));
  assert.ok(snap0.flow_nodes?.some((n) => n.node_id === "node_duvida"));
  const branch = snap0.flow_nodes?.find((n) => n.node_id === "node_branch_1");
  assert.equal(branch?.buttons?.find((b) => b.id === "opt_1")?.target_node_id, "node_planos");

  // 2. Edicao no Grafo adicionando nos com campos exclusivos do Inspetor nao sofre round-trip destrutivo
  const editedNodes = [
    ...(snap0.flow_nodes ?? []),
    {
      node_id: "custom_fg_strict",
      type: "follow_gate",
      label: "Gate Estrito",
      follow_check_mode: "button_confirm",
      next_node_id: "custom_fup",
    },
    {
      node_id: "custom_fup",
      type: "delay_followup",
      label: "Lembrete VIP",
      followup_delay_minutes: 45,
      followup_text: "Volte para concluir!",
      cancel_if_clicked: true,
      cancel_if_replied: true,
      followup_buttons: [{ id: "fb1", label: "Abrir", kind: "web_url", url: "https://seusite.com/vip" }],
      next_node_id: null,
    },
    {
      node_id: "custom_multi_msg",
      type: "send_message",
      label: "Variacoes",
      messages: ["Variacao 1", "Variacao 2"],
      next_node_id: null,
    },
  ];
  const afterEdit = applyGraphFlowChange({
    draft,
    prevGraphFlow: initialGraph,
    patch: { flow_nodes: editedNodes },
  });

  // Trocar modo para guided ou editar nome/keywords nao invalida o grafo
  assert.equal(isGuidedFlowBodyPatch({ builder_mode: "guided", nome: "Novo nome", keywords: ["teste"] }), false);
  const finalPayload = buildAuthoritativeRulePayload(
    { ...afterEdit.nextDraft, builder_mode: "guided", nome: "Assistente VIP" },
    afterEdit.nextGraphFlow,
  );
  assert.equal(finalPayload.nome, "Assistente VIP");
  const fg = finalPayload.flow_nodes?.find((n) => n.node_id === "custom_fg_strict");
  assert.equal(fg?.follow_check_mode, "button_confirm");
  assert.equal(fg?.label, "Gate Estrito");
  const fup = finalPayload.flow_nodes?.find((n) => n.node_id === "custom_fup");
  assert.equal(fup?.cancel_if_clicked, true);
  assert.equal(fup?.cancel_if_replied, true);
  assert.equal(fup?.followup_buttons?.length, 1);
  const multi = finalPayload.flow_nodes?.find((n) => n.node_id === "custom_multi_msg");
  assert.deepEqual(multi?.messages, ["Variacao 1", "Variacao 2"]);

  // WARNING-5 + NEW-WARNING-2: Botao Simular no Editor Shell e preservacao de messages[1..n] no Inspetor
  const shellSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder/InstagramAutomationEditorShell.tsx"),
    "utf8",
  );
  assert.match(shellSrc, /CommentDmSimulatorCard/);
  assert.match(shellSrc, /Simular/);
  const inspectorSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/graph/InstagramFlowInspector.tsx"),
    "utf8",
  );
  assert.match(inspectorSrc, /node\.messages\?\.slice\(1\)/);
});
