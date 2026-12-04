import type { ConversationMessage, TarefaRegistro, ToolDefinition } from "@criativo/contracts";
import { DEFAULT_FALLBACK_FREE_MODEL } from "../../providers/default-model-resolver.ts";
import { resolveOpenCodeCliExecutable } from "../../providers/opencode-live-service.ts";
import type { RoutineLiveProgressEmitter } from "../../routines/routine-live-progress.ts";
import {
  buildPhase13SystemGuidance,
  isAgentAuthorizedForStudioTool,
  PHASE10_TOOL_DEFINITIONS,
  PHASE13_TOOLS_SCHEMA,
  PHASE14_TOOLS_SCHEMA,
  PHASE15_TOOLS_SCHEMA,
  readAgentContextCutoffAt,
  readAgentGovernance,
} from "../../server/studio-tools-bridge.ts";
import { ROUTINE_AGENT_TOOLS_SCHEMA } from "../../routines/routine-agent-tools.ts";
import { WORKFLOW_TOOL_DEFINITIONS } from "../../workflows/workflow-tools.ts";
import { LazyToolRouter } from "../tools/lazy-tool-router.ts";
import { buildPortableHandoffHistory } from "./handoff-history-builder.ts";
import { isRetryableQuotaOrProviderError } from "./backup-models-resolver.ts";
import type { ProviderRegistry } from "../providers/provider-registry.ts";
import { NATIVE_TOOLS_SCHEMA, type AgentRunnerDeps } from "./runner-types.ts";
import {
  buildFolderGovernanceContext,
  formatAllowedFoldersPromptSection,
  type FolderGovernanceContext,
} from "../../server/tools/phase15-governance.ts";

export type RunnerModelAttemptOutcome =
  | {
      mode: "provider";
      result: Awaited<ReturnType<ReturnType<ProviderRegistry["getClientForModel"]>["streamTurn"]>>;
    }
  | { mode: "cli"; text: string };

export async function assembleRunnerTurnContext(params: {
  deps: AgentRunnerDeps;
  tarefa: TarefaRegistro;
  agenteId: string;
  effectiveThreadId: string | null;
  wokenWaitsBlock: string | null;
  payloadRec: Record<string, unknown>;
  rotinaExecucaoId: string | null;
}) {
  const { deps, tarefa, agenteId, effectiveThreadId, wokenWaitsBlock, payloadRec, rotinaExecucaoId } = params;

  const essentialSnap = deps.memoryManager.getEssentialContextSnapshot(agenteId);
  const memories =
    essentialSnap.memorias.length > 0
      ? essentialSnap.memorias.map((m) => (m.escopo_site ? `[site:${m.escopo_site}] ${m.texto}` : m.texto))
      : deps.memoryManager.listMemories(agenteId, 10).map((m) => m.texto);
  const linkedSkills = deps.skillLoader.loadLinkedAgentSkills(deps.db, agenteId);
  const compiledSkill = deps.skillLoader.loadAgentSkill(agenteId, {
    db: deps.db,
    memoriaContexto: memories,
  });
  const baseCompiledPrompt =
    linkedSkills.length > 0 && !compiledSkill.linkedSkills
      ? `${compiledSkill.systemPrompt}\n\n${linkedSkills
          .map((s) => `## Habilidade Vinculada: ${s.name} (${s.slug})\n${s.body}`)
          .join("\n\n")}`
      : compiledSkill.systemPrompt;
  const baseWithMemories = essentialSnap.contextBlock
    ? `${baseCompiledPrompt}\n\n${essentialSnap.contextBlock}`
    : baseCompiledPrompt;
  const baseSystemPrompt =
    deps.phase13Services || wokenWaitsBlock
      ? `${baseWithMemories}\n\n${buildPhase13SystemGuidance({
          allowStartTask: !effectiveThreadId || Boolean(payloadRec.rotina_execucao_id),
          wokenWaitsBlock,
        })}`
      : baseWithMemories;
  const governance = readAgentGovernance(deps.db, agenteId);
  const folderGov = buildFolderGovernanceContext(governance, deps.workspaceRoot ?? process.cwd());
  const systemPrompt =
    governance.allowedFolders.length > 0 || governance.permissionLevel !== "workspace"
      ? `${baseSystemPrompt}\n\n${formatAllowedFoldersPromptSection(governance)}`
      : baseSystemPrompt;

  const legacyMcpTools = deps.mcpClients.flatMap((c) => c.tools);
  const gatewayTools = deps.mcpGateway ? await deps.mcpGateway.getToolsForAgent(agenteId) : [];
  const availableToolsMap = new Map<string, ToolDefinition>();
  for (const tool of [
    ...NATIVE_TOOLS_SCHEMA,
    ...PHASE10_TOOL_DEFINITIONS,
    ...PHASE13_TOOLS_SCHEMA,
    ...PHASE14_TOOLS_SCHEMA,
    ...PHASE15_TOOLS_SCHEMA,
    ...ROUTINE_AGENT_TOOLS_SCHEMA,
    ...(deps.includeWorkflowTools ? WORKFLOW_TOOL_DEFINITIONS : []),
    ...legacyMcpTools,
    ...gatewayTools,
  ]) {
    if (
      !isAgentAuthorizedForStudioTool(tool.name, agenteId, {
        db: deps.db,
        vault: deps.vault,
        catalogService: deps.catalogService,
      })
    ) {
      continue;
    }
    if (!availableToolsMap.has(tool.name)) {
      availableToolsMap.set(tool.name, tool);
    }
  }
  const availableTools = Array.from(availableToolsMap.values());
  const agentRowCfg = (() => {
    try {
      const r = deps.db.connection
        .prepare("SELECT config_json FROM projecao_agentes WHERE agente_id = ? LIMIT 1;")
        .get(agenteId) as { config_json?: string } | undefined;
      return r?.config_json ? (JSON.parse(r.config_json) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  })();

  const lazyToolRouter = new LazyToolRouter(availableTools, {
    enabled: agentRowCfg.lazy_tools_enabled !== false,
    threshold: 20,
  });
  const exposedTools = lazyToolRouter.selectExposedTools();
  const routineHistoryBlock = loadRoutineRecentHistoryBlock(deps, agenteId, rotinaExecucaoId);

  return {
    governance,
    folderGov,
    systemPrompt,
    exposedTools,
    lazyToolRouter,
    agentRowCfg,
    routineHistoryBlock,
  };
}

function loadRoutineRecentHistoryBlock(
  deps: AgentRunnerDeps,
  agenteId: string,
  rotinaExecucaoId: string | null,
): string {
  if (!rotinaExecucaoId) return "";
  try {
    const cutoffAt = readAgentContextCutoffAt(deps.db, agenteId);
    const recentRows = (cutoffAt
      ? deps.db.connection
          .prepare(
            `SELECT autor_tipo, agente_id, texto, criado_em
             FROM projecao_conversas_chat
             WHERE canal_id = ? AND criado_em >= ?
             ORDER BY criado_em DESC
             LIMIT 6;`,
          )
          .all(`agente:${agenteId}`, cutoffAt)
      : deps.db.connection
          .prepare(
            `SELECT autor_tipo, agente_id, texto, criado_em
             FROM projecao_conversas_chat
             WHERE canal_id = ?
             ORDER BY criado_em DESC
             LIMIT 6;`,
          )
          .all(`agente:${agenteId}`)) as Array<{
      autor_tipo: string;
      agente_id: string | null;
      texto: string;
      criado_em: string;
    }>;

    if (recentRows.length === 0) return "";
    const formatted = recentRows
      .reverse()
      .map((m) => {
        const who = m.autor_tipo === "usuario" ? "Usuário" : m.agente_id || "Agente";
        const excerpt = String(m.texto ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
        return `- [${who} @ ${m.criado_em}]: ${excerpt}`;
      })
      .join("\n");
    return `\n\n[Histórico recente da conversa deste agente]\n${formatted}`;
  } catch {
    return "";
  }
}

export async function runSingleRunnerModelAttempt(params: {
  deps: AgentRunnerDeps;
  tarefa: TarefaRegistro;
  agenteId: string;
  initialModel: string;
  targetModel: string;
  preferredAccountId?: string | null;
  systemPrompt: string;
  attemptMessages: ConversationMessage[];
  exposedTools: ToolDefinition[];
  folderGov: FolderGovernanceContext;
  effectiveThreadId: string | null;
  rotinaExecucaoId: string | null;
  routineLive: RoutineLiveProgressEmitter | null;
}): Promise<RunnerModelAttemptOutcome> {
  const {
    deps,
    tarefa,
    agenteId,
    initialModel,
    targetModel,
    preferredAccountId,
    systemPrompt,
    attemptMessages,
    exposedTools,
    folderGov,
    effectiveThreadId,
    rotinaExecucaoId,
    routineLive,
  } = params;

  const isInternalAcpOnlyGemini = /orchestrator|argon|neon|carbon|hydrogen|gpt-oss|g1-/i.test(targetModel);
  let resolvedClient: ReturnType<ProviderRegistry["getClientForModel"]> | null = null;
  let resolvedModelId = targetModel;
  if (!isInternalAcpOnlyGemini) {
    try {
      resolvedClient = deps.providers.getClientForModel(targetModel);
    } catch {
      resolvedClient = null;
    }
  }

  if (!resolvedClient && targetModel.trim() === DEFAULT_FALLBACK_FREE_MODEL) {
    const isOpenCodeFallback = deps.providers.resolveProviderName(targetModel) === "opencode";
    const canFallbackFromOpenCode =
      !deps.providerConnection ||
      (isOpenCodeFallback &&
        (process.env.CRIATIVO_SKIP_LOCAL_PROBE === "1" || !resolveOpenCodeCliExecutable().executable));
    if (canFallbackFromOpenCode) {
      const fb = deps.providers.resolveFallbackClientForDefault();
      if (fb) {
        resolvedClient = fb.client;
        resolvedModelId = fb.model;
      }
    }
  }

  if (resolvedClient) {
    const result = await resolvedClient.streamTurn(
      {
        model: resolvedModelId,
        systemPrompt,
        messages: attemptMessages,
        tools: exposedTools,
      },
      (evt) => {
        if (evt.type === "text_delta" && evt.tokenChunk) {
          routineLive?.emitDelta(evt.tokenChunk);
        }
        if (evt.type === "thought" && evt.tokenChunk) {
          if (effectiveThreadId && !effectiveThreadId.startsWith("main:")) {
            deps.wsHub?.broadcast("thread:progress", {
              agente_id: agenteId,
              thread_id: effectiveThreadId,
              turno_id: tarefa.tarefa_id,
              fase: "chunk",
              delta: evt.tokenChunk,
            });
          } else {
            deps.wsHub?.broadcast("agent:thought", {
              tarefa_id: tarefa.tarefa_id,
              agente_id: agenteId,
              token_chunk: evt.tokenChunk,
            });
          }
        }
      },
    );
    return { mode: "provider", result };
  }

  if (deps.providerConnection) {
    const provName = deps.providers.resolveProviderName(targetModel);
    const promptMessages = attemptMessages.map((m) => ({
      role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
      text: m.content,
    }));
    const effectiveAgentId = tarefa.agente_id ?? agenteId;
    const poolAcc = await deps.providerConnection.pickPoolAccount(provName, preferredAccountId).catch(() => null);
    const effectiveAccId = preferredAccountId ?? poolAcc?.id ?? undefined;
    const endpointOpts = {
      ...(effectiveThreadId ? { threadId: effectiveThreadId } : {}),
      ...(rotinaExecucaoId ? { execucaoId: rotinaExecucaoId } : {}),
    };

    if (provName === "opencode") {
      const ocRes = await deps.providerConnection.getOpenCodeService().executePrompt({
        modelId: targetModel,
        systemPrompt,
        messages: promptMessages,
        agentId: effectiveAgentId,
        folderGovernance: folderGov,
        onDelta: routineLive ? (c) => routineLive.emitDelta(c) : undefined,
        onToolStep: routineLive ? (s) => routineLive.emitToolStep(s) : undefined,
        mcpServers: deps.providerConnection.buildCombinedAcpMcpServers(effectiveAgentId, endpointOpts),
      });
      return { mode: "cli", text: ocRes.text };
    }
    if (provName === "claude" || provName === "openai") {
      const cliRes = await deps.providerConnection.getCliOAuthService().executeTurn({
        provedor: provName,
        modelId: targetModel,
        systemPrompt,
        messages: promptMessages,
        agentId: effectiveAgentId,
        preferredAccountId: effectiveAccId,
        folderGovernance: folderGov,
        onDelta: routineLive ? (c) => routineLive.emitDelta(c) : undefined,
        onToolStep: routineLive ? (s) => routineLive.emitToolStep(s) : undefined,
        mcpConfig: deps.providerConnection.buildClaudeMcpConfig(effectiveAgentId, endpointOpts),
      });
      return { mode: "cli", text: cliRes.text };
    }
    const agRes = await deps.providerConnection.getAntigravityService().executeCodeAssistGenerate({
      model: targetModel,
      systemPrompt,
      messages: promptMessages,
      agentId: effectiveAgentId,
      preferredAccountId: effectiveAccId,
      folderGovernance: folderGov,
      onDelta: routineLive ? (c) => routineLive.emitDelta(c) : undefined,
      onToolStep: routineLive ? (s) => routineLive.emitToolStep(s) : undefined,
      mcpServers: deps.providerConnection.buildCombinedAcpMcpServers(effectiveAgentId, endpointOpts),
    });
    return { mode: "cli", text: agRes.text };
  }

  resolvedClient = deps.providers.getClientForModel(targetModel);
  throw new Error(`Provedor indisponível para modelo ${resolvedClient ? targetModel : initialModel}.`);
}

export async function executeRunnerAttemptWithBackupCascade(params: {
  deps: AgentRunnerDeps;
  tarefa: TarefaRegistro;
  agenteId: string;
  initialModel: string;
  activeModel: string;
  messages: ConversationMessage[];
  systemPrompt: string;
  exposedTools: ToolDefinition[];
  folderGov: FolderGovernanceContext;
  governance: ReturnType<typeof readAgentGovernance>;
  effectiveThreadId: string | null;
  rotinaExecucaoId: string | null;
  routineLive: RoutineLiveProgressEmitter | null;
  generatedArtifacts: string[];
  nextStepIndex: () => number;
}): Promise<{
  outcome: RunnerModelAttemptOutcome;
  activeModel: string;
  messages: ConversationMessage[];
}> {
  const { deps, tarefa, agenteId, governance, generatedArtifacts } = params;
  const runAttempt = (targetModel: string, preferredAcc: string | null, msgs: ConversationMessage[]) =>
    runSingleRunnerModelAttempt({
      deps,
      tarefa,
      agenteId,
      initialModel: params.initialModel,
      targetModel,
      preferredAccountId: preferredAcc,
      systemPrompt: params.systemPrompt,
      attemptMessages: msgs,
      exposedTools: params.exposedTools,
      folderGov: params.folderGov,
      effectiveThreadId: params.effectiveThreadId,
      rotinaExecucaoId: params.rotinaExecucaoId,
      routineLive: params.routineLive,
    });

  try {
    const outcome = await runAttempt(params.activeModel, null, params.messages);
    return { outcome, activeModel: params.activeModel, messages: params.messages };
  } catch (primaryErr) {
    const classified = isRetryableQuotaOrProviderError(primaryErr);
    if (!classified.retryable || !governance.backupModels.automatic || governance.backupModels.order.length === 0) {
      throw primaryErr;
    }

    deps.backupResolver.markModelCooldown(deps.providers.resolveProviderName(params.activeModel), params.activeModel);
    const statuses = deps.providerConnection
      ? await deps.providerConnection.getProvidersStatus(false).catch(() => [])
      : [];
    const candidates = deps.backupResolver.resolveCandidates({
      primaryModel: params.activeModel,
      backupConfig: governance.backupModels,
      statuses,
    });
    if (candidates.length === 0) throw primaryErr;

    let lastErr: unknown = primaryErr;
    for (const candidate of candidates) {
      const idx = params.nextStepIndex();
      const switchMsg = `Alternou para modelo reserva: ${candidate.modelo} (${candidate.provedor})`;
      deps.wsHub?.broadcast("agent:step", {
        tarefa_id: tarefa.tarefa_id,
        agente_id: agenteId,
        ferramenta: "backup_model_failover",
        input: {
          de: params.activeModel,
          para: candidate.modelo,
          provedor: candidate.provedor,
          motivo: classified.reasonCode,
        },
        step_index: idx,
      });
      deps.handoffBus.postChannelMessage({
        tarefa_id: tarefa.tarefa_id,
        de_agente_id: agenteId,
        para_agente_id: null,
        tipo_mensagem: "ferramenta_log",
        conteudo: switchMsg,
        artefatos: generatedArtifacts,
      });

      try {
        const portableHandoff = buildPortableHandoffHistory(params.messages, params.activeModel, candidate.modelo);
        const outcome = await runAttempt(candidate.modelo, candidate.conta_id ?? null, portableHandoff.messages);
        return { outcome, activeModel: candidate.modelo, messages: portableHandoff.messages };
      } catch (candidateErr) {
        lastErr = candidateErr;
        deps.backupResolver.markModelCooldown(candidate.provedor, candidate.modelo);
      }
    }
    throw lastErr;
  }
}
