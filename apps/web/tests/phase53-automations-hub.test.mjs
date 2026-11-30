import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const WEB_ROOT = resolve(import.meta.dirname, "..");

test("IG53-01: CommentDmAutomationPage ocupa largura total (sem max-w-* mx-auto) e expoe sub-navegacao estilo ManyChat", () => {
  const pageSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/CommentDmAutomationPage.tsx"),
    "utf8"
  );
  assert.doesNotMatch(pageSrc, /max-w-[^\s"']+.*mx-auto|mx-auto.*max-w-/);
  assert.match(pageSrc, /commentDm\.nav\.myAutomations/);
  assert.match(pageSrc, /commentDm\.nav\.basic/);
  assert.match(pageSrc, /commentDm\.tab\.deliverables/);
  assert.match(pageSrc, /commentDm\.nav\.connection/);
  assert.match(pageSrc, /commentDm\.tab\.simulator/);
  assert.match(pageSrc, /commentDm\.tab\.approvalsLogs/);
});

test("IG53-02: Central Minhas Automacoes oferece busca, filtros de gatilho/status, pastas, lixeira e alternancia Lista/Grade", () => {
  const listSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/AutomationsListSection.tsx"),
    "utf8"
  );
  const foldersSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/AutomationFoldersBar.tsx"),
    "utf8"
  );
  assert.match(listSrc, /viewMode/);
  assert.match(listSrc, /triggerFilter/);
  assert.match(listSrc, /statusFilter/);
  assert.match(foldersSrc, /Nova Pasta|newFolder/i);
  assert.match(foldersSrc, /Lixeira|trash/i);
  assert.equal(/<select[\s>]/i.test(listSrc), false);
  assert.equal(/<select[\s>]/i.test(foldersSrc), false);
});

test("IG53-03: AutomationRowCard exibe badges LIVE/PAUSADA, miniatura real, Execucoes, CTR e acoes de duplicar/lixeira/restaurar", () => {
  const cardSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/AutomationRowCard.tsx"),
    "utf8"
  );
  assert.match(cardSrc, /LIVE/);
  assert.match(cardSrc, /PAUSADA/);
  assert.match(cardSrc, /metrics\?\.executions|Execu/);
  assert.match(cardSrc, /ctr_pct|CTR/);
  assert.match(cardSrc, /cover_thumbnail_url/);
  assert.match(cardSrc, /onDuplicate/);
  assert.match(cardSrc, /onRestore/);
  assert.match(cardSrc, /onTrashOrPurge/);
});

test("IG53-04: Galeria de templates oferece 5 templates prontos + opcao do zero sem dados pessoais reais", () => {
  const tplSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/automation-templates.ts"),
    "utf8"
  );
  const modalSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/NewAutomationTemplateModal.tsx"),
    "utf8"
  );
  const ids = tplSrc.match(/id:\s*"[a-z0-9_-]+"/g) ?? [];
  assert.ok(ids.length >= 5, `Esperados >= 5 templates, encontrados ${ids.length}`);
  assert.match(tplSrc, /buildBlankRulePayload/);
  assert.match(modalSrc, /INSTAGRAM_AUTOMATION_TEMPLATES/);
  assert.match(modalSrc, /buildBlankRulePayload|Começar do zero|Comecar do zero/);
});

test("IG53-05: Painel de Conexao exibe saude da integracao Meta, avatar, botao Sincronizar Agora e dominio publico opcional", () => {
  const connSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/social-studio/comment-dm/CommentDmConnectionAndSimulator.tsx"),
    "utf8"
  );
  assert.match(connSrc, /commentDmApi\.syncNow/);
  assert.match(connSrc, /Sincronizar Coment/);
  assert.match(connSrc, /public_https_domain/);
  assert.match(connSrc, /resolveActiveServerUrl/);
});
