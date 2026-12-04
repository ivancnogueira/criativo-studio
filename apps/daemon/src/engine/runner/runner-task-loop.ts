import type { ConversationMessage, TarefaRegistro } from "@criativo/contracts";
import type { RoutineToolExecutionContext } from "../../routines/routine-agent-tools.ts";
import { createRoutineLiveProgressFromTask } from "../../routines/routine-live-progress.ts";
import { collectRunnerGeneratedMedia } from "../../routines/routine-artifacts-helper.ts";
import { LAZY_META_TOOL_NAMES } from "../tools/lazy-tool-router.ts";
import {
  estimateTurnContextTokens,
  resolveModelContextBudget,
} from "../../server/turn-context-planner.ts";
import type {
  AgentRunResult,
  AgentRunRuntimeContext,
  AgentRunnerDeps,
} from "./runner-types.ts";
import { executeAgentToolCall } from "./runner-tool-executor.ts";
import {
  assembleRunnerTurnContext,
  executeRunnerAttemptWithBackupCascade,
} from "./runner-model-attempt.ts";

export async function executeAgentRunTask(
  deps: AgentRunnerDeps,
    tarefa: TarefaRegistro,
    runtimeContext?: AgentRunRuntimeContext,
  ): Promise<AgentRunResult> {
    const startedAt = Date.now();
    const agenteId = deps.resolveTargetAgentId(tarefa);
    deps.setAgentStatus(agenteId, "trabalhando");

    const payloadRec = (tarefa.payload ?? {}) as Record<string, unknown>;
    const effectiveThreadId =
      runtimeContext?.threadId ??
      tarefa.thread_id ??
      (typeof payloadRec.thread_id === "string" ? payloadRec.thread_id : null);
    const wokenWaitsBlock =
      runtimeContext?.wokenWaitsBlock ??
      (typeof payloadRec.woken_waits_block === "string" ? payloadRec.woken_waits_block : null);
    const assertNotAborted = (): void => {
      if (runtimeContext?.signal?.aborted) {
        const abortErr = new Error("Turno interrompido via AbortSignal.");
        abortErr.name = "AbortError";
        throw abortErr;
      }
    };
    const rotinaExecucaoId =
      typeof payloadRec.rotina_execucao_id === "string"
        ? payloadRec.rotina_execucao_id
        : null;
    const flowStepId =
      typeof payloadRec.routine_flow_step_id === "string"
        ? payloadRec.routine_flow_step_id
        : null;
    const turnOrigin: RoutineToolExecutionContext["turnOrigin"] =
      tarefa.canal_origem === "webhook"
        ? "webhook"
        : flowStepId
          ? "flow"
          : tarefa.canal_origem === "rotina_cron" || Boolean(rotinaExecucaoId)
            ? "routine"
            : "human";

    const routineCtx: RoutineToolExecutionContext = {
      agenteId,
      turnOrigin,
      execucaoId: rotinaExecucaoId,
      flags: {
        noUpdateCalled: false,
        failureReason: null,
      },
    };

    if (rotinaExecucaoId && !flowStepId && deps.routineToolsDeps) {
      deps.routineToolsDeps.executionService.markExecutionRunning(rotinaExecucaoId);
    }
    const routineLive = !flowStepId
      ? createRoutineLiveProgressFromTask(deps.wsHub, tarefa, agenteId, payloadRec)
      : null;
    routineLive?.emitStarted();
    if (rotinaExecucaoId) {
      deps.providerConnection
        ?.getStudioMcpBridge()
        ?.registerRoutineExecutionFlags(rotinaExecucaoId, routineCtx.flags);
    }

    const generatedArtifacts: string[] = [];
    let stepIndex = 0;

    try {
      const turnCtx = await assembleRunnerTurnContext({
        deps,
        tarefa,
        agenteId,
        effectiveThreadId,
        wokenWaitsBlock,
        payloadRec,
        rotinaExecucaoId,
      });
      const {
        governance,
        folderGov,
        systemPrompt,
        exposedTools,
        lazyToolRouter,
        agentRowCfg,
        routineHistoryBlock,
      } = turnCtx;
      const model = deps.getAgentModel(agenteId);
      let activeModel = model;

      let messages: ConversationMessage[] = [
        {
          role: "user",
          content: `Tarefa #${tarefa.tarefa_id} (${tarefa.tipo} via ${tarefa.canal_origem}): ${tarefa.titulo}\nPayload:\n${JSON.stringify(tarefa.payload, null, 2)}${routineHistoryBlock}`,
        },
      ];

      if (deps.phase13Services?.contextReset && agentRowCfg.auto_compact_enabled !== false) {
        const estTokens = estimateTurnContextTokens({
          systemPrompt,
          historyTexts: messages.map((m) => m.content),
          toolsCount: exposedTools.length,
        });
        deps.phase13Services.contextReset.autoCompactIfNeeded({
          agenteId,
          threadId: effectiveThreadId,
          estimatedTokens: estTokens,
          maxContextTokens: resolveModelContextBudget(activeModel),
          thresholdRatio: 0.8,
        });
      }

      let finalText = "";
      let turnsExecuted = 0;

      for (let turn = 0; turn < deps.maxTurns; turn++) {
        assertNotAborted();
        turnsExecuted += 1;

        const cascadeOut = await executeRunnerAttemptWithBackupCascade({
          deps,
          tarefa,
          agenteId,
          initialModel: model,
          activeModel,
          messages,
          systemPrompt,
          exposedTools,
          folderGov,
          governance,
          effectiveThreadId,
          rotinaExecucaoId,
          routineLive,
          generatedArtifacts,
          nextStepIndex: () => {
            stepIndex += 1;
            return stepIndex;
          },
        });
        activeModel = cascadeOut.activeModel;
        messages = cascadeOut.messages;
        const attemptOut = cascadeOut.outcome;
        assertNotAborted();

        if (attemptOut.mode === "cli") {
          finalText = attemptOut.text;
          break;
        }

        const turnResult = attemptOut.result;
        finalText = turnResult.text;

        if (turnResult.toolCalls.length === 0) {
          break;
        }

        messages.push({
          role: "assistant",
          content: turnResult.text,
          toolCalls: turnResult.toolCalls,
        });

        for (const call of turnResult.toolCalls) {
          stepIndex += 1;
          deps.wsHub?.broadcast("agent:step", {
            tarefa_id: tarefa.tarefa_id,
            agente_id: agenteId,
            ferramenta: call.name,
            input: call.arguments,
            step_index: stepIndex,
          });
          routineLive?.emitStep({ id: `rt-step-${stepIndex}`, ferramenta: call.name, titulo: `Executando ${call.name}...`, status: "executando" });

          deps.handoffBus.postChannelMessage({
            tarefa_id: tarefa.tarefa_id,
            de_agente_id: agenteId,
            para_agente_id: null,
            tipo_mensagem: "ferramenta_log",
            conteudo: `Executou ferramenta ${call.name}`,
            artefatos: generatedArtifacts,
          });

          const dispatchRunnerTool = async (
            targetName: string,
            targetArgs: Record<string, unknown>
          ) =>
            await executeAgentToolCall(
              deps,
              { id: call.id, name: targetName, arguments: targetArgs },
              {
                tarefa,
                agenteId,
                generatedArtifacts,
                routineCtx,
                runtimeContext,
                wokenWaitsBlock,
              }
            );

          const output = LAZY_META_TOOL_NAMES.has(call.name)
            ? await lazyToolRouter.executeMetaTool(call.name, call.arguments, dispatchRunnerTool)
            : await dispatchRunnerTool(call.name, call.arguments);

          messages.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify(output),
          });
        }
      }

      const mediaSync = collectRunnerGeneratedMedia({
        db: deps.db,
        providerConnection: deps.providerConnection,
        agenteId,
        threadId: effectiveThreadId,
        startedAtMs: startedAt,
        existingArtifacts: generatedArtifacts,
      });
      generatedArtifacts.splice(0, generatedArtifacts.length, ...mediaSync.artifacts);

      const awaitingApproval =
        generatedArtifacts.length > 0 ||
        ["carrossel", "post_individual", "stories", "reels", "anuncio"].includes(tarefa.tipo);

      if (awaitingApproval) {
        deps.queue.updateTaskStatus(tarefa.tarefa_id, "aguardando_aprovacao", {
          agente_id: agenteId,
          previews: generatedArtifacts,
          artefatos: generatedArtifacts,
          ...(mediaSync.firstUrl ? { arte_url: mediaSync.firstUrl } : {}),
          ...(mediaSync.firstRelPath
            ? { imagem_caminho: mediaSync.firstRelPath, caminho_relativo: mediaSync.firstRelPath }
            : {}),
          ...(mediaSync.firstArquivoId ? { arquivo_id: mediaSync.firstArquivoId } : {}),
          copy: finalText,
          duracao_ms: Date.now() - startedAt,
        });
        deps.wsHub?.broadcast("task:awaiting_approval", {
          tarefa_id: tarefa.tarefa_id,
          tipo: tarefa.tipo,
          previews: generatedArtifacts,
          copy: finalText,
        });
      } else {
        deps.queue.updateTaskStatus(tarefa.tarefa_id, "concluido", {
          agente_id: agenteId,
          texto: finalText,
          artefatos: generatedArtifacts,
          duracao_ms: Date.now() - startedAt,
        });
        deps.wsHub?.broadcast("task:completed", {
          tarefa_id: tarefa.tarefa_id,
          tempo_total_ms: Date.now() - startedAt,
        });
      }

      const trimmedLower = finalText.trim().toLowerCase();
      const silentMarker =
        trimmedLower === "[[no-update]]" || trimmedLower === "[silent]";
      const noUpdateEffective = routineCtx.flags.noUpdateCalled || silentMarker;
      const silenciada = noUpdateEffective && generatedArtifacts.length === 0;
      const failureReason = routineCtx.flags.failureReason;

      if (rotinaExecucaoId && !flowStepId && deps.routineToolsDeps) {
        await deps.routineToolsDeps.executionService.completeRoutineTaskExecution({
          execucaoId: rotinaExecucaoId,
          finalText,
          artifacts: generatedArtifacts,
          noUpdateCalled: noUpdateEffective,
          failureReason,
        });
      }
      routineLive?.emitFinished();

      if (flowStepId && deps.routineToolsDeps?.flowsEngine) {
        await deps.routineToolsDeps.flowsEngine.onFlowStepTaskSettled({
          stepId: flowStepId,
          status: failureReason ? "failed" : "succeeded",
          output: failureReason || silenciada ? null : finalText,
          erro: failureReason,
        });
      }

      deps.memoryManager.commitTurnMutations(tarefa.tarefa_id, "completed");
      deps.memoryManager.addMemory(
        agenteId,
        `Tarefa '${tarefa.titulo}' (${tarefa.tipo}) concluída com ${generatedArtifacts.length} artefatos.`,
        "automatica"
      );
      deps.phase14Services.memoryReview?.recordCompletedTurn({
        agenteId,
        threadId: effectiveThreadId,
        lastMessageId: tarefa.tarefa_id,
      });

      if (
        (!effectiveThreadId || effectiveThreadId.startsWith("main:")) &&
        deps.phase13Services?.contextReset?.hasPendingReset(agenteId)
      ) {
        deps.phase13Services.contextReset.flushPendingResetIfIdle(
          agenteId,
          runtimeContext?.entregaOrigemId,
        );
      }

      return {
        tarefaId: tarefa.tarefa_id,
        agenteId,
        turnsExecuted,
        finalText,
        generatedArtifacts,
        awaitingApproval,
        silenciada,
        failureReason,
      };
    } catch (err) {
      deps.memoryManager.commitTurnMutations(tarefa.tarefa_id, "failed");
      const errMsg = err instanceof Error ? err.message : String(err);
      routineLive?.emitError(errMsg);
      if (rotinaExecucaoId && !flowStepId && deps.routineToolsDeps) {
        await deps.routineToolsDeps.executionService
          .completeRoutineTaskExecution({
            execucaoId: rotinaExecucaoId,
            finalText: "",
            artifacts: [],
            noUpdateCalled: false,
            failureReason: null,
            erro: errMsg,
          })
          .catch(() => {});
      }
      if (flowStepId && deps.routineToolsDeps?.flowsEngine) {
        await deps.routineToolsDeps.flowsEngine
          .onFlowStepTaskSettled({
            stepId: flowStepId,
            status: "failed",
            output: null,
            erro: errMsg,
          })
          .catch(() => {});
      }
      throw err;
    } finally {
      if (rotinaExecucaoId) {
        deps.providerConnection
          ?.getStudioMcpBridge()
          ?.clearRoutineExecutionFlags(rotinaExecucaoId);
      }
      deps.setAgentStatus(agenteId, "ocioso");
    }
  }
