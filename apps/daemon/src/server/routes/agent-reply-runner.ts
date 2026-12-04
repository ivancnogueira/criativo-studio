import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  resolveMetaGraphApiVersion,
  type AgentAllowedFolder,
  type AgentNotificationLevel,
  type AnexoChat,
  type AprendizadoConfig,
  type ArquivoStudio,
  type AvatarStyle,
  type BackupModelChoice,
  type BackupModelsConfig,
  type CanalEquipe,
  type CanalMemoria,
  type CanalNavegadorModo,
  type ChatVisualMeta,
  type ConversationMessage,
  type ConversationUiBlock,
  type DeletedNativeAgentInfo,
  type MemoriaInclusao,
  type MemoryReviewAlteracao,
  type MensagemChat,
  type OnboardingEstado,
  type PassoChat,
  type PermissionLevel,
  type ProviderName,
  type SkillSugestaoItem,
  type ToolDefinition,
  type UiBlockSubmitPayload,
  type UsageLimitAskPayload,
  type WorkflowAresta,
  type WorkflowNo,
  type WorkflowTraco,
  type WorkflowVisual,
} from "@criativo/contracts";
import {
  buildPhase13SystemGuidance,
  buildStudioLiveContext,
  executeChatWorkflowTool,
  executePhase13Tool,
  executePhase14ToolCall,
  executePhase15ChatTool,
  executeStudioExtensionTool,
  executeStudioRoutineTool,
  getChatWorkflowToolCatalog,
  HIDDEN_CATALOG_TOOL_NAMES,
  isAgentAuthorizedForStudioTool,
  isPhase10ExtensionTool,
  isPhase13ToolName,
  isPhase14ToolName,
  isPhase15ToolName,
  isRoutineToolName,
  isUpgradeUnlocked,
  isWorkflowToolName,
  PHASE10_TOOL_DEFINITIONS,
  PHASE13_TOOLS_SCHEMA,
  PHASE14_TOOLS_SCHEMA,
  PHASE15_TOOLS_SCHEMA,
  readAgentContextCutoffAt,
  readAgentGovernance,
  ROUTINE_AGENT_TOOLS_SCHEMA,
  sanitizeAllowedFoldersList,
  selectBalancedVisualAssets,
  syncWorkspaceFilesToDatabase,
  validateMetaIntegration,
  type LabeledVisualAsset,
  type Phase14ToolServices,
} from "../studio-tools-bridge.ts";
import {
  BackupModelsResolver,
  isRetryableQuotaOrProviderError,
  MAX_BACKUP_MODELS,
  parseBackupModelsJson,
} from "../../engine/runner/backup-models-resolver.ts";
import { buildPortableChatMessages } from "../../engine/runner/handoff-history-builder.ts";
import type { StudioRoutesDeps } from "./route-helpers.ts";
import { mapChatRow, safeJsonParse } from "./route-helpers.ts";
import { syncTurnGeneratedMediaAttachments, type ChatProgressReport } from "./agent-enrichment-helpers.ts";
import { prepareAgentReplySetup } from "./agent-reply-setup.ts";
import { prepareAndGenerateVisualAssets } from "./agent-reply-visual-intent.ts";
import { tryCliOrOpenCodeAttempt } from "./agent-reply-cli-opencode.ts";
import { tryApiKeyOrOllamaAttempt } from "./agent-reply-api-provider.ts";
import { tryAntigravityAttempt } from "./agent-reply-antigravity.ts";
import type { AgentReplyOptions, AgentReplyTarget } from "./agent-reply-types.ts";
import { extractExplicitCaptionFromMarkdown, syncCaptionToActiveApprovalTask } from "../task-caption-helper.ts";
import { buildPdfAttachmentsContextBlock, collectContextualPdfAttachments } from "../../engine/tools/pdf-text-extractor.ts";

export function isVisualChatAnexo(anexo: AnexoChat): boolean {
  const mime = String(anexo.mime_type ?? "").trim().toLowerCase();
  const ref = String(anexo.caminho_relativo || anexo.url || anexo.nome || "").trim().toLowerCase();
  if (/\.(md|markdown|txt|json|csv|pdf|yml|yaml|html|htm|xml|docx?|xlsx?|pptx?)(\?|#|$)/i.test(ref)) {
    return false;
  }
  if (mime.startsWith("image/") || mime.startsWith("video/")) {
    return true;
  }
  return /\.(png|jpe?g|webp|gif|avif|mp4|mov|m4v|webm)(\?|#|$)/i.test(ref);
}

function sanitizeMarkdownTableCell(raw: string, maxLen: number): string {
  const flat = String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "/")
    .replace(/`/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!flat) return "erro";
  return flat.length > maxLen ? `${flat.slice(0, Math.max(0, maxLen - 3))}...` : flat;
}

export async function generateAgentChatReply(
  deps: StudioRoutesDeps,
  agente: AgentReplyTarget,
  userPrompt: string,
  anexos: AnexoChat[],
  history: MensagemChat[],
  onProgress?: (evt: ChatProgressReport) => void,
  options?: AgentReplyOptions
): Promise<{
  markdown: string;
  steps: PassoChat[];
  tarefaCriadaId: string | null;
  anexosGerados: AnexoChat[];
  usageLimitAsk?: UsageLimitAskPayload;
}> {
  const setup = await prepareAgentReplySetup(deps, agente, userPrompt, anexos, history, onProgress, options);
  const visual = await prepareAndGenerateVisualAssets({
    deps,
    agente,
    userPrompt,
    anexos,
    history,
    onProgress,
    options,
    setup,
  });

  const {
    turnStartedIso,
    config,
    onboarding,
    skillSlug,
    metaValidationSummary,
    graphVersion,
    governance,
    initialModel,
    providerName,
    agSnapshot,
    statusList,
    opencodeStatus,
    hasAntigravityAccount,
    steps,
  } = setup;
  const { anexosGerados } = visual;
  let tarefaCriadaId = visual.tarefaCriadaId;

  const ctxPdfs = collectContextualPdfAttachments(anexos, history);
  const pdfExtract =
    ctxPdfs.pdfs.length > 0
      ? await buildPdfAttachmentsContextBlock(ctxPdfs.pdfs, setup.workspaceRoot, {
          fromHistory: ctxPdfs.fromHistory,
        })
      : { block: "", extractedCount: 0 };
  const effectiveUserPrompt = pdfExtract.block ? `${userPrompt}\n\n${pdfExtract.block}` : userPrompt;
  if (pdfExtract.extractedCount > 0) {
    const pdfStep: PassoChat = {
      id: `step-pdf-${randomUUID().slice(0, 8)}`,
      ferramenta: "pdf_extract",
      titulo: `${pdfExtract.extractedCount} PDF(s) lido(s) automaticamente${ctxPdfs.fromHistory ? " (contexto da conversa)" : ""}`,
      status: "concluido",
    };
    steps.push(pdfStep);
    onProgress?.({
      fase: "etapa",
      mensagem_status: pdfStep.titulo,
      step: pdfStep,
    });
  }

  const execState: {
    lastExecutionError: string | null;
    lastErrorRetryable: boolean;
    hadConnectedRoute: boolean;
  } = {
    lastExecutionError: null,
    lastErrorRetryable: false,
    hadConnectedRoute: false,
  };

  const invokeModelAttempt = async (
    targetModel: string,
    preferredAccId: string | null,
    handoffNote?: string | null,
  ): Promise<string | null> => {
    const targetProvider = deps.providers.resolveProviderName(targetModel);
    const targetProvStatus = statusList.find((item) => item.provedor === targetProvider);
    const targetVaultOrLocal =
      Boolean(targetProvStatus?.vault_configurado) ||
      (targetProvider === "ollama" && Boolean(targetProvStatus?.conectado));
    const targetOpenCode = targetProvider === "opencode" && Boolean(opencodeStatus?.conectado);
    const targetAntigravity =
      hasAntigravityAccount &&
      (targetProvider === "gemini" || agSnapshot.modelos.some((m) => m.id === targetModel));

    const attemptCtx = {
      deps,
      agente,
      userPrompt: effectiveUserPrompt,
      anexos,
      history,
      onProgress,
      options,
      setup,
      visual,
      execState,
      targetModel,
      targetProvider,
      preferredAccId,
      targetProvStatus,
      targetVaultOrLocal,
      targetOpenCode,
      targetAntigravity,
      handoffNote,
    };
    const cliRes = await tryCliOrOpenCodeAttempt(attemptCtx);
    if (cliRes !== null) return cliRes;

    const agOwnsModel = targetAntigravity && agSnapshot.modelos.some((m) => m.id === targetModel);
    const isInternalAcpOnlyModel = /orchestrator|argon|neon|carbon|hydrogen|gpt-oss|g1-/i.test(targetModel);
    if (agOwnsModel) {
      const agResFirst = await tryAntigravityAttempt(attemptCtx);
      if (agResFirst !== null) return agResFirst;
      if (isInternalAcpOnlyModel) {
        return null;
      }
    }

    const apiRes = await tryApiKeyOrOllamaAttempt(attemptCtx);
    if (apiRes !== null) return apiRes;

    if (!agOwnsModel) {
      const agRes = await tryAntigravityAttempt(attemptCtx);
      if (agRes !== null) return agRes;
    }

    return null;
  };

  const turnStartMs = Date.parse(turnStartedIso) || Date.now();
  const finalizeTurnAnexos = (): AnexoChat[] => {
    const explicitPaths =
      deps.providerConnection
        .getStudioMcpBridge?.()
        ?.consumeExplicitAttachments(
          agente.agente_id,
          options?.threadId ?? `main:${agente.agente_id}`,
          turnStartMs
        ) ?? null;
    syncTurnGeneratedMediaAttachments(
      deps.db,
      agente.agente_id,
      turnStartedIso,
      anexosGerados,
      explicitPaths
    );
    return anexosGerados;
  };
  const buildTaskMediaResult = (list: AnexoChat[], copyText?: string): Record<string, unknown> => {
    const explicitCaption = extractExplicitCaptionFromMarkdown(copyText, {
      titulo: userPrompt.slice(0, 80),
      tema: userPrompt,
    });
    return {
      previews: list.map((a) => a.caminho_relativo || a.url),
      arte_url: list[0]!.url,
      imagem_caminho: list[0]!.caminho_relativo,
      arquivo_id: list[0]!.arquivo_id,
      caminho_relativo: list[0]!.caminho_relativo,
      ...(copyText ? { copy: copyText.slice(0, 2200) } : {}),
      ...(explicitCaption ? { legenda: explicitCaption.slice(0, 2200) } : {}),
    };
  };
  const finalizeQueuedTask = (
    status: "aguardando_aprovacao" | "concluido" | "falha" | "cancelado",
    opts?: { result?: Record<string, unknown> | null; error?: string | null },
  ): void => {
    try {
      let targetTaskId = tarefaCriadaId;
      const resultObj = opts?.result ?? null;
      const hasMediaInResult = Boolean(
        resultObj &&
          (typeof resultObj.arte_url === "string" ||
            (Array.isArray(resultObj.previews) && resultObj.previews.length > 0))
      );
      if (!targetTaskId && status === "aguardando_aprovacao" && hasMediaInResult) {
        const created = deps.queue.enqueueTask({
          agente_id: agente.agente_id,
          canal_origem: options?.channelOrigin ?? "web",
          tipo: "post_individual",
          titulo: userPrompt.slice(0, 80) || "Arte gerada no chat",
          prioridade: 3,
          initialStatus: "aguardando_aprovacao",
          payload: {
            tema: userPrompt,
            modelo: agente.modelo_padrao,
            managed_by_chat_runner: true,
          },
        });
        targetTaskId = created.tarefa_id;
        tarefaCriadaId = created.tarefa_id;
      }
      if (!targetTaskId) return;

      const current = deps.queue.getTask(targetTaskId);
      if (!current) return;
      const elapsedMs = Math.max(0, Date.now() - turnStartMs);
      if (current.status === "aguardando_aprovacao" && status === "concluido") {
        deps.wsHub.broadcast("task:completed", {
          tarefa_id: targetTaskId,
          tempo_total_ms: elapsedMs,
        });
        return;
      }
      const updatedTask = deps.queue.updateTaskStatus(
        targetTaskId,
        status,
        opts?.result,
        opts?.error ?? null,
      );
      if (status === "falha" || status === "cancelado") {
        deps.wsHub.broadcast("task:failed", {
          tarefa_id: targetTaskId,
          erro: opts?.error?.trim() || "Turno encerrado sem conclusão.",
          pode_retentar: status === "falha",
        });
      } else {
        if (status === "aguardando_aprovacao") {
          const previews = Array.isArray(resultObj?.previews)
            ? resultObj.previews.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            : typeof resultObj?.arte_url === "string"
              ? [resultObj.arte_url]
              : [];
          deps.wsHub.broadcast("task:awaiting_approval", {
            tarefa_id: targetTaskId,
            tipo: updatedTask.tipo,
            previews,
            copy: typeof resultObj?.copy === "string" ? resultObj.copy : "",
          });
        }
        deps.wsHub.broadcast("task:completed", {
          tarefa_id: targetTaskId,
          tempo_total_ms: elapsedMs,
        });
      }
    } catch {
      // ignora falha secundária ao encerrar tarefa na fila FIFO
    }
  };

  try {
    const preferredAcc =
      options?.overrideAccountId !== undefined
        ? options.overrideAccountId
        : typeof config.provider_account_id === "string"
          ? config.provider_account_id
          : null;

    const primaryReplyText = await invokeModelAttempt(initialModel, preferredAcc);
    if (primaryReplyText !== null) {
      const readyAnexos = finalizeTurnAnexos();
      const visualAnexos = readyAnexos.filter(isVisualChatAnexo);
      if (
        visualAnexos.length === 0 &&
        !tarefaCriadaId &&
        (/saidas\/copy\/|legenda/i.test(primaryReplyText) || agente.agente_id === "copywriter")
      ) {
        syncCaptionToActiveApprovalTask({
          db: deps.db,
          queue: deps.queue,
          wsHub: deps.wsHub,
          workspaceRoot: setup.workspaceRoot,
          targetAgentId: agente.agente_id,
          sourceAgentId: agente.agente_id,
          markdown: primaryReplyText,
          anexos: readyAnexos,
          fromCopywriter: agente.agente_id === "copywriter",
        });
      }
      finalizeQueuedTask(
        visualAnexos.length > 0 ? "aguardando_aprovacao" : "concluido",
        visualAnexos.length > 0
          ? { result: buildTaskMediaResult(visualAnexos, primaryReplyText) }
          : undefined,
      );
      return { markdown: primaryReplyText, steps, tarefaCriadaId, anexosGerados: readyAnexos };
    }

    // Cascade / Ask via BackupModelsResolver quando ocorrer erro retentável (rate limit, cota, 5xx)
    const backupResolver = deps.backupResolver ?? new BackupModelsResolver();
    const backupCfg = parseBackupModelsJson(agente.backup_models_json ?? null);
    const effectiveBackupCfg =
      backupCfg.order.length > 0 ? backupCfg : governance.backupModels;

    if (execState.lastErrorRetryable) {
      backupResolver.markModelCooldown(providerName, initialModel);

      if (effectiveBackupCfg.automatic && !options?.overrideModel) {
        const candidates = backupResolver.resolveCandidates({
          primaryModel: initialModel,
          backupConfig: effectiveBackupCfg,
          statuses: statusList,
        });

        for (const candidate of candidates) {
          const failoverStep: PassoChat = {
            id: `step-${randomUUID().slice(0, 8)}`,
            ferramenta: "backup_model_failover",
            titulo: `Alternou para modelo reserva: ${candidate.modelo} (${candidate.provedor})`,
            detalhes: `Failover automático após ${execState.lastExecutionError?.slice(0, 90) ?? "limite de uso"}`,
            status: "concluido",
            duracao_ms: 15,
          };
          steps.push(failoverStep);
          onProgress?.({
            fase: "etapa",
            mensagem_status: failoverStep.titulo,
            step: failoverStep,
          });

          const portableHandoff = buildPortableChatMessages(
            history,
            initialModel,
            candidate.modelo,
          );
          const backupText = await invokeModelAttempt(
            candidate.modelo,
            candidate.conta_id ?? null,
            portableHandoff.handoffNotice,
          );
          if (backupText !== null) {
            const readyAnexos = finalizeTurnAnexos();
            const visualAnexos = readyAnexos.filter(isVisualChatAnexo);
            if (
              visualAnexos.length === 0 &&
              !tarefaCriadaId &&
              (/saidas\/copy\/|legenda/i.test(backupText) || agente.agente_id === "copywriter")
            ) {
              syncCaptionToActiveApprovalTask({
                db: deps.db,
                queue: deps.queue,
                wsHub: deps.wsHub,
                workspaceRoot: setup.workspaceRoot,
                targetAgentId: agente.agente_id,
                sourceAgentId: agente.agente_id,
                markdown: backupText,
                anexos: readyAnexos,
                fromCopywriter: agente.agente_id === "copywriter",
              });
            }
            finalizeQueuedTask(
              visualAnexos.length > 0 ? "aguardando_aprovacao" : "concluido",
              visualAnexos.length > 0
                ? { result: buildTaskMediaResult(visualAnexos, backupText) }
                : undefined,
            );
            return { markdown: backupText, steps, tarefaCriadaId, anexosGerados: readyAnexos };
          }
          backupResolver.markModelCooldown(candidate.provedor, candidate.modelo);
        }
      }

      const canalIdForAsk =
        options?.threadId && !options.threadId.startsWith("main:")
          ? `thread:${options.threadId}`
          : `agente:${agente.agente_id}`;
      const usageLimitAsk = backupResolver.buildUsageLimitAsk({
        agenteId: agente.agente_id,
        canalId: canalIdForAsk,
        currentModel: initialModel,
        currentProvider: providerName,
        reason: execState.lastExecutionError ?? "Limite temporário ou cota atingida.",
        backupConfig: effectiveBackupCfg,
        statuses: statusList,
      });

      if (usageLimitAsk.opcoes.length > 0) {
        deps.db.connection
          .prepare(
            `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
             VALUES (?, ?, ?)
             ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;`,
          )
          .run(
            `usage_limit_ask:${usageLimitAsk.ask_id}`,
            JSON.stringify({
              ask: usageLimitAsk,
              agenteId: agente.agente_id,
              canalId: canalIdForAsk,
              threadId: options?.threadId ?? `main:${agente.agente_id}`,
              userPrompt,
              anexos,
            }),
            new Date().toISOString(),
          );

        const readyAnexos = finalizeTurnAnexos();
        finalizeQueuedTask(
          readyAnexos.length > 0 ? "aguardando_aprovacao" : "falha",
          readyAnexos.length > 0
            ? { result: buildTaskMediaResult(readyAnexos) }
            : { error: execState.lastExecutionError ?? "Cota ou limite temporário atingido." },
        );
        return {
          markdown: `O modelo **${initialModel}** atingiu seu limite ou retornou indisponibilidade temporária (\`${(execState.lastExecutionError ?? "quota_exceeded").slice(0, 120)}\`). Escolha abaixo um modelo reserva para continuar sem alterar seu modelo padrão:`,
          steps,
          tarefaCriadaId,
          anexosGerados: readyAnexos,
          usageLimitAsk,
        };
      }
    }

    if (metaValidationSummary) {
      const det = metaValidationSummary.detalhes;
      const metaReportMarkdown = [
        `### Diagnóstico Oficial da Integração Meta (Cofre AES-256-GCM + Graph API ${graphVersion})`,
        "",
        `| Componente | Status | Detalhe |`,
        `|---|---|---|`,
        `| Token Meta no Cofre SQLite | ${det.tokenConfigurado ? "✅ Configurado" : "❌ Ausente"} | Criptografado localmente (nunca exposto) |`,
        `| Instagram Business Account ID | ${det.accountIdConfigurado ? "✅ Configurado" : "❌ Ausente"} | ID validado no Cofre |`,
        `| Meta Graph API ${graphVersion} | ${det.graphApiOk ? `✅ HTTP ${det.httpStatus} OK` : `❌ Falha${det.httpStatus ? ` HTTP ${det.httpStatus}` : ""}`} | ${det.graphApiOk ? `Perfil @${det.username ?? "ativo"}` : det.erro ?? "Erro na consulta"} |`,
        "",
        `**Estágio atual:** ${metaValidationSummary.estagio} — ${metaValidationSummary.resumo}`,
      ].join("\n");
      const readyAnexos = finalizeTurnAnexos();
      finalizeQueuedTask(readyAnexos.length > 0 ? "aguardando_aprovacao" : "concluido");
      return { markdown: metaReportMarkdown, steps, tarefaCriadaId, anexosGerados: readyAnexos };
    }

    // 5. Resposta honesta: diferencia erro técnico em provedor conectado vs ausência real de conexão
    if (options?.channelOrigin === "whatsapp") {
      const readyAnexos = finalizeTurnAnexos();
      const safeErrShort = sanitizeMarkdownTableCell(
        execState.lastExecutionError ?? "sem resposta do servidor",
        140
      );
      const cleanErr = execState.hadConnectedRoute
        ? `Não consegui concluir a chamada em *${agente.modelo_padrao}* (${providerName}): ${safeErrShort}. Tente novamente em instantes ou revise a conta em Conexões.`
        : `O modelo *${agente.modelo_padrao}* (${providerName}) ainda não está conectado no CriativoOS. Conecte uma conta em Conexões e tente novamente.`;
      finalizeQueuedTask(
        readyAnexos.length > 0 ? "aguardando_aprovacao" : "falha",
        readyAnexos.length > 0
          ? { result: buildTaskMediaResult(readyAnexos) }
          : { error: execState.lastExecutionError ?? cleanErr },
      );
      return {
        markdown: `*${agente.nome}*: ${cleanErr}`,
        steps,
        tarefaCriadaId,
        anexosGerados: readyAnexos,
      };
    }

    const readyAnexos = finalizeTurnAnexos();
    const statusLabel = execState.hadConnectedRoute ? "Falha na chamada" : "Não conectado";
    const safeErrDetail = sanitizeMarkdownTableCell(
      execState.lastExecutionError ?? "sem resposta do servidor",
      280
    );
    const safeErrCell = sanitizeMarkdownTableCell(execState.lastExecutionError ?? "erro", 80);
    const detailLine = execState.hadConnectedRoute
      ? `Erro técnico ao executar **${agente.modelo_padrao}** (${providerName}): \`${safeErrDetail}\`. Tente novamente ou reautentique sua conta em **Conexões**.`
      : readyAnexos.length > 0
        ? `Mídia gerada e salva em \`${readyAnexos[0].caminho_relativo}\`.`
        : `Nenhum provedor conectado para o modelo **${agente.modelo_padrao}** (\`${providerName}\`). Abra **Conexões** e clique para conectar via navegador (Google, Claude ou ChatGPT), utilize modelos gratuitos do **OpenCode** ou salve uma API Key.`;

    const structuredFallback = [
      `**${agente.nome}** recebeu sua solicitação para **${onboarding.marca_nome}** (\`${onboarding.perfil_handle}\`):`,
      "",
      `> ${userPrompt.slice(0, 200)}`,
      "",
      "| Etapa do Plano | Ação | Status |",
      "|---|---|---|",
      `| 1. Diagnóstico | Contexto de \`${skillSlug}\` (${agente.modelo_padrao}) | Pronto |`,
      `| 2. Execução IA | ${readyAnexos.length > 0 ? `Mídia gerada em \`${readyAnexos[0].caminho_relativo}\`` : execState.hadConnectedRoute ? `Falha técnica: ${safeErrCell}` : "Aguardando conta conectada ou API Key"} | ${readyAnexos.length > 0 ? "Concluído" : statusLabel} |`,
      `| 3. Segurança Meta | Aprovação humana obrigatória antes da publicação | Ativo |`,
      "",
      detailLine,
    ].join("\n");

    finalizeQueuedTask(
      readyAnexos.length > 0 ? "aguardando_aprovacao" : "falha",
      readyAnexos.length > 0
        ? { result: buildTaskMediaResult(readyAnexos) }
        : { error: execState.lastExecutionError ?? "Turno encerrado sem conclusão." },
    );
    return { markdown: structuredFallback, steps, tarefaCriadaId, anexosGerados: readyAnexos };
  } catch (err) {
    const isAbort = (err instanceof Error && err.name === "AbortError") || Boolean(options?.signal?.aborted);
    finalizeQueuedTask(isAbort ? "cancelado" : "falha", {
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export { executeAgentConversationTurn } from "./agent-turn-executor.ts";
