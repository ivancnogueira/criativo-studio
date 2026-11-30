import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  guidedDraftToRulePayload,
  isSafeHttpsUrl,
  ruleToGuidedDraft,
} from "../src/features/social-studio/comment-dm/builder/guided-flow-serializer.ts";

const WEB_ROOT = resolve(import.meta.dirname, "..");

test("IG54-01..05: Serializador guiado faz round-trip fiel preservando follow-gate, CRM, links, lembrete e nos extras", () => {
  const draft = ruleToGuidedDraft(null);
  draft.nome = "Auto-DM Guia Completo";
  draft.ativo = true;
  draft.post_scope = "specific_posts";
  draft.target_media_ids = ["17999888777666"];
  draft.keywords = ["eu quero", "link"];
  draft.negative_keywords = ["spam"];
  draft.public_replies_enabled = true;
  draft.public_replies = ["Enviei no Direct!", "Veja suas DMs!"];
  draft.welcome_enabled = true;
  draft.opening_text = "Olá! Toque abaixo para liberar seu acesso.";
  draft.opening_button_label = "Me envie o link";
  draft.follow_gate_enabled = true;
  draft.collect_input_enabled = true;
  draft.collect_input_kind = "email";
  draft.link_dm_text = "Aqui está seu material exclusivo:";
  draft.link_buttons = [
    { id: "b1", label: "ACESSAR AGORA", kind: "web_url", url: "https://seusite.com/guia" },
    { id: "b2", label: "VER BONUS", kind: "web_url", url: "https://seusite.com/bonus" },
  ];
  draft.followup_enabled = true;
  draft.followup_delay_minutes = 120;
  draft.extra_nodes = [
    {
      node_id: "extra_branch_1",
      type: "branch_buttons",
      label: "Menu extra",
      branch_prompt: "Escolha uma opção",
      buttons: [{ id: "opt1", label: "Suporte", kind: "postback", payload: "sup" }],
    },
  ];

  const payload = guidedDraftToRulePayload(draft);
  assert.equal(payload.nome, "Auto-DM Guia Completo");
  assert.equal(payload.target_media_ids?.length, 1);
  assert.equal(payload.public_replies?.length, 2);
  assert.equal(payload.flow_nodes?.length, 5);
  assert.equal(payload.opening_message.next_node_id, payload.flow_nodes?.[0]?.node_id);

  const hydrated = ruleToGuidedDraft(payload);
  assert.equal(hydrated.follow_gate_enabled, true);
  assert.equal(hydrated.collect_input_enabled, true);
  assert.equal(hydrated.collect_input_kind, "email");
  assert.equal(hydrated.link_buttons.length, 2);
  assert.equal(hydrated.link_buttons[0]?.label, "ACESSAR AGORA");
  assert.equal(hydrated.followup_enabled, true);
  assert.equal(hydrated.followup_delay_minutes, 120);
  assert.equal(hydrated.extra_nodes.length, 1);
  assert.equal(hydrated.extra_nodes[0]?.node_id, "extra_branch_1");
});

test("IG54-05: Validador de URL rejeita HTTP, localhost, IP bruto e aceita HTTPS publico", () => {
  assert.equal(isSafeHttpsUrl("https://seusite.com/guia"), true);
  assert.equal(isSafeHttpsUrl("http://seusite.com/guia"), false);
  assert.equal(isSafeHttpsUrl("https://127.0.0.1:3117/arquivo"), false);
  assert.equal(isSafeHttpsUrl("https://192.168.0.10/arquivo"), false);
  assert.equal(isSafeHttpsUrl("https://localhost/teste"), false);
  assert.equal(isSafeHttpsUrl("javascript:alert(1)"), false);
});

test("IG54-01..06: Split-Screen, seletor visual, chips, modal de link e iPhone Preview estao integrados sem <select> nativo", () => {
  const pageSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/CommentDmAutomationPage.tsx"),
    "utf8"
  );
  assert.match(pageSrc, /InstagramAutomationEditorShell/);
  assert.doesNotMatch(pageSrc, /CommentDmRuleEditorModal/);

  const previewSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/preview/InstagramPhoneLivePreview.tsx"),
    "utf8"
  );
  assert.match(previewSrc, /Publicação/);
  assert.match(previewSrc, /Comentários/);
  assert.match(previewSrc, /DM/);

  const dmViewSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/preview/PhoneDmInteractiveView.tsx"),
    "utf8"
  );
  assert.match(dmViewSrc, /setWelcomeClicked/);
  assert.match(dmViewSrc, /setFollowConfirmed/);
  assert.match(dmViewSrc, /setContactSubmitted/);

  const dirs = [
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder"),
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/preview"),
  ];
  for (const dir of dirs) {
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
      const src = readFileSync(resolve(dir, file), "utf8");
      assert.equal(/<select[\s>]/i.test(src), false, `Uso proibido de <select> em ${file}`);
      const lines = src.split(/\r?\n/).length;
      assert.ok(lines <= 500, `Arquivo ${file} excedeu 500L (${lines}L)`);
    }
  }
});
