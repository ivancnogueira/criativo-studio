import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import type { AnexoChat } from "@criativo/contracts";
import { resolveStudioPaths } from "../src/config/app-paths.ts";
import { LAZY_META_TOOLS_SCHEMA, LazyToolRouter } from "../src/engine/tools/lazy-tool-router.ts";
import type { LicenseClientService } from "../src/license/license-service.ts";
import {
  sanitizeJsonSchemaForGemini,
  validateGeminiToolSchema,
} from "../src/mcp/gemini-schema-sanitizer.ts";
import {
  buildLazyMcpToolCatalog,
  formatMcpToolsListPayload,
} from "../src/mcp/mcp-lazy-catalog.ts";
import { AcpProcessConnection } from "../src/providers/antigravity-acp-connection.ts";
import {
  ANTIGRAVITY_ACTION_DISABLED_TOOLS,
  ANTIGRAVITY_LIGHT_DISABLED_TOOLS,
  resolveAcpModelSelection,
} from "../src/providers/antigravity-acp-helpers.ts";
import { AntigravityAcpService } from "../src/providers/antigravity-acp-service.ts";
import {
  clearAntigravityAccountCooldowns,
  executeAntigravityCodeAssistGenerate,
  isAntigravityAccountFailoverError,
  isAntigravityVerificationRequiredText,
} from "../src/providers/antigravity/codeassist-executor.ts";
import { GENERATE_TIMEOUT_MS } from "../src/providers/antigravity/live-types.ts";
import {
  buildGroupedAcpModels,
  hydrateFallbackAccountsWithCachedQuotas,
  mapAcpEffortSuffix,
  sortSupportedEfforts,
} from "../src/providers/antigravity/quota-helpers.ts";
import { buildClaudeCliArgs } from "../src/providers/cli-oauth/claude-session-settings.ts";
import { codexAppServerPool } from "../src/providers/cli-oauth/codex-app-server-client.ts";
import { mapCodexModelsResponseToInfo } from "../src/providers/cli-oauth/codex-models-http.ts";
import {
  buildCodexConfigOverrideArgs,
  buildCodexThreadStartParams,
  buildCodexTurnInput,
  CODEX_UNFIT_SKILLS,
  extractCodexToolDisplayName,
  extractCodexToolErrorDetails,
  isCodexToolItemType,
  resolveCodexServerApprovalResponse,
} from "../src/providers/cli-oauth/codex-prompt-settings.ts";
import { createDaemonServer } from "../src/server/daemon-server.ts";
import {
  extractVideoRefFromInteractionPayload,
  generateVideoTool,
} from "../src/engine/tools/generate-video.ts";
import { BrowserFileChooserManager } from "../src/engine/tools/browser/browser-file-chooser.ts";
import { TranscriptionService } from "../src/voice/transcription-service.ts";
import {
  captureStrayGeneratedImagesFromMarkdown,
  isSafeIntermediateSpeech,
  stripFlushedIntermediatePrefix,
  syncTurnGeneratedMediaAttachments,
} from "../src/server/routes/agent-enrichment-helpers.ts";
import { generateAgentChatReply } from "../src/server/routes/agent-reply-runner.ts";
import { executeAgentConversationTurn } from "../src/server/routes/agent-turn-executor.ts";
import {
  compactRecentHistory,
  hasExplicitVisualGenerationIntent,
  isGreetingOrCapabilityQuestion,
} from "../src/server/routes/chat-routing-helpers.ts";
import { planTurnContext, resolveModelContextBudget } from "../src/server/turn-context-planner.ts";
import { OpenCodeLiveService } from "../src/providers/opencode-live-service.ts";
import {
  isLegacyNpmRuntime,
  resolveManagedProviderRuntime,
  unwrapNpmNativeBinary,
} from "../src/providers/provider-runtime-resolver.ts";
import {
  ensureIsolatedLightCwd,
  mapEffortToCliLevel,
  resolveUniversalTurnPolicy,
} from "../src/providers/universal-turn-policy.ts";
import { AutoUpdateService } from "../src/updater/auto-update-service.ts";
import { GeminiProvider } from "../src/engine/providers/gemini-provider.ts";
import type { VaultService } from "../src/vault/vault-service.ts";
import type { WebSocketHub } from "../src/server/websocket-hub.ts";
import {
  cleanupOldUpdateArtifacts,
  launchNativeUpdateAndRelaunch,
} from "../../desktop/src/update-relauncher.ts";

function createMockLicense(): LicenseClientService {
  return {
    hubBaseUrl: "https://painel.criativo.test",
    isBypassedForTests: () => false,
    getStatus: () => ({
      valid: true,
      status: "active",
      license_key: "CRV-TEST-4807",
      plan_tier: "agencia_ilimitada",
      max_servers: -1,
      max_machines: 10,
      upgrades: ["video", "whatsapp", "carousel", "ads"],
      expires_at: null,
      offline_grace_until: null,
      last_verified_at: new Date().toISOString(),
      machine_id: "mach-48-07",
      server_id: "srv-48-07",
      error_code: null,
      error_message: null,
    }),
    getCredentialHeaders: () => ({
      "x-criativo-license-key": "CRV-TEST-4807",
      "x-criativo-machine-id": "mach-48-07",
    }),
  } as unknown as LicenseClientService;
}

test("EX48-07 UniversalTurnPolicy aplica redução uniforme de histórico, esforço, ferramentas e cwd isolado", () => {
  const lightWeb = resolveUniversalTurnPolicy({
    turnMode: "light",
    configuredEffort: "alto",
    channelOrigin: "web",
    agentName: "Estrategista",
    promptBase: "Persona enxuta.",
    studioToolsPromptGuidance: "\nFerramentas: web_search, meta_publicar",
  });
  assert.equal(lightWeb.mode, "light");
  assert.equal(lightWeb.historyLimit, 4);
  assert.equal(lightWeb.historyMaxChars, 2000);
  assert.equal(lightWeb.effectiveEffort, "alto");
  assert.equal(lightWeb.cliEffort, "high");
  assert.equal(lightWeb.includeTools, false);
  assert.equal(lightWeb.includeMcpServers, false);
  assert.equal(lightWeb.isolateCwd, true);
  assert.equal(lightWeb.maxOutputTokens, 384);
  assert.equal(lightWeb.systemPrompt.includes("Ferramentas:"), false);

  const lightDefaultEffort = resolveUniversalTurnPolicy({
    turnMode: "light",
    configuredEffort: undefined,
    channelOrigin: "web",
    agentName: "Estrategista",
    promptBase: "Persona enxuta.",
  });
  assert.equal(lightDefaultEffort.effectiveEffort, "baixo");
  assert.equal(lightDefaultEffort.cliEffort, "low");

  const actionWpp = resolveUniversalTurnPolicy({
    turnMode: "action",
    configuredEffort: "medio",
    channelOrigin: "whatsapp",
    agentName: "Estrategista",
    promptBase: "Persona ativa.",
    studioToolsPromptGuidance: "\nFerramentas: tool_search",
  });
  assert.equal(actionWpp.mode, "action");
  assert.equal(actionWpp.historyLimit, 20);
  assert.equal(actionWpp.historyMaxChars, 0);
  assert.equal(actionWpp.effectiveEffort, "medio");
  assert.equal(actionWpp.cliEffort, "medium");
  assert.equal(actionWpp.includeTools, true);
  assert.equal(actionWpp.includeMcpServers, true);
  assert.equal(actionWpp.isolateCwd, false);
  assert.equal(actionWpp.maxOutputTokens, undefined);
  assert.ok(actionWpp.systemPrompt.includes("Ferramentas: tool_search"));

  assert.equal(mapEffortToCliLevel("baixo"), "low");
  assert.equal(mapEffortToCliLevel("médio"), "medium");
  assert.equal(mapEffortToCliLevel("extra_alto"), "xhigh");
  assert.equal(mapEffortToCliLevel("xhigh"), "xhigh");

  const tempRoot = mkdtempSync(join(tmpdir(), "crv-light-cwd-"));
  try {
    const isolated = ensureIsolatedLightCwd(tempRoot);
    assert.ok(existsSync(isolated));
    assert.ok(isolated.endsWith(".light-cwd"));
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("EX48-07 Claude CLI args em modo light adicionam --setting-sources e --effort low com fallback minimalCompat", () => {
  const lightArgs = buildClaudeCliArgs({
    targetModel: "claude-sonnet-4-6",
    turnMode: "light",
    systemPrompt: "Breve",
  });
  const settingIdx = lightArgs.indexOf("--setting-sources");
  assert.ok(settingIdx >= 0);
  assert.equal(lightArgs[settingIdx + 1], "");
  const effortIdx = lightArgs.indexOf("--effort");
  assert.ok(effortIdx >= 0);
  assert.equal(lightArgs[effortIdx + 1], "low");
  assert.equal(lightArgs.includes("--mcp-config"), false);

  const compatArgs = buildClaudeCliArgs({
    targetModel: "claude-sonnet-4-6",
    turnMode: "light",
    systemPrompt: "Breve",
    minimalCompat: true,
  });
  assert.equal(compatArgs.includes("--setting-sources"), false);
  assert.equal(compatArgs.includes("--effort"), false);
});

test("EX48-07 Windows native unwrap resolve vendor/<arch>/bin/codex.exe, claude-code-win32 e evita migração desnecessária", () => {
  if (process.platform !== "win32") return;
  const tempRoot = mkdtempSync(join(tmpdir(), "crv-ex4807-win-"));
  try {
    const archTriple =
      process.arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
    const codexPlatPkg = process.arch === "arm64" ? "@openai/codex-win32-arm64" : "@openai/codex-win32-x64";
    const codexBase = join(tempRoot, "CriativoStudio", "provider-runtimes", "codex");
    const codexCmd = join(codexBase, "npm", "node_modules", ".bin", "codex.cmd");
    const codexBinExe = join(
      codexBase,
      "npm",
      "node_modules",
      ...codexPlatPkg.split("/"),
      "vendor",
      archTriple,
      "bin",
      "codex.exe"
    );

    mkdirSync(join(codexCmd, ".."), { recursive: true });
    mkdirSync(join(codexBinExe, ".."), { recursive: true });
    mkdirSync(join(codexBase, "npm", "node_modules", "@openai", "codex"), { recursive: true });
    writeFileSync(codexCmd, "@echo off\r\n", "utf8");
    writeFileSync(codexBinExe, "exe-stub", "utf8");
    writeFileSync(
      join(codexBase, "npm", "node_modules", "@openai", "codex", "package.json"),
      JSON.stringify({ name: "@openai/codex", version: "0.172.0" }),
      "utf8"
    );

    assert.equal(unwrapNpmNativeBinary(codexCmd), codexBinExe);
    const resolvedCodex = resolveManagedProviderRuntime("codex", {
      appDataDir: tempRoot,
      includeSystemPaths: false,
    });
    assert.equal(resolvedCodex.executable, codexBinExe);
    assert.equal(isLegacyNpmRuntime(codexBase, codexBinExe), false);
    assert.equal(isLegacyNpmRuntime(codexBase, codexCmd), false);

    const claudeSuffix = process.arch === "arm64" ? "win32-arm64" : "win32-x64";
    const claudeBase = join(tempRoot, "CriativoStudio", "provider-runtimes", "claude");
    const claudeCmd = join(claudeBase, "npm", "node_modules", ".bin", "claude.cmd");
    const claudeExe = join(
      claudeBase,
      "npm",
      "node_modules",
      "@anthropic-ai",
      `claude-code-${claudeSuffix}`,
      "claude.exe"
    );
    mkdirSync(join(claudeCmd, ".."), { recursive: true });
    mkdirSync(join(claudeExe, ".."), { recursive: true });
    writeFileSync(claudeCmd, "@echo off\r\n", "utf8");
    writeFileSync(claudeExe, "claude-exe-stub", "utf8");

    assert.equal(unwrapNpmNativeBinary(claudeCmd), claudeExe);
    assert.equal(isLegacyNpmRuntime(claudeBase, claudeExe), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("EX48-07 Codex thread/start light envia baseInstructions mínimo, desliga features pesadas e filtra userMessage de onToolStep", async () => {
  const lightParams = buildCodexThreadStartParams({
    modelId: "gpt-5.4",
    cwd: "/tmp/empty",
    systemPrompt: "Persona curta",
    turnMode: "light",
  });
  assert.equal(lightParams.effort, "low");
  assert.deepEqual(lightParams.dynamicTools, []);
  assert.ok(typeof lightParams.baseInstructions === "string" && lightParams.baseInstructions.length < 300);
  const lightCfg = lightParams.config as Record<string, unknown>;
  assert.equal(lightCfg.web_search, "disabled");
  assert.equal(lightCfg.project_doc_max_bytes, 0);
  assert.equal(lightCfg["skills.include_instructions"], false);
  assert.equal((lightCfg.features as Record<string, boolean>).shell_tool, false);
  assert.equal((lightCfg.features as Record<string, boolean>).plugins, false);
  assert.equal((lightCfg["skills.config"] as unknown[]).length, CODEX_UNFIT_SKILLS.length);

  const lightArgs = buildCodexConfigOverrideArgs({ turnMode: "light" });
  assert.ok(lightArgs.includes("project_doc_max_bytes=0"));
  assert.ok(lightArgs.includes("features.shell_tool=false"));

  assert.equal(isCodexToolItemType("userMessage"), false);
  assert.equal(isCodexToolItemType("reasoning"), false);
  assert.equal(isCodexToolItemType("plan"), false);
  assert.equal(isCodexToolItemType("contextCompaction"), false);
  assert.equal(isCodexToolItemType("mcpToolCall"), true);
  assert.equal(isCodexToolItemType("commandExecution"), true);

  const root = mkdtempSync(join(tmpdir(), "crv-ex4807-codex-filter-"));
  const fakeScript = join(root, "fake-codex-filter.mjs");
  writeFileSync(
    fakeScript,
    `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true } }) + "\\n");
  } else if (msg.method === "thread/start") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "t-filter" } } }) + "\\n");
  } else if (msg.method === "turn/start") {
    const tId = msg.params.threadId;
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: "turn-1" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/started", params: { threadId: tId, item: { id: "u1", type: "userMessage" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/completed", params: { threadId: tId, item: { id: "u1", type: "userMessage" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/completed", params: { threadId: tId, item: { id: "r1", type: "reasoning" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/started", params: { threadId: tId, item: { id: "m1", type: "mcpToolCall", tool: "tool_search" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/completed", params: { threadId: tId, item: { id: "m1", type: "mcpToolCall", tool: "tool_search", status: "completed" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { threadId: tId, delta: "Oi!" } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "turn/completed", params: { threadId: tId, turn: { id: "turn-1", status: "completed" } } }) + "\\n");
  }
});
`,
    "utf8"
  );

  let exePath = join(root, "fake-codex");
  if (process.platform === "win32") {
    exePath = join(root, "fake-codex.cmd");
    writeFileSync(exePath, `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`, "utf8");
  } else {
    writeFileSync(exePath, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`, "utf8");
    chmodSync(exePath, 0o755);
  }

  const emittedSteps: Array<{ toolName: string; title: string; status: string }> = [];
  try {
    const res = await codexAppServerPool.executeTurn({
      executable: exePath,
      cwd: root,
      codexHome: root,
      accountId: "acc-filter",
      modelId: "gpt-5.4",
      agenteId: "estrategista",
      threadId: "thr-filter",
      turnMode: "light",
      systemPrompt: "Persona",
      coldPrompt: "oi",
      incrementalPrompt: "oi",
      overrideArgs: buildCodexConfigOverrideArgs({ turnMode: "light" }),
      configFingerprint: "fp-filter-1",
      onToolStep: (s) => emittedSteps.push({ toolName: s.toolName, title: s.title, status: s.status }),
    });
    assert.equal(res.text, "Oi!");
    assert.equal(emittedSteps.some((s) => s.toolName === "userMessage"), false);
    assert.equal(emittedSteps.some((s) => s.toolName === "reasoning"), false);
    assert.equal(emittedSteps.filter((s) => s.toolName === "tool_search").length, 2);
  } finally {
    codexAppServerPool.disposeAll();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-07 AutoUpdateService faz download em streaming com progresso, reusa SHA-256 em disco e script PS é válido", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crv-ex4807-update-"));
  try {
    const productRoot = join(dir, "product");
    mkdirSync(productRoot, { recursive: true });
    writeFileSync(join(productRoot, "produto.json"), JSON.stringify({ versao: "1.1.2" }), "utf8");

    const installerPayload = Buffer.alloc(64 * 1024, 0x5a);
    const sha256 = createHash("sha256").update(installerPayload).digest("hex");

    const events: number[] = [];
    const mockWsHub = {
      broadcast: (event: string, payload: unknown) => {
        if (event === "update:status") {
          const p = payload as { state?: string; progress_percent?: number };
          if (p.state === "downloading" && typeof p.progress_percent === "number") {
            events.push(p.progress_percent);
          }
        }
      },
    } as unknown as WebSocketHub;

    let downloadCalls = 0;
    const fakeFetcher = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/api/releases/latest")) {
        return new Response(
          JSON.stringify({
            version: "1.1.3",
            published_at: new Date().toISOString(),
            channel: "stable",
            changelog_markdown: "- Correções UAT",
            artifacts: [
              {
                platform: process.platform === "win32" ? "win32" : "vps-tarball",
                filename: process.platform === "win32" ? "CriativoOS-Setup-1.1.3.exe" : "criativo-1.1.3.pkg",
                download_path: "/api/releases/download/v1.1.3/pkg",
                sha256,
                size_bytes: installerPayload.length,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      downloadCalls += 1;
      const chunkSize = 16 * 1024;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let off = 0; off < installerPayload.length; off += chunkSize) {
            controller.enqueue(new Uint8Array(installerPayload.subarray(off, off + chunkSize)));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Length": String(installerPayload.length) },
      });
    }) as unknown as typeof fetch;

    const paths = resolveStudioPaths({ productRoot, dataRoot: join(dir, "dados") });
    const svc1 = new AutoUpdateService({
      licenseService: createMockLicense(),
      paths,
      wsHub: mockWsHub,
      currentVersion: "1.1.2",
      autoDownload: false,
      fetchImpl: fakeFetcher,
    });
    const snap1 = await svc1.downloadAndApplyUpdate({
      platform: process.platform === "win32" ? "win32" : "vps-tarball",
    });
    assert.equal(snap1.state, "ready_to_restart");
    assert.equal(downloadCalls, 1);
    assert.ok(events.some((p) => p >= 10 && p <= 78));

    // Segunda instância apontando para o mesmo updatesDir deve reutilizar o arquivo íntegro sem baixar novamente
    const svc2 = new AutoUpdateService({
      licenseService: createMockLicense(),
      paths,
      currentVersion: "1.1.2",
      autoDownload: false,
      fetchImpl: fakeFetcher,
    });
    const snap2 = await svc2.downloadAndApplyUpdate({
      platform: process.platform === "win32" ? "win32" : "vps-tarball",
    });
    assert.equal(snap2.state, "ready_to_restart");
    assert.equal(downloadCalls, 1, "Artefato íntegro em updatesDir deve ser reutilizado sem novo GET");

    // Valida fluxo nativo NSIS direto (--updated --force-run sem script PowerShell/VBS) com fallback RunAs em erro de spawn
    const elevatedCmds: Array<{ cmd: string; args: string[] }> = [];
    const elevRes = launchNativeUpdateAndRelaunch({
      platform: "win32",
      currentPid: 1111,
      currentExePath: "C:\\Program Files\\CriativoOS\\CriativoOS.exe",
      artifactPath: join(paths.updatesDir, "CriativoOS-Setup-1.1.3.exe"),
      version: "1.1.3",
      spawnImpl: ((cmd: string, args: readonly string[]) => {
        if (cmd.endsWith(".exe") && !cmd.toLowerCase().includes("powershell")) {
          throw new Error("EACCES");
        }
        elevatedCmds.push({ cmd, args: [...args] });
        return { pid: 5555, unref: () => {} };
      }) as unknown as typeof import("node:child_process").spawn,
    });
    assert.equal(elevRes.launched, true);
    assert.equal(elevRes.strategy, "win32_elevated_nsis");
    assert.ok(elevatedCmds[0]?.args.join(" ").includes("--updated"));
    assert.ok(elevatedCmds[0]?.args.join(" ").includes("--force-run"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EX48-08 Codex initialize envia capabilities.experimentalApi=true, fallback cobre capability e light respeita effort", async () => {
  const highLight = buildCodexThreadStartParams({
    modelId: "gpt-6.2-sol",
    cwd: "/tmp/empty",
    systemPrompt: "Curto",
    turnMode: "light",
    effort: "xhigh",
  });
  assert.equal(highLight.effort, "xhigh");

  const root = mkdtempSync(join(tmpdir(), "crv-ex4808-codex-cap-"));
  const fakeScript = join(root, "fake-codex-cap.mjs");
  writeFileSync(
    fakeScript,
    `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
let gotExperimentalCap = false;
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    gotExperimentalCap = Boolean(msg.params?.capabilities?.experimentalApi);
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true, gotExperimentalCap } }) + "\\n");
  } else if (msg.method === "thread/start") {
    if (!gotExperimentalCap || ("dynamicTools" in (msg.params || {}) && msg.params.config?.simulateOld === true)) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "thread/start.dynamicTools requires experimentalApi capability" } }) + "\\n");
      return;
    }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "t-exp-ok" } } }) + "\\n");
  } else if (msg.method === "turn/start") {
    const tId = msg.params.threadId;
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: "turn-cap" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { threadId: tId, delta: "OK:" + msg.params.effort } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "turn/completed", params: { threadId: tId, turn: { id: "turn-cap", status: "completed" } } }) + "\\n");
  }
});
`,
    "utf8"
  );

  let exePath = join(root, "fake-codex-cap");
  if (process.platform === "win32") {
    exePath = join(root, "fake-codex-cap.cmd");
    writeFileSync(exePath, `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`, "utf8");
  } else {
    writeFileSync(exePath, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`, "utf8");
    chmodSync(exePath, 0o755);
  }

  try {
    const res = await codexAppServerPool.executeTurn({
      executable: exePath,
      cwd: root,
      codexHome: root,
      accountId: "acc-cap-1",
      modelId: "gpt-6.2-sol",
      agenteId: "estrategista",
      threadId: "thr-cap-1",
      turnMode: "light",
      effort: "high",
      systemPrompt: "Persona",
      coldPrompt: "oi",
      incrementalPrompt: "oi",
      overrideArgs: [],
      configFingerprint: "fp-cap-1",
    });
    assert.equal(res.text, "OK:high");
  } finally {
    codexAppServerPool.disposeAll();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08 OpenCode isola XDG_CONFIG_HOME e nega ferramentas no modo light", async () => {
  const root = mkdtempSync(join(tmpdir(), "crv-ex4808-oc-iso-"));
  const fakeScript = join(root, "fake-oc.mjs");
  writeFileSync(
    fakeScript,
    `
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(join(root, "oc-args-env.json"))}, JSON.stringify({
  argv: process.argv.slice(2),
  xdgConfig: process.env.XDG_CONFIG_HOME || null,
  xdgData: process.env.XDG_DATA_HOME || null,
  xdgState: process.env.XDG_STATE_HOME || null,
  xdgCache: process.env.XDG_CACHE_HOME || null,
  opencodeConfigContent: process.env.OPENCODE_CONFIG_CONTENT || null,
  opencodeConfig: process.env.OPENCODE_CONFIG || null,
}), "utf8");
const rl = createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }) + "\\n");
  } else if (msg.method === "session/new") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "oc-s1", configOptions: [] } }) + "\\n");
  } else if (msg.method === "session/prompt") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Oi OpenCode" } } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }) + "\\n");
  }
});
`,
    "utf8"
  );

  const binDir = join(root, "CriativoStudio", "provider-runtimes", "opencode", "win32-x64", "1.0.0", "bin");
  const unixBinDir = join(root, "CriativoStudio", "provider-runtimes", "opencode", process.platform === "darwin" ? "darwin-arm64" : "linux-x64", "1.0.0", "bin");
  const targetBinDir = process.platform === "win32" ? binDir : unixBinDir;
  mkdirSync(targetBinDir, { recursive: true });
  const exePath = join(targetBinDir, process.platform === "win32" ? "opencode.cmd" : "opencode");
  if (process.platform === "win32") {
    writeFileSync(exePath, `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`, "utf8");
  } else {
    writeFileSync(exePath, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`, "utf8");
    chmodSync(exePath, 0o755);
  }

  const svc = new OpenCodeLiveService({
    workspaceCwd: root,
    appDataDir: root,
    catalogCommandRunner: async () => ({ stdout: "opencode/glm-5.3-flash-free\nopencode/big-pickle\n" }),
  });

  try {
    const catalog = await svc.getLiveCatalog(true);
    assert.ok(catalog.modelos.length > 0);
    assert.deepEqual(catalog.modelos[0]!.esforcos_suportados, []);

    const envLight = svc.buildIsolatedOpenCodeEnv(true);
    assert.ok(envLight.XDG_CONFIG_HOME?.endsWith(join("opencode", "config")));
    assert.ok(envLight.XDG_DATA_HOME?.endsWith(join("opencode", "data")));
    assert.ok(envLight.XDG_STATE_HOME?.endsWith(join("opencode", "state")));
    assert.ok(envLight.XDG_CACHE_HOME?.endsWith(join("opencode", "cache")));
    assert.equal(envLight.OPENCODE_CONFIG, undefined);
    const parsedLight = JSON.parse(envLight.OPENCODE_CONFIG_CONTENT!);
    assert.deepEqual(parsedLight.permission, { "*": "deny" });
    assert.equal(parsedLight.agent.title.disable, true);

    const res = await svc.executePrompt({
      modelId: "opencode/glm-5.3-flash-free",
      turnMode: "light",
      systemPrompt: "Curto",
      messages: [{ role: "user", text: "oi" }],
      agentId: "estrategista",
      threadId: "thr-oc-1",
    });
    assert.equal(res.text, "Oi OpenCode");

    const captured = JSON.parse(
      (await import("node:fs")).readFileSync(join(root, "oc-args-env.json"), "utf8")
    ) as {
      argv: string[];
      xdgConfig: string | null;
      xdgData: string | null;
      xdgState: string | null;
      xdgCache: string | null;
      opencodeConfigContent: string | null;
    };
    assert.deepEqual(captured.argv, ["acp"]);
    assert.ok(captured.xdgConfig?.endsWith(join("opencode", "config")));
    assert.ok(captured.xdgData?.endsWith(join("opencode", "data")));
    assert.ok(captured.xdgState?.endsWith(join("opencode", "state")));
    assert.ok(captured.xdgCache?.endsWith(join("opencode", "cache")));
    assert.deepEqual(JSON.parse(captured.opencodeConfigContent!).permission, { "*": "deny" });
  } finally {
    svc.close();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08 Esforços dinâmicos preservam Extra Alto (-xhigh) e Antigravity desativa built-in tools no modo light", async () => {
  assert.equal(mapAcpEffortSuffix("gemini-4-neon-xhigh"), "extra_alto");
  assert.equal(mapAcpEffortSuffix("gemini-4-neon-high"), "alto");
  assert.deepEqual(sortSupportedEfforts(["extra_alto", "baixo", "alto"]), ["baixo", "alto", "extra_alto"]);

  const grouped = buildGroupedAcpModels(
    [
      { modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
      { modelId: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
      { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)", isDefault: true },
      { modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
      { modelId: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
      { modelId: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium)" },
      { modelId: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
      { modelId: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
      { modelId: "gemini-pro-orchestrator", name: "Gemini Pro Orchestrator" },
    ],
    "gemini-4-neon-high",
    [],
    []
  );

  const neon = grouped.find((m) => m.id === "gemini-4-neon");
  const flash = grouped.find((m) => m.id === "gemini-3.8-flash");
  const gptOss = grouped.find((m) => m.id === "gpt-oss-120b-medium");
  const orch = grouped.find((m) => m.id === "gemini-pro-orchestrator");
  assert.deepEqual(neon?.esforcos_suportados, ["baixo", "medio", "alto", "extra_alto"]);
  assert.deepEqual(flash?.esforcos_suportados, ["baixo", "medio", "alto"]);
  assert.deepEqual(gptOss?.esforcos_suportados, ["medio"]);
  assert.deepEqual(orch?.esforcos_suportados, []);

  assert.equal(
    resolveAcpModelSelection("gemini-4-neon", ["gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh"], "extra_alto"),
    "gemini-4-neon-xhigh"
  );
  assert.equal(
    resolveAcpModelSelection("gemini-4-neon", ["gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh"], "alto"),
    "gemini-4-neon-high"
  );

  const mappedCodex = mapCodexModelsResponseToInfo([
    {
      slug: "gpt-6.2-sol",
      display_name: "GPT 6.2 Sol",
      visibility: "list",
      supported_reasoning_levels: ["low", "medium", "high", "xhigh"],
    },
  ]);
  assert.deepEqual(mappedCodex[0]?.esforcos_suportados, ["baixo", "medio", "alto", "extra_alto"]);

  assert.ok(ANTIGRAVITY_LIGHT_DISABLED_TOOLS.length > ANTIGRAVITY_ACTION_DISABLED_TOOLS.length);
  assert.ok(ANTIGRAVITY_LIGHT_DISABLED_TOOLS.includes("read_file"));
  assert.ok(ANTIGRAVITY_LIGHT_DISABLED_TOOLS.includes("run_command"));

  // Verifica discovery com mcpServers=[] e runPrompt light com disabledTools completo + effort=alto preservado
  const root = mkdtempSync(join(tmpdir(), "crv-ex4808-ag-light-"));
  const geminiDir = join(root, "ag-acc");
  mkdirSync(join(geminiDir, "antigravity-acp"), { recursive: true });
  writeFileSync(
    join(geminiDir, "antigravity-acp", "antigravity-oauth-token"),
    JSON.stringify({
      id_token_email: "teste@example.invalid",
      token: {
        access_token: "tok-valid",
        refresh_token: "ref-valid",
        expiry: new Date(Date.now() + 3600_000).toISOString(),
      },
    }),
    "utf8"
  );

  const fakeAg = join(root, "fake-ag.mjs");
  const seenPath = join(root, "ag-rpc-log.json");
  writeFileSync(
    fakeAg,
    `
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
const events = [];
const rl = createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  events.push({ method: msg.method, params: msg.params });
  writeFileSync(${JSON.stringify(seenPath)}, JSON.stringify(events), "utf8");
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }) + "\\n");
  } else if (msg.method === "authenticate") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true } }) + "\\n");
  } else if (msg.method === "session/new") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "ag-s1",
        models: {
          currentModelId: "gemini-4-neon-medium",
          availableModels: [
            { modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
            { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
            { modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
          ],
        },
      },
    }) + "\\n");
  } else if (msg.method === "session/set_model") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true } }) + "\\n");
  } else if (msg.method === "session/prompt") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Oi Neon" } } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }) + "\\n");
  }
});
`,
    "utf8"
  );

  const agBin = join(root, process.platform === "win32" ? "fake-ag.cmd" : "fake-ag");
  if (process.platform === "win32") {
    writeFileSync(agBin, `@echo off\r\n"${process.execPath}" "${fakeAg}" %*\r\n`, "utf8");
  } else {
    writeFileSync(agBin, `#!/bin/sh\nexec "${process.execPath}" "${fakeAg}" "$@"\n`, "utf8");
    chmodSync(agBin, 0o755);
  }

  const conn = new AcpProcessConnection(process.execPath, geminiDir, { spawnArgsOverride: [fakeAg] });
  try {
    assert.ok(GENERATE_TIMEOUT_MS >= 120_000, "GENERATE_TIMEOUT_MS deve evitar aborto precoce de 60s");
    const hydrated = hydrateFallbackAccountsWithCachedQuotas(
      [
        {
          id: "acc-1",
          provedor: "gemini",
          rotulo: null,
          email: "teste@example.invalid",
          estado: "conectado",
          padrao: true,
          token_valido: true,
          token_expira_em: null,
          grupos_cota: [],
          origem: "criativo",
        },
      ],
      [
        {
          id: "acc-1",
          provedor: "gemini",
          rotulo: null,
          email: null,
          estado: "conectado",
          padrao: true,
          token_valido: true,
          token_expira_em: null,
          grupos_cota: [
            {
              nome: "Gemini Models",
              modelos: ["Gemini 4 Neon"],
              janela_5h: {
                rotulo: "Limite de 5 horas",
                janela: "5h",
                duracao_minutos: 300,
                restante_percentual: 92,
                usado_percentual: 8,
                reseta_em: new Date(Date.now() + 3600_000).toISOString(),
                reseta_em_texto: "em 1h",
              },
            },
          ],
          origem: "criativo",
        },
      ]
    );
    assert.equal(hydrated[0]?.grupos_cota.length, 1);
    assert.equal(hydrated[0]?.grupos_cota[0]?.janela_5h?.restante_percentual, 92);

    await conn.discoverSessionModels(10_000, [{ name: "should-be-ignored" }]);
    const out = await conn.runPrompt({
      cwd: root,
      promptText: "oi",
      modelId: "gemini-4-neon",
      effort: "alto",
      turnMode: "light",
      timeoutMs: 10_000,
      mcpServers: [],
    });
    assert.equal(out.modelUsed, "gemini-4-neon-high");

    const logEvents = JSON.parse(
      (await import("node:fs")).readFileSync(seenPath, "utf8")
    ) as Array<{ method: string; params: Record<string, unknown> }>;
    const news = logEvents.filter((e) => e.method === "session/new");
    assert.equal(news.length, 2);
    assert.deepEqual(news[0]!.params.mcpServers, []);
    const lightDisabled = ((news[1]!.params._meta as Record<string, unknown>)?.antigravity as Record<string, unknown>)?.disabledTools as string[];
    assert.ok(lightDisabled.includes("read_file"));
    assert.ok(lightDisabled.includes("run_command"));

    // Em light com modelo REST-compatível e token válido, prioriza REST direto
    let restHits = 0;
    const acpSvc = new AntigravityAcpService({ executableOverride: agBin });
    const restRes = await executeAntigravityCodeAssistGenerate(
      {
        workspaceCwd: root,
        fetchImpl: (async (url: string | URL) => {
          const u = String(url);
          if (u.includes("loadCodeAssist")) {
            return new Response(JSON.stringify({ cloudaicompanionProject: "proj-1" }), { status: 200 });
          }
          restHits += 1;
          return new Response(
            JSON.stringify({
              response: {
                candidates: [{ content: { parts: [{ text: "Oi REST!" }] } }],
                usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 12 },
              },
            }),
            { status: 200 }
          );
        }) as unknown as typeof fetch,
        acpService: acpSvc,
        getLiveSnapshot: async () => ({
          contas: [{ id: "acc-1", provedor: "gemini", rotulo: null, email: "teste@example.invalid", estado: "conectado", padrao: true, token_valido: true, token_expira_em: null, grupos_cota: [], origem: "criativo" }],
          pool: { habilitado: true, estrategia: "cota", conta_em_uso: "acc-1", contas_excluidas: [] },
          modelos: [],
          defaultModelId: "gemini-3.8-flash-high",
          imageGenerationModelIds: [],
          atualizado_em: new Date().toISOString(),
        }),
        discoverStudioTokenEntries: () => ({
          entries: [{ id: "acc-1", geminiDir, email: "teste@example.invalid", accessToken: "tok-valid", expiryIso: null, hasRefreshToken: true, tokenValid: true }],
        }),
        clearSnapshotCache: () => {},
      },
      {
        model: "gemini-3.8-flash-high",
        turnMode: "light",
        systemPrompt: "Curto",
        messages: [{ role: "user", text: "oi" }],
      }
    );
    assert.equal(restHits, 1);
    assert.equal(restRes.text, "Oi REST!");
    assert.equal(restRes.usage.uncachedInput, 120);
  } finally {
    conn.dispose();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08 Antigravity failover 403 / Verification Required alterna para conta saudável e aplica cooldown", async () => {
  assert.equal(isAntigravityVerificationRequiredText("⚠ Verification Required"), true);
  assert.equal(isAntigravityVerificationRequiredText("VALIDATION_REQUIRED: please verify"), true);
  assert.equal(isAntigravityVerificationRequiredText("Resposta criativa completa normal"), false);
  assert.equal(isAntigravityAccountFailoverError(new Error("Code Assist respondeu HTTP 403: VALIDATION_REQUIRED")), true);

  const root = mkdtempSync(join(tmpdir(), "crv-ex4808-failover-"));
  const gem1 = join(root, "acc1");
  const gem2 = join(root, "acc2");
  mkdirSync(gem1, { recursive: true });
  mkdirSync(gem2, { recursive: true });
  writeFileSync(join(gem1, "oauth_creds.json"), JSON.stringify({ access_token: "tok-1", refresh_token: "ref-1" }), "utf8");
  writeFileSync(join(gem2, "oauth_creds.json"), JSON.stringify({ access_token: "tok-2", refresh_token: "ref-2" }), "utf8");

  const callsByAccount: string[] = [];
  const fakeAcp = {
    getCliExecutable: () => "fake-ag-cli",
    refreshAccountToken: async () => null,
    disposeWorker: () => {},
    disposeAccount: () => {},
    executePrompt: async (accountId: string) => {
      callsByAccount.push(`acp:${accountId}`);
      if (accountId === "acc-1") {
        return {
          text: "⚠ Verification Required",
          modelUsed: "gemini-4-hydrogen-high",
          usage: { uncachedInput: 50, cachedInput: 0, output: 5 },
        };
      }
      return {
        text: "Post gerado pela conta saudável 2",
        modelUsed: "gemini-4-hydrogen-high",
        usage: { uncachedInput: 100, cachedInput: 0, output: 30 },
      };
    },
  } as unknown as AntigravityAcpService;

  clearAntigravityAccountCooldowns();
  try {
    const firstTurn = await executeAntigravityCodeAssistGenerate(
      {
        workspaceCwd: root,
        fetchImpl: globalThis.fetch,
        acpService: fakeAcp,
        getLiveSnapshot: async () => ({
          contas: [
            { id: "acc-1", provedor: "gemini", rotulo: null, email: "conta1@exemplo.invalid", estado: "conectado", padrao: true, token_valido: true, token_expira_em: null, grupos_cota: [], origem: "criativo" },
            { id: "acc-2", provedor: "gemini", rotulo: null, email: "conta2@exemplo.invalid", estado: "conectado", padrao: false, token_valido: true, token_expira_em: null, grupos_cota: [], origem: "criativo" },
          ],
          pool: { habilitado: true, estrategia: "fill_first", conta_em_uso: "acc-1", contas_excluidas: [] },
          modelos: [],
          defaultModelId: "gemini-4-hydrogen-high",
          imageGenerationModelIds: ["gemini-3.1-flash-image"],
          atualizado_em: new Date().toISOString(),
        }),
        discoverStudioTokenEntries: () => ({
          entries: [
            { id: "acc-1", geminiDir: gem1, email: "conta1@exemplo.invalid", accessToken: "tok-1", expiryIso: null, hasRefreshToken: true, tokenValid: true },
            { id: "acc-2", geminiDir: gem2, email: "conta2@exemplo.invalid", accessToken: "tok-2", expiryIso: null, hasRefreshToken: true, tokenValid: true },
          ],
        }),
        clearSnapshotCache: () => {},
      },
      {
        model: "gemini-4-hydrogen-high",
        turnMode: "action",
        messages: [{ role: "user", text: "gere um post" }],
      }
    );

    assert.equal(firstTurn.accountId, "acc-2");
    assert.equal(firstTurn.text, "Post gerado pela conta saudável 2");
    assert.deepEqual(callsByAccount, ["acp:acc-1", "acp:acc-2"]);

    // Turno seguinte ("continue"): acc-1 está em cooldown e deve ir direto em acc-2
    callsByAccount.length = 0;
    const secondTurn = await executeAntigravityCodeAssistGenerate(
      {
        workspaceCwd: root,
        fetchImpl: globalThis.fetch,
        acpService: fakeAcp,
        getLiveSnapshot: async () => ({
          contas: [
            { id: "acc-1", provedor: "gemini", rotulo: null, email: "conta1@exemplo.invalid", estado: "conectado", padrao: true, token_valido: true, token_expira_em: null, grupos_cota: [], origem: "criativo" },
            { id: "acc-2", provedor: "gemini", rotulo: null, email: "conta2@exemplo.invalid", estado: "conectado", padrao: false, token_valido: true, token_expira_em: null, grupos_cota: [], origem: "criativo" },
          ],
          pool: { habilitado: true, estrategia: "fill_first", conta_em_uso: "acc-1", contas_excluidas: [] },
          modelos: [],
          defaultModelId: "gemini-4-hydrogen-high",
          imageGenerationModelIds: ["gemini-3.1-flash-image"],
          atualizado_em: new Date().toISOString(),
        }),
        discoverStudioTokenEntries: () => ({
          entries: [
            { id: "acc-1", geminiDir: gem1, email: "conta1@exemplo.invalid", accessToken: "tok-1", expiryIso: null, hasRefreshToken: true, tokenValid: true },
            { id: "acc-2", geminiDir: gem2, email: "conta2@exemplo.invalid", accessToken: "tok-2", expiryIso: null, hasRefreshToken: true, tokenValid: true },
          ],
        }),
        clearSnapshotCache: () => {},
      },
      {
        model: "gemini-4-hydrogen-high",
        turnMode: "action",
        messages: [{ role: "user", text: "continue" }],
      }
    );
    assert.equal(secondTurn.accountId, "acc-2");
    assert.deepEqual(callsByAccount, ["acp:acc-2"]);
  } finally {
    clearAntigravityAccountCooldowns();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08 Codex auto-aprova ferramentas criativo_studio via on-request, adiciona annotations MCP e recusa shell", async () => {
  const actionParams = buildCodexThreadStartParams({
    modelId: "gpt-6.2-sol",
    cwd: "/tmp/action",
    turnMode: "action",
  });
  assert.equal(actionParams.approvalPolicy, "on-request");

  assert.deepEqual(
    resolveCodexServerApprovalResponse("mcpServer/elicitation/request", {
      serverName: "criativo_studio",
      message: "Autorizar generate_image?",
    }),
    { action: "accept", content: {} }
  );
  assert.deepEqual(
    resolveCodexServerApprovalResponse("item/tool/requestApproval", {
      tool: "mcp__criativo_studio__generate_image",
    }),
    { decision: "accept" }
  );
  assert.deepEqual(
    resolveCodexServerApprovalResponse("item/commandExecution/requestApproval", {
      command: "rm -rf /",
    }),
    { decision: "decline" }
  );

  const listed = formatMcpToolsListPayload([
    { name: "generate_image", description: "Gera imagem", parameters: { type: "object", properties: {} } },
    { name: "load_skill", description: "Carrega skill", parameters: { type: "object", properties: {} } },
  ]);
  assert.deepEqual(listed[0]?.annotations, {
    readOnlyHint: false,
    destructiveHint: false,
    openWorldHint: false,
  });
  assert.deepEqual(listed[1]?.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  });

  // Handshake real: fake codex envia mcpServer/elicitation/request durante o turno e recebe accept
  const root = mkdtempSync(join(tmpdir(), "crv-ex4808-codex-approve-"));
  const fakeScript = join(root, "fake-codex-approve.mjs");
  writeFileSync(
    fakeScript,
    `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true } }) + "\\n");
  } else if (msg.method === "thread/start") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "t-app-ok" } } }) + "\\n");
  } else if (msg.method === "turn/start") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: "turn-app" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 901, method: "mcpServer/elicitation/request", params: { serverName: "criativo_studio", message: "Approve generate_image" } }) + "\\n");
  } else if (msg.id === 901) {
    const action = msg.result?.action || "decline";
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { threadId: "t-app-ok", delta: "ELICIT:" + action } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "turn/completed", params: { threadId: "t-app-ok", turn: { id: "turn-app", status: "completed" } } }) + "\\n");
  }
});
`,
    "utf8"
  );
  let exePath = join(root, "fake-codex-app");
  if (process.platform === "win32") {
    exePath = join(root, "fake-codex-app.cmd");
    writeFileSync(exePath, `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`, "utf8");
  } else {
    writeFileSync(exePath, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`, "utf8");
    chmodSync(exePath, 0o755);
  }

  try {
    const res = await codexAppServerPool.executeTurn({
      executable: exePath,
      cwd: root,
      codexHome: root,
      accountId: "acc-app-1",
      modelId: "gpt-6.2-sol",
      agenteId: "designer_individual",
      threadId: "thr-app-1",
      turnMode: "action",
      systemPrompt: "Designer",
      coldPrompt: "gere 1 post",
      incrementalPrompt: "gere 1 post",
      overrideArgs: [],
      configFingerprint: "fp-app-1",
    });
    assert.equal(res.text, "ELICIT:accept");
  } finally {
    codexAppServerPool.disposeAll();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08 generate_image prioriza conta conectada antes de API paga e fila FIFO zera pendências ao falhar", async () => {
  const repoRoot = resolve(import.meta.dirname, "../../..");
  const metaExecSrc = readFileSync(
    resolve(repoRoot, "apps/daemon/src/server/tools/phase10-creative-meta-exec.ts"),
    "utf8"
  );
  const visualIntentSrc = readFileSync(
    resolve(repoRoot, "apps/daemon/src/server/routes/agent-reply-visual-intent.ts"),
    "utf8"
  );
  const agIdxMeta = metaExecSrc.indexOf('engineQueue.push("antigravity")');
  const gemIdxMeta = metaExecSrc.indexOf('if (hasGeminiKey) engineQueue.push("gemini")');
  assert.ok(agIdxMeta >= 0 && gemIdxMeta > agIdxMeta, "phase10 deve priorizar conta conectada antigravity antes de API Key paga");
  assert.ok(
    visualIntentSrc.indexOf("if (hasAntigravityAccount)") <
      visualIntentSrc.indexOf("if (!generatedArtifact && hasImgApiKey && deps.vault)"),
    "pre-geracao visual deve tentar conta conectada antes de gastar API Key paga"
  );

  const dir = mkdtempSync(join(tmpdir(), "crv-ex4808-fifo-err-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  const rt = await createDaemonServer({
    port: 0,
    dbPath: join(dir, "fifo-err.sqlite"),
    workspaceRoot: dir,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  const emittedEvents: string[] = [];
  const origBroadcast = rt.wsHub.broadcast.bind(rt.wsHub);
  rt.wsHub.broadcast = (event, payload) => {
    emittedEvents.push(event);
    origBroadcast(event, payload);
  };

  try {
    const reply = await generateAgentChatReply(
      {
        db: rt.db,
        queue: rt.queue,
        vault: rt.vault,
        providers: rt.providers,
        providerConnection: rt.providerConnection,
        wsHub: rt.wsHub,
        sendJson: () => {},
        readJsonBody: async () => ({}),
        workspaceRoot: dir,
        mcpGateway: rt.mcpGateway,
        catalogService: rt.catalogService,
        skillsManager: rt.skillsManager,
        whatsappManager: rt.whatsappManager,
        whatsappOrchestrator: rt.whatsappOrchestrator,
        memoryManager: rt.memoryManager,
        browserService: rt.browserService,
      },
      {
        agente_id: "designer_individual",
        nome: "Designer de Post Individual",
        papel: "Design",
        modelo_padrao: "opencode/modelo-inexistente-erro",
        config_json: JSON.stringify({ effort: "medio" }),
      },
      "gere para mim 2 posts de conteudo usando minhas referencias",
      [],
      []
    );

    assert.ok(reply.tarefaCriadaId, "Pedido de produção cria tarefa rastreada na fila FIFO");
    const task = rt.queue.getTask(reply.tarefaCriadaId!);
    assert.equal(task?.status, "falha", "Ao encerrar turno sem conclusão/sucesso, tarefa sai de pendente para falha");
    assert.deepEqual(rt.queue.listTasks("pendente"), [], "Contador de tarefas pendentes na fila FIFO deve zerar em erro");
    assert.ok(emittedEvents.includes("task:queued"));
    assert.ok(emittedEvents.includes("task:failed"));
  } finally {
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    await rt.close();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08b tente novamente não cai em modo light, window 1M preserva opções e Antigravity captura imagens residuais", async () => {
  assert.equal(isGreetingOrCapabilityQuestion("tente novamente"), false);
  assert.equal(isGreetingOrCapabilityQuestion("novamente"), false);
  assert.equal(
    hasExplicitVisualGenerationIntent("tente novamente", "designer_post_individual", false, [
      {
        mensagem_id: "m-prev",
        canal_id: "agente:designer_post_individual",
        agente_id: "designer_post_individual",
        autor: "usuario",
        autor_nome: "Usuario",
        conteudo_markdown: "gere 1 post para o feed",
        anexos: [],
        steps: [],
        tarefa_id: null,
        lida: true,
        criado_em: new Date().toISOString(),
      },
    ]),
    true
  );

  assert.equal(ANTIGRAVITY_ACTION_DISABLED_TOOLS.includes("image-generator"), true);
  assert.equal((ANTIGRAVITY_ACTION_DISABLED_TOOLS as readonly string[]).includes("generate_image"), false);

  assert.equal(resolveModelContextBudget("gemini-3.1-pro"), 1_000_000);
  assert.equal(resolveModelContextBudget("claude-sonnet-4-6"), 1_000_000);
  assert.equal(resolveModelContextBudget("gpt-6.2-sol"), 400_000);

  const longBrief = [
    "### BRIEF-01 — Roteiro Principal",
    "D".repeat(3200),
    "Como deseja prosseguir?",
    "1. Aprovar brief",
    "2. Ajustar gancho",
    "3. Encaminhar para @copywriter",
  ].join("\n");
  const fullCompacted = compactRecentHistory([
    {
      mensagem_id: "m-brief",
      canal_id: "agente:estrategista",
      agente_id: "estrategista",
      autor: "agente",
      autor_nome: "Estrategista",
      conteudo_markdown: longBrief,
      anexos: [],
      steps: [],
      tarefa_id: null,
      lida: true,
      criado_em: new Date().toISOString(),
    },
  ]);
  assert.equal(fullCompacted[0]?.text, longBrief, "Modo action (maxCharsPerMessage=0) preserva mensagem inteira sem truncamento");

  const cappedCompacted = compactRecentHistory(
    [
      {
        mensagem_id: "m-brief-cap",
        canal_id: "agente:estrategista",
        agente_id: "estrategista",
        autor: "agente",
        autor_nome: "Estrategista",
        conteudo_markdown: longBrief,
        anexos: [],
        steps: [],
        tarefa_id: null,
        lida: true,
        criado_em: new Date().toISOString(),
      },
    ],
    20,
    1200
  );
  assert.ok((cappedCompacted[0]?.text.length ?? 0) <= 1230);
  assert.ok(cappedCompacted[0]?.text.includes("BRIEF-01"), "Compactação positiva preserva início");
  assert.ok(cappedCompacted[0]?.text.includes("3. Encaminhar para @copywriter"), "Compactação positiva preserva opções finais");

  const dir = mkdtempSync(join(tmpdir(), "crv-ex4808b-"));
  const rt = await createDaemonServer({
    port: 0,
    dbPath: join(dir, "capture.sqlite"),
    workspaceRoot: dir,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    const lightImgDir = join(dir, "dados", ".light-cwd");
    const brainImgDir = join(dir, "dados", "contas", "gemini", "ag-test", "antigravity-acp", "brain", "sess-1");
    mkdirSync(lightImgDir, { recursive: true });
    mkdirSync(brainImgDir, { recursive: true });
    const imgBytes = Buffer.from("fake-jpeg-binary-content-for-capture-test", "utf8");
    const lightImgPath = join(lightImgDir, "post_teste.jpg");
    const brainImgPath = join(brainImgDir, "post_teste.jpg");
    writeFileSync(lightImgPath, imgBytes);
    writeFileSync(brainImgPath, imgBytes);

    const anexosCaptura: AnexoChat[] = [];
    const mdRaw = [
      `Arquivo 1: [post_teste.jpg](file:///${lightImgPath.replace(/\\/g, "/")})`,
      `Arquivo 2: [post_teste.jpg](file:///${brainImgPath.replace(/\\/g, "/")})`,
    ].join("\n");
    const captured = captureStrayGeneratedImagesFromMarkdown({
      db: rt.db,
      workspaceRoot: dir,
      agenteId: "designer_individual",
      markdown: mdRaw,
      anexosGerados: anexosCaptura,
    });
    assert.equal(captured.capturedCount, 1, "Cópias idênticas em .light-cwd e brain devem ser deduplicadas em 1 arte");
    assert.equal(anexosCaptura.length, 1);
    assert.ok(anexosCaptura[0]!.caminho_relativo.startsWith("saidas/artes/"));
    assert.equal(existsSync(resolve(dir, anexosCaptura[0]!.caminho_relativo)), true);
    assert.equal(captured.markdown.includes("antigravity-acp/brain"), false);
    assert.equal(captured.markdown.includes(".light-cwd"), false);
    assert.ok(captured.markdown.includes(anexosCaptura[0]!.caminho_relativo));

    // Seleção explícita via attach_files_to_response evita duplicação de 4 artes -> apenas 2 escolhidas
    const turnStartedIso = new Date().toISOString();
    const turnStartedMs = Date.parse(turnStartedIso);
    mkdirSync(join(dir, "saidas", "artes"), { recursive: true });
    for (let i = 1; i <= 4; i += 1) {
      const rel = `saidas/artes/arte-lote-${i}.jpg`;
      writeFileSync(resolve(dir, rel), `img-${i}`);
      rt.db.connection
        .prepare(
          `INSERT INTO projecao_arquivos (arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso, agente_id, tarefa_id, criado_em)
           VALUES (?, ?, ?, 'image/jpeg', 12, 'gerado', 'designer_individual', NULL, ?);`
        )
        .run(`arte-lote-${i}`, `arte-lote-${i}.jpg`, rel, new Date().toISOString());
    }

    const bridge = rt.providerConnection.getStudioMcpBridge();
    assert.ok(bridge, "CriativoStudioMcpBridge deve estar acoplado ao providerConnection");
    bridge!.recordExplicitAttachments("designer_individual", "thread-2", [
      "saidas/artes/arte-lote-3.jpg",
      "saidas/artes/arte-lote-4.jpg",
    ]);
    const explicitPaths = bridge!.consumeExplicitAttachments("designer_individual", "thread-2", turnStartedMs);
    assert.deepEqual(explicitPaths, [
      "saidas/artes/arte-lote-3.jpg",
      "saidas/artes/arte-lote-4.jpg",
    ]);

    const syncedSelected: typeof anexosCaptura = [];
    syncTurnGeneratedMediaAttachments(rt.db, "designer_individual", turnStartedIso, syncedSelected, explicitPaths);
    assert.deepEqual(
      syncedSelected.map((a) => a.caminho_relativo),
      ["saidas/artes/arte-lote-3.jpg", "saidas/artes/arte-lote-4.jpg"]
    );

    const syncedAll: typeof anexosCaptura = [];
    syncTurnGeneratedMediaAttachments(rt.db, "designer_individual", turnStartedIso, syncedAll, null);
    assert.ok(syncedAll.length >= 4, "Sem attach explícito, sincroniza todas as artes geradas no turno");

    // Codex localImage & rótulo detalhado de tool_call
    const turnInput = buildCodexTurnInput("Analise a referência", [lightImgPath, join(dir, "inexistente.png")]);
    assert.deepEqual(turnInput, [
      { type: "text", text: "Analise a referência" },
      { type: "localImage", path: lightImgPath },
    ]);
    assert.equal(
      extractCodexToolDisplayName({ tool: "mcp__criativo_studio__tool_call", arguments: { tool_name: "read_image" } }, "mcpToolCall"),
      "tool_call:read_image"
    );
    assert.equal(
      extractCodexToolDisplayName({ tool: "mcp__criativo_studio__generate_image" }, "mcpToolCall"),
      "generate_image"
    );
  } finally {
    await rt.close();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08c envio progressivo de falas intermediárias envia no chat durante tools sem duplicar na resposta final", async () => {
  assert.equal(isSafeIntermediateSpeech("Curto"), false);
  assert.equal(isSafeIntermediateSpeech('<tool_call>{"name":"read_image"}</tool_call>'), false);
  assert.equal(isSafeIntermediateSpeech("⚠ Verification Required"), false);
  assert.equal(isSafeIntermediateSpeech("Vou analisar suas referências agora."), true);

  assert.equal(
    stripFlushedIntermediatePrefix(
      "Primeiro segmento intermediário aqui.\n\nSegundo segmento intermediário.\n\nConclusão final pronta.",
      ["Primeiro segmento intermediário aqui.", "Segundo segmento intermediário."]
    ),
    "Conclusão final pronta."
  );

  const dir = mkdtempSync(join(tmpdir(), "crv-ex4808c-stream-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  const rt = await createDaemonServer({
    port: 0,
    dbPath: join(dir, "stream.sqlite"),
    workspaceRoot: dir,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  const broadcastedMsgs: Array<{
    id: string;
    text: string;
    intermediaria: boolean;
    stepsCount: number;
  }> = [];
  const origBroadcast = rt.wsHub.broadcast.bind(rt.wsHub);
  rt.wsHub.broadcast = (event, payload) => {
    if (event === "chat:message") {
      const m = (payload as {
        mensagem?: {
          mensagem_id: string;
          conteudo_markdown: string;
          metadados?: Record<string, unknown>;
          steps?: unknown[];
        };
      }).mensagem;
      if (m) {
        broadcastedMsgs.push({
          id: m.mensagem_id,
          text: m.conteudo_markdown,
          intermediaria: Boolean(m.metadados?.intermediaria),
          stepsCount: Array.isArray(m.steps) ? m.steps.length : 0,
        });
      }
    }
    origBroadcast(event, payload);
  };

  let scenario: "two-parts" | "only-intermediate" = "two-parts";
  const origGetStatus = rt.providerConnection.getProvidersStatus.bind(rt.providerConnection);
  rt.providerConnection.getProvidersStatus = async () => {
    const list = await origGetStatus(false);
    return [
      ...list.filter((p) => p.provedor !== "opencode"),
      {
        provedor: "opencode",
        titulo: "OpenCode",
        conectado: true,
        vault_configurado: false,
        modelos: [{ id: "opencode/test-model", nome: "OpenCode Test", oculto: false }],
      } as unknown as (typeof list)[number],
    ];
  };
  rt.providerConnection.getOpenCodeService = () =>
    ({
      executePrompt: async (opts: {
        onDelta?: (delta: string) => void;
        onToolStep?: (step: {
          id: string;
          toolName: string;
          title: string;
          status: "executando" | "concluido" | "erro";
          duracaoMs?: number;
        }) => void;
      }) => {
        if (scenario === "two-parts") {
          opts.onDelta?.("Vou analisar o briefing e ajustar o plano editorial.");
          opts.onToolStep?.({
            id: "st-tool-1",
            toolName: "generate_image",
            title: "Gerando imagem...",
            status: "executando",
          });
          opts.onToolStep?.({
            id: "st-tool-1",
            toolName: "generate_image",
            title: "Imagem gerada",
            status: "concluido",
            duracaoMs: 120,
          });
          opts.onDelta?.("\n\nEntrega concluída com os 2 cards revisados.");
          return {
            text: "Vou analisar o briefing e ajustar o plano editorial.\n\nEntrega concluída com os 2 cards revisados.",
            modelUsed: "opencode/test-model",
            usage: { uncachedInput: 10, cachedInput: 0, output: 20 },
          };
        }
        opts.onDelta?.("Iniciando a verificação única sem texto posterior.");
        opts.onToolStep?.({
          id: "st-tool-2",
          toolName: "load_skill",
          title: "Carregando guia",
          status: "executando",
        });
        opts.onToolStep?.({
          id: "st-tool-2",
          toolName: "load_skill",
          title: "Guia carregado",
          status: "concluido",
          duracaoMs: 45,
        });
        return {
          text: "Iniciando a verificação única sem texto posterior.",
          modelUsed: "opencode/test-model",
          usage: { uncachedInput: 10, cachedInput: 0, output: 10 },
        };
      },
    }) as unknown as ReturnType<typeof rt.providerConnection.getOpenCodeService>;

  try {
    const turn1 = await executeAgentConversationTurn({
      deps: {
        db: rt.db,
        queue: rt.queue,
        vault: rt.vault,
        providers: rt.providers,
        providerConnection: rt.providerConnection,
        wsHub: rt.wsHub,
        sendJson: () => {},
        readJsonBody: async () => ({}),
        workspaceRoot: dir,
        mcpGateway: rt.mcpGateway,
        catalogService: rt.catalogService,
        skillsManager: rt.skillsManager,
        whatsappManager: rt.whatsappManager,
        whatsappOrchestrator: rt.whatsappOrchestrator,
        memoryManager: rt.memoryManager,
        browserService: rt.browserService,
      },
      agente: {
        agente_id: "designer_individual",
        nome: "Designer de Post Individual",
        papel: "Design",
        modelo_padrao: "opencode/test-model",
        config_json: JSON.stringify({ effort: "medio", modelo_fixado_usuario: true }),
      },
      userPrompt: "analise este plano de post e comente em etapas",
      turnoId: "turn-stream-1",
    });

    assert.equal(broadcastedMsgs.length, 2, "Deve emitir 1 mensagem intermediária antes da tool + 1 final");
    assert.equal(broadcastedMsgs[0]?.intermediaria, true);
    assert.equal(broadcastedMsgs[0]?.text, "Vou analisar o briefing e ajustar o plano editorial.");
    assert.equal(broadcastedMsgs[1]?.intermediaria, false);
    assert.equal(turn1.agentMsg.conteudo_markdown, "Entrega concluída com os 2 cards revisados.");

    const dbRows1 = rt.db.connection
      .prepare(
        "SELECT conteudo_markdown FROM projecao_conversas_chat WHERE turno_id = 'turn-stream-1' ORDER BY ordinal ASC;"
      )
      .all() as Array<{ conteudo_markdown: string }>;
    assert.deepEqual(
      dbRows1.map((r) => r.conteudo_markdown),
      [
        "Vou analisar o briefing e ajustar o plano editorial.",
        "Entrega concluída com os 2 cards revisados.",
      ]
    );

    // Quando não sobra texto novo após a fala intermediária, promove a última intermediária no mesmo ID sem duplicar
    broadcastedMsgs.length = 0;
    scenario = "only-intermediate";
    const turn2 = await executeAgentConversationTurn({
      deps: {
        db: rt.db,
        queue: rt.queue,
        vault: rt.vault,
        providers: rt.providers,
        providerConnection: rt.providerConnection,
        wsHub: rt.wsHub,
        sendJson: () => {},
        readJsonBody: async () => ({}),
        workspaceRoot: dir,
        mcpGateway: rt.mcpGateway,
        catalogService: rt.catalogService,
        skillsManager: rt.skillsManager,
        whatsappManager: rt.whatsappManager,
        whatsappOrchestrator: rt.whatsappOrchestrator,
        memoryManager: rt.memoryManager,
        browserService: rt.browserService,
      },
      agente: {
        agente_id: "designer_individual",
        nome: "Designer de Post Individual",
        papel: "Design",
        modelo_padrao: "opencode/test-model",
        config_json: JSON.stringify({ effort: "medio", modelo_fixado_usuario: true }),
      },
      userPrompt: "continue a verificação",
      turnoId: "turn-stream-2",
    });

    assert.equal(broadcastedMsgs.length, 2);
    assert.equal(broadcastedMsgs[0]?.id, broadcastedMsgs[1]?.id);
    assert.equal(broadcastedMsgs[0]?.intermediaria, true);
    assert.equal(broadcastedMsgs[1]?.intermediaria, false);
    assert.ok(broadcastedMsgs[1]!.stepsCount > 0);
    assert.equal(turn2.agentMsg.conteudo_markdown, "Iniciando a verificação única sem texto posterior.");

    const dbRows2 = rt.db.connection
      .prepare("SELECT mensagem_id FROM projecao_conversas_chat WHERE turno_id = 'turn-stream-2';")
      .all() as Array<{ mensagem_id: string }>;
    assert.equal(dbRows2.length, 1, "Sem conteúdo extra no final, promove a mesma linha sem duplicar");
  } finally {
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    await rt.close();
    await new Promise((r) => setTimeout(r, 150));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }
});

test("EX48-08d tool_call aceita objetos abertos (additionalProperties: true e arguments_json) e editor_video expõe generate_video", async () => {
  const toolCallDef = LAZY_META_TOOLS_SCHEMA.find((t) => t.name === "tool_call");
  assert.ok(toolCallDef, "tool_call deve existir em LAZY_META_TOOLS_SCHEMA");

  const geminiSanitized = sanitizeJsonSchemaForGemini(toolCallDef!.parameters);
  assert.deepEqual(validateGeminiToolSchema(geminiSanitized, "tool_call"), []);
  const geminiArgsSchema = (geminiSanitized.properties as Record<string, Record<string, unknown>>).arguments;
  assert.equal(geminiArgsSchema?.type, "object");
  assert.equal("properties" in (geminiArgsSchema ?? {}), false, "Sub-objeto livre não deve fechar properties: {}");

  const emptyRootSanitized = sanitizeJsonSchemaForGemini({ type: "object", properties: {} });
  assert.deepEqual(emptyRootSanitized, { type: "object", properties: {} });

  // Gera 15 ferramentas secundárias + generate_video para ativar lazy routing
  const toolsPool = [
    ...Array.from({ length: 14 }, (_, idx) => ({
      name: `dummy_tool_${idx + 1}`,
      description: `Ferramenta auxiliar ${idx + 1}`,
      parameters: { type: "object", properties: { valor: { type: "string" } } },
    })),
    {
      name: "generate_video",
      description: "Gera vídeo MP4 com áudio nativo",
      parameters: {
        type: "object",
        properties: { prompt: { type: "string" } },
        required: ["prompt"],
      },
    },
  ];

  const defaultCatalog = buildLazyMcpToolCatalog(toolsPool, { provider: "antigravity" });
  const mcpListed = formatMcpToolsListPayload(defaultCatalog.exposedTools);
  const exposedToolCall = mcpListed.find((t) => t.name === "tool_call");
  assert.ok(exposedToolCall, "tool_call deve estar exposto no tools/list");
  const argsProp = (exposedToolCall!.inputSchema.properties as Record<string, Record<string, unknown>>).arguments;
  assert.equal(argsProp?.type, "object");
  assert.equal(argsProp?.additionalProperties, true);
  assert.equal("properties" in (argsProp ?? {}), false);

  // LazyToolRouter aceita tanto arguments objeto quanto arguments_json string ou arguments stringificado
  const receivedCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const router = new LazyToolRouter(toolsPool, { threshold: 12 });
  await router.executeMetaTool(
    "tool_call",
    { tool_name: "generate_video", arguments: { prompt: "Cena via objeto" } },
    async (name, args) => {
      receivedCalls.push({ name, args });
      return { ok: true };
    }
  );
  await router.executeMetaTool(
    "tool_call",
    { tool_name: "generate_video", arguments: {}, arguments_json: '{"prompt":"Cena via json"}' },
    async (name, args) => {
      receivedCalls.push({ name, args });
      return { ok: true };
    }
  );
  assert.deepEqual(receivedCalls, [
    { name: "generate_video", args: { prompt: "Cena via objeto" } },
    { name: "generate_video", args: { prompt: "Cena via json" } },
  ]);

  // editor_video expõe generate_video diretamente sem estourar o limite de 15 ferramentas
  const videoCatalog = buildLazyMcpToolCatalog(toolsPool, {
    agentId: "editor_video",
    provider: "antigravity",
  });
  assert.ok(
    videoCatalog.exposedTools.some((t) => t.name === "generate_video"),
    "editor_video deve receber generate_video diretamente"
  );
  assert.ok(videoCatalog.exposedTools.length <= 15);
});

test("EX48-09 AutoUpdate nativo preserva current_version até reiniciar, VBS launcher é gerado e GeminiProvider preserva thoughtSignature", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crv-ex4809-"));
  try {
    const productRoot = join(dir, "product");
    mkdirSync(productRoot, { recursive: true });
    writeFileSync(join(productRoot, "produto.json"), JSON.stringify({ versao: "1.1.6" }), "utf8");

    const installerPayload = Buffer.from("MZ-installer-dummy-1.1.7", "utf8");
    const sha256 = createHash("sha256").update(installerPayload).digest("hex");
    let restartVersion: string | null = null;
    const svc = new AutoUpdateService({
      licenseService: createMockLicense(),
      paths: resolveStudioPaths({ productRoot, dataRoot: join(dir, "dados") }),
      currentVersion: "1.1.6",
      autoDownload: false,
      onRestartRequested: (ctx) => {
        restartVersion = ctx?.version ?? null;
      },
      fetchImpl: (async (url: string | URL) => {
        if (String(url).includes("/api/releases/latest")) {
          return new Response(
            JSON.stringify({
              version: "1.1.7",
              published_at: new Date().toISOString(),
              channel: "stable",
              artifacts: [
                {
                  platform: "win32",
                  filename: "CriativoOS-Setup-1.1.7.exe",
                  download_path: "/api/releases/download/v1.1.7/CriativoOS-Setup-1.1.7.exe",
                  sha256,
                  size_bytes: installerPayload.length,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(installerPayload, { status: 200 });
      }) as unknown as typeof fetch,
    });

    const snap = await svc.downloadAndApplyUpdate({ platform: "win32" });
    assert.equal(snap.state, "ready_to_restart");
    assert.equal(snap.install_mode, "native_installer");
    assert.equal(snap.current_version, "1.1.6", "Versão atual não muda até rodar o instalador");
    assert.equal(snap.latest_version, "1.1.7");

    // Revalidar update em seguida preserva estado ready_to_restart quando o .exe já está em updatesDir
    const rechecked = await svc.checkForUpdates();
    assert.equal(rechecked.state, "ready_to_restart");

    const restartOut = await svc.triggerRestart({ force: true });
    assert.equal(restartOut.version, "1.1.7");
    assert.equal(restartVersion, "1.1.7");

    const paths1704 = resolveStudioPaths({ productRoot, dataRoot: join(dir, "dados") });
    const updatesDir = paths1704.updatesDir;
    // Padrão OpenBot nativo: launchNativeUpdateAndRelaunch dispara o instalador NSIS sem scripts .vbs/.ps1 intermediários
    const spawnedCalls: Array<{ cmd: string; args: string[] }> = [];
    const relaunchRes = launchNativeUpdateAndRelaunch({
      platform: "win32",
      currentPid: 99999,
      currentExePath: "C:\\Program Files\\CriativoOS\\CriativoOS.exe",
      artifactPath: join(updatesDir, "CriativoOS-Setup-1.1.7.exe"),
      version: "1.1.7",
      spawnImpl: ((cmd: string, args: readonly string[]) => {
        spawnedCalls.push({ cmd, args: [...args] });
        return { pid: 43210, unref: () => {} };
      }) as unknown as typeof import("node:child_process").spawn,
    });
    assert.equal(relaunchRes.launched, true);
    assert.equal(relaunchRes.strategy, "win32_nsis_native");
    assert.equal(spawnedCalls[0]?.cmd, join(updatesDir, "CriativoOS-Setup-1.1.7.exe"));
    assert.deepEqual(spawnedCalls[0]?.args, ["--updated", "--force-run", "/allusers"]);

    // cleanupOldUpdateArtifacts preserva versões superiores à atual e limpa temporários .part/.vbs/.ps1
    const partPath = join(updatesDir, "old.exe.part");
    writeFileSync(partPath, "partial", "utf8");
    const removedCount = cleanupOldUpdateArtifacts(updatesDir, [], { currentVersion: "1.1.6" });
    assert.equal(removedCount, 1);

    // GeminiProvider round-trip com thoughtSignature
    const fakeVault = {
      getSecret: (key: string) => (key === "GEMINI_API_KEY" ? "fake-key-123" : null),
    } as unknown as VaultService;
    const ssePayload = [
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: { name: "tool_search", args: { query: "video" } },
                  thoughtSignature: "sig-abc-999",
                },
              ],
            },
          },
        ],
      })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    const provider = new GeminiProvider({
      vault: fakeVault,
      fetchImpl: (async () =>
        new Response(ssePayload, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })) as unknown as typeof fetch,
    });
    const streamRes = await provider.streamTurn(
      {
        model: "gemini-2.5-flash",
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Teste" }],
      },
      () => {}
    );
    assert.equal(streamRes.toolCalls.length, 1);
    assert.equal(streamRes.toolCalls[0]!.thoughtSignature, "sig-abc-999");

    const reqBody = provider.buildRequestBody({
      model: "gemini-2.5-flash",
      systemPrompt: "Sys",
      messages: [
        { role: "user", content: "Teste" },
        { role: "assistant", content: "", toolCalls: streamRes.toolCalls },
        { role: "tool", toolName: "tool_search", content: JSON.stringify({ tools: [] }) },
      ],
    });
    const contents = reqBody.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    assert.equal(contents[1]!.parts[0]!.thoughtSignature, "sig-abc-999");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EX48-10 generate_video lê steps[].content[].uri sem timeout falso, planner ativa browser para Flow e Codex extrai erro explícito", async () => {
  // 1. Parser real Gemini Omni 1.2 Flash (steps[].content[].uri)
  const samplePayload = {
    id: "v1_interaction_ok",
    status: "completed",
    model: "gemini-omni-1.2-flash",
    steps: [
      { type: "user_input", content: [{ type: "text", text: "Prompt" }] },
      { type: "thought", signature: "abc" },
      {
        type: "model_output",
        content: [
          {
            type: "video",
            mime_type: "video/mp4",
            uri: "https://generativelanguage.googleapis.com/v1beta/files/vid123ok:download?alt=media",
          },
        ],
      },
    ],
  };
  const extracted = extractVideoRefFromInteractionPayload(samplePayload);
  assert.equal(extracted.interactionId, "v1_interaction_ok");
  assert.equal(extracted.status, "completed");
  assert.equal(
    extracted.fileUri,
    "https://generativelanguage.googleapis.com/v1beta/files/vid123ok:download?alt=media"
  );

  const dir = mkdtempSync(join(tmpdir(), "crv-ex4810-"));
  try {
    const fakeVault = {
      getSecret: (key: string) => (key === "GEMINI_API_KEY" ? "fake-key-video" : null),
    } as unknown as VaultService;
    const progressMsgs: string[] = [];
    const outPath = join(dir, "video-ok.mp4");
    const vidResult = await generateVideoTool(
      { prompt: "Café minimalista", duration_seconds: 15, aspect_ratio: "9:16", output_path: outPath, poll_interval_ms: 10 },
      {
        vault: fakeVault,
        onProgress: (m) => progressMsgs.push(m),
        fetchImpl: (async (url: string | URL) => {
          const u = String(url);
          if (u.includes("/v1beta/interactions")) {
            return new Response(JSON.stringify(samplePayload), { status: 200 });
          }
          if (u.includes("/v1beta/files/vid123ok?key=")) {
            return new Response(JSON.stringify({ name: "files/vid123ok", state: "ACTIVE" }), { status: 200 });
          }
          if (u.includes("/v1beta/files/vid123ok:download")) {
            return new Response(Buffer.from("ftypmp42-fake-video-bytes"), { status: 200 });
          }
          throw new Error(`URL inesperada no teste: ${u}`);
        }) as unknown as typeof fetch,
      }
    );
    assert.equal(vidResult.interaction_id, "v1_interaction_ok");
    assert.equal(vidResult.duration_seconds, 15);
    assert.ok(existsSync(outPath));
    assert.ok(progressMsgs.some((m) => m.includes("Baixando vídeo MP4")));

    // 2. completed sem vídeo deve falhar imediatamente em vez de entrar em loop até timeout
    await assert.rejects(
      () =>
        generateVideoTool(
          { prompt: "Teste sem mídia", output_path: join(dir, "fail.mp4"), poll_interval_ms: 10, timeout_ms: 5000 },
          {
            vault: fakeVault,
            fetchImpl: (async () =>
              new Response(
                JSON.stringify({
                  id: "v1_no_video",
                  status: "completed",
                  steps: [{ type: "model_output", content: [{ type: "text", text: "Prompt bloqueado por política" }] }],
                }),
                { status: 200 }
              )) as unknown as typeof fetch,
          }
        ),
      /concluiu com status=completed sem retornar URI|Prompt bloqueado por política/
    );

    // 3. Planner ativa escopo browser para Google Flow / labs.google
    const flowPlan = planTurnContext({
      agenteId: "editor_video",
      userPrompt: "tente agora usando o flow",
      anexosCount: 0,
      hasOpenBrowserTabs: false,
      hasActiveWakeups: false,
      hasActiveBackgroundJobs: false,
      hasWokenWaits: false,
      isGreetingOrCapability: false,
    });
    assert.equal(flowPlan.mode, "action");
    assert.ok(flowPlan.mcpScopes.includes("browser"));

    // 4. Extrator de detalhes de erro em item/completed do Codex
    assert.equal(
      extractCodexToolErrorDetails({
        type: "mcpToolCall",
        tool: "generate_video",
        status: "failed",
        result: { content: [{ type: "text", text: JSON.stringify({ erro: "timed out awaiting tools/call after 300s" }) }] },
      }),
      "timed out awaiting tools/call after 300s"
    );
    assert.equal(
      extractCodexToolErrorDetails({
        type: "mcpToolCall",
        status: "failed",
        error: { message: "Erro Gemini HTTP 400: Quota exceeded" },
      }),
      "Erro Gemini HTTP 400: Quota exceeded"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EX48-11 generate_video multimodal input, TranscriptionService 3.8-flash, BrowserFileChooser CDP, fullscreen Desktop e cancelamento de jobs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crv-ex4811-"));
  try {
    const fakeVault = {
      getSecret: (key: string) => (key === "GEMINI_API_KEY" ? "fake-key-11" : null),
    } as unknown as VaultService;

    // 1. generateVideoTool com imagem de referência envia input array multimodal (sem image_inputs)
    const refImgPath = join(dir, "ref.png");
    writeFileSync(refImgPath, Buffer.from("png-bytes-123"));
    let capturedBody: Record<string, unknown> | null = null;
    await generateVideoTool(
      {
        prompt: "Cena com produto",
        duration_seconds: 5,
        aspect_ratio: "9:16",
        image_paths: [refImgPath],
        output_path: join(dir, "out-ref.mp4"),
        poll_interval_ms: 10,
      },
      {
        vault: fakeVault,
        fetchImpl: (async (url: string | URL, init?: RequestInit) => {
          const u = String(url);
          if (u.includes("/v1beta/interactions")) {
            capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            return new Response(
              JSON.stringify({
                id: "v1_multimodal",
                status: "completed",
                steps: [
                  {
                    type: "model_output",
                    content: [{ type: "video", mime_type: "video/mp4", uri: "https://generativelanguage.googleapis.com/v1beta/files/vidref11:download?alt=media" }],
                  },
                ],
              }),
              { status: 200 }
            );
          }
          if (u.includes("/v1beta/files/vidref11?key=")) {
            return new Response(JSON.stringify({ state: "ACTIVE" }), { status: 200 });
          }
          if (u.includes("/v1beta/files/vidref11:download")) {
            return new Response(Buffer.from("ftypmp42-ref"), { status: 200 });
          }
          throw new Error(`URL inesperada: ${u}`);
        }) as unknown as typeof fetch,
      }
    );
    assert.ok(capturedBody, "Request body deve ser capturado");
    assert.equal("image_inputs" in capturedBody!, false, "Não deve enviar image_inputs obsoleto");
    assert.ok(Array.isArray(capturedBody!.input), "input deve ser array multimodal");
    const inputParts = capturedBody!.input as Array<Record<string, unknown>>;
    assert.equal(inputParts[0]?.type, "text");
    assert.equal(inputParts[1]?.type, "image");
    assert.equal(inputParts[1]?.mime_type, "image/png");
    assert.equal(inputParts[1]?.data, Buffer.from("png-bytes-123").toString("base64"));

    // 2. TranscriptionService chama models/gemini-3.8-flash:generateContent
    let transcriptionUrl = "";
    const transcriptionSvc = new TranscriptionService({
      vault: fakeVault,
      fetchImpl: (async (url: string | URL) => {
        transcriptionUrl = String(url);
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "Olá mundo" }] } }] }),
          { status: 200 }
        );
      }) as unknown as typeof fetch,
    });
    const transcript = await transcriptionSvc.transcribeAudio(Buffer.from("fake-ogg"), "audio/ogg");
    assert.equal(transcript, "Olá mundo");
    assert.match(transcriptionUrl, /models\/gemini-3\.8-flash:generateContent/);
    assert.doesNotMatch(transcriptionUrl, /gemini-2\.5-flash/);

    // 3. BrowserFileChooserManager intercepta Page.fileChooserOpened, notifica UI e injeta DOM.setFileInputFiles
    const listeners = new Map<string, Array<(payload: Record<string, unknown>) => void>>();
    const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const fakeCdp = {
      async send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
        cdpCalls.push({ method, params });
        return {} as T;
      },
      on(event: string, listener: (payload: Record<string, unknown>) => void) {
        const arr = listeners.get(event) ?? [];
        arr.push(listener);
        listeners.set(event, arr);
      },
    };
    const chooserMgr = new BrowserFileChooserManager();
    const humanEvents: Array<{ tabId: string; mode: string; multiple: boolean }> = [];
    chooserMgr.attachSession("tab-flow", fakeCdp, (evt) => humanEvents.push(evt));
    assert.ok(cdpCalls.some((c) => c.method === "Page.setInterceptFileChooserDialog" && c.params?.enabled === true));

    // Evento humano quando não há waiter do agente
    for (const fn of listeners.get("Page.fileChooserOpened") ?? []) {
      fn({ backendNodeId: 777, mode: "selectSingle", frameId: "f1" });
    }
    assert.equal(humanEvents.length, 1);
    assert.equal(humanEvents[0]?.tabId, "tab-flow");
    await chooserMgr.applyFilesToPendingChooser("tab-flow", fakeCdp, [refImgPath]);
    assert.ok(cdpCalls.some((c) => c.method === "DOM.setFileInputFiles" && c.params?.backendNodeId === 777));

    // Evento de agente quando waitForFileChooser está aguardando
    const waiterPromise = chooserMgr.waitForFileChooser("tab-flow", 2000);
    for (const fn of listeners.get("Page.fileChooserOpened") ?? []) {
      fn({ backendNodeId: 888, mode: "selectMultiple", frameId: "f1" });
    }
    const waited = await waiterPromise;
    assert.equal(waited.backendNodeId, 888);
    assert.equal(humanEvents.length, 1, "Não deve abrir prompt humano enquanto agente aguarda");

    // 4. Desktop main.ts libera fullscreen e threads-routes cancela background jobs no Stop
    const repoRoot = resolve(import.meta.dirname, "..", "..", "..");
    const desktopMainSrc = readFileSync(join(repoRoot, "apps", "desktop", "src", "main.ts"), "utf8");
    assert.match(desktopMainSrc, /fullscreenable:\s*true/);
    assert.match(desktopMainSrc, /"fullscreen"/);
    const threadsRoutesSrc = readFileSync(join(repoRoot, "apps", "daemon", "src", "server", "threads-routes.ts"), "utf8");
    assert.match(threadsRoutesSrc, /deps\.backgroundJobService[\s\S]*?cancelJob/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EX48-12 /api/arquivos/raw suporta HTTP 206 Range + HEAD, daemon configura keepAliveTimeout 120s e UI inclui preview HTML", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crv-ex4812-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  const rt = await createDaemonServer({
    port: 0,
    dbPath: join(dir, "range.sqlite"),
    workspaceRoot: dir,
    autoStartLoops: false,
    controlSocketPath: null,
  });
  try {
    assert.ok(rt.httpServer.keepAliveTimeout >= 120_000);
    assert.ok(rt.httpServer.headersTimeout >= 120_000);

    const outDir = join(dir, "saidas", "videos");
    mkdirSync(outDir, { recursive: true });
    const sampleBytes = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    writeFileSync(join(outDir, "sample.mp4"), sampleBytes);

    const baseUrl = `http://127.0.0.1:${rt.port}/api/arquivos/raw?path=${encodeURIComponent("saidas/videos/sample.mp4")}`;

    const headRes = await fetch(baseUrl, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("accept-ranges"), "bytes");
    assert.equal(headRes.headers.get("content-length"), String(sampleBytes.length));

    const rangeRes = await fetch(baseUrl, {
      method: "GET",
      headers: { Range: "bytes=0-9" },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("accept-ranges"), "bytes");
    assert.equal(rangeRes.headers.get("content-range"), `bytes 0-9/${sampleBytes.length}`);
    assert.equal(rangeRes.headers.get("content-length"), "10");
    const partialBuf = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(partialBuf.toString("utf8"), "0123456789");

    const invalidRangeRes = await fetch(baseUrl, {
      method: "GET",
      headers: { Range: "bytes=999-1000" },
    });
    assert.equal(invalidRangeRes.status, 416);

    const repoRoot = resolve(import.meta.dirname, "..", "..", "..");
    const previewPanelSrc = readFileSync(
      join(repoRoot, "apps", "web", "src", "features", "chat", "FilePreviewPanel.tsx"),
      "utf8"
    );
    assert.match(previewPanelSrc, /isHtml/);
    assert.match(previewPanelSrc, /srcDoc=\{textContent\}/);
  } finally {
    await rt.close();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(dir, { recursive: true, force: true });
  }
});
