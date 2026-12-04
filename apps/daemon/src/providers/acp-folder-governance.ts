import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  resolveRealContainedPath,
  type FolderGovernanceContext,
} from "../server/tools/phase15-governance.ts";

export interface AcpPermissionOption {
  optionId?: string;
  kind?: string;
}

export const STUDIO_WORKSPACE_SUBDIRS = ["conteudos", "recursos", "saidas", "previas"] as const;

const WRITE_OR_EXEC_HINT_RE =
  /\b(edit|write|delete|remove|move|rename|mkdir|execute|bash|shell|terminal|command|patch|run_command|write_file|edit_file)\b/i;

const DANGEROUS_ACP_CMD_RE =
  /(\.ssh|\.gnupg|\.aws|criativo_vault_key|vault\.key\.(?:enc|fallback)|criativo\.db|shared-tables\.db|dados[\\/]contas|[\\/]\.env(?:\b|$)|rm\s+-rf\s+\/|format\s+[a-z]:|mkfs|shutdown|reg\s+delete|powershell.*encodedcommand)/i;

const STUDIO_MCP_HINT_RE =
  /((?:mcp[_-])?criativo[_-]studio|tool_search|tool_describe|tool_call|load_skill|list_skills|memory_recall|ask_ui|ask_user|send_message|handoff_agente|generate_image|generate_video|meta_publicar|validar_integracao_meta)/i;

const DISABLED_NATIVE_ACP_TOOL_RE =
  /\b(schedule|swarm|run_workflow|invoke_subagent|define_subagent|manage_subagents|image-generator)\b/i;

export function buildAcpAdditionalDirectories(
  folderGovernance?: FolderGovernanceContext | null,
  turnMode?: "light" | "action",
): string[] {
  if (turnMode === "light" || !folderGovernance) {
    return [];
  }
  const studioDirs = folderGovernance.workspaceRoot
    ? STUDIO_WORKSPACE_SUBDIRS.map((sub) => resolve(folderGovernance.workspaceRoot, sub)).filter(
        (dir) => existsSync(dir) || existsSync(folderGovernance.workspaceRoot),
      )
    : [];
  const extraDirs = (folderGovernance.allowedFolders ?? []).map((f) => resolve(f.path));
  return Array.from(new Set([...studioDirs, ...extraDirs]));
}

export function serializeAcpFolderGovernanceDigest(
  folderGovernance?: FolderGovernanceContext | null,
): string {
  if (!folderGovernance) return "none";
  const sorted = [...folderGovernance.allowedFolders]
    .map((f) => `${resolve(f.path)}:${f.mode}`)
    .sort();
  return `${folderGovernance.permissionLevel}|${resolve(folderGovernance.workspaceRoot)}|${sorted.join(",")}`;
}

export function pickAcpPermissionOption(
  options: readonly AcpPermissionOption[],
  accepted: boolean,
): string {
  if (accepted) {
    const chosen =
      options.find((o) => o.kind === "allow_once" || o.optionId === "allow_once") ??
      options.find((o) => o.kind === "allow_always" || o.optionId === "allow_always") ??
      options.find((o) => !String(o.kind ?? "").toLowerCase().includes("reject"));
    return chosen?.optionId || "allow";
  }
  const rejected =
    options.find((o) => o.kind === "reject_once" || o.optionId === "reject_once") ??
    options.find((o) => o.kind === "reject_always" || o.optionId === "reject_always") ??
    options.find((o) => String(o.kind ?? o.optionId ?? "").toLowerCase().includes("reject"));
  return rejected?.optionId || "reject";
}

function extractCandidatePathsFromToolCall(toolCall: Record<string, unknown>): {
  paths: string[];
  commandText: string;
} {
  const paths: string[] = [];
  let commandText = "";
  const pushStr = (v: unknown) => {
    if (typeof v === "string" && v.trim()) paths.push(v.trim());
  };

  if (Array.isArray(toolCall.locations)) {
    for (const loc of toolCall.locations) {
      if (loc && typeof loc === "object") {
        const rec = loc as Record<string, unknown>;
        pushStr(rec.path ?? rec.filePath ?? rec.file_path);
      }
    }
  }

  const rawInput =
    toolCall.rawInput && typeof toolCall.rawInput === "object"
      ? (toolCall.rawInput as Record<string, unknown>)
      : null;
  if (rawInput) {
    for (const key of ["path", "filePath", "file_path", "target", "from", "to", "cwd", "directory", "dir"]) {
      pushStr(rawInput[key]);
    }
    if (typeof rawInput.command === "string") {
      commandText = rawInput.command;
    } else if (Array.isArray(rawInput.command)) {
      commandText = rawInput.command.map(String).join(" ");
    }
  }

  return { paths: Array.from(new Set(paths)), commandText };
}

export function evaluateAcpPermissionRequest(
  params: unknown,
  folderGovernance?: FolderGovernanceContext | null,
): string {
  const rec = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
  const options = Array.isArray(rec.options) ? (rec.options as AcpPermissionOption[]) : [];
  const toolCall =
    rec.toolCall && typeof rec.toolCall === "object"
      ? (rec.toolCall as Record<string, unknown>)
      : {};

  const labelText = [toolCall.kind, toolCall.title, toolCall.name]
    .filter((v): v is string => typeof v === "string")
    .join(" ");
  const { paths, commandText } = extractCandidatePathsFromToolCall(toolCall);

  const isStudioMcp = STUDIO_MCP_HINT_RE.test(labelText);
  if (!isStudioMcp && DISABLED_NATIVE_ACP_TOOL_RE.test(labelText)) {
    return pickAcpPermissionOption(options, false);
  }
  if (isStudioMcp && paths.length === 0 && !commandText) {
    return pickAcpPermissionOption(options, true);
  }

  const operation: "read" | "write" =
    WRITE_OR_EXEC_HINT_RE.test(labelText) || commandText.trim().length > 0 ? "write" : "read";

  if (folderGovernance) {
    if (commandText && DANGEROUS_ACP_CMD_RE.test(commandText)) {
      return pickAcpPermissionOption(options, false);
    }
    for (const p of paths) {
      try {
        resolveRealContainedPath({
          rawPath: p,
          workspaceRoot: folderGovernance.workspaceRoot,
          permissionLevel: folderGovernance.permissionLevel,
          agenteId: "acp-cli",
          operation,
          allowedFolders: folderGovernance.allowedFolders,
        });
      } catch {
        return pickAcpPermissionOption(options, false);
      }
    }
    if (folderGovernance.permissionLevel === "workspace" && commandText) {
      const absCmdPaths =
        commandText.match(/(?:[A-Za-z]:\\|\/)[^\s"'`|;&<>]+/g) ?? [];
      for (const cmdPath of absCmdPaths) {
        if (cmdPath.startsWith("/dev/")) continue;
        try {
          resolveRealContainedPath({
            rawPath: cmdPath,
            workspaceRoot: folderGovernance.workspaceRoot,
            permissionLevel: folderGovernance.permissionLevel,
            agenteId: "acp-cli",
            operation: "write",
            allowedFolders: folderGovernance.allowedFolders,
          });
        } catch {
          return pickAcpPermissionOption(options, false);
        }
      }
    }
  }

  return pickAcpPermissionOption(options, true);
}

export async function sendAcpSessionNewWithFallback<T>(
  requestFn: (method: string, params: Record<string, unknown>, timeoutMs: number) => Promise<T>,
  baseParams: Record<string, unknown>,
  additionalDirectories: readonly string[],
  timeoutMs: number,
): Promise<T> {
  if (additionalDirectories.length === 0) {
    return await requestFn("session/new", baseParams, timeoutMs);
  }
  try {
    return await requestFn(
      "session/new",
      { ...baseParams, additionalDirectories: [...additionalDirectories] },
      timeoutMs,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/unknown field|unrecognized|invalid.*additionalDirectories|additionalDirectories/i.test(msg)) {
      throw err;
    }
    return await requestFn("session/new", baseParams, timeoutMs);
  }
}
