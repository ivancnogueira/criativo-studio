import { existsSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentAllowedFolder } from "@criativo/contracts";
import { acpSessionCache } from "../../providers/acp-session-cache.ts";
import { claudeSessionCache } from "../../providers/cli-oauth/claude-session-settings.ts";
import { codexAppServerPool } from "../../providers/cli-oauth/codex-app-server-client.ts";
import {
  readAgentGovernance,
  sanitizeAllowedFoldersList,
  validateAllowedFolderPath,
} from "./phase15-governance.ts";
import type { Phase14ToolContext, Phase14ToolServices } from "./phase14-tools-schema.ts";
import { readStringArg } from "./studio-tool-helpers.ts";

function normalizeKey(p: string): string {
  const clean = resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? clean.toLowerCase() : clean;
}

function coversFolderRequest(
  existing: readonly AgentAllowedFolder[],
  targetAbs: string,
  requestedMode: "read" | "read_write",
): boolean {
  const normTarget = normalizeKey(targetAbs);
  for (const folder of existing) {
    if (requestedMode === "read_write" && folder.mode === "read") continue;
    const normBase = normalizeKey(folder.path);
    const rel = relative(normBase, normTarget);
    if (rel === "" || (!rel.startsWith("..") && !rel.includes(`..${sep}`) && !isAbsolute(rel))) {
      return true;
    }
  }
  return false;
}

export async function executeRequestFolderAccessTool(
  args: Record<string, unknown>,
  ctx: Phase14ToolContext,
  services: Phase14ToolServices,
): Promise<unknown> {
  if (!services.uiBlockRegistry) {
    throw new Error("UiBlockRegistry não inicializado neste daemon.");
  }
  const rawPath = readStringArg(args, "path", "caminho", "folder") ?? "";
  const validated = validateAllowedFolderPath(rawPath);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const folderAbs = validated.normalized;
  if (!existsSync(folderAbs) || !statSync(folderAbs).isDirectory()) {
    throw new Error(`Pasta não encontrada no computador: '${folderAbs}'.`);
  }

  const modeRaw = readStringArg(args, "mode", "modo");
  const mode: "read" | "read_write" = modeRaw === "read_write" ? "read_write" : "read";
  const reason = readStringArg(args, "reason", "motivo", "description", "descricao");

  const gov = readAgentGovernance(services.db, ctx.agenteId);
  if (coversFolderRequest(gov.allowedFolders, folderAbs, mode)) {
    return {
      ok: true,
      approved: true,
      already_authorized: true,
      path: folderAbs,
      mode,
      allowed_folders: gov.allowedFolders,
      mensagem:
        "Pasta já autorizada em Pastas Autorizadas. Você pode usar fs_list e fs_read via tool_call imediatamente.",
    };
  }

  const modeLabel = mode === "read_write" ? "leitura e escrita" : "somente leitura";
  const res = await services.uiBlockRegistry.openBlockingBlock({
    agenteId: ctx.agenteId,
    canalId: ctx.canalId,
    threadId: ctx.threadId,
    turnoId: ctx.turnId,
    tipoFerramenta: "ask_ui",
    spec: {
      kind: "ask_ui",
      variant: "confirm",
      title: "Autorizar acesso à pasta",
      description:
        reason ??
        `Permitir acesso (${modeLabel}) à pasta "${folderAbs}" nas Pastas Autorizadas deste Criativo.`,
      markdownPreview: `**Pasta:** \`${folderAbs}\`\n\n**Permissão:** ${modeLabel}`,
      actions: [
        { id: "confirm", label: "Autorizar pasta", tone: "primary" },
        { id: "cancel", label: "Recusar", tone: "default" },
      ],
    },
    conteudoMarkdown: `Solicitação de acesso (${modeLabel}) à pasta: ${folderAbs}`,
  });

  if (res.status !== "answered" || res.actionId !== "confirm") {
    return {
      ok: true,
      approved: false,
      path: folderAbs,
      reason: "Acesso recusado pelo usuário.",
    };
  }

  const targetKey = normalizeKey(folderAbs);
  const nowIso = new Date().toISOString();
  const nextRaw: AgentAllowedFolder[] = gov.allowedFolders.map((item) =>
    normalizeKey(item.path) === targetKey
      ? {
          path: folderAbs,
          mode: item.mode === "read_write" || mode === "read_write" ? "read_write" : "read",
          added_at: item.added_at,
        }
      : item,
  );
  if (!nextRaw.some((item) => normalizeKey(item.path) === targetKey)) {
    nextRaw.push({ path: folderAbs, mode, added_at: nowIso });
  }

  const sanitized = sanitizeAllowedFoldersList(nextRaw);
  if (!sanitized.ok) {
    throw new Error(sanitized.error);
  }

  const row = services.db.connection
    .prepare(`SELECT config_json FROM projecao_agentes WHERE agente_id = ? LIMIT 1;`)
    .get(ctx.agenteId) as { config_json?: string | null } | undefined;
  let parsedCfg: Record<string, unknown> = {};
  if (row?.config_json) {
    try {
      const parsed = JSON.parse(row.config_json) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") parsedCfg = parsed;
    } catch {
      parsedCfg = {};
    }
  }
  parsedCfg.allowed_folders = sanitized.folders;

  services.db.connection
    .prepare(`UPDATE projecao_agentes SET config_json = ?, atualizado_em = ? WHERE agente_id = ?;`)
    .run(JSON.stringify(parsedCfg), nowIso, ctx.agenteId);

  claudeSessionCache.invalidateByAgentAndThread(ctx.agenteId);
  acpSessionCache.invalidateByAgentAndThread(ctx.agenteId);
  codexAppServerPool.invalidateAgentThread(ctx.agenteId);

  services.wsHub?.broadcast("sidebar:updated", { revision: Date.now() });

  return {
    ok: true,
    approved: true,
    path: folderAbs,
    mode,
    allowed_folders: sanitized.folders,
    mensagem:
      "Pasta autorizada e salva em Pastas Autorizadas. Você já pode usar fs_list e fs_read (via tool_call) imediatamente nesta pasta.",
  };
}
