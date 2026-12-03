import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import {
  AntigravityAcpService,
  formatLabeledImageInstruction,
  type AcpDiscoveredModel,
  type LabeledImageInput,
} from "../antigravity-acp-service.ts";
import { CODE_ASSIST_URL, DAILY_CODE_ASSIST_URL, GENERATE_TIMEOUT_MS, type AntigravityGenerateRuntimeContext, type CodeAssistGenerateInput, type CodeAssistGenerateOutput, type DiscoveredTokenEntry } from "./live-types.ts";
import { getAntigravityUserAgent, inferImageMimeFromPath } from "./quota-helpers.ts";
import { callCodeAssistEndpoint, safeReadJson } from "./model-filter-helpers.ts";
import { accountTurnCoordinator, selectPoolAccount } from "../provider-account-pool.ts";
import { ensureIsolatedLightCwd } from "../universal-turn-policy.ts";

const VERIFICATION_COOLDOWN_MS = 15 * 60_000;
const accountVerificationCooldowns = new Map<string, number>();

export function clearAntigravityAccountCooldowns(): void {
  accountVerificationCooldowns.clear();
}

export function isAntigravityVerificationRequiredText(text: string): boolean {
  const trimmed = (text || "").trim();
  if (trimmed.length === 0 || trimmed.length > 280) return false;
  return /(?:^⚠\s*verification required\b|validation_required|verify your account|account verification required)/i.test(
    trimmed
  );
}

export function isAntigravityAccountFailoverError(err: unknown): boolean {
  if (err instanceof Error && err.name === "AbortError") return false;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\b(?:401|403|429)\b|verification required|validation_required|verify your account|permission_denied|unauthenticated|resource_exhausted|quota|rate[ _-]?limit|token oauth|projeto code assist indispon[ií]vel|expirou/i.test(
    msg
  );
}

function isAccountInVerificationCooldown(accountId: string): boolean {
  const until = accountVerificationCooldowns.get(accountId);
  if (!until) return false;
  if (until <= Date.now()) {
    accountVerificationCooldowns.delete(accountId);
    return false;
  }
  return true;
}

function markAccountVerificationCooldown(accountId: string): void {
  accountVerificationCooldowns.set(accountId, Date.now() + VERIFICATION_COOLDOWN_MS);
}

export async function executeAntigravityCodeAssistGenerate(
  ctx: AntigravityGenerateRuntimeContext,
  input: CodeAssistGenerateInput
): Promise<CodeAssistGenerateOutput> {
    const snapshot = await ctx.getLiveSnapshot(false);
    const { entries } = ctx.discoverStudioTokenEntries();

    if (entries.length === 0) {
      throw new Error("Nenhuma conta Google conectada no Studio.");
    }

    const drainingIds = accountTurnCoordinator.getDrainingAccountIds("gemini");
    const pickedPoolAccount = selectPoolAccount(
      snapshot.contas,
      snapshot.pool,
      input.preferredAccountId,
      {
        activeTurnsByAccount: accountTurnCoordinator.getActiveTurnsMap("gemini"),
        drainingAccountIds: drainingIds,
      },
    );
    const poolExcluded = new Set(snapshot.pool?.contas_excluidas ?? []);
    const candidateAccountIds = [
      pickedPoolAccount?.id,
      input.preferredAccountId,
      snapshot.pool?.conta_em_uso,
      ...snapshot.contas.filter((c) => !poolExcluded.has(c.id) && !drainingIds.has(c.id)).map((c) => c.id),
      ...snapshot.contas.filter((c) => !drainingIds.has(c.id)).map((c) => c.id),
      ...snapshot.contas.map((c) => c.id),
      ...entries.map((e) => e.id),
    ].filter((v): v is string => Boolean(v));

    const uniqueAccountIds = [...new Set(candidateAccountIds)];
    const orderedEntries = uniqueAccountIds
      .map((id) => entries.find((e) => e.id === id))
      .filter((e): e is DiscoveredTokenEntry => Boolean(e));
    const healthyEntries = orderedEntries.filter((e) => !isAccountInVerificationCooldown(e.id));
    const cooledDownEntries = orderedEntries.filter((e) => isAccountInVerificationCooldown(e.id));
    const candidateEntries = [...healthyEntries, ...cooledDownEntries];

    const cliAvailable = Boolean(ctx.acpService.getCliExecutable());
    const isInternalAcpModel = /orchestrator|argon|neon|carbon|hydrogen|claude|gpt-oss|g1-/i.test(input.model);
    const hasInputImages = Boolean((input.imagePaths?.length ?? 0) > 0 || (input.labeledImages?.length ?? 0) > 0);
    let lastAccountError: unknown = null;

    for (let entryIdx = 0; entryIdx < candidateEntries.length; entryIdx += 1) {
      const chosenEntry = candidateEntries[entryIdx]!;
      const releaseTurn = accountTurnCoordinator.beginTurn("gemini", chosenEntry.id);
      try {

    const tryDirectRestExecution = async (acpErrMsg: string): Promise<CodeAssistGenerateOutput> => {
      let accessToken = chosenEntry.accessToken;
      if ((!chosenEntry.tokenValid || !accessToken) && cliAvailable && chosenEntry.hasRefreshToken) {
        const refreshed = await ctx.acpService.refreshAccountToken(chosenEntry.id, chosenEntry.geminiDir);
        accessToken = refreshed?.accessToken ?? null;
      }
      if (!accessToken) {
        throw new Error("Token OAuth da conta Google expirou e precisa ser reautenticado em Conexões.");
      }

      const codeAssistInfo = await callCodeAssistEndpoint<{ cloudaicompanionProject?: string }>(
        ctx.fetchImpl,
        CODE_ASSIST_URL,
        "loadCodeAssist",
        accessToken,
        {}
      );
      const project = codeAssistInfo.cloudaicompanionProject;
      if (!project) {
        throw new Error("Projeto Code Assist indisponível para a conta Google conectada.");
      }

      const contents = input.messages.map((msg, idx) => {
        const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
          { text: msg.text },
        ];
        const restImages: Array<{ item: LabeledImageInput; labeled: boolean }> =
          input.labeledImages && input.labeledImages.length > 0
            ? input.labeledImages.map((item) => ({ item, labeled: true }))
            : (input.imagePaths ?? []).map((p) => ({
                item: { path: p, role: "anexo_usuario", label: p },
                labeled: false,
              }));
        if (idx === input.messages.length - 1 && restImages.length > 0) {
          for (const { item, labeled } of restImages) {
            try {
              if (!/\.(png|jpe?g|webp|gif)$/i.test(item.path)) continue;
              if (existsSync(item.path)) {
                if (labeled) {
                  parts.push({ text: formatLabeledImageInstruction(item) });
                }
                parts.push({
                  inlineData: {
                    mimeType: inferImageMimeFromPath(item.path),
                    data: readFileSync(item.path).toString("base64"),
                  },
                });
              }
            } catch {
              // ignora arquivo ilegível
            }
          }
        }
        return {
          role: msg.role === "assistant" ? "model" : "user",
          parts,
        };
      });

      const normalizeRestCandidates = (requested: string, defModel: string | null): string[] => {
        const list = isInternalAcpModel
          ? ["gemini-3.8-flash", "gemini-3.5-flash-lite", defModel || "gemini-3.8-flash-high"]
          : [requested, defModel || "gemini-3.8-flash-high", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
        return [...new Set(list.filter(Boolean))];
      };

      const candidateModels = input.generateImage
        ? [
            ...(snapshot.imageGenerationModelIds.length > 0
              ? snapshot.imageGenerationModelIds
              : ["gemini-3.1-flash-image"]),
          ]
        : normalizeRestCandidates(input.model, snapshot.defaultModelId);

      let restErr: unknown = null;
      for (const modelToTry of candidateModels) {
        try {
          const requestBody: Record<string, unknown> = {
            model: modelToTry,
            project,
            request: {
              ...(input.systemPrompt
                ? { systemInstruction: { parts: [{ text: input.systemPrompt }] } }
                : {}),
              contents,
              ...(input.generateImage
                ? { generationConfig: { responseModalities: ["TEXT", "IMAGE"] } }
                : {}),
            },
          };

          const result = await callCodeAssistEndpoint<{
            response?: {
              candidates?: Array<{
                content?: {
                  parts?: Array<{
                    text?: string;
                    thought?: boolean;
                    inlineData?: { mimeType?: string; data?: string };
                  }>;
                };
              }>;
              usageMetadata?: {
                promptTokenCount?: number;
                cachedContentTokenCount?: number;
                candidatesTokenCount?: number;
                thoughtsTokenCount?: number;
                totalTokenCount?: number;
              };
            };
          }>(ctx.fetchImpl, DAILY_CODE_ASSIST_URL, "generateContent", accessToken, requestBody, GENERATE_TIMEOUT_MS);

          const parts = result.response?.candidates?.[0]?.content?.parts ?? [];
          const textParts = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text!);
          const images = parts
            .filter((p) => p.inlineData?.data && p.inlineData?.mimeType)
            .map((p) => ({
              mimeType: p.inlineData!.mimeType!,
              dataBase64: p.inlineData!.data!,
            }));

          const um = result.response?.usageMetadata;
          const promptTokens = Number(um?.promptTokenCount ?? 0);
          const cachedInput = Number(um?.cachedContentTokenCount ?? 0);
          const uncachedInput = Math.max(0, promptTokens - cachedInput);
          const output = Number(um?.candidatesTokenCount ?? 0) + Number(um?.thoughtsTokenCount ?? 0);

          const fallbackReason = !input.generateImage
            ? acpErrMsg
              ? `Fallback REST após falha ACP: ${acpErrMsg.slice(0, 160)}`
              : modelToTry !== input.model
                ? `Modelo solicitado (${input.model}) redirecionado para ${modelToTry} via Code Assist REST.`
                : undefined
            : undefined;

          return {
            text: textParts.join("\n").trim(),
            images,
            modelUsed: modelToTry,
            accountId: chosenEntry.id,
            accountEmail: chosenEntry.email,
            ...(fallbackReason ? { fallbackReason } : {}),
            usage: {
              uncachedInput,
              cachedInput,
              output,
            },
          };
        } catch (err) {
          restErr = err;
        }
      }
      throw restErr instanceof Error ? restErr : new Error("Falha ao executar Code Assist.");
    };

    // 0. Em modo light puro texto de modelos REST-compatíveis, prioriza Code Assist REST (~150-300 tokens)
    const preferDirectRestForLight =
      input.turnMode === "light" &&
      !input.generateImage &&
      !isInternalAcpModel &&
      !hasInputImages &&
      Boolean(chosenEntry.tokenValid && chosenEntry.accessToken);
    if (preferDirectRestForLight) {
      try {
        const directRes = await tryDirectRestExecution("");
        if (directRes.text.length > 0) {
          return directRes;
        }
      } catch {
        if (!cliAvailable) {
          throw new Error("Falha ao executar Code Assist REST em turno leve.");
        }
      }
    }

    // 1. Chamadas de TEXTO/CHAT preferem o protocolo ACP aquecido (renova token sozinho e injeta MCPs autorizados ao agente)
    //    com retry automático e fallback transparente para Code Assist REST se a sessão ACP oscilar.
    let acpLastError: unknown = null;
    if (!input.generateImage && cliAvailable && (chosenEntry.hasRefreshToken || !chosenEntry.tokenValid)) {
      const promptParts: string[] = [];
      if (input.systemPrompt) {
        promptParts.push(input.systemPrompt);
      }
      if (input.messages.length > 1) {
        promptParts.push(
          `[Contexto recente da conversa]\n${input.messages
            .slice(0, -1)
            .map((m) => `${m.role === "user" ? "Usuário" : "Assistente"}: ${m.text}`)
            .join("\n")}`
        );
      }
      promptParts.push(input.messages[input.messages.length - 1]?.text ?? "");

      const sandboxCwd =
        input.turnMode === "light"
          ? ensureIsolatedLightCwd(resolve(ctx.workspaceCwd, "dados"))
          : resolve(ctx.workspaceCwd, "dados", "agent-sandbox");
      mkdirSync(sandboxCwd, { recursive: true });
      const combinedPrompt = promptParts.join("\n\n");
      const effectiveMcpServers = input.turnMode === "light" ? [] : input.mcpServers;
      const effectiveEffort =
        input.effort || (input.turnMode === "light" ? "baixo" : undefined);

      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (input.signal?.aborted) {
          const abortErr = new Error("Turno interrompido.");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        try {
          const acpPromptBase = {
            geminiDir: chosenEntry.geminiDir,
            cwd: sandboxCwd,
            promptText: combinedPrompt,
            incrementalPromptText: input.messages[input.messages.length - 1]?.text ?? combinedPrompt,
            systemPrompt: input.systemPrompt,
            modelId: input.model,
            effort: effectiveEffort,
            turnMode: input.turnMode,
            imagePaths: input.imagePaths,
            labeledImages: input.labeledImages,
            signal: input.signal,
            agentId: input.agentId,
            threadId: input.threadId,
            mcpServers: effectiveMcpServers,
            folderGovernance: input.folderGovernance,
            onDelta:
              attempt === 0 && input.onDelta
                ? (delta: string) => {
                    if (isAntigravityVerificationRequiredText(delta)) return;
                    input.onDelta?.(delta);
                  }
                : undefined,
            onToolStep: attempt === 0 ? input.onToolStep : undefined,
          };
          const acpOut = await ctx.acpService.executePrompt(chosenEntry.id, acpPromptBase);

          let finalAcpOut = acpOut;
          if (
            (!finalAcpOut.text || finalAcpOut.text.trim().length === 0) &&
            !input.signal?.aborted &&
            (acpOut.toolCallsCount ?? 0) > 0
          ) {
            const followUp = await ctx.acpService.executePrompt(chosenEntry.id, {
              ...acpPromptBase,
              incrementalPromptText:
                "Você concluiu as chamadas de ferramenta acima, mas não enviou o texto final. Sem repetir ferramentas já executadas, entregue agora a resposta final clara e objetiva ao usuário com o resultado produzido.",
              onToolStep: undefined,
            });
            if (followUp.text && followUp.text.trim().length > 0) {
              finalAcpOut = {
                text: followUp.text,
                modelUsed: followUp.modelUsed || acpOut.modelUsed,
                usage: {
                  uncachedInput: acpOut.usage.uncachedInput + followUp.usage.uncachedInput,
                  cachedInput: acpOut.usage.cachedInput + followUp.usage.cachedInput,
                  output: acpOut.usage.output + followUp.usage.output,
                },
              };
            }
          }

          if (finalAcpOut.text && finalAcpOut.text.trim().length > 0) {
            if (isAntigravityVerificationRequiredText(finalAcpOut.text)) {
              ctx.acpService.disposeAccount(chosenEntry.id);
              acpLastError = new Error(
                "Conta Google exige verificação de segurança (Verification Required / HTTP 403)."
              );
              break;
            }
            ctx.clearSnapshotCache();
            return {
              text: finalAcpOut.text,
              images: [],
              modelUsed: finalAcpOut.modelUsed,
              accountId: chosenEntry.id,
              accountEmail: chosenEntry.email,
              usage: finalAcpOut.usage,
            };
          }
          acpLastError = new Error("Sessão ACP retornou resposta vazia.");
        } catch (err) {
          if ((err instanceof Error && err.name === "AbortError") || input.signal?.aborted) {
            throw err;
          }
          acpLastError = err;
          const errMsg = err instanceof Error ? err.message : String(err);
          // Não repete em caso de timeout/aborto/encerramento para evitar espera duplicada
          if (/timeout|timed out|tempo limite|abort|cancel|encerrad/i.test(errMsg)) {
            break;
          }
        }
        if (typeof ctx.acpService.disposeWorker === "function") {
          ctx.acpService.disposeWorker(chosenEntry.id, input.agentId);
        } else {
          ctx.acpService.disposeAccount(chosenEntry.id);
        }
      }
    }

    const acpErrorMessage =
      acpLastError instanceof Error
        ? acpLastError.message
        : acpLastError
          ? String(acpLastError)
          : "";
    if (!input.generateImage && cliAvailable && isInternalAcpModel) {
      throw new Error(
        acpErrorMessage
          ? `Falha no runtime Antigravity ACP para o modelo ${input.model}: ${acpErrorMessage}`
          : `O modelo ${input.model} requer sessão Antigravity ACP ativa e não pôde ser executado sem rebaixamento.`
      );
    }

    return await tryDirectRestExecution(acpErrorMessage);
      } catch (accountErr) {
        if ((accountErr instanceof Error && accountErr.name === "AbortError") || input.signal?.aborted) {
          throw accountErr;
        }
        lastAccountError = accountErr;
        const errMsg = accountErr instanceof Error ? accountErr.message : String(accountErr);
        if (/\b403\b|verification required|validation_required|verify your account/i.test(errMsg)) {
          markAccountVerificationCooldown(chosenEntry.id);
          ctx.acpService.disposeAccount(chosenEntry.id);
        }
        if (isAntigravityAccountFailoverError(accountErr) && entryIdx < candidateEntries.length - 1) {
          input.onToolStep?.({
            id: `antigravity-failover-${entryIdx}`,
            toolName: "antigravity:failover",
            title: "Alternando conta Google no pool após erro na conta anterior...",
            status: "concluido",
          });
          continue;
        }
        break;
      } finally {
        releaseTurn?.();
      }
    }

    const finalMsg =
      lastAccountError instanceof Error ? lastAccountError.message : String(lastAccountError ?? "");
    if (/\b403\b|verification required|validation_required|verify your account/i.test(finalMsg)) {
      throw new Error(
        "A conta Google conectada exige verificação de segurança (Verification Required / HTTP 403). Conclua a verificação da conta no navegador ou conecte/selecione outra conta em Conexões."
      );
    }
    throw lastAccountError instanceof Error
      ? lastAccountError
      : new Error("Falha ao executar Code Assist nas contas Google do pool.");
}
