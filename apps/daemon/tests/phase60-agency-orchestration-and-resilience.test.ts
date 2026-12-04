import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  clearAntigravityAccountCooldowns,
  executeAntigravityCodeAssistGenerate,
  isAntigravityAccountFailoverError,
  isAntigravityQuotaOrLimitText,
  isAntigravityVerificationRequiredText,
} from "../src/providers/antigravity/codeassist-executor.ts";
import { selectPoolAccount } from "../src/providers/provider-account-pool.ts";
import { FifoQueueManager } from "../src/queue/fifo-queue.ts";
import { WebSocketHub } from "../src/server/websocket-hub.ts";
import {
  approveAndPublishTaskOp,
  reconcileCancelledRoutineRunOp,
} from "../src/server/task-approval-publish.ts";
import {
  extractExplicitCaptionFromMarkdown,
  generateTaskCaptionWithCopywriterOp,
  resolveVerifiedPublishCaption,
  syncCaptionToActiveApprovalTask,
} from "../src/server/task-caption-helper.ts";
import { isVisualChatAnexo } from "../src/server/routes/agent-reply-runner.ts";
import {
  startBackgroundTaskCaptionOp,
  startBackgroundTaskPublishOp,
} from "../src/server/task-async-operations.ts";
import { recoverInterruptedTasks } from "../src/queue/task-recovery.ts";
import { AgentThreadStore, MAX_OPEN_THREADS_PER_AGENT } from "../src/threads/agent-thread-store.ts";
import { resolveUniversalTurnPolicy } from "../src/providers/universal-turn-policy.ts";
import { buildClaudeCliArgs } from "../src/providers/cli-oauth/claude-session-settings.ts";
import { computeGitBlobSha } from "../src/social/deliverable-github-pages-config.ts";
import { resolveMetaMediaInputs } from "../src/social/meta-media-hosting.ts";
import { hasExplicitVisualGenerationIntent } from "../src/server/routes/chat-routing-helpers.ts";
import { RoutineExecutionService } from "../src/routines/routine-execution-service.ts";
import { RoutineResultDispatcher } from "../src/routines/routine-result-dispatcher.ts";
import { CriativoDatabase } from "../src/database/client.ts";
import { ProviderConnectionService } from "../src/providers/provider-connection-service.ts";
import { VaultService } from "../src/vault/vault-service.ts";
import {
  buildAcpAdditionalDirectories,
  evaluateAcpPermissionRequest,
} from "../src/providers/acp-folder-governance.ts";
import {
  createInterAgentDispatcher,
} from "../src/engine/runner/inter-agent-reply-dispatcher.ts";
import {
  HandoffBus,
  MAX_DIRECTOR_REVIEW_ROUNDS,
  MAX_PEER_REVIEW_ROUNDS,
} from "../src/engine/runner/handoff-bus.ts";
import {
  PROMPT_TEMPLATE_VERSION,
} from "../src/engine/runner/agent-prompts-catalog.ts";
import {
  ROSTER_15_AGENTES,
  seedDefaultAgents,
} from "../src/engine/runner/roster-defaults.ts";
import {
  metaPublishTool,
  normalizeMetaCaption,
} from "../src/engine/tools/meta-publish.ts";
import { createRoutineLiveProgressFromTask } from "../src/routines/routine-live-progress.ts";
import { RoutineStore } from "../src/routines/routine-store.ts";
import {
  createDaemonServer,
} from "../src/server/daemon-server.ts";
import {
  executePhase10CreativeMetaTool,
} from "../src/server/tools/phase10-creative-meta-exec.ts";
import {
  assertAgentPermissionForPath,
  type FolderGovernanceContext,
} from "../src/server/tools/phase15-governance.ts";
import { buildStudioLiveContext } from "../src/server/tools/studio-context-builder.ts";
import { DeliverablePublisherService } from "../src/social/deliverable-publisher-service.ts";
import {
  clearHostedPublicMediaTokens,
  registerHostedPublicMediaToken,
  resolveHostedPublicMediaToken,
  resolveSafeLocalMetaMediaPath,
  revokeHostedPublicMediaToken,
} from "../src/social/meta-media-hosting.ts";
import { scanProviderRuntimesBase } from "../src/providers/provider-runtime-locate.ts";
import { evaluateAndSyncSetupCompletion } from "../src/server/brand-onboarding-service.ts";
import {
  collectRunnerGeneratedMedia,
  extractArtifactsFromTaskResult,
} from "../src/routines/routine-artifacts-helper.ts";

test("AG60-01: sandbox workspace libera pastas reais do estúdio no ACP e protege segredos/bancos", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-01-"));
  try {
    for (const dir of ["conteudos", "recursos", "saidas", "previas", "dados/agent-sandbox", "dados/contas"]) {
      mkdirSync(join(ws, dir), { recursive: true });
    }
    writeFileSync(join(ws, ".env"), "SECRET=1\n", "utf8");
    writeFileSync(join(ws, "dados", "criativo.db"), "db", "utf8");

    const allowedStudioPaths = [
      "conteudos/pauta-teste.md",
      "recursos/brand/design-system.md",
      "saidas/artes/slide-1.png",
      "previas/deck.html",
      "dados/agent-sandbox/rascunho.txt",
    ];
    for (const relPath of allowedStudioPaths) {
      assert.doesNotThrow(() => {
        assertAgentPermissionForPath({
          rawPath: relPath,
          workspaceRoot: ws,
          permissionLevel: "workspace",
          agenteId: "designer_carrossel",
          operation: "write",
        });
      });
    }

    for (const forbiddenPath of [
      ".env",
      "dados/vault.key.enc",
      "dados/criativo.db",
      "dados/shared-tables.db",
      "dados/contas/auth.json",
    ]) {
      assert.throws(() => {
        assertAgentPermissionForPath({
          rawPath: forbiddenPath,
          workspaceRoot: ws,
          permissionLevel: "workspace",
          agenteId: "estrategista",
          operation: "read",
        });
      });
    }

    const folderGov: FolderGovernanceContext = {
      permissionLevel: "workspace",
      workspaceRoot: ws,
      allowedFolders: [],
    };
    assert.deepEqual(buildAcpAdditionalDirectories(folderGov, "light"), []);
    const actionDirs = buildAcpAdditionalDirectories(folderGov, "action");
    assert.ok(actionDirs.includes(resolve(ws, "conteudos")));
    assert.ok(actionDirs.includes(resolve(ws, "recursos")));
    assert.ok(actionDirs.includes(resolve(ws, "saidas")));
    assert.ok(actionDirs.includes(resolve(ws, "previas")));

    const options = [
      { optionId: "allow_once", kind: "allow_once" },
      { optionId: "reject_once", kind: "reject_once" },
    ];
    assert.equal(
      evaluateAcpPermissionRequest(
        {
          options,
          toolCall: {
            kind: "edit",
            rawInput: { path: join(ws, "conteudos", "brief.md") },
          },
        },
        folderGov,
      ),
      "allow_once",
    );
    assert.equal(
      evaluateAcpPermissionRequest(
        {
          options,
          toolCall: {
            kind: "read",
            rawInput: { path: join(ws, ".env") },
          },
        },
        folderGov,
      ),
      "reject_once",
    );
    assert.equal(
      evaluateAcpPermissionRequest(
        {
          options,
          toolCall: {
            kind: "execute",
            title: "Run schedule",
          },
        },
        folderGov,
      ),
      "reject_once",
    );

    const db = new CriativoDatabase({ dbPath: ":memory:" });
    db.initializeDatabase();
    try {
      const vault = new VaultService(db, "0".repeat(64));
      const providerConnection = new ProviderConnectionService({
        db,
        vault,
        workspaceRoot: ws,
      });
      const liveCtx = buildStudioLiveContext({
        db,
        vault,
        providerConnection,
        workspaceRoot: ws,
        agenteId: "estrategista",
        compact: false,
        includeBrandFiles: false,
      });
      assert.match(liveCtx, /Pastas reais do estúdio/i);
      assert.match(liveCtx, /conteudos=/);
      assert.match(liveCtx, /saidas=/);
    } finally {
      db.close();
    }
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-02: failover multi-conta Gemini alterna após créditos esgotados/ACP vazio com cooldown", async () => {
  clearAntigravityAccountCooldowns();
  assert.equal(isAntigravityAccountFailoverError(new Error("Your prepayment credits are depleted")), true);
  assert.equal(isAntigravityAccountFailoverError(new Error("Sessão ACP retornou resposta vazia.")), true);
  assert.equal(isAntigravityAccountFailoverError(new Error("Usage limit reached for today")), true);

  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-02-"));
  try {
    let snapshotClearedCount = 0;
    const calledAccounts: string[] = [];
    const stepsEmitted: string[] = [];

    const mockCtx = {
      workspaceCwd: ws,
      fetchImpl: (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch,
      getLiveSnapshot: async () => ({
        contas: [
          { id: "acc-1", email: "conta1@exemplo.invalid", ativa: true, rate_limited: false },
          { id: "acc-2", email: "conta2@exemplo.invalid", ativa: true, rate_limited: false },
        ],
        modelos: [],
        pool: { estrategia: "alternar", contas_excluidas: [], conta_em_uso: "acc-1" },
      }),
      discoverStudioTokenEntries: () => ({
        entries: [
          {
            id: "acc-1",
            email: "conta1@exemplo.invalid",
            geminiDir: join(ws, "g1"),
            accessToken: "tok-1",
            tokenValid: true,
            hasRefreshToken: true,
          },
          {
            id: "acc-2",
            email: "conta2@exemplo.invalid",
            geminiDir: join(ws, "g2"),
            accessToken: "tok-2",
            tokenValid: true,
            hasRefreshToken: true,
          },
        ],
      }),
      clearSnapshotCache: () => {
        snapshotClearedCount += 1;
      },
      acpService: {
        getCliExecutable: () => "fake-ag-cli",
        disposeAccount: () => {},
        disposeWorker: () => {},
        refreshAccountToken: async () => null,
        executePrompt: async (accountId: string) => {
          calledAccounts.push(accountId);
          if (accountId === "acc-1") {
            throw new Error("Your prepayment credits are depleted");
          }
          return {
            text: "Resposta gerada com sucesso pela conta reserva.",
            modelUsed: "gemini-4-hydrogen",
            usage: { uncachedInput: 10, cachedInput: 0, output: 15 },
          };
        },
      },
    };

    const firstRun = await executeAntigravityCodeAssistGenerate(
      mockCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
      {
        model: "gemini-4-hydrogen",
        messages: [{ role: "user", text: "Criar gancho" }],
        turnMode: "action",
        agentId: "copywriter",
        onToolStep: (st) => stepsEmitted.push(st.title),
      },
    );

    assert.equal(firstRun.accountId, "acc-2");
    assert.match(firstRun.text, /conta reserva/);
    assert.deepEqual(calledAccounts, ["acc-1", "acc-2"]);
    assert.ok(snapshotClearedCount >= 2);
    assert.ok(stepsEmitted.some((t) => /Alternando para próxima conta Google/.test(t)));

    // Na chamada seguinte, acc-1 está em cooldown -> vai direto para acc-2
    calledAccounts.length = 0;
    const secondRun = await executeAntigravityCodeAssistGenerate(
      mockCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
      {
        model: "gemini-4-hydrogen",
        messages: [{ role: "user", text: "Nova tarefa" }],
        turnMode: "action",
        agentId: "copywriter",
      },
    );
    assert.equal(secondRun.accountId, "acc-2");
    assert.deepEqual(calledAccounts, ["acc-2"]);

    // Cenário B: 3 contas + aviso literal ACP "⚠ Individual quota reached..." + ordenação por maior cota sem vazar delta
    clearAntigravityAccountCooldowns();
    assert.equal(
      isAntigravityQuotaOrLimitText(
        "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 142h46m56s.",
      ),
      true,
    );
    const threeAccCalls: string[] = [];
    const leakedDeltas: string[] = [];
    const threeAccCtx = {
      workspaceCwd: ws,
      fetchImpl: (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch,
      getLiveSnapshot: async () => ({
        contas: [
          {
            id: "acc-1",
            email: "c1@exemplo.invalid",
            ativa: true,
            estado: "conectado",
            rate_limited: false,
            grupos_cota: [{ nome: "Gemini Models", janela_semanal: { restante_percentual: 2 } }],
          },
          {
            id: "acc-2",
            email: "c2@exemplo.invalid",
            ativa: true,
            estado: "conectado",
            rate_limited: false,
            grupos_cota: [{ nome: "Gemini Models", janela_semanal: { restante_percentual: 15 } }],
          },
          {
            id: "acc-3",
            email: "c3@exemplo.invalid",
            ativa: true,
            estado: "conectado",
            rate_limited: false,
            grupos_cota: [{ nome: "Gemini Models", janela_semanal: { restante_percentual: 38 } }],
          },
        ],
        modelos: [],
        pool: { estrategia: "fill_first", contas_excluidas: [], conta_em_uso: "acc-1" },
      }),
      discoverStudioTokenEntries: () => ({
        entries: [
          { id: "acc-1", email: "c1@exemplo.invalid", geminiDir: join(ws, "t1"), accessToken: "t1", tokenValid: true, hasRefreshToken: true },
          { id: "acc-2", email: "c2@exemplo.invalid", geminiDir: join(ws, "t2"), accessToken: "t2", tokenValid: true, hasRefreshToken: true },
          { id: "acc-3", email: "c3@exemplo.invalid", geminiDir: join(ws, "t3"), accessToken: "t3", tokenValid: true, hasRefreshToken: true },
        ],
      }),
      clearSnapshotCache: () => {},
      acpService: {
        getCliExecutable: () => "fake-ag-cli",
        disposeAccount: () => {},
        disposeWorker: () => {},
        refreshAccountToken: async () => null,
        executePrompt: async (
          accountId: string,
          opts: { onDelta?: (chunk: string) => void },
        ) => {
          threeAccCalls.push(accountId);
          if (accountId === "acc-1" || accountId === "acc-2") {
            const warnText =
              "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 142h46m56s.";
            opts.onDelta?.(warnText);
            return {
              text: warnText,
              modelUsed: "gemini-4-hydrogen",
              usage: { uncachedInput: 5, cachedInput: 0, output: 5 },
            };
          }
          opts.onDelta?.("OK conta 3");
          return {
            text: "OK conta 3",
            modelUsed: "gemini-4-hydrogen",
            usage: { uncachedInput: 10, cachedInput: 0, output: 10 },
          };
        },
      },
    };
    const threeAccOut = await executeAntigravityCodeAssistGenerate(
      threeAccCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
      {
        model: "gemini-4-hydrogen",
        messages: [{ role: "user", text: "Testar 3 contas" }],
        turnMode: "action",
        agentId: "estrategista",
        onDelta: (d) => leakedDeltas.push(d),
      },
    );
    assert.equal(threeAccOut.accountId, "acc-3");
    assert.equal(threeAccOut.text, "OK conta 3");
    assert.deepEqual(leakedDeltas, ["OK conta 3"]);
    assert.ok(threeAccCalls.includes("acc-3"));

    // Cenário C: cooldown separado entre imagem e texto
    clearAntigravityAccountCooldowns();
    const modalityCtx = {
      workspaceCwd: ws,
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        const bodyStr = String(init?.body ?? "");
        const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "");
        if (_url.endsWith(":loadCodeAssist")) {
          return new Response(JSON.stringify({ cloudaicompanionProject: "proj-1" }), { status: 200 });
        }
        if (auth.includes("tok-a") && bodyStr.includes("gemini-3.1-flash-image")) {
          return new Response(JSON.stringify({ error: { message: "Quota exceeded for image generation" } }), { status: 429 });
        }
        return new Response(
          JSON.stringify({
            response: {
              candidates: [
                {
                  content: {
                    parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from("ok").toString("base64") } }],
                  },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
      getLiveSnapshot: async () => ({
        contas: [
          { id: "acc-a", email: "a@exemplo.invalid", ativa: true, estado: "conectado", rate_limited: false },
          { id: "acc-b", email: "b@exemplo.invalid", ativa: true, estado: "conectado", rate_limited: false },
        ],
        modelos: [],
        imageGenerationModelIds: ["gemini-3.1-flash-image"],
        defaultModelId: "gemini-3.8-flash",
        pool: { estrategia: "fill_first", contas_excluidas: [], conta_em_uso: "acc-a" },
      }),
      discoverStudioTokenEntries: () => ({
        entries: [
          { id: "acc-a", email: "a@exemplo.invalid", geminiDir: join(ws, "ma"), accessToken: "tok-a", tokenValid: true, hasRefreshToken: true },
          { id: "acc-b", email: "b@exemplo.invalid", geminiDir: join(ws, "mb"), accessToken: "tok-b", tokenValid: true, hasRefreshToken: true },
        ],
      }),
      clearSnapshotCache: () => {},
      acpService: {
        getCliExecutable: () => "fake-ag-cli",
        disposeAccount: () => {},
        disposeWorker: () => {},
        refreshAccountToken: async () => null,
        executePrompt: async (accountId: string) => ({
          text: `Texto OK em ${accountId}`,
          modelUsed: "gemini-4-hydrogen",
          usage: { uncachedInput: 5, cachedInput: 0, output: 5 },
        }),
      },
    };
    const imgOut = await executeAntigravityCodeAssistGenerate(
      modalityCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
      {
        model: "gemini-3.1-flash-image",
        messages: [{ role: "user", text: "Gerar imagem" }],
        generateImage: true,
        agentId: "designer_individual",
      },
    );
    assert.equal(imgOut.accountId, "acc-b");
    const textAfterImgFail = await executeAntigravityCodeAssistGenerate(
      modalityCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
      {
        model: "gemini-4-hydrogen",
        messages: [{ role: "user", text: "Responder texto" }],
        turnMode: "action",
        agentId: "copywriter",
      },
    );
    assert.equal(textAfterImgFail.accountId, "acc-a");
  } finally {
    clearAntigravityAccountCooldowns();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-03 + AG60-04 + AG60-05 + AG60-06 + AG60-07 + AG60-09: E2E completo em daemon real", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-daemon-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "ph60-e2e.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    const baseUrl = `http://127.0.0.1:${rt.port}`;

    // AG60-03: migração não-destrutiva de prompts v1 -> v2 preservando prompt customizado
    const oldEstCfg = JSON.parse(
      (
        rt.db.connection
          .prepare("SELECT config_json FROM projecao_agentes WHERE agente_id = 'estrategista';")
          .get() as { config_json: string }
      ).config_json,
    ) as Record<string, unknown>;
    assert.equal(Number(oldEstCfg.prompt_template_version), PROMPT_TEMPLATE_VERSION);

    rt.db.connection
      .prepare("UPDATE projecao_agentes SET config_json = ? WHERE agente_id = 'copywriter';")
      .run(
        JSON.stringify({
          prompt_base: "Prompt antigo v1 sem edicao",
          prompt_template_version: 1,
        }),
      );
    rt.db.connection
      .prepare("UPDATE projecao_agentes SET config_json = ? WHERE agente_id = 'designer_ads';")
      .run(
        JSON.stringify({
          prompt_base: "PROMPT CUSTOMIZADO PELO USUARIO",
          prompt_template_version: 1,
          prompt_customizado_usuario: true,
        }),
      );

    seedDefaultAgents(rt.db);

    const copyAfterSeed = JSON.parse(
      (
        rt.db.connection
          .prepare("SELECT config_json FROM projecao_agentes WHERE agente_id = 'copywriter';")
          .get() as { config_json: string }
      ).config_json,
    ) as Record<string, unknown>;
    assert.equal(copyAfterSeed.prompt_template_version, PROMPT_TEMPLATE_VERSION);
    assert.notEqual(copyAfterSeed.prompt_base, "Prompt antigo v1 sem edicao");

    const adsAfterSeed = JSON.parse(
      (
        rt.db.connection
          .prepare("SELECT config_json FROM projecao_agentes WHERE agente_id = 'designer_ads';")
          .get() as { config_json: string }
      ).config_json,
    ) as Record<string, unknown>;
    assert.equal(adsAfterSeed.prompt_base, "PROMPT CUSTOMIZADO PELO USUARIO");
    assert.equal(adsAfterSeed.prompt_customizado_usuario, true);

    const putAgentRes = await fetch(`${baseUrl}/api/agentes/copywriter`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_base: "Prompt customizado via API" }),
    });
    assert.equal(putAgentRes.status, 200);
    const putCopyCfg = JSON.parse(
      (
        rt.db.connection
          .prepare("SELECT config_json FROM projecao_agentes WHERE agente_id = 'copywriter';")
          .get() as { config_json: string }
      ).config_json,
    ) as Record<string, unknown>;
    assert.equal(putCopyCfg.prompt_customizado_usuario, true);
    assert.equal(putCopyCfg.prompt_base, "Prompt customizado via API");

    // AG60-04: auditoria estática nas 16 SKILL.md
    assert.equal(ROSTER_15_AGENTES.length, 16);
    const repoRoot = resolve(import.meta.dirname, "../../..");
    const reelsSkill = readFileSync(
      join(repoRoot, ".agents/skills-upgrades/video/criar-video-reels/SKILL.md"),
      "utf8",
    );
    assert.equal(/cole sua chave GROQ_API_KEY aqui/i.test(reelsSkill), false);
    const cenasSkill = readFileSync(
      join(repoRoot, ".agents/skills-upgrades/video/produzir-cenas-ia/SKILL.md"),
      "utf8",
    );
    assert.equal(/SEMPRE escolha 1 técnica única/i.test(cenasSkill), false);
    const carouselSkill = readFileSync(
      join(repoRoot, ".agents/skills/criar-carrossel/SKILL.md"),
      "utf8",
    );
    assert.equal(/npm run criar-previa/i.test(carouselSkill), false);
    const consSkill = readFileSync(
      join(repoRoot, ".agents/skills-upgrades/bonus/consistencia-personagem/SKILL.md"),
      "utf8",
    );
    assert.match(consSkill, /\.agents\/skills-upgrades\/bonus\/consistencia-personagem\/scripts\//);

    // AG60-05: HandoffBus limites 2 pares vs 4 Diretores + dispatcher 1-para-1 bidirecional
    const handoff = new HandoffBus(rt.db, rt.queue, rt.wsHub);
    assert.equal(handoff.getMaxReviewRounds("copywriter", "designer_individual"), MAX_PEER_REVIEW_ROUNDS);
    assert.equal(handoff.getMaxReviewRounds("estrategista", "copywriter"), MAX_DIRECTOR_REVIEW_ROUNDS);
    assert.equal(handoff.getMaxReviewRounds("editor_video", "produtor_cenas_ia"), MAX_DIRECTOR_REVIEW_ROUNDS);

    for (let i = 0; i < MAX_PEER_REVIEW_ROUNDS; i += 1) {
      const okSend = handoff.sendMessageAsync({
        senderAgentId: "copywriter",
        sourceCanalId: "agente:copywriter",
        sourceThreadId: "main:copywriter",
        recipientAgentIds: ["designer_individual"],
        text: `Rodada entre pares ${i + 1}`,
        expectsReply: true,
      });
      assert.equal(okSend.ok, true);
    }
    const blockedPeer = handoff.sendMessageAsync({
      senderAgentId: "copywriter",
      sourceCanalId: "agente:copywriter",
      sourceThreadId: "main:copywriter",
      recipientAgentIds: ["designer_individual"],
      text: "Rodada 3 excedida entre pares",
      expectsReply: true,
    });
    assert.equal(blockedPeer.ok, false);
    assert.match(blockedPeer.corretivo?.erro ?? "", /Limite de rodadas de revisão \(2\)/);

    // Dispatcher bidirecional acordando solicitante
    const executedTurns: Array<{ agentId: string; prompt: string }> = [];
    const executedEvents: string[] = [];
    const testDispatcher = createInterAgentDispatcher({
      db: rt.db,
      wsHub: {
        broadcast: (evt: string) => {
          executedEvents.push(evt);
        },
      } as unknown as typeof rt.wsHub,
      handoffBus: handoff,
      queueControls: {
        isLaneBusy: () => false,
        pushSteerNotice: () => false,
      } as unknown as Parameters<typeof createInterAgentDispatcher>[0]["queueControls"],
      getPhase14Services: () => ({} as never),
      buildTurnDeps: () => ({} as never),
      isBaseAgentBusy: () => ({ busy: false, policy: "queue" }),
      executeTurn: async (turnParams) => {
        executedTurns.push({
          agentId: turnParams.agente.agente_id,
          prompt: turnParams.userPrompt,
        });
        return {
          agentMsg: {
            mensagem_id: `msg-${Date.now()}`,
            canal_id: `agente:${turnParams.agente.agente_id}`,
            agente_id: turnParams.agente.agente_id,
            autor: "agente",
            autor_nome: turnParams.agente.nome,
            conteudo_markdown: "Status: concluido\nCopy aprovada pronta.",
            anexos: [],
            steps: [],
            lida: true,
            criado_em: new Date().toISOString(),
          },
        };
      },
    });

    const msgRow = handoff.postChannelMessage({
      de_agente_id: "estrategista",
      para_agente_id: "copywriter",
      tipo_mensagem: "handoff",
      conteudo: "Escreva 3 ganchos para Reels",
      expects_reply: true,
      thread_origem_id: "main:estrategista",
      status_entrega: "enfileirada",
    });
    await testDispatcher.runDispatchNow("copywriter", msgRow, 1);

    assert.equal(executedTurns.length, 2);
    assert.equal(executedTurns[0]!.agentId, "copywriter");
    assert.equal(executedTurns[1]!.agentId, "estrategista");
    assert.match(executedTurns[1]!.prompt, /Retorno de colega na agência/);
    assert.ok(executedEvents.includes("agent:message_updated"));

    // expectsReply: false não desperta remetente de volta
    executedTurns.length = 0;
    const silentRow = handoff.postChannelMessage({
      de_agente_id: "estrategista",
      para_agente_id: "analista_metricas",
      tipo_mensagem: "handoff",
      conteudo: "Aviso informativo apenas",
      expects_reply: false,
      thread_origem_id: "main:estrategista",
      status_entrega: "sem_resposta_necessaria",
    });
    await testDispatcher.runDispatchNow("analista_metricas", silentRow, 1);
    assert.equal(executedTurns.length, 1);
    assert.equal(executedTurns[0]!.agentId, "analista_metricas");

    // AG60-06: criação/atualização de canal com modo_colaboracao = mesa_redonda
    const createChRes = await fetch(`${baseUrl}/api/canais`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nome: "Equipe Mesa Teste",
        descricao: "Validação de mesa redonda",
        membros_agentes: ["estrategista", "copywriter"],
        lider_agente_id: "estrategista",
        modo_colaboracao: "mesa_redonda",
        max_rodadas: 3,
      }),
    });
    assert.equal(createChRes.status, 201);
    const createdCh = (await createChRes.json()) as {
      canal: { canal_id: string; modo_colaboracao?: string; max_rodadas?: number };
    };
    assert.equal(createdCh.canal.modo_colaboracao, "mesa_redonda");
    assert.equal(createdCh.canal.max_rodadas, 3);

    const patchChRes = await fetch(`${baseUrl}/api/canais/${createdCh.canal.canal_id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modo_colaboracao: "sequencial", max_rodadas: 9 }),
    });
    assert.equal(patchChRes.status, 200);
    const patchedCh = (await patchChRes.json()) as {
      canal: { modo_colaboracao?: string; max_rodadas?: number };
    };
    assert.equal(patchedCh.canal.modo_colaboracao, "sequencial");
    assert.equal(patchedCh.canal.max_rodadas, 4);

    // AG60-07: chat:progress de rotina + GET /api/rotinas/ativas
    const broadcastedProgress: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const emitter = createRoutineLiveProgressFromTask(
      {
        broadcast: (type: string, payload: Record<string, unknown>) => {
          broadcastedProgress.push({ type, payload });
        },
      } as unknown as typeof rt.wsHub,
      { tarefa_id: "tk-live-1", agente_id: "estrategista", titulo: "Monitoramento Diário" },
      "estrategista",
      {
        rotina_id: "rot-live-1",
        rotina_execucao_id: "exec-live-1",
        target_canal_id: "agente:estrategista",
        rotina_nome: "Monitoramento Diário",
      },
    );
    assert.ok(emitter);
    emitter.emitStarted();
    emitter.emitToolStep({
      id: "s1",
      toolName: "inspecionar_url",
      title: "Coletando referências",
      status: "executando",
    });
    emitter.emitDelta("Progresso parcial...");
    emitter.emitFinished();
    assert.equal(broadcastedProgress.length, 4);
    assert.equal(broadcastedProgress[0]!.payload.origem, "rotina");
    assert.equal(broadcastedProgress[1]!.payload.rotina_execucao_id, "exec-live-1");

    const rStore = new RoutineStore(rt.db);
    const savedRoutine = rStore.createRoutine({
      owner_kind: "agente",
      owner_id: "estrategista",
      nome: "Rotina Ao Vivo Ativa",
      instrucao: "Analisar tendências",
      trigger_kind: "schedule",
      schedule: { kind: "daily", time: "09:00" },
      timezone: "America/Sao_Paulo",
      run_in: "chat",
    });
    rStore.createRun({
      rotina_id: savedRoutine.rotina_id,
      owner_kind: "agente",
      owner_id: "estrategista",
      run_kind: "manual",
      run_source: "test",
      scheduled_for: new Date().toISOString(),
      rotina_nome: savedRoutine.nome,
      instrucao: savedRoutine.instrucao,
      status: "running",
    });
    const activeRoutinesRes = await fetch(`${baseUrl}/api/rotinas/ativas?owner_kind=agente&owner_id=estrategista`);
    assert.equal(activeRoutinesRes.status, 200);
    const activeJson = (await activeRoutinesRes.json()) as {
      rotinas_ativas: Array<{ rotina_id: string; status: string; target_canal_id: string }>;
    };
    assert.equal(activeJson.rotinas_ativas.length, 1);
    assert.equal(activeJson.rotinas_ativas[0]!.rotina_id, savedRoutine.rotina_id);
    assert.equal(activeJson.rotinas_ativas[0]!.target_canal_id, "agente:estrategista");

    // Verificar bloqueio de pré-geração visual automática em agentes não-visuais
    assert.equal(
      hasExplicitVisualGenerationIntent(
        "Monte uma pauta rápida de 1 post individual e gere imagem de apoio",
        "estrategista",
        false,
        [],
      ),
      false,
    );
    assert.equal(
      hasExplicitVisualGenerationIntent(
        "Escreva a legenda deste post individual",
        "copywriter",
        false,
        [],
      ),
      false,
    );
    assert.equal(
      hasExplicitVisualGenerationIntent(
        "Crie 1 post individual 3:4 sobre processo",
        "designer_individual",
        false,
        [],
      ),
      true,
    );

    // Verificar que falha de rotina em side_thread grava e transmite alerta tanto em rotina:<id> quanto em agente:<id>
    const sideRoutine = rStore.createRoutine({
      owner_kind: "agente",
      owner_id: "copywriter",
      nome: "Rotina Side Thread Falha",
      instrucao: "Executar em side thread",
      trigger_kind: "schedule",
      schedule: { kind: "daily", time: "10:00" },
      timezone: "America/Sao_Paulo",
      run_in: "side_thread",
    });
    const sideExec = rStore.createRun({
      rotina_id: sideRoutine.rotina_id,
      owner_kind: "agente",
      owner_id: "copywriter",
      run_kind: "manual",
      run_source: "test",
      scheduled_for: new Date().toISOString(),
      rotina_nome: sideRoutine.nome,
      instrucao: sideRoutine.instrucao,
      status: "running",
    });
    assert.ok(sideExec);
    const broadcastedMsgs: Array<{ canal_id: string; markdown: string }> = [];
    const mockWsForRoutine = {
      broadcast: (event: string, payload: Record<string, unknown>) => {
        if (event === "chat:message") {
          const m = payload.mensagem as { conteudo_markdown?: string };
          broadcastedMsgs.push({
            canal_id: String(payload.canal_id ?? ""),
            markdown: String(m?.conteudo_markdown ?? ""),
          });
        }
      },
    };
    const rDispatcher = new RoutineResultDispatcher({
      db: rt.db,
      routineStore: rStore,
      wsHub: mockWsForRoutine as unknown as ConstructorParameters<typeof RoutineResultDispatcher>[0]["wsHub"],
      vault: rt.vault,
    });
    const rExecSvc = new RoutineExecutionService({
      db: rt.db,
      queue: rt.queue,
      routineStore: rStore,
      dispatcher: rDispatcher,
      wsHub: mockWsForRoutine as unknown as ConstructorParameters<typeof RoutineExecutionService>[0]["wsHub"],
      providerConnection: rt.providerConnection,
    });
    await rExecSvc.completeRoutineTaskExecution({
      execucaoId: sideExec.execucao_id,
      finalText: "",
      artifacts: [],
      noUpdateCalled: false,
      failureReason: "Individual quota reached em todas as contas",
    });
    assert.ok(
      broadcastedMsgs.some(
        (b) =>
          b.canal_id === `rotina:${sideRoutine.rotina_id}` &&
          b.markdown.includes("falhou:") &&
          b.markdown.includes("Individual quota reached"),
      ),
    );
    assert.ok(
      broadcastedMsgs.some(
        (b) =>
          b.canal_id === "agente:copywriter" &&
          b.markdown.includes("falhou:") &&
          b.markdown.includes("Individual quota reached"),
      ),
    );

    // AG60-08 parte HTTP: /public-media/:token e /api/onboarding setup celebrativo (AG60-09)
    mkdirSync(join(ws, "saidas", "artes"), { recursive: true });
    const imgPath = join(ws, "saidas", "artes", "criativo-teste.png");
    writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const mediaToken = registerHostedPublicMediaToken(imgPath, "image/png");
    assert.ok(resolveHostedPublicMediaToken(mediaToken));
    const publicMediaRes = await fetch(`${baseUrl}/public-media/${mediaToken}`);
    assert.equal(publicMediaRes.status, 200);
    assert.equal(publicMediaRes.headers.get("content-type"), "image/png");
    assert.equal(publicMediaRes.headers.get("x-content-type-options"), "nosniff");
    revokeHostedPublicMediaToken(mediaToken);
    const expiredMediaRes = await fetch(`${baseUrl}/public-media/${mediaToken}`);
    assert.equal(expiredMediaRes.status, 404);

    // AG60-09: concluir_setup_inicial mantém assistente visível com setup_ready_to_finish=true
    const setupRes = (await executePhase10CreativeMetaTool(
      "concluir_setup_inicial",
      { motivo: "Setup concluído para testes" },
      { db: rt.db, providerConnection: rt.providerConnection, wsHub: rt.wsHub },
      { workspaceRoot: ws, nativeStore: null },
    )) as {
      ok: boolean;
      setup_assistant_visible: boolean;
      setup_ready_to_finish: boolean;
      setup_completed_now: boolean;
    };
    assert.equal(setupRes.ok, true);
    assert.equal(setupRes.setup_assistant_visible, true);
    assert.equal(setupRes.setup_ready_to_finish, true);
    assert.equal(setupRes.setup_completed_now, true);

    const onbGet = await fetch(`${baseUrl}/api/onboarding`);
    assert.equal(onbGet.status, 200);
    const onbJson = (await onbGet.json()) as {
      setup_assistant_visible: boolean;
      setup_ready_to_finish: boolean;
    };
    assert.equal(onbJson.setup_assistant_visible, true);
    assert.equal(onbJson.setup_ready_to_finish, true);

    const dismissRes = await fetch(`${baseUrl}/api/onboarding/setup-assistant`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dismiss" }),
    });
    assert.equal(dismissRes.status, 200);
    const dismissedJson = (await dismissRes.json()) as {
      setup_assistant_visible: boolean;
      setup_ready_to_finish: boolean;
    };
    assert.equal(dismissedJson.setup_assistant_visible, false);
    assert.equal(dismissedJson.setup_ready_to_finish, false);
  } finally {
    clearHostedPublicMediaTokens();
    process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    await rt.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-08: metaPublishTool suporta imagem local via GitHub Pages/VPS, CAROUSEL multi-itens, REELS Resumable Upload e permalink real", async () => {
  clearHostedPublicMediaTokens();
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-meta-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "ph60-meta.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    rt.vault.setSecret("META_ACCESS_TOKEN", "tok-meta-fake-test");
    rt.vault.setSecret("META_IG_USER_ID", "17841400000000001");
    rt.vault.setSecret("GITHUB_PAGES_TOKEN", "ghp-fake-test");
    rt.vault.setSecret("GITHUB_PAGES_OWNER", "marca-teste");
    rt.vault.setSecret("GITHUB_PAGES_REPO", "entregaveis-teste");

    mkdirSync(join(ws, "saidas", "carrosseis"), { recursive: true });
    mkdirSync(join(ws, "saidas", "videos"), { recursive: true });
    const slide1 = join(ws, "saidas", "carrosseis", "slide-1.png");
    const slide2 = join(ws, "saidas", "carrosseis", "slide-2.png");
    const reelMp4 = join(ws, "saidas", "videos", "reel-demo.mp4");
    writeFileSync(slide1, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    writeFileSync(slide2, Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]));
    writeFileSync(reelMp4, Buffer.from("ftypmp42demobytes", "utf8"));

    assert.equal(normalizeMetaCaption("Linha 1\\nLinha 2"), "Linha 1\nLinha 2");

    // Bloqueio sem aprovação humana
    await assert.rejects(
      () =>
        metaPublishTool(
          {
            media_type: "IMAGE",
            media_urls: [slide1],
            caption: "Teste",
            approved_by_human: false,
          },
          { vault: rt.vault, workspaceRoot: ws },
        ),
      /BLOQUEIO DE SEGURANÇA/,
    );

    const apiCalls: Array<{ url: string; method: string; body?: unknown }> = [];
    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const parsedBody =
        typeof init?.body === "string"
          ? JSON.parse(init.body)
          : init?.body instanceof Uint8Array
            ? `[binary:${init.body.byteLength}]`
            : undefined;
      apiCalls.push({ url, method, body: parsedBody });

      if (url.startsWith("https://api.github.com/")) {
        if (method === "GET") return new Response("{}", { status: 404 });
        return new Response(JSON.stringify({ commit: { sha: "abc123" } }), { status: 200 });
      }
      if (url.startsWith("https://marca-teste.github.io/")) {
        return new Response("ok", { status: 200 });
      }
      if (url.startsWith("https://rupload.facebook.com/")) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "pub-media-999" }), { status: 200 });
      }
      if (url.includes("/media") && method === "POST") {
        const idx = apiCalls.filter((c) => c.url.includes("/media") && c.method === "POST").length;
        return new Response(JSON.stringify({ id: `cont-${idx}` }), { status: 200 });
      }
      if (url.includes("fields=status_code")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (url.includes("fields=id,permalink")) {
        return new Response(
          JSON.stringify({
            id: "pub-media-999",
            permalink: "https://www.instagram.com/p/REAL_PERMALINK_60/",
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const publisher = new DeliverablePublisherService({
      db: rt.db,
      vault: rt.vault,
      workspaceRoot: ws,
      fetchImpl: mockFetch,
    });

    // 1. CAROUSEL usando arquivos locais enviados via GitHub Pages mock
    const carouselRes = await metaPublishTool(
      {
        media_type: "CAROUSEL",
        media_urls: ["saidas/carrosseis/slide-1.png", "saidas/carrosseis/slide-2.png"],
        caption: "Primeira linha\\nSegunda linha",
        approved_by_human: true,
      },
      {
        vault: rt.vault,
        db: rt.db,
        deliverablePublisher: publisher,
        workspaceRoot: ws,
        fetchImpl: mockFetch,
        containerPollIntervalMs: 0,
        pagesWaitForLiveMs: 500,
        pagesPollIntervalMs: 10,
      },
    );
    assert.equal(carouselRes.published, true);
    assert.equal(carouselRes.media_id, "pub-media-999");
    assert.equal(carouselRes.permalink, "https://www.instagram.com/p/REAL_PERMALINK_60/");

    const carouselChildPosts = apiCalls.filter(
      (c) =>
        c.url.includes("/media") &&
        c.method === "POST" &&
        (c.body as Record<string, unknown>)?.is_carousel_item === true,
    );
    assert.equal(carouselChildPosts.length, 2);
    const parentPost = apiCalls.find(
      (c) => (c.body as Record<string, unknown>)?.media_type === "CAROUSEL",
    );
    assert.ok(parentPost);
    assert.equal((parentPost.body as Record<string, unknown>).caption, "Primeira linha\nSegunda linha");

    // 2. REELS com arquivo local via Resumable Upload (sem precisar GitHub Pages)
    apiCalls.length = 0;
    const reelRes = await metaPublishTool(
      {
        media_type: "REELS",
        media_urls: ["saidas/videos/reel-demo.mp4"],
        caption: "Reel local\\nCom quebra",
        approved_by_human: true,
      },
      {
        vault: rt.vault,
        workspaceRoot: ws,
        fetchImpl: mockFetch,
        containerPollIntervalMs: 0,
      },
    );
    assert.equal(reelRes.published, true);
    assert.ok(
      apiCalls.some((c) => c.url.startsWith("https://rupload.facebook.com/ig-api-upload/")),
      "Deveria enviar binário para rupload.facebook.com",
    );
    const reelContainer = apiCalls.find(
      (c) => (c.body as Record<string, unknown>)?.upload_type === "resumable",
    );
    assert.ok(reelContainer);

    // 3. IMAGE local via rota VPS HTTPS (/public-media/:token)
    apiCalls.length = 0;
    const vpsImgRes = await metaPublishTool(
      {
        media_type: "IMAGE",
        media_urls: ["saidas/carrosseis/slide-1.png"],
        caption: "Via VPS HTTPS",
        approved_by_human: true,
      },
      {
        vault: rt.vault,
        workspaceRoot: ws,
        publicBaseUrl: "https://studio.exemplo.invalid",
        fetchImpl: mockFetch,
        containerPollIntervalMs: 0,
      },
    );
    assert.equal(vpsImgRes.published, true);
    const vpsContainer = apiCalls.find((c) =>
      String((c.body as Record<string, unknown>)?.image_url ?? "").startsWith(
        "https://studio.exemplo.invalid/public-media/",
      ),
    );
    assert.ok(vpsContainer);
  } finally {
    clearHostedPublicMediaTokens();
    process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    await rt.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT2-01: selectPoolAccount preserva preferredAccountId explícito e HandoffBus zera rodadas após nova mensagem do usuário", () => {
  const contas = [
    {
      id: "acc-1",
      provedor: "gemini" as const,
      rotulo: "Conta A",
      email: "conta.a@exemplo.invalid",
      estado: "conectado" as const,
      padrao: true,
      grupos_cota: [
        {
          nome: "Gemini Models",
          janela_semanal: {
            janela: "semanal" as const,
            restante_percentual: 40,
            reseta_em: new Date(Date.now() + 3_600_000).toISOString(),
            reseta_em_texto: "em 1h",
          },
        },
      ],
    },
    {
      id: "acc-2",
      provedor: "gemini" as const,
      rotulo: "Conta B",
      email: "conta.b@exemplo.invalid",
      estado: "conectado" as const,
      padrao: false,
      grupos_cota: [
        {
          nome: "Gemini Models",
          janela_semanal: {
            janela: "semanal" as const,
            restante_percentual: 90,
            reseta_em: new Date(Date.now() + 86_400_000).toISOString(),
            reseta_em_texto: "em 24h",
          },
        },
      ],
    },
  ];
  const pool = {
    habilitado: true,
    estrategia: "fill_first" as const,
    contas_excluidas: [],
    conta_em_uso: "acc-2",
  };
  const chosen = selectPoolAccount(contas, pool, "acc-2");
  assert.equal(chosen?.id, "acc-2");

  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-hb-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const queue = new FifoQueueManager(db);
    const bus = new HandoffBus(db, queue);
    const tOld = "2026-01-01T10:00:00.000Z";
    const tUser = "2026-01-01T11:00:00.000Z";

    for (let i = 1; i <= 4; i += 1) {
      db.connection
        .prepare(
          `INSERT INTO projecao_canal_mensagens (
             mensagem_id, tarefa_id, de_agente_id, para_agente_id, tipo_mensagem,
             conteudo, artefatos_json, enviado_em, expects_reply, thread_origem_id, status_entrega
           ) VALUES (?, NULL, 'estrategista', 'copywriter', 'handoff', 'ajuste', '[]', ?, 1, 'main:estrategista', 'respondida');`,
        )
        .run(`uat2-old-${i}`, tOld);
    }

    assert.equal(bus.countExchangeRounds("estrategista", "copywriter", "main:estrategista"), 4);

    db.connection
      .prepare(
        `INSERT INTO projecao_conversas_chat (
           mensagem_id, canal_id, agente_id, autor, autor_nome, conteudo_markdown,
           anexos_json, steps_json, lida, criado_em, thread_id
         ) VALUES ('uat2-usr-new-1', 'agente:estrategista', NULL, 'usuario', 'Usuário', 'Novo briefing', '[]', '[]', 1, ?, 'main:estrategista');`,
      )
      .run(tUser);

    assert.equal(bus.countExchangeRounds("estrategista", "copywriter", "main:estrategista"), 0);
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT2-02: side_thread cria subthread real de rotina e cancelamento/reconciliação fecha execuções presas", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-rt2-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    const wsHub = new WebSocketHub();
    const routineStore = new RoutineStore(db);
    const dispatcher = new RoutineResultDispatcher({ db, wsHub });
    const providerConnection = new ProviderConnectionService({ db, vault, workspaceRoot: ws });
    const execService = new RoutineExecutionService({
      db,
      queue,
      routineStore,
      dispatcher,
      wsHub,
      providerConnection,
    });

    const routine = routineStore.createRoutine({
      owner_kind: "agente",
      owner_id: "estrategista",
      nome: "Gancho Semanal UAT2 Teste",
      instrucao: "Criar 3 ganchos.",
      trigger_kind: "schedule",
      timezone: "America/Sao_Paulo",
      schedule: { kind: "daily", time: "09:00" },
      run_in: "side_thread",
    });

    const threadId = execService.ensureRoutineSubthread(routine);
    assert.equal(threadId, `rotina:${routine.rotina_id}`);
    const threadRow = db.connection
      .prepare("SELECT thread_id, rotina_id, titulo FROM projecao_agente_threads WHERE thread_id = ?;")
      .get(threadId) as { thread_id: string; rotina_id: string; titulo: string } | undefined;
    assert.ok(threadRow);
    assert.equal(threadRow.rotina_id, routine.rotina_id);

    const task = queue.enqueueTask({
      agente_id: "estrategista",
      canal_origem: "rotina",
      tipo: "rotina",
      titulo: "Rotina Teste",
      prioridade: 1,
      payload: {},
      thread_id: threadId,
    });
    const run = routineStore.createRun({
      rotina_id: routine.rotina_id,
      owner_kind: "agente",
      owner_id: "estrategista",
      run_kind: "manual",
      scheduled_for: new Date().toISOString(),
      rotina_nome: routine.nome,
      instrucao: routine.instrucao,
      tarefa_id: task.tarefa_id,
      thread_id: threadId,
      status: "running",
    });
    assert.ok(run);

    queue.cancelTask(task.tarefa_id);
    const updatedRuns = reconcileCancelledRoutineRunOp({ db, wsHub }, task.tarefa_id);
    assert.equal(updatedRuns, 1);
    const afterRun = routineStore.getRun(run.execucao_id);
    assert.equal(afterRun?.status, "cancelled");
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT2-03: approveAndPublishTaskOp bloqueia com 422 sem credenciais Meta quando há mídia e aprova sem mídia quando texto puro", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-apv-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    const wsHub = new WebSocketHub();

    const taskWithMedia = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Post Teste Aprovação",
      prioridade: 2,
      payload: {},
    });
    const waitingMedia = queue.updateTaskStatus(taskWithMedia.tarefa_id, "aguardando_aprovacao", {
      arte_url: "saidas/artes/demo-preview.png",
      legenda: "Legenda teste",
    });

    const missingCredsRes = await approveAndPublishTaskOp(
      { db, wsHub, queue, vault, workspaceRoot: ws },
      waitingMedia,
    );
    assert.equal(missingCredsRes.status, 422);
    assert.equal(missingCredsRes.published, false);
    assert.match(missingCredsRes.error ?? "", /Credenciais do Instagram\/Meta/);

    const taskTextOnly = queue.enqueueTask({
      agente_id: "copywriter",
      canal_origem: "web",
      tipo: "copy",
      titulo: "Pauta sem mídia",
      prioridade: 2,
      payload: {},
    });
    const waitingText = queue.updateTaskStatus(taskTextOnly.tarefa_id, "aguardando_aprovacao", {
      texto: "Copy finalizada.",
    });

    const textApproved = await approveAndPublishTaskOp(
      { db, wsHub, queue, vault, workspaceRoot: ws },
      waitingText,
    );
    assert.equal(textApproved.status, 200);
    assert.equal(textApproved.tarefa?.status, "concluido");
    assert.equal(textApproved.published, false);
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT3-01: resolveSafeLocalMetaMediaPath decodifica /api/arquivos/raw e approveAndPublishTaskOp deduplica mídia publicando IMAGE", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat3-meta-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  try {
    seedDefaultAgents(db);
    mkdirSync(join(ws, "saidas", "artes"), { recursive: true });
    writeFileSync(join(ws, "saidas", "artes", "demo.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const resRel = resolveSafeLocalMetaMediaPath("/api/arquivos/raw?path=saidas%2Fartes%2Fdemo.jpg", ws, db);
    assert.ok(resRel.localPath.endsWith("demo.jpg"));
    const resAbsUrl = resolveSafeLocalMetaMediaPath("http://127.0.0.1:3117/api/arquivos/raw?path=saidas%2Fartes%2Fdemo.jpg", ws, db);
    assert.equal(resAbsUrl.localPath, resRel.localPath);

    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    vault.setSecret("instagram_access_token", "fake-meta-token");
    vault.setSecret("instagram_business_account_id", "17841400000000001");
    const wsHub = new WebSocketHub();

    const apiPayloads: Array<{ url: string; body?: string }> = [];
    const mockFetch = async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      apiPayloads.push({ url: u, body: typeof init?.body === "string" ? init.body : undefined });
      if (u.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "pub-uat3-1" }), { status: 200 });
      }
      if (u.includes("fields=status_code")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (u.includes("fields=id,permalink")) {
        return new Response(JSON.stringify({ id: "pub-uat3-1", permalink: "https://www.instagram.com/p/UAT3_DEMO/" }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "cont-uat3-1" }), { status: 200 });
    };

    const tk = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Post Teste UAT3",
      prioridade: 2,
      payload: {},
    });
    const waiting = queue.updateTaskStatus(tk.tarefa_id, "aguardando_aprovacao", {
      preview_url: "/api/arquivos/raw?path=saidas%2Fartes%2Fdemo.jpg",
      arte_url: "http://127.0.0.1:3117/api/arquivos/raw?path=saidas%2Fartes%2Fdemo.jpg",
      imagem_caminho: "saidas/artes/demo.jpg",
      legenda: "Legenda UAT3",
    });

    const res = await approveAndPublishTaskOp(
      {
        db,
        wsHub,
        queue,
        vault,
        workspaceRoot: ws,
        publicBaseUrl: "https://studio.exemplo.invalid",
        fetchImpl: mockFetch,
        containerPollIntervalMs: 0,
      },
      waiting,
    );
    assert.equal(res.status, 200);
    assert.equal(res.published, true);
    assert.equal(res.permalink, "https://www.instagram.com/p/UAT3_DEMO/");
    const mediaPosts = apiPayloads.filter((p) => /\/17841400000000001\/media$/.test(p.url));
    assert.equal(mediaPosts.length, 1, "Deve publicar 1 único container IMAGE e nunca CAROUSEL por duplicata");
  } finally {
    clearHostedPublicMediaTokens();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT3-02: scanProviderRuntimesBase prioriza pastas semver reais antes de 'latest'", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-oc-ver-"));
  try {
    const baseDir = join(ws, "opencode");
    const archFolder = process.platform === "win32" ? "win32-x64" : process.platform === "darwin" ? "darwin-arm64" : "linux-x64";
    const binName = process.platform === "win32" ? "opencode.exe" : "opencode";
    mkdirSync(join(baseDir, archFolder, "latest", "bin"), { recursive: true });
    mkdirSync(join(baseDir, archFolder, "2.4.4", "bin"), { recursive: true });
    writeFileSync(join(baseDir, archFolder, "latest", "bin", binName), "dummy");
    writeFileSync(join(baseDir, archFolder, "2.4.4", "bin", binName), "dummy");

    const found = scanProviderRuntimesBase(baseDir, [binName]);
    assert.ok(found);
    assert.equal(found.version, "2.4.4");
    assert.ok(found.executable?.includes("2.4.4"));
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT3-03: falha em rotina side_thread encerra execução e libera subthread para estado ociosa", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-fail-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    const wsHub = new WebSocketHub();
    const routineStore = new RoutineStore(db);
    const dispatcher = new RoutineResultDispatcher({ db, wsHub });
    const providerConnection = new ProviderConnectionService({ db, vault, workspaceRoot: ws });
    const execService = new RoutineExecutionService({
      db,
      queue,
      routineStore,
      dispatcher,
      wsHub,
      providerConnection,
    });

    const routine = routineStore.createRoutine({
      owner_kind: "agente",
      owner_id: "copywriter",
      nome: "Rotina Falha Auto Close",
      instrucao: "Testar fechamento em falha.",
      trigger_kind: "schedule",
      timezone: "America/Sao_Paulo",
      schedule: { kind: "daily", time: "09:00" },
      run_in: "side_thread",
    });

    const threadId = execService.ensureRoutineSubthread(routine)!;
    db.connection
      .prepare("UPDATE projecao_agente_threads SET estado = 'executando', turno_ativo_id = 'turn-x' WHERE thread_id = ?;")
      .run(threadId);

    const run = routineStore.createRun({
      rotina_id: routine.rotina_id,
      owner_kind: "agente",
      owner_id: "copywriter",
      run_kind: "manual",
      scheduled_for: new Date().toISOString(),
      rotina_nome: routine.nome,
      instrucao: routine.instrucao,
      thread_id: threadId,
      status: "running",
    })!;

    const updated = await execService.completeRoutineTaskExecution({
      execucaoId: run.execucao_id,
      finalText: "",
      artifacts: [],
      noUpdateCalled: false,
      failureReason: "Chave de API ausente no Cofre.",
      erro: "Chave de API ausente no Cofre.",
    });

    assert.equal(updated?.status, "failed");
    const thRow = db.connection
      .prepare("SELECT estado, turno_ativo_id, desfecho FROM projecao_agente_threads WHERE thread_id = ?;")
      .get(threadId) as { estado: string; turno_ativo_id: string | null; desfecho: string | null };
    assert.equal(thRow.estado, "ociosa");
    assert.equal(thRow.turno_ativo_id, null);
    assert.equal(thRow.desfecho, "falha");
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT4-01: dequeueNextTask ignora tarefas executando e tarefas gerenciadas pelo chat runner", () => {
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const queue = new FifoQueueManager(db);

    const chatExecTask = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Arte iniciada no chat",
      prioridade: 2,
      initialStatus: "executando",
      payload: { tema: "Post A", managed_by_chat_runner: true },
    });
    assert.equal(chatExecTask.status, "executando");

    const chatPendingTask = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Arte pendente marcada pelo chat runner",
      prioridade: 1,
      payload: { tema: "Post B", managed_by_chat_runner: true },
    });
    assert.equal(chatPendingTask.status, "pendente");

    const normalTask = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Tarefa normal da fila",
      prioridade: 5,
      payload: { tema: "Post C" },
    });

    const dequeued = queue.dequeueNextTask();
    assert.ok(dequeued);
    assert.equal(dequeued.tarefa_id, normalTask.tarefa_id);
    assert.equal(queue.dequeueNextTask(), null);
  } finally {
    db.close();
  }
});

test("AG60-UAT4-02: evaluateAndSyncSetupCompletion expõe onboarding.logo_url mesmo com >100 arquivos gerados mais recentes", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-logo-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const vault = new VaultService(db, "test-secret");
    const providerConnection = new ProviderConnectionService({ db, vault, workspaceRoot: ws });

    const insertFile = db.connection.prepare(
      `INSERT INTO projecao_arquivos (
         arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso, agente_id, tarefa_id, criado_em
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?);`
    );

    insertFile.run(
      "logo-demo-1",
      "avatar-marca.png",
      "recursos/logos/avatar-marca.png",
      "image/png",
      1024,
      "logo",
      "2026-01-01T00:00:00.000Z"
    );

    for (let i = 0; i < 110; i += 1) {
      const iso = new Date(Date.UTC(2026, 5, 1, 0, i)).toISOString();
      insertFile.run(
        `gen-${i}`,
        `arte-${i}.png`,
        `saidas/artes/arte-${i}.png`,
        "image/png",
        2048,
        "gerado",
        iso
      );
    }

    const synced = evaluateAndSyncSetupCompletion(db, providerConnection, ws);
    assert.equal(
      synced.onboarding.logo_url,
      "/api/arquivos/raw?path=recursos%2Flogos%2Favatar-marca.png"
    );
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT5-01: geração de imagem faz failover para 2ª conta Google mesmo quando cota de texto semanal está em 0%", async () => {
  clearAntigravityAccountCooldowns();
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat5-img-"));
  try {
    const calledTokens: string[] = [];
    const stepsEmitted: string[] = [];

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      if (url.includes(":loadCodeAssist")) {
        return new Response(JSON.stringify({ cloudaicompanionProject: "proj-demo" }), { status: 200 });
      }
      calledTokens.push(auth);
      if (auth.includes("tok-1")) {
        return new Response(JSON.stringify({ error: { message: "Model temporarily overloaded 503" } }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          response: {
            candidates: [
              {
                content: {
                  parts: [
                    { inlineData: { mimeType: "image/png", data: Buffer.from("png-demo").toString("base64") } },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 },
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const mockCtx = {
      workspaceCwd: ws,
      fetchImpl: mockFetch,
      getLiveSnapshot: async () => ({
        contas: [
          {
            id: "acc-1",
            email: "conta1@exemplo.invalid",
            estado: "conectado",
            token_valido: true,
            grupos_cota: [
              { nome: "Gemini Models", modelos: [], janela_5h: { restante_percentual: 100 }, janela_semanal: { restante_percentual: 100 } },
            ],
          },
          {
            id: "acc-2",
            email: "conta2@exemplo.invalid",
            estado: "conectado",
            token_valido: true,
            grupos_cota: [
              { nome: "Gemini Models", modelos: [], janela_5h: null, janela_semanal: { restante_percentual: 0 } },
            ],
          },
        ],
        modelos: [],
        imageGenerationModelIds: ["gemini-3.1-flash-image"],
        defaultModelId: "gemini-3.8-flash",
        pool: { habilitado: true, estrategia: "fill_first", contas_excluidas: [], conta_em_uso: "acc-1" },
      }),
      discoverStudioTokenEntries: () => ({
        entries: [
          {
            id: "acc-1",
            email: "conta1@exemplo.invalid",
            geminiDir: join(ws, "g1"),
            accessToken: "tok-1",
            tokenValid: true,
            hasRefreshToken: true,
          },
          {
            id: "acc-2",
            email: "conta2@exemplo.invalid",
            geminiDir: join(ws, "g2"),
            accessToken: "tok-2",
            tokenValid: true,
            hasRefreshToken: true,
          },
        ],
      }),
      clearSnapshotCache: () => {},
      acpService: {
        getCliExecutable: () => "fake-ag-cli",
        disposeAccount: () => {},
        disposeWorker: () => {},
        refreshAccountToken: async () => null,
      },
    };

    const result = await executeAntigravityCodeAssistGenerate(
      mockCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
      {
        model: "gemini-3.1-flash-image",
        messages: [{ role: "user", text: "Gerar banner demo" }],
        generateImage: true,
        agentId: "designer_individual",
        onToolStep: (st) => stepsEmitted.push(st.title),
      },
    );

    assert.equal(result.accountId, "acc-2");
    assert.equal(result.images.length, 1);
    assert.equal(result.images[0]?.mimeType, "image/png");
    assert.deepEqual(calledTokens, ["Bearer tok-1", "Bearer tok-2"]);
    assert.ok(stepsEmitted.some((s) => /Alternando para próxima conta Google.*conta1@exemplo\.invalid/i.test(s)));
  } finally {
    clearAntigravityAccountCooldowns();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT5-02: collectRunnerGeneratedMedia e completeRoutineTaskExecution persistem anexos visuais no chat da rotina", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat5-rot-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    const wsHub = new WebSocketHub();
    const routineStore = new RoutineStore(db);
    const dispatcher = new RoutineResultDispatcher({ db, routineStore, wsHub, vault });
    const providerConnection = new ProviderConnectionService({ db, vault, workspaceRoot: ws });
    const execService = new RoutineExecutionService({
      db,
      queue,
      routineStore,
      dispatcher,
      wsHub,
      providerConnection,
    });

    const routine = routineStore.createRoutine({
      owner_kind: "agente",
      owner_id: "designer_individual",
      nome: "Rotina Visual UAT5",
      instrucao: "Gerar post visual.",
      trigger_kind: "schedule",
      timezone: "America/Sao_Paulo",
      schedule: { kind: "daily", time: "10:00" },
      run_in: "side_thread",
    });
    const threadId = execService.ensureRoutineSubthread(routine)!;
    const startedMs = Date.now() - 1_000;

    db.connection
      .prepare(
        `INSERT INTO projecao_arquivos (
           arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso, agente_id, tarefa_id, criado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?);`,
      )
      .run(
        "art-rot-1",
        "rotina-arte-demo.png",
        "saidas/artes/rotina-arte-demo.png",
        "image/png",
        4096,
        "gerado",
        "designer_individual",
        new Date().toISOString(),
      );

    const mediaSync = collectRunnerGeneratedMedia({
      db,
      agenteId: "designer_individual",
      threadId,
      startedAtMs: startedMs,
      existingArtifacts: [],
    });
    assert.deepEqual(mediaSync.artifacts, ["saidas/artes/rotina-arte-demo.png"]);
    assert.equal(mediaSync.firstUrl, "/api/arquivos/raw?path=saidas%2Fartes%2Frotina-arte-demo.png");

    const extracted = extractArtifactsFromTaskResult({
      previews: mediaSync.artifacts,
      imagem_caminho: mediaSync.firstRelPath,
      arte_url: mediaSync.firstUrl,
    });
    assert.deepEqual(extracted, ["saidas/artes/rotina-arte-demo.png"]);

    const run = routineStore.createRun({
      rotina_id: routine.rotina_id,
      owner_kind: "agente",
      owner_id: "designer_individual",
      run_kind: "manual",
      scheduled_for: new Date().toISOString(),
      rotina_nome: routine.nome,
      instrucao: routine.instrucao,
      thread_id: threadId,
      status: "running",
    })!;

    const updated = await execService.completeRoutineTaskExecution({
      execucaoId: run.execucao_id,
      finalText: "Arte diária criada com sucesso.",
      artifacts: extracted,
      noUpdateCalled: false,
      failureReason: null,
    });
    assert.equal(updated?.status, "succeeded");

    const msgRow = db.connection
      .prepare("SELECT anexos_json FROM projecao_conversas_chat WHERE thread_id = ? AND autor = 'agente' ORDER BY criado_em DESC LIMIT 1;")
      .get(threadId) as { anexos_json: string } | undefined;
    assert.ok(msgRow);
    const parsedAnexos = JSON.parse(msgRow.anexos_json) as Array<{ caminho_relativo: string; url: string }>;
    assert.equal(parsedAnexos.length, 1);
    assert.equal(parsedAnexos[0]?.caminho_relativo, "saidas/artes/rotina-arte-demo.png");
    assert.equal(parsedAnexos[0]?.url, "/api/arquivos/raw?path=saidas%2Fartes%2Frotina-arte-demo.png");
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT6-01: generateImage protege sessão ACP ativa (sem disposeAccount), envia {} em loadCodeAssist e preserva link de verificação 403", async () => {
  clearAntigravityAccountCooldowns();
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat6-"));
  try {
    const disposedAccounts: string[] = [];
    const loadBodies: Array<{ metadata?: { ideType?: string; pluginType?: string } }> = [];

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      if (url.includes(":loadCodeAssist")) {
        const parsed = typeof init?.body === "string" ? (JSON.parse(init.body) as { metadata?: { ideType?: string; pluginType?: string } }) : {};
        loadBodies.push(parsed);
        return new Response(JSON.stringify({ cloudaicompanionProject: "proj-demo" }), { status: 200 });
      }
      if (auth.includes("tok-1")) {
        return new Response(JSON.stringify({ error: { message: "Verification required (403)" } }), { status: 403 });
      }
      return new Response(JSON.stringify({ error: { message: "Quota exceeded (429)" } }), { status: 429 });
    }) as unknown as typeof fetch;

    const baseCtx = {
      workspaceCwd: ws,
      fetchImpl: mockFetch,
      getLiveSnapshot: async () => ({
        contas: [
          { id: "acc-1", email: "conta1@exemplo.invalid", estado: "conectado", token_valido: true, grupos_cota: [] },
          { id: "acc-2", email: "conta2@exemplo.invalid", estado: "conectado", token_valido: true, grupos_cota: [] },
        ],
        modelos: [],
        imageGenerationModelIds: ["gemini-3.1-flash-image"],
        defaultModelId: "gemini-3.8-flash",
        pool: { habilitado: true, estrategia: "fill_first", contas_excluidas: [], conta_em_uso: "acc-1" },
      }),
      discoverStudioTokenEntries: () => ({
        entries: [
          { id: "acc-1", email: "conta1@exemplo.invalid", geminiDir: join(ws, "g1"), accessToken: "tok-1", tokenValid: true, hasRefreshToken: true },
          { id: "acc-2", email: "conta2@exemplo.invalid", geminiDir: join(ws, "g2"), accessToken: "tok-2", tokenValid: true, hasRefreshToken: true },
        ],
      }),
      clearSnapshotCache: () => {},
      acpService: {
        getCliExecutable: () => "fake-ag-cli",
        disposeAccount: (id: string) => {
          disposedAccounts.push(id);
        },
        disposeWorker: () => {},
        refreshAccountToken: async () => null,
        executePrompt: async () => ({
          text: "⚠ Verification Required: please verify your account at https://accounts.google.com/verify-demo",
          modelUsed: "gemini-4-hydrogen",
          usage: { uncachedInput: 5, cachedInput: 0, output: 5 },
        }),
      },
    };

    await assert.rejects(
      () =>
        executeAntigravityCodeAssistGenerate(
          baseCtx as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
          {
            model: "gemini-3.1-flash-image",
            messages: [{ role: "user", text: "Gerar arte" }],
            generateImage: true,
            agentId: "designer_individual",
          },
        ),
      /Todas as contas Google falharam:.*conta1@exemplo\.invalid.*conta2@exemplo\.invalid/,
    );

    assert.equal(disposedAccounts.length, 0, "Falhas REST em generateImage não podem matar sessões ACP ativas");
    assert.ok(loadBodies.length >= 2);
    assert.deepEqual(loadBodies[0], {});

    const sampleAcpWarn =
      "⚠ Verification Required: please verify your account at https://accounts.google.com/verify-demo";
    assert.equal(isAntigravityVerificationRequiredText(sampleAcpWarn), true);

    await assert.rejects(
      () =>
        executeAntigravityCodeAssistGenerate(
          {
            ...baseCtx,
            getLiveSnapshot: async () => ({
              contas: [{ id: "acc-1", email: "conta1@exemplo.invalid", estado: "conectado", token_valido: true, grupos_cota: [] }],
              modelos: [],
              imageGenerationModelIds: [],
              defaultModelId: null,
              pool: null,
            }),
            discoverStudioTokenEntries: () => ({
              entries: [{ id: "acc-1", email: "conta1@exemplo.invalid", geminiDir: join(ws, "g1"), accessToken: "tok-1", tokenValid: true, hasRefreshToken: true }],
            }),
          } as unknown as Parameters<typeof executeAntigravityCodeAssistGenerate>[0],
          {
            model: "gemini-4-hydrogen",
            messages: [{ role: "user", text: "Olá" }],
            turnMode: "action",
            agentId: "designer_individual",
          },
        ),
      /https:\/\/accounts\.google\.com\/verify-demo/,
    );
  } finally {
    clearAntigravityAccountCooldowns();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT8-01: approveAndPublishTaskOp bloqueia 422 CAPTION_REQUIRED sem legenda real (rejeitando pedido/relatório) e publica legenda do Copywriter", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat8-cap-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  try {
    seedDefaultAgents(db);
    mkdirSync(join(ws, "saidas", "artes"), { recursive: true });
    writeFileSync(join(ws, "saidas", "artes", "arte-demo.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    vault.setSecret("instagram_access_token", "fake-meta-token");
    vault.setSecret("instagram_business_account_id", "17841400000000008");
    const wsHub = new WebSocketHub();

    const task = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "gere uma arte de conteudo pra mim. veja se ja tem alguma ideia nas pautas se na",
      prioridade: 2,
      payload: {
        tema: "gere uma arte de conteudo pra mim. veja se ja tem alguma ideia nas pautas se nao tiver pode gerar qualquer conteudo do meu nicho so pra teste",
      },
    });
    const waiting = queue.updateTaskStatus(task.tarefa_id, "aguardando_aprovacao", {
      arte_url: "/api/arquivos/raw?path=saidas%2Fartes%2Farte-demo.jpg",
      imagem_caminho: "saidas/artes/arte-demo.jpg",
      copy: "Arte gerada a partir da pauta [pauta-post-automacao.md](file:///tmp/demo/pauta.md)\n\n- **Arquivo gerado:** [arte-demo.jpg](file:///tmp/demo/arte-demo.jpg)",
    });

    assert.equal(resolveVerifiedPublishCaption(waiting), null);

    let metaCalled = false;
    const metaBodies: Array<{ url: string; caption?: string }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("graph.facebook.com") || u.includes("/17841400000000008/")) {
        metaCalled = true;
        const parsed = typeof init?.body === "string" ? (JSON.parse(init.body) as { caption?: string }) : {};
        metaBodies.push({ url: u, caption: parsed.caption });
      }
      if (u.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "pub-uat8-1" }), { status: 200 });
      }
      if (u.includes("fields=status_code")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (u.includes("fields=id,permalink")) {
        return new Response(JSON.stringify({ id: "pub-uat8-1", permalink: "https://www.instagram.com/p/UAT8_OK/" }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "cont-uat8-1" }), { status: 200 });
    }) as typeof fetch;

    const blockedRes = await approveAndPublishTaskOp(
      {
        db,
        wsHub,
        queue,
        vault,
        workspaceRoot: ws,
        publicBaseUrl: "https://studio.exemplo.invalid",
        fetchImpl: mockFetch,
        containerPollIntervalMs: 0,
      },
      waiting,
    );
    assert.equal(blockedRes.status, 422);
    assert.equal(blockedRes.published, false);
    assert.equal(blockedRes.code, "CAPTION_REQUIRED");
    assert.equal(metaCalled, false, "Não deve acionar Meta Graph API sem legenda válida");

    let receivedPrompt = "";
    const genRes = await generateTaskCaptionWithCopywriterOp(
      {
        db,
        wsHub,
        queue,
        workspaceRoot: ws,
        captionGenerator: async ({ agente, prompt }) => {
          assert.equal(agente.agente_id, "copywriter");
          receivedPrompt = prompt;
          return {
            markdown: [
              "Claro! Aqui está a legenda pronta:",
              "",
              "Automação sem método só acelera a bagunça.",
              "",
              "Antes de conectar IA no processo, desenhe entrada, regra e saída.",
              "",
              "Salve este post e comente MÉTODO se quiser o passo a passo.",
              "",
              "#automacao #processos #ia",
              "",
              "Se quiser ajustar o tom, me avise!",
            ].join("\n"),
          };
        },
      },
      waiting,
    );
    assert.equal(genRes.status, 200);
    assert.equal(genRes.agente_id, "copywriter");
    assert.ok(receivedPrompt.includes("SOMENTE com a legenda"));
    assert.ok(genRes.legenda?.startsWith("Automação sem método só acelera a bagunça."));
    assert.ok(!genRes.legenda?.includes("Aqui está a legenda"));
    assert.ok(!genRes.legenda?.includes("me avise"));
    assert.equal(genRes.tarefa?.resultado?.legenda_origem, "copywriter");

    const pubRes = await approveAndPublishTaskOp(
      {
        db,
        wsHub,
        queue,
        vault,
        workspaceRoot: ws,
        publicBaseUrl: "https://studio.exemplo.invalid",
        fetchImpl: mockFetch,
        containerPollIntervalMs: 0,
      },
      genRes.tarefa!,
    );
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.published, true);
    assert.equal(pubRes.permalink, "https://www.instagram.com/p/UAT8_OK/");
    const createCall = metaBodies.find((b) => /\/17841400000000008\/media$/.test(b.url));
    assert.equal(createCall?.caption, genRes.legenda);
  } finally {
    clearHostedPublicMediaTokens();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT8-02: resolveMetaMediaInputs usa slug determinístico SHA-256 e pula PUT no GitHub quando gitBlobSha coincide", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat8-gh-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    mkdirSync(join(ws, "saidas", "artes"), { recursive: true });
    const imgBytes = Buffer.from("demo-jpeg-bytes-for-sha-dedup-uat8");
    writeFileSync(join(ws, "saidas", "artes", "post-hash.jpg"), imgBytes);
    const expectedSha = computeGitBlobSha(imgBytes);

    const vault = new VaultService(db, "test-secret");
    vault.setSecret("GITHUB_TOKEN", "ghp-demo-uat8");
    vault.setSecret("GITHUB_PAGES_OWNER", "marca-teste");
    vault.setSecret("GITHUB_PAGES_REPO", "entregaveis-teste");

    let fileExistsInRepo = false;
    const putUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("https://api.github.com/")) {
        if (method === "GET") {
          if (!fileExistsInRepo) return new Response("{}", { status: 404 });
          return new Response(JSON.stringify({ sha: expectedSha }), { status: 200 });
        }
        if (method === "PUT") {
          putUrls.push(url);
          fileExistsInRepo = true;
          return new Response(JSON.stringify({ commit: { sha: "commit-uat8-1" } }), { status: 200 });
        }
      }
      if (url.startsWith("https://marca-teste.github.io/")) {
        return new Response("ok", { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const publisher = new DeliverablePublisherService({
      db,
      vault,
      workspaceRoot: ws,
      fetchImpl: mockFetch,
    });

    const first = await resolveMetaMediaInputs({
      mediaUrls: ["saidas/artes/post-hash.jpg"],
      mediaType: "IMAGE",
      workspaceRoot: ws,
      deliverablePublisher: publisher,
      db,
      fetchImpl: mockFetch,
      waitForLiveMs: 200,
      pollIntervalMs: 10,
    });
    assert.equal(putUrls.length, 1);
    const firstUrl = (first.items[0] as { kind: string; url: string }).url;
    assert.match(firstUrl, /\/meta-media\/meta-[a-f0-9]{12}\/1-post-hash\.jpg$/);

    const second = await resolveMetaMediaInputs({
      mediaUrls: ["saidas/artes/post-hash.jpg"],
      mediaType: "IMAGE",
      workspaceRoot: ws,
      deliverablePublisher: publisher,
      db,
      fetchImpl: mockFetch,
      waitForLiveMs: 200,
      pollIntervalMs: 10,
    });
    const secondUrl = (second.items[0] as { kind: string; url: string }).url;
    assert.equal(secondUrl, firstUrl, "Slug SHA-256 deve gerar exatamente a mesma URL no retry");
    assert.equal(putUrls.length, 1, "Mesmo gitBlobSha não deve disparar PUT duplicado no GitHub");
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-P2-BRANCH-01: createBranch e reopenThread ignoram threads de origem rotina ao verificar limite de threads abertas", () => {
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    seedDefaultAgents(db);
    const store = new AgentThreadStore(db);
    const agora = new Date().toISOString();

    for (let i = 0; i < MAX_OPEN_THREADS_PER_AGENT + 5; i += 1) {
      store.createThread({
        threadId: `rotina-thread-${i}`,
        agenteId: "designer_individual",
        origem: "agente",
        rotinaId: `rot-${i}`,
        titulo: `Execução de Rotina #${i}`,
        bypassOpenLimit: true,
      });
    }

    const origemThread = store.createThread({
      threadId: "usr-thread-origin",
      agenteId: "designer_individual",
      origem: "usuario",
      titulo: "Conversa principal de arte",
    });

    const msgId = "msg-branch-target-1";
    db.connection
      .prepare(
        `INSERT INTO projecao_conversas_chat (
           mensagem_id, canal_id, agente_id, autor, autor_nome, conteudo_markdown,
           anexos_json, steps_json, tarefa_id, lida, criado_em, thread_id, ordinal, item_type, status
         ) VALUES (?, ?, 'designer_individual', 'usuario', 'Você', 'Gere uma arte de conteúdo', '[]', '[]', NULL, 1, ?, ?, 1, 'mensagem', 'completed');`,
      )
      .run(msgId, `thread:${origemThread.thread_id}`, agora, origemThread.thread_id);

    const branched = store.createBranch({
      agenteId: "designer_individual",
      origemThreadId: origemThread.thread_id,
      origemMensagemId: msgId,
      requestId: "req-branch-rotina-ignore",
    });
    assert.equal(branched.agente_id, "designer_individual");
    assert.equal(branched.branch?.origem_mensagem_id, msgId);

    const archivedUsr = store.createThread({
      threadId: "usr-thread-archived",
      agenteId: "designer_individual",
      origem: "usuario",
      titulo: "Conversa arquivada",
    });
    db.connection
      .prepare(`UPDATE projecao_agente_threads SET arquivada_em = ? WHERE thread_id = ?;`)
      .run(agora, archivedUsr.thread_id);
    const reopened = store.reopenThread(archivedUsr.thread_id);
    assert.equal(reopened.arquivada_em, null);
  } finally {
    db.close();
  }
});

test("AG60-UAT9-01: syncCaptionToActiveApprovalTask sincroniza retorno @copywriter e arquivo saidas/copy/*.md bloqueando traversal", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat9-sync-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  try {
    seedDefaultAgents(db);
    mkdirSync(join(ws, "saidas", "artes"), { recursive: true });
    mkdirSync(join(ws, "saidas", "copy"), { recursive: true });
    writeFileSync(join(ws, "saidas", "artes", "arte-sync.jpg"), Buffer.from("fake-jpg"));
    writeFileSync(
      join(ws, "saidas", "copy", "legenda-post-sync.md"),
      [
        "# Entrega Copy",
        "## Legenda",
        "Seu processo comercial não trava por falta de ferramenta.",
        "",
        "Trava porque ninguém desenhou a regra antes da IA.",
        "",
        "#automacao #negocios #processos",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(join(ws, "segredo-fora.md"), "## Legenda\nConteúdo confidencial fora de copy", "utf8");

    const wsHub = new WebSocketHub();
    const updatedEvents: string[] = [];
    const rawBroadcast = wsHub.broadcast.bind(wsHub);
    wsHub.broadcast = ((event, data) => {
      if (event === "task:updated") updatedEvents.push((data as { origem?: string }).origem ?? "sync");
      rawBroadcast(event, data);
    }) as typeof wsHub.broadcast;

    const queue = new FifoQueueManager(db);
    const task = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Crie uma arte de automação",
      prioridade: 2,
      initialStatus: "aguardando_aprovacao",
      payload: { tema: "Crie uma arte de automação" },
    });
    queue.updateTaskStatus(task.tarefa_id, "aguardando_aprovacao", {
      arte_url: "saidas/artes/arte-sync.jpg",
      previews: ["saidas/artes/arte-sync.jpg"],
    });

    // Traversal fora de saidas/copy/ deve ser ignorado
    const blockedSync = syncCaptionToActiveApprovalTask({
      db,
      queue,
      wsHub,
      workspaceRoot: ws,
      targetAgentId: "designer_individual",
      sourceAgentId: "designer_individual",
      markdown: "Leia ../segredo-fora.md",
      fromCopywriter: false,
    });
    assert.equal(blockedSync, null);

    // Retorno citando saidas/copy/*.md deve extrair e sincronizar a legenda na tarefa em aprovação
    const syncedFromFile = syncCaptionToActiveApprovalTask({
      db,
      queue,
      wsHub,
      workspaceRoot: ws,
      targetAgentId: "designer_individual",
      sourceAgentId: "copywriter",
      markdown: "Status: concluido\nSalvei a cópia final em saidas/copy/legenda-post-sync.md",
      fromCopywriter: true,
    });
    assert.ok(syncedFromFile);
    assert.ok(syncedFromFile.legenda.includes("Seu processo comercial não trava"));
    assert.equal(syncedFromFile.tarefa.resultado?.legenda_origem, "copywriter");
    assert.equal(syncedFromFile.tarefa.resultado?.legenda_arquivo, "saidas/copy/legenda-post-sync.md");
    assert.equal(updatedEvents.includes("caption_sync"), true);
    assert.equal(resolveVerifiedPublishCaption(syncedFromFile.tarefa), syncedFromFile.legenda);
  } finally {
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT9-02: fastCaptionMode aplica maxOutputTokensOverride e Claude CLI Read no modo light", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat9-fast-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  try {
    const policyDefault = resolveUniversalTurnPolicy({
      turnMode: "light",
      configuredEffort: "medio",
      promptBase: "Prompt base",
    });
    assert.equal(policyDefault.maxOutputTokens, 384);

    const policyFast = resolveUniversalTurnPolicy({
      turnMode: "light",
      configuredEffort: "baixo",
      promptBase: "Prompt base Copywriter",
      maxOutputTokensOverride: 950,
    });
    assert.equal(policyFast.mode, "light");
    assert.equal(policyFast.maxOutputTokens, 950);
    assert.equal(policyFast.includeMcpServers, false);

    const args = buildClaudeCliArgs({
      targetModel: "claude-sonnet-4-6",
      mcpConfigFile: null,
      newSessionId: "sess-fast-cap",
      systemPrompt: "Sistema",
      turnMode: "light",
      effort: "low",
      folderGovernance: {
        workspaceRoot: ws,
        permissionLevel: "workspace",
        allowedFolders: [],
      },
      allowWorkspaceReadForAttachments: true,
    });
    const toolsIdx = args.indexOf("--tools");
    assert.ok(toolsIdx >= 0 && args[toolsIdx + 1] === "Read");
    const allowedIdx = args.indexOf("--allowedTools");
    assert.ok(allowedIdx >= 0 && args[allowedIdx + 1] === "Read");
    assert.ok(args.includes(resolve(ws, "saidas")));
  } finally {
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});

test("AG60-UAT9-03: operações assíncronas 202 (legenda e publicação Meta), idempotência e recovery após queda", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ag60-uat9-async-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  try {
    seedDefaultAgents(db);
    mkdirSync(join(ws, "saidas", "artes"), { recursive: true });
    writeFileSync(join(ws, "saidas", "artes", "arte-async.jpg"), Buffer.from("fake-jpg-async"));

    const wsHub = new WebSocketHub();
    const queue = new FifoQueueManager(db);
    const vault = new VaultService(db, "test-secret");
    const broadcastUpdates: Array<{ origem?: string; etapa?: string; status?: string }> = [];
    const rawBroadcast = wsHub.broadcast.bind(wsHub);
    wsHub.broadcast = ((event, data) => {
      if (event === "task:updated") {
        const payload = data as { tarefa: { resultado?: { operacao_ativa?: { etapa?: string; status?: string } } }; origem?: string };
        broadcastUpdates.push({
          origem: payload.origem,
          etapa: payload.tarefa?.resultado?.operacao_ativa?.etapa,
          status: payload.tarefa?.resultado?.operacao_ativa?.status,
        });
      }
      rawBroadcast(event, data);
    }) as typeof wsHub.broadcast;

    const task = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Post assíncrono",
      prioridade: 2,
      initialStatus: "aguardando_aprovacao",
      payload: { tema: "Post assíncrono" },
    });
    const waiting = queue.updateTaskStatus(task.tarefa_id, "aguardando_aprovacao", {
      arte_url: "saidas/artes/arte-async.jpg",
      previews: ["saidas/artes/arte-async.jpg"],
    });

    // Preserva ordem AG60-UAT2-03 antes de publicar em background: sem Meta => 422 sem mencionar CAPTION_REQUIRED
    const noMetaRes = startBackgroundTaskPublishOp(
      { db, wsHub, queue, vault, workspaceRoot: ws },
      waiting,
    );
    assert.equal(noMetaRes.status, 422);
    assert.notEqual(noMetaRes.code, "CAPTION_REQUIRED");

    vault.setSecret("META_ACCESS_TOKEN", "EAAG-test-uat9");
    vault.setSecret("IG_USER_ID", "17841400000000009");

    // Sem legenda + Meta conectada => 422 CAPTION_REQUIRED síncrono
    const noCapRes = startBackgroundTaskPublishOp(
      { db, wsHub, queue, vault, workspaceRoot: ws },
      waiting,
    );
    assert.equal(noCapRes.status, 422);
    assert.equal(noCapRes.code, "CAPTION_REQUIRED");

    // Inicia geração de legenda em background (202 imediato + idempotência no clique duplo)
    const capStart1 = startBackgroundTaskCaptionOp(
      {
        db,
        wsHub,
        queue,
        workspaceRoot: ws,
        captionGenerator: async () => {
          await new Promise((r) => setTimeout(r, 60));
          return {
            markdown: "Pare de improvisar suas automações hoje.\n\nDesenhe o processo primeiro.\n\n#automacao #metodo",
          };
        },
      },
      waiting,
    );
    assert.equal(capStart1.status, 202);
    assert.equal(capStart1.accepted, true);
    const capStartDup = startBackgroundTaskCaptionOp(
      {
        db,
        wsHub,
        queue,
        workspaceRoot: ws,
        captionGenerator: async () => ({ markdown: "Duplicada" }),
      },
      capStart1.tarefa!,
    );
    assert.equal(capStartDup.status, 202);

    const capDeadline = Date.now() + 2000;
    while (Date.now() < capDeadline) {
      const snap = queue.getTask(waiting.tarefa_id);
      const op = snap?.resultado?.operacao_ativa as { status?: string } | undefined;
      if (op?.status === "concluido") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const afterCap = queue.getTask(waiting.tarefa_id)!;
    assert.equal((afterCap.resultado?.operacao_ativa as { status?: string })?.status, "concluido");
    assert.ok(String(afterCap.resultado?.legenda ?? "").includes("Pare de improvisar"));

    // Inicia publicação em background com 202 imediato e etapas progressivas
    const pubMockFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "pub-uat9-1" }), { status: 200 });
      }
      if (u.includes("fields=status_code")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (u.includes("fields=id,permalink")) {
        return new Response(JSON.stringify({ id: "pub-uat9-1", permalink: "https://www.instagram.com/p/UAT9_OK/" }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "cont-uat9-1" }), { status: 200 });
    }) as typeof fetch;

    const pubStart = startBackgroundTaskPublishOp(
      {
        db,
        wsHub,
        queue,
        vault,
        workspaceRoot: ws,
        publicBaseUrl: "https://studio.exemplo.invalid",
        fetchImpl: pubMockFetch,
        containerPollIntervalMs: 0,
      },
      afterCap,
    );
    assert.equal(pubStart.status, 202);
    assert.equal(pubStart.accepted, true);

    const pubDeadline = Date.now() + 2000;
    while (Date.now() < pubDeadline) {
      const snap = queue.getTask(waiting.tarefa_id);
      if (snap?.status === "concluido") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const afterPub = queue.getTask(waiting.tarefa_id)!;
    assert.equal(afterPub.status, "concluido");
    assert.equal(afterPub.resultado?.permalink, "https://www.instagram.com/p/UAT9_OK/");
    assert.ok(broadcastUpdates.some((e) => e.etapa === "hospedando_midia"));
    assert.ok(broadcastUpdates.some((e) => e.etapa === "publicando"));

    // Simula queda com operacao_ativa executando em aguardando_aprovacao e valida recoverInterruptedTasks
    const crashTask = queue.enqueueTask({
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "Post interrompido na queda",
      prioridade: 2,
      initialStatus: "aguardando_aprovacao",
      payload: { tema: "Queda" },
    });
    queue.updateTaskStatus(crashTask.tarefa_id, "aguardando_aprovacao", {
      arte_url: "saidas/artes/arte-async.jpg",
      operacao_ativa: {
        tipo: "publicar_instagram",
        status: "executando",
        etapa: "criando_container",
        mensagem: "Criando container...",
        iniciado_em: new Date().toISOString(),
        atualizado_em: new Date().toISOString(),
      },
    });
    recoverInterruptedTasks(db);
    const recovered = queue.getTask(crashTask.tarefa_id)!;
    assert.equal(recovered.status, "aguardando_aprovacao");
    assert.equal((recovered.resultado?.operacao_ativa as { status?: string })?.status, "falha");
  } finally {
    clearHostedPublicMediaTokens();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    db.close();
    rmSync(ws, { recursive: true, force: true });
  }
});
