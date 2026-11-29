import type { CriativoDatabase } from "../database/client.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import { reconcileAgentsDefaultModels } from "./default-model-resolver.ts";
import type { ProviderConnectionService } from "./provider-connection-service.ts";
import {
  type ManagedRuntimeFolder,
  ensureProviderRuntimeInstalled,
  isCodexStandaloneRuntimeComplete,
  resolveManagedProviderRuntime,
} from "./provider-runtime-resolver.ts";

const FOLDER_TO_PROVIDER: Record<ManagedRuntimeFolder, string> = {
  antigravity: "gemini",
  opencode: "opencode",
  codex: "openai",
  claude: "claude",
};

/**
 * Indica se a pré-instalação e atualização automática de runtimes em segundo plano
 * deve ser pulada (ambientes de teste ou desativação explícita por variável de ambiente).
 */
export function shouldSkipProviderBootPreinstall(): boolean {
  return (
    process.env.NODE_ENV === "test" ||
    process.env.CRIATIVO_SKIP_LOCAL_PROBE === "1" ||
    process.env.CRIATIVO_DISABLE_AUTO_INSTALL === "1" ||
    process.execArgv.includes("--test") ||
    process.argv.includes("--test")
  );
}

/**
 * Garante que o runtime gerenciado do Codex CLI esteja instalado e completo
 * (incluindo `codex-code-mode-host`), disparando auto-reparo se estiver parcial.
 */
export async function ensureCodexRuntimeReady(options?: {
  appDataDir?: string;
  timeoutMs?: number;
}): Promise<{ installed: boolean; repaired: boolean; executable: string | null }> {
  const existing = resolveManagedProviderRuntime("codex", { appDataDir: options?.appDataDir });
  if (existing.executable && isCodexStandaloneRuntimeComplete(existing.executable)) {
    return { installed: false, repaired: false, executable: existing.executable };
  }
  const needsRepair = Boolean(existing.executable);
  const res = await ensureProviderRuntimeInstalled("codex", {
    appDataDir: options?.appDataDir,
    forceInstall: needsRepair,
    timeoutMs: options?.timeoutMs,
  });
  return {
    installed: Boolean(res.installedNow && !needsRepair),
    repaired: Boolean(res.executable && needsRepair),
    executable: res.executable,
  };
}

/**
 * Garante que o runtime gerenciado do Claude Code esteja disponível via instalador standalone.
 */
export async function ensureClaudeRuntimeReady(options?: {
  appDataDir?: string;
  timeoutMs?: number;
}): Promise<{ installed: boolean; executable: string | null }> {
  const existing = resolveManagedProviderRuntime("claude", { appDataDir: options?.appDataDir });
  if (existing.executable) {
    return { installed: false, executable: existing.executable };
  }
  const res = await ensureProviderRuntimeInstalled("claude", {
    appDataDir: options?.appDataDir,
    timeoutMs: options?.timeoutMs,
  });
  return {
    installed: Boolean(res.installedNow),
    executable: res.executable,
  };
}

/**
 * Orquestra em segundo plano, de forma estritamente sequencial e não-bloqueante,
 * a pré-instalação, o auto-reparo e a verificação periódica de atualização dos 4 runtimes
 * gerenciados (`opencode` -> `antigravity` -> `codex` -> `claude`).
 */
export async function runSequentialRuntimeBootPreinstall(deps: {
  db?: CriativoDatabase;
  wsHub?: WebSocketHub;
  providerConnection: ProviderConnectionService;
  includeUpdateCheck?: boolean;
  appDataDir?: string;
}): Promise<{ prepared: ManagedRuntimeFolder[]; repaired: ManagedRuntimeFolder[] }> {
  if (shouldSkipProviderBootPreinstall()) {
    return { prepared: [], repaired: [] };
  }

  const prepared: ManagedRuntimeFolder[] = [];
  const repaired: ManagedRuntimeFolder[] = [];

  const notifyUpdated = async (folders: ManagedRuntimeFolder[], forceProbe = false): Promise<void> => {
    if (folders.length === 0) return;
    deps.providerConnection.invalidateCliProbeCache();
    if (!deps.wsHub && !deps.db) return;

    const list = await deps.providerConnection.getProvidersStatus(forceProbe).catch(() => []);
    if (deps.wsHub) {
      for (const folder of folders) {
        const provId = FOLDER_TO_PROVIDER[folder];
        const st = list.find((p) => p.provedor === provId);
        if (st) {
          deps.wsHub.broadcast("provider:updated", {
            provedor: st.provedor,
            conectado: st.conectado,
            modo: st.modo_conexao,
          });
        } else if (folder === "opencode") {
          deps.wsHub.broadcast("provider:updated", {
            provedor: "opencode",
            conectado: true,
            modo: "cli",
          });
        }
      }
    }
    if (deps.db) {
      const rec = reconcileAgentsDefaultModels(deps.db, list);
      if (rec.updatedIds.length > 0) {
        deps.wsHub?.broadcast("sidebar:updated", { revision: Date.now() });
      }
    }
  };

  try {
    const oc = await deps.providerConnection.ensureOpenCodeRuntimeInBackground();
    if (oc.installed && oc.connected) {
      prepared.push("opencode");
      await notifyUpdated(["opencode"]);
    }
  } catch (err) {
    console.warn("[Daemon] Auto-instalação em background do OpenCode ignorada:", err);
  }

  try {
    const ag = await deps.providerConnection.ensureAntigravityRuntimeInBackground();
    if (ag.installed && ag.available) {
      prepared.push("antigravity");
      await notifyUpdated(["antigravity"]);
    }
  } catch (err) {
    console.warn("[Daemon] Auto-instalação em background do Antigravity CLI ignorada:", err);
  }

  try {
    const cx = await ensureCodexRuntimeReady({ appDataDir: deps.appDataDir });
    if (cx.repaired) {
      repaired.push("codex");
      await notifyUpdated(["codex"]);
    } else if (cx.installed) {
      prepared.push("codex");
      await notifyUpdated(["codex"]);
    }
  } catch (err) {
    console.warn("[Daemon] Pré-instalação/reparo em background do Codex CLI ignorado:", err);
  }

  try {
    const cl = await ensureClaudeRuntimeReady({ appDataDir: deps.appDataDir });
    if (cl.installed) {
      prepared.push("claude");
      await notifyUpdated(["claude"]);
    }
  } catch (err) {
    console.warn("[Daemon] Pré-instalação em background do Claude Code ignorada:", err);
  }

  if (deps.includeUpdateCheck !== false) {
    try {
      const upd = await deps.providerConnection.checkAndUpdateManagedRuntimesInBackground();
      if (upd.updated.length > 0) {
        await notifyUpdated(upd.updated, true);
      }
    } catch (err) {
      console.warn("[Daemon] Verificação periódica de atualização de CLIs ignorada:", err);
    }
  }

  return { prepared, repaired };
}
