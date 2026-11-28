import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  isStandaloneHrChunk,
  splitMarkdownIntoBubbleChunks,
} from "../src/features/chat/chat-bubble-theme.ts";
import { extractClipboardImageFiles } from "../src/features/chat/chat-paste-helpers.ts";

const WEB_ROOT = resolve(import.meta.dirname, "..");

test("EX48-08 UI: splitMarkdownIntoBubbleChunks descarta --- nas pontas e isola --- interno fora de bolhas", () => {
  assert.deepEqual(splitMarkdownIntoBubbleChunks("\n---\n***\n___\n"), []);

  const sampleAfterTable = [
    "---",
    "",
    "**Detalhes da Direção de Arte**",
    "- Paleta: fundo `#07080C`",
    "",
    "---",
    "",
    "Quer ajustar algum detalhe ou prefere testar uma variação diferente para o feed da semana com foco em conversão?",
    "",
    "---",
  ].join("\n");

  const chunks = splitMarkdownIntoBubbleChunks(sampleAfterTable);
  assert.equal(chunks.length, 3);
  assert.ok(chunks[0]?.includes("Detalhes da Direção de Arte"));
  assert.equal(isStandaloneHrChunk(chunks[1] ?? ""), true);
  assert.ok(chunks[2]?.includes("Quer ajustar algum detalhe"));

  const msgItemSrc = readFileSync(resolve(WEB_ROOT, "src/features/chat/ChatMessageItem.tsx"), "utf8");
  const liveCardsSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/chat/ChatLiveActivityAndCards.tsx"),
    "utf8"
  );
  assert.match(msgItemSrc, /isStandaloneHrChunk/);
  assert.match(msgItemSrc, /<hr/);
  assert.match(liveCardsSrc, /isStandaloneHrChunk/);
  assert.match(liveCardsSrc, /<hr/);
});

test("EX48-08 UI: ModelProviderPopover puxa esforços dinâmicos reais incluindo extra_alto e ComposerAutocomplete expõe /compact", () => {
  const popoverSrc = readFileSync(resolve(WEB_ROOT, "src/components/ModelProviderPopover.tsx"), "utf8");
  assert.match(popoverSrc, /resolveModelSupportedEfforts/);
  assert.match(popoverSrc, /pickCompatibleEffort/);
  assert.match(popoverSrc, /extra_alto:\s*"Extra Alto"/);
  assert.doesNotMatch(
    popoverSrc,
    /\(\["baixo",\s*"medio",\s*"alto"\] as NivelEsforco\[\]\)\.map/,
    "ModelProviderPopover nao deve fixar botoes de esforco ignorando esforcos_suportados"
  );

  const autoSrc = readFileSync(resolve(WEB_ROOT, "src/features/chat/ComposerAutocomplete.tsx"), "utf8");
  assert.match(autoSrc, /id:\s*"compact"/);
  assert.match(autoSrc, /command:\s*"\/compact"/);

  const ctrlSrc = readFileSync(resolve(WEB_ROOT, "src/features/chat/useChatConversationController.ts"), "utf8");
  assert.match(ctrlSrc, /\(\?:compact\|compactar\|novo\)/);
});

test("EX48-08 UI: Ctrl+V extrai imagens da área de transferência e previews aplicam resolveActiveServerUrl", () => {
  const pngBlob = new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
  const textOnly = extractClipboardImageFiles({
    items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
    files: [],
  });
  assert.deepEqual(textOnly, []);

  const pastedFromItems = extractClipboardImageFiles(
    {
      items: [{ kind: "file", type: "image/png", getAsFile: () => pngBlob }],
      files: [],
    },
    1700000000000
  );
  assert.equal(pastedFromItems.length, 1);
  assert.equal(pastedFromItems[0]?.name, "imagem-colada-1700000000000-1.png");
  assert.equal(pastedFromItems[0]?.type, "image/png");

  const jpegBlob = new File([new Uint8Array([255, 216, 255])], "captura-tela.jpg", { type: "image/jpeg" });
  const pastedFromFilesFallback = extractClipboardImageFiles({
    items: [],
    files: [jpegBlob],
  });
  assert.equal(pastedFromFilesFallback.length, 1);
  assert.equal(pastedFromFilesFallback[0]?.name, "captura-tela.jpg");

  const composerSrc = readFileSync(resolve(WEB_ROOT, "src/features/chat/ChatComposerBar.tsx"), "utf8");
  const inspectorSrc = readFileSync(resolve(WEB_ROOT, "src/features/inspector/InspectorHubAndToolsTabs.tsx"), "utf8");
  const vaultSrc = readFileSync(resolve(WEB_ROOT, "src/features/pages/FilesVaultPage.tsx"), "utf8");
  const previewSrc = readFileSync(resolve(WEB_ROOT, "src/features/chat/FilePreviewPanel.tsx"), "utf8");
  const ctrlSrc = readFileSync(resolve(WEB_ROOT, "src/features/chat/useChatConversationController.ts"), "utf8");

  assert.match(composerSrc, /onPaste=\{handlePaste\}/);
  assert.match(composerSrc, /resolveActiveServerUrl\(att\.url\)/);
  assert.match(inspectorSrc, /resolveActiveServerUrl\(arq\.url\)/);
  assert.match(vaultSrc, /resolveActiveServerUrl\(arq\.url\)/);
  assert.match(previewSrc, /resolveActiveServerUrl\(file\.url\)/);
  assert.doesNotMatch(ctrlSrc, /\/api\/arquivos\/arquivo\?path=/);
});

test("EX48-08 UI: registerChatWsHandlers preserva liveRun em mensagens intermediárias e streaming aparece acima dos steps", () => {
  const wsHandlersSrc = readFileSync(resolve(WEB_ROOT, "src/hooks/ws/registerChatWsHandlers.ts"), "utf8");
  const liveCardsSrc = readFileSync(
    resolve(WEB_ROOT, "src/features/chat/ChatLiveActivityAndCards.tsx"),
    "utf8"
  );

  assert.match(wsHandlersSrc, /metadados[\s\S]{0,60}intermediaria/);
  assert.match(wsHandlersSrc, /if\s*\(isIntermediate\)[\s\S]{0,120}streamingText:\s*""/);

  const streamIdx = liveCardsSrc.indexOf("liveRun.streamingText.trim().length > 0");
  const stepsIdx = liveCardsSrc.indexOf("showAgentSteps && liveRun && liveRun.steps.length > 0");
  assert.ok(streamIdx >= 0 && stepsIdx >= 0 && streamIdx < stepsIdx, "streamingText deve renderizar acima dos steps");
});
