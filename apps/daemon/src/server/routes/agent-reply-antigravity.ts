import { randomUUID, timingSafeEqual } from "node:crypto";
import type { PassoChat } from "@criativo/contracts";
import {
  buildConnectorsList,
  computeHostAnalytics,
  importExternalTelemetryIfAvailable,
  listInstalledSkills,
  loadSkillPromptBySlug,
  recordChatTurnUsage,
  recordSkillLoadUsage,
} from "../analytics-skills-service.ts";
import {
  BackupModelsResolver,
  isRetryableQuotaOrProviderError,
  MAX_BACKUP_MODELS,
  parseBackupModelsJson,
} from "../../engine/runner/backup-models-resolver.ts";
import { compactRecentHistory, runTextModelWorkflowToolLoop } from "./chat-routing-helpers.ts";
import { resolveUniversalTurnPolicy } from "../../providers/universal-turn-policy.ts";
import { captureStrayGeneratedImagesFromMarkdown } from "./agent-enrichment-helpers.ts";
import { buildFolderGovernanceContext } from "../tools/phase15-governance.ts";
import type { ModelAttemptContext } from "./agent-reply-types.ts";

export async function tryAntigravityAttempt(ctx: ModelAttemptContext): Promise<string | null> {
  const {
    deps,
    agente,
    userPrompt,
    history,
    onProgress,
    options,
    setup,
    visual,
    execState,
    targetModel,
    preferredAccId,
    targetAntigravity,
  } = ctx;
  const {
    config,
    promptBase,
    studioToolsPromptGuidance,
    turnAcpMcpServers,
    agService,
    hasAntigravityAccount,
    steps,
    turnId,
    sessionId,
  } = setup;
  const { anexosGerados, labeledVisualAssets, resolvedImageDiskPaths } = visual;

    // 4. Execução real via Conta Google/Antigravity conectada no navegador
    if (targetAntigravity && hasAntigravityAccount) {
      execState.hadConnectedRoute = true;
      const activeAgStepId = `step-${randomUUID().slice(0, 8)}`;
      onProgress?.({
        fase: "etapa",
        mensagem_status: `Executando ${targetModel} via Google Antigravity...`,
        step: {
          id: activeAgStepId,
          ferramenta: `antigravity:${targetModel}`,
          titulo: `Consultando ${targetModel} em tempo real...`,
          status: "executando",
        },
      });
      const t0 = Date.now();
      try {
        const turnPolicy = resolveUniversalTurnPolicy({
          turnMode: setup.turnMode,
          configuredEffort: typeof config.effort === "string" ? config.effort : undefined,
          channelOrigin: options?.channelOrigin,
          agentName: agente.nome,
          promptBase,
          studioToolsPromptGuidance,
          ...(options?.fastCaptionMode ? { maxOutputTokensOverride: 950 } : {}),
        });
        const historyMsgs = compactRecentHistory(history, turnPolicy.historyLimit, turnPolicy.historyMaxChars);
        historyMsgs.push({
          role: "user",
          text:
            anexosGerados.length > 0
              ? `${userPrompt}\n\n[Uma imagem acabou de ser gerada e salva em: ${anexosGerados.map((a) => a.caminho_relativo).join(", ")}. Descreva o resultado e proponha legenda/próximos passos.]`
              : userPrompt,
        });

        const skipExtraImagesOnFollowUp = anexosGerados.length > 0;
        const effectiveMcpServers = turnPolicy.includeMcpServers ? turnAcpMcpServers : [];
        const folderGov = buildFolderGovernanceContext(setup.governance, setup.workspaceRoot);
        const liveResult = await agService.executeCodeAssistGenerate({
          model: targetModel,
          effort: turnPolicy.effectiveEffort,
          turnMode: turnPolicy.mode,
          systemPrompt: turnPolicy.systemPrompt,
          messages: historyMsgs,
          imagePaths: skipExtraImagesOnFollowUp ? [] : resolvedImageDiskPaths,
          labeledImages: skipExtraImagesOnFollowUp ? [] : labeledVisualAssets,
          agentId: agente.agente_id,
          threadId: options?.threadId ?? `main:${agente.agente_id}`,
          preferredAccountId: preferredAccId,
          signal: options?.signal,
          mcpServers: effectiveMcpServers,
          folderGovernance: folderGov,
          onDelta: (delta) => {
            onProgress?.({
              fase: "chunk",
              mensagem_status: `Escrevendo resposta (${targetModel})...`,
              delta,
            });
          },
          onToolStep: (toolStep) => {
            const passo: PassoChat = {
              id: toolStep.id,
              ferramenta: toolStep.toolName,
              titulo: toolStep.title,
              status: toolStep.status,
              ...(toolStep.duracaoMs ? { duracao_ms: toolStep.duracaoMs } : {}),
            };
            const idx = steps.findIndex((s) => s.id === passo.id);
            if (idx >= 0) steps[idx] = passo;
            else steps.push(passo);
            onProgress?.({
              fase: "etapa",
              mensagem_status:
                toolStep.status === "executando"
                  ? `${toolStep.title}...`
                  : `Escrevendo resposta (${targetModel})...`,
              step: passo,
            });
          },
        });

        if (liveResult.text && liveResult.text.length > 0) {
          const liveFinalText = await runTextModelWorkflowToolLoop({
            initialText: liveResult.text,
            invokeFollowUp: async (followUpPrompt) => {
              const next = await agService.executeCodeAssistGenerate({
                model: targetModel,
                effort: turnPolicy.effectiveEffort,
                turnMode: turnPolicy.mode,
                systemPrompt: turnPolicy.systemPrompt,
                messages: [
                  ...historyMsgs,
                  { role: "assistant", text: liveResult.text },
                  { role: "user", text: followUpPrompt },
                ],
                imagePaths: [],
                labeledImages: [],
                agentId: agente.agente_id,
                threadId: options?.threadId ?? `main:${agente.agente_id}`,
                preferredAccountId: preferredAccId,
                signal: options?.signal,
                mcpServers: effectiveMcpServers,
                folderGovernance: folderGov,
              });
              return next.text;
            },
            deps,
            agenteId: agente.agente_id,
            turnId,
            threadId: options?.threadId,
            entregaOrigemId: options?.entregaOrigemId,
            pedidoTexto: userPrompt,
            isRoutine: options?.isRoutine,
            isHandoff: options?.isHandoff,
            hopDepth: options?.hopDepth,
            isResumingWait: Boolean(options?.wokenWaitsBlock),
            channelOrigin: options?.channelOrigin,
            whatsappContaId: options?.whatsappContaId ?? null,
            whatsappChatJid: options?.whatsappChatJid ?? null,
            signal: options?.signal,
            steps,
            anexosGerados,
            onProgress,
          });

          recordChatTurnUsage(deps.db, {
            agentId: agente.agente_id,
            sessionId,
            turnId,
            provider: "antigravity",
            model: liveResult.modelUsed,
            uncachedInput: liveResult.usage.uncachedInput,
            cachedInput: liveResult.usage.cachedInput,
            output: liveResult.usage.output,
          });

          steps.push({
            id: `step-${randomUUID().slice(0, 8)}`,
            ferramenta: `antigravity:${liveResult.modelUsed}`,
            titulo: `Executado via ${liveResult.modelUsed}${liveResult.accountEmail ? ` (${liveResult.accountEmail})` : ""} · ${liveResult.usage.uncachedInput + liveResult.usage.cachedInput + liveResult.usage.output} tokens`,
            ...(liveResult.fallbackReason ? { detalhes: liveResult.fallbackReason } : {}),
            status: "concluido",
            duracao_ms: Date.now() - t0,
          });
          const captured = captureStrayGeneratedImagesFromMarkdown({
            db: deps.db,
            workspaceRoot: setup.workspaceRoot,
            agenteId: agente.agente_id,
            tarefaId: visual.tarefaCriadaId,
            markdown: liveFinalText,
            anexosGerados,
          });
          return captured.markdown;
        }
      } catch (liveErr) {
        if ((liveErr instanceof Error && liveErr.name === "AbortError") || options?.signal?.aborted) {
          throw liveErr;
        }
        const classified = isRetryableQuotaOrProviderError(liveErr);
        execState.lastExecutionError = classified.message;
        execState.lastErrorRetryable = classified.retryable;
        steps.push({
          id: `step-${randomUUID().slice(0, 8)}`,
          ferramenta: "antigravity:erro",
          titulo: `Falha ao consultar conta Google conectada: ${classified.message.slice(0, 120)}`,
          status: "erro",
          duracao_ms: Date.now() - t0,
        });
        return null;
      }
    }


  return null;
}
