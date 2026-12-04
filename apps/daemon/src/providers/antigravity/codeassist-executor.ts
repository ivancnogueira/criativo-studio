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
import { accountTurnCoordinator, getAccountMinRemainingPct, selectPoolAccount } from "../provider-account-pool.ts";
import { ensureIsolatedLightCwd } from "../universal-turn-policy.ts";

const VERIFICATION_COOLDOWN_MS = 15 * 60_000;
const QUOTA_COOLDOWN_MS = 10 * 60_000;
const LONG_QUOTA_COOLDOWN_MS = 30 * 60_000;
const accountVerificationCooldowns = new Map<string, number>();
const accountTextQuotaCooldowns = new Map<string, number>();
const accountImageQuotaCooldowns = new Map<string, number>();

export function clearAntigravityAccountCooldowns(): void {
  accountVerificationCooldowns.clear();
  accountTextQuotaCooldowns.clear();
  accountImageQuotaCooldowns.clear();
}

export function isAntigravityVerificationRequiredText(text: string): boolean {
  const trimmed = (text || "").trim();
  if (trimmed.length === 0 || trimmed.length > 600) return false;
  return /(?:^⚠\s*verification required\b|validation_required|verify your account|account verification required)/i.test(
    trimmed
  );
}

export function isAntigravityQuotaOrLimitText(text: string): boolean {
  const trimmed = (text || "").trim();
  if (trimmed.length === 0 || trimmed.length > 450) return false;
  return /(?:^⚠\s*(?:individual quota reached|quota|limit)|individual quota reached|quota reached|usage[ _-]?limit|limit reached|prepayment credits are depleted|credits are depleted|insufficient credits|out of credits|please upgrade your subscription|resets in \d+[dhms]|resource_exhausted|rate[ _-]?limit)/i.test(
    trimmed
  );
}

export function isAntigravityAccountFailoverError(err: unknown): boolean {
  if (err instanceof Error && err.name === "AbortError") return false;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const hasExplicitFailoverSignal =
    /\b(?:401|403|429|500|502|503|504)\b|verification required|validation_required|verify your account|permission_denied|unauthenticated|resource_exhausted|individual quota reached|quota reached|quota|rate[ _-]?limit|prepayment credits are depleted|credits are depleted|insufficient credits|out of credits|usage[ _-]?limit|limit reached|please upgrade your subscription|resets in \d+[dhms]|overloaded|capacity|try again later|unavailable|internal|model_exhausted|exhausted|n[aã]o retornou imagem|no image|sess[aã]o acp retornou resposta vazia|session.*empty|token oauth|projeto code assist indispon[ií]vel|expirou/i.test(
      msg
    );
  if (hasExplicitFailoverSignal) return true;
  if (/\b(?:timeout|timed out)\b|tempo limite/i.test(msg)) {
    return false;
  }
  return /falha no runtime antigravity acp/i.test(msg);
}

function isAccountInCooldownMap(map: Map<string, number>, accountId: string): boolean {
  const until = map.get(accountId);
  if (!until) return false;
  if (until <= Date.now()) {
    map.delete(accountId);
    return false;
  }
  return true;
}

function isAccountInVerificationCooldown(accountId: string): boolean {
  return isAccountInCooldownMap(accountVerificationCooldowns, accountId);
}

function isAccountInQuotaCooldown(accountId: string, kind: "text" | "image"): boolean {
  const map = kind === "image" ? accountImageQuotaCooldowns : accountTextQuotaCooldowns;
  return isAccountInCooldownMap(map, accountId);
}

function markAccountVerificationCooldown(accountId: string): void {
  accountVerificationCooldowns.set(accountId, Date.now() + VERIFICATION_COOLDOWN_MS);
}

function markAccountQuotaCooldown(accountId: string, kind: "text" | "image", errMsg = ""): void {
  const map = kind === "image" ? accountImageQuotaCooldowns : accountTextQuotaCooldowns;
  const ttlMs = /individual quota reached|resets in \d+h|weekly|semanal/i.test(errMsg)
    ? LONG_QUOTA_COOLDOWN_MS
    : QUOTA_COOLDOWN_MS;
  map.set(accountId, Date.now() + ttlMs);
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

    const quotaMode: "text" | "image" = input.generateImage ? "image" : "text";
    const drainingIds = accountTurnCoordinator.getDrainingAccountIds("gemini");
    const contaById = new Map(snapshot.contas.map((c) => [c.id, c]));
    const isLikelyHealthyAccount = (id: string): boolean => {
      if (isAccountInVerificationCooldown(id) || isAccountInQuotaCooldown(id, quotaMode)) {
        return false;
      }
      const c = contaById.get(id);
      if (!c) return true;
      if (c.estado === "erro" || c.token_valido === false || c.removendo === true) {
        return false;
      }
      if (quotaMode === "image") {
        return true;
      }
      return getAccountMinRemainingPct(c) > 2;
    };

    const eligibleSnapshotAccounts = snapshot.contas.filter(
      (c) => !isAccountInVerificationCooldown(c.id) && !isAccountInQuotaCooldown(c.id, quotaMode),
    );
    const pickedPoolAccount = selectPoolAccount(
      eligibleSnapshotAccounts.length > 0 ? eligibleSnapshotAccounts : snapshot.contas,
      snapshot.pool,
      input.preferredAccountId,
      {
        activeTurnsByAccount: accountTurnCoordinator.getActiveTurnsMap("gemini"),
        drainingAccountIds: drainingIds,
      },
    );
    const poolExcluded = new Set(snapshot.pool?.contas_excluidas ?? []);
    const sortedActiveByQuota = [...snapshot.contas]
      .filter((c) => !poolExcluded.has(c.id) && !drainingIds.has(c.id))
      .sort((a, b) => {
        const aOk = isLikelyHealthyAccount(a.id) ? 1 : 0;
        const bOk = isLikelyHealthyAccount(b.id) ? 1 : 0;
        if (aOk !== bOk) return bOk - aOk;
        return getAccountMinRemainingPct(b) - getAccountMinRemainingPct(a);
      });

    const candidateAccountIds = [
      pickedPoolAccount && isLikelyHealthyAccount(pickedPoolAccount.id) ? pickedPoolAccount.id : undefined,
      input.preferredAccountId && isLikelyHealthyAccount(input.preferredAccountId)
        ? input.preferredAccountId
        : undefined,
      ...sortedActiveByQuota.map((c) => c.id),
      pickedPoolAccount?.id,
      input.preferredAccountId,
      snapshot.pool?.conta_em_uso,
      ...snapshot.contas.filter((c) => !drainingIds.has(c.id)).map((c) => c.id),
      ...snapshot.contas.map((c) => c.id),
      ...entries.map((e) => e.id),
    ].filter((v): v is string => Boolean(v));

    const uniqueAccountIds = [...new Set(candidateAccountIds)];
    const orderedEntries = uniqueAccountIds
      .map((id) => entries.find((e) => e.id === id))
      .filter((e): e is DiscoveredTokenEntry => Boolean(e));
    const healthyEntries = orderedEntries.filter(
      (e) => !isAccountInVerificationCooldown(e.id) && !isAccountInQuotaCooldown(e.id, quotaMode),
    );
    const cooledDownEntries = orderedEntries.filter(
      (e) => isAccountInVerificationCooldown(e.id) || isAccountInQuotaCooldown(e.id, quotaMode),
    );
    const candidateEntries = [...healthyEntries, ...cooledDownEntries];

    const cliAvailable = Boolean(ctx.acpService.getCliExecutable());
    const isInternalAcpModel = /orchestrator|argon|neon|carbon|hydrogen|claude|gpt-oss|g1-/i.test(input.model);
    const hasInputImages = Boolean((input.imagePaths?.length ?? 0) > 0 || (input.labeledImages?.length ?? 0) > 0);
    let lastAccountError: unknown = null;
    const accountFailures: Array<{ label: string; error: string }> = [];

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

      const runRestWithToken = async (activeToken: string): Promise<CodeAssistGenerateOutput> => {
        let codeAssistInfo = await callCodeAssistEndpoint<{ cloudaicompanionProject?: string }>(
          ctx.fetchImpl,
          CODE_ASSIST_URL,
          "loadCodeAssist",
          activeToken,
          {}
        ).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err ?? "");
          if (/\b401\b|unauthenticated|invalid_grant|token.*expired/i.test(msg)) {
            throw err;
          }
          return null;
        });
        if (!codeAssistInfo?.cloudaicompanionProject) {
          codeAssistInfo = await callCodeAssistEndpoint<{ cloudaicompanionProject?: string }>(
            ctx.fetchImpl,
            DAILY_CODE_ASSIST_URL,
            "loadCodeAssist",
            activeToken,
            {}
          );
        }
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
            }>(ctx.fetchImpl, DAILY_CODE_ASSIST_URL, "generateContent", activeToken, requestBody, GENERATE_TIMEOUT_MS);

            const parts = result.response?.candidates?.[0]?.content?.parts ?? [];
            const textParts = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text!);
            const images = parts
              .filter((p) => p.inlineData?.data && p.inlineData?.mimeType)
              .map((p) => ({
                mimeType: p.inlineData!.mimeType!,
                dataBase64: p.inlineData!.data!,
              }));
            if (input.generateImage && images.length === 0) {
              const joinedMsg = textParts.join(" ").trim();
              throw new Error(joinedMsg || "O modelo de imagem não retornou imagem neste turno.");
            }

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

            ctx.clearSnapshotCache();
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

      try {
        return await runRestWithToken(accessToken);
      } catch (restAttemptErr) {
        const errText = restAttemptErr instanceof Error ? restAttemptErr.message : String(restAttemptErr);
        const isAuthExpiredErr = /\b401\b|unauthenticated|invalid_grant|token.*expired/i.test(errText);
        if (isAuthExpiredErr && cliAvailable && chosenEntry.hasRefreshToken) {
          const refreshed = await ctx.acpService.refreshAccountToken(chosenEntry.id, chosenEntry.geminiDir);
          if (refreshed?.accessToken) {
            return await runRestWithToken(refreshed.accessToken);
          }
        }
        throw restAttemptErr;
      }
    };

    // 0. Em modo light de modelos REST-compatíveis (inclusive legenda com 1 arte anexada), prioriza Code Assist REST
    const preferDirectRestForLight =
      input.turnMode === "light" &&
      !input.generateImage &&
      !isInternalAcpModel &&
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
                    if (isAntigravityVerificationRequiredText(delta) || isAntigravityQuotaOrLimitText(delta)) {
                      return;
                    }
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
              const verifyUrl = finalAcpOut.text.match(/https?:\/\/[^\s"'<>)]+/i)?.[0] ?? null;
              ctx.acpService.disposeAccount(chosenEntry.id);
              acpLastError = new Error(
                `Conta Google exige verificação de segurança (Verification Required / HTTP 403)${verifyUrl ? ` — conclua em ${verifyUrl}` : ""}.`
              );
              break;
            }
            if (isAntigravityQuotaOrLimitText(finalAcpOut.text)) {
              ctx.acpService.disposeAccount(chosenEntry.id);
              acpLastError = new Error(finalAcpOut.text.trim());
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
          // Não repete na mesma conta quando houver timeout/aborto ou erro de cota/crédito/auth (failover imediato no pool)
          if (
            /timeout|timed out|tempo limite|abort|cancel|encerrad|\b(?:401|403|429)\b|verification required|validation_required|verify your account|permission_denied|unauthenticated|resource_exhausted|individual quota reached|quota reached|quota|rate[ _-]?limit|prepayment credits are depleted|credits are depleted|insufficient credits|out of credits|usage[ _-]?limit|limit reached|please upgrade your subscription|resets in \d+[dhms]|token oauth|expirou/i.test(
              errMsg
            )
          ) {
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
    if (
      acpLastError &&
      isAntigravityAccountFailoverError(acpLastError) &&
      entryIdx < candidateEntries.length - 1
    ) {
      throw acpLastError instanceof Error ? acpLastError : new Error(acpErrorMessage);
    }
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
        const prevLabel = chosenEntry.email ?? chosenEntry.id;
        accountFailures.push({ label: prevLabel, error: errMsg.slice(0, 180) });
        const isVerificationErr = /\b403\b|verification required|validation_required|verify your account/i.test(errMsg);
        if (isVerificationErr) {
          if (input.generateImage) {
            markAccountQuotaCooldown(chosenEntry.id, "image", errMsg);
          } else {
            markAccountVerificationCooldown(chosenEntry.id);
            ctx.acpService.disposeAccount(chosenEntry.id);
          }
        } else if (isAntigravityAccountFailoverError(accountErr)) {
          markAccountQuotaCooldown(chosenEntry.id, quotaMode, errMsg);
          if (!input.generateImage) {
            ctx.acpService.disposeAccount(chosenEntry.id);
          }
        }
        ctx.clearSnapshotCache();
        const shouldTryNext =
          (input.generateImage || isAntigravityAccountFailoverError(accountErr)) &&
          entryIdx < candidateEntries.length - 1;
        if (shouldTryNext) {
          const nextEntry = candidateEntries[entryIdx + 1];
          input.onToolStep?.({
            id: `antigravity-failover-${entryIdx}`,
            toolName: "antigravity:failover",
            title: `Alternando para próxima conta Google (${nextEntry?.email ?? nextEntry?.id ?? "pool"}) após falha em ${prevLabel}: ${errMsg.slice(0, 110)}`,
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
    if (accountFailures.length > 1) {
      const summary = accountFailures.map((f) => `${f.label} (${f.error})`).join(" | ");
      const allVerification = accountFailures.every((f) =>
        /\b403\b|verification required|validation_required|verify your account/i.test(f.error),
      );
      if (allVerification) {
        throw new Error(
          `Todas as contas Google exigem verificação de segurança (HTTP 403): ${summary}`
        );
      }
      throw new Error(`Todas as contas Google falharam: ${summary}`);
    }
    if (/\b403\b|verification required|validation_required|verify your account/i.test(finalMsg)) {
      const verifyUrl = finalMsg.match(/https?:\/\/[^\s"'<>)]+/i)?.[0] ?? null;
      throw new Error(
        verifyUrl
          ? `A conta Google conectada exige verificação de segurança (Verification Required / HTTP 403) — conclua em ${verifyUrl} ou conecte/selecione outra conta em Conexões.`
          : "A conta Google conectada exige verificação de segurança (Verification Required / HTTP 403). Conclua a verificação da conta no navegador ou conecte/selecione outra conta em Conexões."
      );
    }
    throw lastAccountError instanceof Error
      ? lastAccountError
      : new Error("Falha ao executar Code Assist nas contas Google do pool.");
}
