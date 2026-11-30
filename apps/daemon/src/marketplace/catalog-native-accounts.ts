import type {
  McpAcessoAgentes,
  NativeAppAccountSummary,
} from "@criativo/contracts";
import {
  type MetaValidationReport,
  validateMetaIntegration,
} from "../engine/tools/meta-insights.ts";
import {
  CatalogServiceError,
  type CatalogServiceDeps,
} from "./catalog-types.ts";

interface HttpNativeValidationSpec {
  slug: string;
  envKey: string;
  vaultAlias: string;
  endpoint: string;
  buildHeaders: (apiKey: string) => Record<string, string>;
  providerLabel: string;
  extractSuccess: (data: Record<string, unknown>) => {
    suffix: string;
    perfilConectado?: NativeAppAccountSummary["perfil_conectado"];
  };
}

async function validateHttpNativeAccount(
  deps: CatalogServiceDeps,
  targetContaId: string | null,
  spec: HttpNativeValidationSpec
): Promise<{
  ok: boolean;
  appSlug: string;
  contaId: string | null;
  resumo: string;
  account?: NativeAppAccountSummary | null;
  nativeAccounts: NativeAppAccountSummary[];
}> {
  const creds = deps.nativeStore.getResolvedCredentials(spec.slug, targetContaId);
  const apiKey =
    creds.values[spec.envKey]?.trim() ||
    deps.vault.getSecret(spec.envKey)?.trim() ||
    deps.vault.getSecret(spec.vaultAlias)?.trim() ||
    "";
  if (!apiKey) {
    const msg = `Chave ${spec.envKey} não configurada no Cofre.`;
    const updatedAcc = targetContaId
      ? deps.nativeStore.recordTestResult(targetContaId, { ok: false, error: msg })
      : null;
    return {
      ok: false,
      appSlug: spec.slug,
      contaId: targetContaId,
      resumo: msg,
      account: updatedAcc,
      nativeAccounts: deps.nativeStore.listAccounts(spec.slug),
    };
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  let ok = false;
  let errMsg: string | null = null;
  let suffix = "";
  let perfilConectado: NativeAppAccountSummary["perfil_conectado"] = null;
  try {
    const res = await fetchFn(spec.endpoint, {
      method: "GET",
      headers: { ...spec.buildHeaders(apiKey), Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      errMsg = `Chave ${spec.providerLabel} inválida ou sem autorização (HTTP ${res.status}).`;
    } else if (!res.ok) {
      errMsg = `Falha na ${spec.providerLabel} API (HTTP ${res.status}).`;
    } else {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      ok = true;
      const parsed = spec.extractSuccess(data);
      suffix = parsed.suffix;
      perfilConectado = parsed.perfilConectado ?? null;
    }
  } catch (err) {
    errMsg = err instanceof Error ? err.message : String(err);
  }

  const updatedAcc = targetContaId
    ? deps.nativeStore.recordTestResult(targetContaId, { ok, error: errMsg, perfilConectado })
    : null;

  return {
    ok,
    appSlug: spec.slug,
    contaId: targetContaId,
    resumo: ok
      ? `${spec.providerLabel} validado na API oficial${suffix}.`
      : errMsg || `Falha ao validar chave de ${spec.providerLabel}.`,
    account: updatedAcc,
    nativeAccounts: deps.nativeStore.listAccounts(spec.slug),
  };
}

export async function catalog_testNativeApp(
  deps: CatalogServiceDeps,
    slug: string,
    contaId?: string
  ): Promise<{
    ok: boolean;
    appSlug: string;
    contaId: string | null;
    resumo: string;
    account?: NativeAppAccountSummary | null;
    validationReport?: MetaValidationReport;
    nativeAccounts: NativeAppAccountSummary[];
  }> {
    const app = deps.findAppBySlug(slug);
    if (!app) {
      throw new CatalogServiceError(`Aplicativo '${slug}' não encontrado no catálogo.`, "APP_NOT_FOUND");
    }

    const accounts = deps.nativeStore.listAccounts(app.slug);
    const targetContaId = contaId?.trim() || accounts[0]?.conta_id || null;

    if (app.slug === "instagram") {
      const validationReport = await validateMetaIntegration(deps.vault, deps.fetchImpl, {
        nativeStore: deps.nativeStore,
        contaId: targetContaId,
      });

      let updatedAcc: NativeAppAccountSummary | null = null;
      if (targetContaId) {
        updatedAcc = deps.nativeStore.recordTestResult(targetContaId, {
          ok: validationReport.ok,
          error: validationReport.detalhes.erro,
          perfilConectado: validationReport.detalhes.username
            ? {
                username: validationReport.detalhes.username,
                followers_count: validationReport.detalhes.followersCount,
                media_count: validationReport.detalhes.mediaCount,
              }
            : null,
        });
      }

      return {
        ok: validationReport.ok,
        appSlug: app.slug,
        contaId: targetContaId,
        resumo: validationReport.resumo,
        account: updatedAcc,
        validationReport,
        nativeAccounts: deps.nativeStore.listAccounts(app.slug),
      };
    }

    if (app.slug === "telegram") {
      const creds = deps.nativeStore.getResolvedCredentials("telegram", targetContaId);
      const token = creds.values.TELEGRAM_BOT_TOKEN?.trim() || "";
      if (!token) {
        if (targetContaId) {
          deps.nativeStore.recordTestResult(targetContaId, {
            ok: false,
            error: "Token do bot Telegram não configurado no Cofre.",
          });
        }
        const refreshed = deps.nativeStore.listAccounts(app.slug);
        return {
          ok: false,
          appSlug: app.slug,
          contaId: targetContaId,
          resumo: "Token do bot Telegram não configurado no Cofre.",
          account: targetContaId ? deps.nativeStore.getAccount(targetContaId) : null,
          nativeAccounts: refreshed,
        };
      }

      const fetchFn = deps.fetchImpl ?? fetch;
      let ok = false;
      let errMsg: string | null = null;
      let botUsername: string | null = null;
      try {
        const res = await fetchFn(`https://api.telegram.org/bot${token}/getMe`, {
          method: "GET",
          signal: AbortSignal.timeout(10_000),
        });
        const data = (await res.json()) as { ok?: boolean; description?: string; result?: { username?: string } };
        if (res.ok && data.ok) {
          ok = true;
          botUsername = data.result?.username ?? null;
        } else {
          errMsg = data.description || `HTTP ${res.status} na Telegram Bot API.`;
        }
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
      }

      const updatedAcc = targetContaId
        ? deps.nativeStore.recordTestResult(targetContaId, {
            ok,
            error: errMsg,
            perfilConectado: botUsername ? { username: botUsername } : null,
          })
        : null;

      return {
        ok,
        appSlug: app.slug,
        contaId: targetContaId,
        resumo: ok
          ? `Bot Telegram conectado${botUsername ? ` (@${botUsername})` : ""}.`
          : errMsg || "Falha ao validar token do Telegram.",
        account: updatedAcc,
        nativeAccounts: deps.nativeStore.listAccounts(app.slug),
      };
    }

    if (app.slug === "whatsapp") {
      let total = 0;
      let conectadas = 0;
      try {
        const row = deps.db.connection
          .prepare(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(CASE WHEN status = 'conectado' THEN 1 ELSE 0 END), 0) AS conectadas
             FROM whatsapp_contas;`
          )
          .get() as { total?: number; conectadas?: number } | undefined;
        total = Number(row?.total ?? 0);
        conectadas = Number(row?.conectadas ?? 0);
      } catch {
        // Ignora caso a tabela ainda esteja vazia
      }
      const ok = conectadas > 0;
      const resumo = ok
        ? `${conectadas} conta(s) WhatsApp conectada(s) (total: ${total}).`
        : "Nenhuma conta WhatsApp conectada no momento.";
      const updatedAcc = targetContaId
        ? deps.nativeStore.recordTestResult(targetContaId, { ok, error: ok ? null : resumo })
        : null;
      return {
        ok,
        appSlug: app.slug,
        contaId: targetContaId,
        resumo,
        account: updatedAcc,
        nativeAccounts: deps.nativeStore.listAccounts(app.slug),
      };
    }

    if (app.slug === "fish-audio") {
      return await validateHttpNativeAccount(deps, targetContaId, {
        slug: "fish-audio",
        envKey: "FISH_AUDIO_API_KEY",
        vaultAlias: "fish_audio_api_key",
        endpoint: "https://api.fish.audio/wallet/self/api-credit",
        buildHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
        providerLabel: "Fish Audio",
        extractSuccess: (data) => ({
          suffix:
            data.credit !== undefined && data.credit !== null
              ? ` (créditos: ${String(data.credit)})`
              : "",
        }),
      });
    }

    if (app.slug === "elevenlabs") {
      return await validateHttpNativeAccount(deps, targetContaId, {
        slug: "elevenlabs",
        envKey: "ELEVENLABS_API_KEY",
        vaultAlias: "elevenlabs_api_key",
        endpoint: "https://api.elevenlabs.io/v1/user",
        buildHeaders: (apiKey) => ({ "xi-api-key": apiKey }),
        providerLabel: "ElevenLabs",
        extractSuccess: (data) => {
          const userId = typeof data.user_id === "string" ? data.user_id.trim() : "";
          const firstName = typeof data.first_name === "string" ? data.first_name.trim() : "";
          const sub =
            data.subscription && typeof data.subscription === "object"
              ? (data.subscription as Record<string, unknown>)
              : null;
          const tier = typeof sub?.tier === "string" ? sub.tier.trim() : "";
          const displayName = firstName || tier || userId;
          return {
            suffix: displayName ? ` (${displayName})` : "",
            perfilConectado:
              displayName || userId
                ? {
                    ...(displayName ? { username: displayName } : {}),
                    ...(userId ? { account_id: userId } : {}),
                  }
                : null,
          };
        },
      });
    }

    const creds = deps.nativeStore.getResolvedCredentials(app.slug, targetContaId);
    const hasValues = Object.values(creds.values).some((v) => v.trim().length > 0);
    const updatedAcc = targetContaId
      ? deps.nativeStore.recordTestResult(targetContaId, {
          ok: hasValues,
          error: hasValues ? null : "Credenciais não configuradas no Cofre.",
        })
      : null;

    return {
      ok: hasValues,
      appSlug: app.slug,
      contaId: targetContaId,
      resumo: hasValues
        ? "Credenciais localizadas no Cofre AES-256-GCM."
        : "Credenciais não configuradas no Cofre.",
      account: updatedAcc,
      nativeAccounts: deps.nativeStore.listAccounts(app.slug),
    };
  }

  /**
   * Persiste as regras de acesso de agentes (`everyone` ou `agents`) para um App Nativo da Loja.
   */
export function catalog_updateNativeAppAccess(
  deps: CatalogServiceDeps,
    slug: string,
    acesso: Partial<McpAcessoAgentes>,
    contaId?: string | null
  ): {
    ok: boolean;
    appSlug: string;
    nativeAccounts: NativeAppAccountSummary[];
  } {
    const app = deps.findAppBySlug(slug);
    if (!app) {
      throw new CatalogServiceError(`Aplicativo '${slug}' não encontrado no catálogo.`, "APP_NOT_FOUND");
    }
    const nativeAccounts = deps.nativeStore.updateAccess(app.slug, acesso, contaId);
    return {
      ok: true,
      appSlug: app.slug,
      nativeAccounts,
    };
  }

  /**
   * Remove uma conta nativa salva do SQLite e apaga suas chaves correspondentes no Cofre.
   */
export function catalog_deleteNativeAppAccount(
  deps: CatalogServiceDeps,
    slug: string,
    contaId: string
  ): {
    ok: boolean;
    appSlug: string;
    contaId: string;
    nativeAccounts: NativeAppAccountSummary[];
  } {
    const app = deps.findAppBySlug(slug);
    if (!app) {
      throw new CatalogServiceError(`Aplicativo '${slug}' não encontrado no catálogo.`, "APP_NOT_FOUND");
    }
    const removed = deps.nativeStore.deleteAccount(app.slug, contaId);
    if (!removed) {
      throw new CatalogServiceError(
        `Conta nativa '${contaId}' não encontrada para '${app.slug}'.`,
        "ACCOUNT_NOT_FOUND"
      );
    }
    return {
      ok: true,
      appSlug: app.slug,
      contaId,
      nativeAccounts: deps.nativeStore.listAccounts(app.slug),
    };
  }
