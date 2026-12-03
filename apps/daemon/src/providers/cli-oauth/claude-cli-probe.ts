import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GrupoCotaConta, ModeloProvedorInfo } from "@criativo/contracts";
import { spawnProviderProcess } from "../provider-runtime-resolver.ts";
import {
  mapClaudeInitializeModelsToInfo,
  parseClaudeUsageLimitsToGroups,
  readClaudeCachedCatalog,
  type RawClaudeInitModel,
  type RawClaudeUsageResponse,
} from "./claude-catalog-parsers.ts";

export {
  formatClaudeModelLabel,
  formatClaudeSubscriptionPlan,
  mapClaudeInitializeModelsToInfo,
  parseClaudeUsageLimitsToGroups,
  readClaudeCachedCatalog,
} from "./claude-catalog-parsers.ts";
export type {
  ClaudeCachedCatalog,
  ClaudeCatalogModelEntry,
  RawClaudeInitModel,
  RawClaudeUsageLimits,
  RawClaudeUsageResponse,
  RawClaudeUsageWindow,
} from "./claude-catalog-parsers.ts";

export interface ClaudeAccountAuthState {
  authenticated: boolean;
  subscriptionType: string | null;
  email: string | null;
  checkedAt: number;
}

export interface ClaudeSessionProbeResult {
  modelos: ModeloProvedorInfo[];
  grupos: GrupoCotaConta[];
  authenticated: boolean | null;
  email: string | null;
  subscriptionType: string | null;
  rawUsageAvailable: boolean;
}

export interface LocalClaudeAuthInspection {
  hasCredentialsFile: boolean;
  hasClaudeJson: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  subscriptionType: string | null;
  billingType: string | null;
  email: string | null;
  usesWindowsCredMan: boolean;
  explicitlyExpired: boolean;
}

/**
 * Inspeciona `.credentials.json` e `.claude.json` locais de uma conta Claude de forma
 * segura para Windows Credential Manager, macOS Keychain e Linux.
 */
export function inspectLocalClaudeAuthFile(
  configDir: string,
  platformOverride: NodeJS.Platform = process.platform,
): LocalClaudeAuthInspection {
  const credPath = join(configDir, ".credentials.json");
  const claudeJsonPath = join(configDir, ".claude.json");
  const hasCredentialsFile = existsSync(credPath);
  const hasClaudeJson = existsSync(claudeJsonPath);

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  let subscriptionType: string | null = null;

  if (hasCredentialsFile) {
    try {
      const parsed = JSON.parse(readFileSync(credPath, "utf8")) as {
        claudeAiOauth?: {
          accessToken?: string;
          refreshToken?: string;
          subscriptionType?: string;
        };
      };
      accessToken = parsed.claudeAiOauth?.accessToken?.trim() || null;
      refreshToken = parsed.claudeAiOauth?.refreshToken?.trim() || null;
      subscriptionType = parsed.claudeAiOauth?.subscriptionType?.trim() || null;
    } catch {
      // arquivo malformado tratado como ausente
    }
  }

  let billingType: string | null = null;
  let email: string | null = null;
  let usesWindowsCredMan = false;

  if (hasClaudeJson) {
    try {
      const parsed = JSON.parse(readFileSync(claudeJsonPath, "utf8")) as {
        oauthAccount?: {
          emailAddress?: string;
          billingType?: string;
        };
        cachedGrowthBookFeatures?: {
          tengu_windows_credman?: boolean;
        };
      };
      email = parsed.oauthAccount?.emailAddress?.trim() || null;
      billingType = parsed.oauthAccount?.billingType?.trim() || null;
      usesWindowsCredMan =
        platformOverride === "win32" &&
        parsed.cachedGrowthBookFeatures?.tengu_windows_credman === true;
    } catch {
      // ignora erro de parse
    }
  }

  const explicitlyExpired =
    hasCredentialsFile &&
    !accessToken &&
    !refreshToken &&
    !usesWindowsCredMan &&
    platformOverride !== "darwin";

  return {
    hasCredentialsFile,
    hasClaudeJson,
    accessToken,
    refreshToken,
    subscriptionType,
    billingType,
    email,
    usesWindowsCredMan,
    explicitlyExpired,
  };
}

/**
 * Executa uma sessão única `stream-json` no Claude CLI enviando `initialize` e,
 * quando autenticado e solicitado, `get_usage` com auto-refresh nativo de credenciais.
 */
export async function probeCliClaudeSession(input: {
  executable: string;
  configDir: string | null;
  workspaceCwd: string;
  includeUsage: boolean;
  timeoutMs?: number;
}): Promise<ClaudeSessionProbeResult> {
  const args = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
  ];
  const timeoutMs = input.timeoutMs ?? 10_000;
  const catalog = readClaudeCachedCatalog(input.configDir);

  return new Promise((resolvePromise) => {
    const child = spawnProviderProcess(input.executable, args, {
      cwd: input.workspaceCwd,
      env: {
        ...process.env,
        DISABLE_AUTOUPDATER: "1",
        ...(input.configDir ? { CLAUDE_CONFIG_DIR: input.configDir } : {}),
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: process.platform === "win32",
    });
    child.stdin.on("error", () => {});

    let settled = false;
    let shuttingDown = false;
    let killGraceTimer: NodeJS.Timeout | undefined;
    let forceResolveTimer: NodeJS.Timeout | undefined;
    let stdoutBuffer = "";

    let modelos: ModeloProvedorInfo[] = [];
    let grupos: GrupoCotaConta[] = [];
    let authenticated: boolean | null = null;
    let email: string | null = null;
    let subscriptionType: string | null = null;
    let rawUsageAvailable = false;
    let usageRequested = false;

    const currentResult = (): ClaudeSessionProbeResult => ({
      modelos,
      grupos,
      authenticated,
      email,
      subscriptionType,
      rawUsageAvailable,
    });

    const resolveOnce = () => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      if (killGraceTimer) clearTimeout(killGraceTimer);
      if (forceResolveTimer) clearTimeout(forceResolveTimer);
      resolvePromise(currentResult());
    };

    const finalize = () => {
      if (shuttingDown || settled) return;
      shuttingDown = true;
      clearTimeout(overallTimer);
      try {
        child.stdin.end();
      } catch {
        // ignora
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        resolveOnce();
        return;
      }
      killGraceTimer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignora
        }
        forceResolveTimer = setTimeout(resolveOnce, 250);
        forceResolveTimer.unref?.();
      }, 350);
      killGraceTimer.unref?.();
    };

    const overallTimer = setTimeout(finalize, timeoutMs);
    overallTimer.unref?.();

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const msg = JSON.parse(trimmed) as {
          type?: string;
          request_id?: string;
          response?: {
            subtype?: string;
            request_id?: string;
            response?: {
              models?: RawClaudeInitModel[];
              account?: {
                email?: string | null;
                subscriptionType?: string | null;
                tokenSource?: string | null;
              };
            } & RawClaudeUsageResponse;
          };
        };

        if (msg.type !== "control_response") return;
        const reqId = msg.response?.request_id ?? msg.request_id ?? "";
        const payload = msg.response?.response;

        if (reqId === "init-models" || (!usageRequested && Array.isArray(payload?.models))) {
          if (Array.isArray(payload?.models)) {
            modelos = mapClaudeInitializeModelsToInfo(payload.models, {
              configDir: input.configDir,
              catalog,
            });
          }
          const acc = payload?.account;
          if (acc) {
            if (typeof acc.email === "string" && acc.email.trim()) {
              email = acc.email.trim();
            }
            if (typeof acc.subscriptionType === "string" && acc.subscriptionType.trim()) {
              subscriptionType = acc.subscriptionType.trim();
            }
            if (acc.tokenSource === "none") {
              authenticated = false;
            } else if (acc.tokenSource) {
              authenticated = true;
            } else if (email) {
              authenticated = true;
            }
          }

          if (input.includeUsage && input.configDir && authenticated !== false) {
            usageRequested = true;
            child.stdin.write(
              `${JSON.stringify({
                type: "control_request",
                request_id: "get-usage",
                request: { subtype: "get_usage", skipBehaviors: true },
              })}\n`,
            );
            return;
          }
          finalize();
          return;
        }

        if (reqId === "get-usage") {
          if (msg.response?.subtype === "success" && payload) {
            if (typeof payload.subscription_type === "string" && payload.subscription_type.trim()) {
              subscriptionType = payload.subscription_type.trim();
            }
            rawUsageAvailable = payload.rate_limits_available === true;
            grupos = parseClaudeUsageLimitsToGroups(payload);
            if (rawUsageAvailable || grupos.length > 0) {
              authenticated = true;
            }
          }
          finalize();
        }
      } catch {
        // ignora JSON parcial ou não reconhecido
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? "";
      for (const l of lines) {
        handleLine(l);
        if (shuttingDown || settled) return;
      }
    });

    child.on("error", resolveOnce);
    child.on("exit", () => {
      if (stdoutBuffer.trim() && !shuttingDown) handleLine(stdoutBuffer);
      resolveOnce();
    });

    child.stdin.write(
      `${JSON.stringify({
        type: "control_request",
        request_id: "init-models",
        request: { subtype: "initialize" },
      })}\n`,
    );
  });
}

/**
 * Fallback HTTP direto para `/api/oauth/usage` quando `.credentials.json` possui token em texto claro.
 */
export async function fetchCliClaudeQuotaHttp(input: {
  configDir: string;
  fetchImpl: typeof fetch;
  cliVersion?: string | null;
}): Promise<GrupoCotaConta[]> {
  const localInfo = inspectLocalClaudeAuthFile(input.configDir);
  if (!localInfo.accessToken) return [];

  const cleanVersion = input.cliVersion?.trim() || "2.1.335";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  timer.unref?.();

  try {
    const res = await input.fetchImpl("https://api.anthropic.com/api/oauth/usage", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${localInfo.accessToken}`,
        "anthropic-beta": "oauth-2025-04-20",
        Accept: "application/json",
        "User-Agent": `claude-code/${cleanVersion}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const body = (await res.json()) as RawClaudeUsageResponse;
    return parseClaudeUsageLimitsToGroups(body);
  } finally {
    clearTimeout(timer);
  }
}
