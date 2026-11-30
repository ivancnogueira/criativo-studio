import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { ptBRMessages } from "../../../packages/i18n/src/locales/pt-BR.ts";
import { enMessages } from "../../../packages/i18n/src/locales/en.ts";
import { esMessages } from "../../../packages/i18n/src/locales/es.ts";

const WEB_ROOT = resolve(import.meta.dirname, "..");

test("IG56-01 + IG56-02: DefaultReplyBasicTab e GuidedFlowStepsPanel cobrem Stories, DM Keyword e Default Reply com Cooldown", () => {
  const basicSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/DefaultReplyBasicTab.tsx"),
    "utf8",
  );
  assert.match(basicSrc, /Default Reply/);
  assert.match(basicSrc, /onUpdateCooldown/);
  assert.match(basicSrc, /Prioridade de Disparo/);

  const stepsSrc =
    readFileSync(
      resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder/GuidedFlowStepsPanel.tsx"),
      "utf8",
    ) +
    "\n" +
    readFileSync(
      resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder/GuidedTriggerSettingsSection.tsx"),
      "utf8",
    );
  assert.match(stepsSrc, /story_reply/);
  assert.match(stepsSrc, /story_mention/);
  assert.match(stepsSrc, /dm_keyword/);
  assert.match(stepsSrc, /default_reply/);
  assert.match(stepsSrc, /CommentModerationCard/);
});

test("IG56-03: CommentModerationCard configura ocultacao de links, telefones, palavras proibidas e apos responder", () => {
  const modSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder/CommentModerationCard.tsx"),
    "utf8",
  );
  assert.match(modSrc, /hide_links/);
  assert.match(modSrc, /hide_phones/);
  assert.match(modSrc, /hide_after_reply/);
  assert.match(modSrc, /hide_keywords/);
  assert.equal(/<select[\s>]/i.test(modSrc), false);
});

test("IG56-05: Preview multi-gatilho, i18n 100% paridade e todos modulos comment-dm <= 500L sem <select>", () => {
  const dmViewSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/preview/PhoneDmInteractiveView.tsx"),
    "utf8",
  );
  assert.match(dmViewSrc, /story_mention/);
  assert.match(dmViewSrc, /story_reply/);
  assert.match(dmViewSrc, /dm_keyword/);
  assert.match(dmViewSrc, /default_reply/);

  const ptKeys = Object.keys(ptBRMessages).sort();
  assert.deepEqual(Object.keys(enMessages).sort(), ptKeys);
  assert.deepEqual(Object.keys(esMessages).sort(), ptKeys);
  assert.ok(ptKeys.includes("commentDm.moderation.autoHide"));
  assert.ok(ptKeys.includes("commentDm.triggers.storyReply"));
  assert.ok(ptKeys.includes("commentDm.triggers.defaultReply"));

  const dirs = [
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm"),
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/builder"),
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/preview"),
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/graph"),
  ];
  for (const dir of dirs) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx"))) continue;
      const src = readFileSync(resolve(dir, entry.name), "utf8");
      assert.equal(/<select[\s>]/i.test(src), false, `Uso proibido de <select> em ${entry.name}`);
      const lines = src.split(/\r?\n/).length;
      assert.ok(lines <= 500, `Modulo ${entry.name} excedeu 500L (${lines}L)`);
    }
  }
});

test("BLOCKER-3 + WARNING-4 + WARNING-6: Simulador envia trigger_type, pagina assina WS comment_dm:updated e tokens/JSDoc limpos", () => {
  const simSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/CommentDmSimulatorCard.tsx"),
    "utf8",
  );
  assert.match(simSrc, /trigger_type:\s*effectiveTrigger/);

  const pageSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/CommentDmAutomationPage.tsx"),
    "utf8",
  );
  assert.match(pageSrc, /subscribeWsEvent\("comment_dm:updated"/);

  const auditBoxSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/MetaWebhookAuditBox.tsx"),
    "utf8",
  );
  assert.doesNotMatch(auditBoxSrc, /border-studio-border/);

  const hubSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/automations/AutomationsHubPage.tsx"),
    "utf8",
  );
  assert.doesNotMatch(hubSrc, /\bBETA\b/);
});
