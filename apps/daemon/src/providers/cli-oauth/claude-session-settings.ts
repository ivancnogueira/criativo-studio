import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { FolderGovernanceContext } from "../../server/tools/phase15-governance.ts";
import { serializeFolderGovernanceDigest } from "./codex-folder-governance.ts";

/**
 * Ferramentas nativas de host do Claude Code que duplicam recursos do CriativoOS
 * ou confundem o agente em turnos de chat/rotina.
 */
export const CLAUDE_DISALLOWED_HOST_TOOLS = [
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "RemoteTrigger",
  "ReportFindings",
  "DesignSync",
  "PushNotification",
] as const;

export interface ClaudeSessionEntry {
  sessionId: string;
  fingerprint: string;
  updatedAtMs: number;
}

const CLAUDE_SESSION_IDLE_TTL_MS = 60 * 60_000;

export function buildClaudeEnv(
  absConfigDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string | undefined> {
  return {
    ...baseEnv,
    CLAUDE_CONFIG_DIR: absConfigDir,
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ENABLE_TOOL_SEARCH: "true",
  };
}

export function computeClaudeFingerprint(input: {
  modelId: string;
  systemPrompt?: string;
  mcpConfig?: Record<string, unknown> | null;
  turnMode?: "light" | "action";
  folderGovernance?: FolderGovernanceContext | null;
  allowWorkspaceReadForAttachments?: boolean;
}): string {
  const hash = createHash("sha256");
  hash.update(String(input.modelId ?? "").trim());
  hash.update("\0");
  hash.update(String(input.turnMode ?? "action"));
  hash.update("\0");
  hash.update(String(input.systemPrompt ?? ""));
  hash.update("\0");
  hash.update(JSON.stringify(input.turnMode === "light" ? null : (input.mcpConfig ?? null)));
  hash.update("\0");
  hash.update(serializeFolderGovernanceDigest(input.turnMode === "light" ? null : input.folderGovernance));
  hash.update("\0");
  hash.update(input.turnMode !== "light" && input.allowWorkspaceReadForAttachments ? "read-att:1" : "read-att:0");
  return hash.digest("hex").slice(0, 16);
}

export function buildClaudeCliArgs(input: {
  targetModel: string;
  mcpConfigFile?: string | null;
  resumeSessionId?: string | null;
  newSessionId?: string | null;
  systemPrompt?: string;
  turnMode?: "light" | "action";
  effort?: "low" | "medium" | "high" | "xhigh";
  minimalCompat?: boolean;
  includeAllowedMcpTools?: boolean;
  folderGovernance?: FolderGovernanceContext | null;
  allowWorkspaceReadForAttachments?: boolean;
}): string[] {
  const gov = input.folderGovernance ?? null;
  const hasFolderAccess =
    input.turnMode !== "light" &&
    gov !== null &&
    (gov.allowedFolders.length > 0 ||
      gov.permissionLevel === "full" ||
      gov.permissionLevel === "ask");

  const hasWriteAccess =
    hasFolderAccess &&
    gov !== null &&
    (gov.permissionLevel === "full" || gov.allowedFolders.some((f) => f.mode === "read_write"));

  const attachmentReadOnly =
    !hasFolderAccess &&
    gov !== null &&
    input.allowWorkspaceReadForAttachments === true;

  const nativeTools = hasFolderAccess
    ? hasWriteAccess
      ? "Read,Glob,Grep,LS,Edit,Write,MultiEdit,Bash"
      : "Read,Glob,Grep,LS"
    : attachmentReadOnly
      ? "Read"
      : "";

  const args: string[] = [
    "-p",
    "--output-format",
    "json",
    "--strict-mcp-config",
    "--tools",
    nativeTools,
    "--disallowedTools",
    CLAUDE_DISALLOWED_HOST_TOOLS.join(","),
  ];

  if (hasFolderAccess && gov) {
    const dirs = Array.from(
      new Set([resolve(gov.workspaceRoot), ...gov.allowedFolders.map((f) => resolve(f.path))]),
    );
    for (const dir of dirs) {
      args.push("--add-dir", dir);
    }
  } else if (attachmentReadOnly && gov) {
    args.push("--add-dir", resolve(gov.workspaceRoot, "recursos"));
    args.push("--add-dir", resolve(gov.workspaceRoot, "saidas"));
  }

  const mappedEffort = input.effort === "xhigh" ? "max" : input.effort;
  if (!input.minimalCompat) {
    if (input.turnMode === "light") {
      args.push("--setting-sources", "", "--effort", mappedEffort || "low");
    } else if (mappedEffort) {
      args.push("--effort", mappedEffort);
    }
  }

  if (input.resumeSessionId) {
    args.push("--resume", input.resumeSessionId);
  } else {
    const sid = input.newSessionId || randomUUID();
    args.push("--session-id", sid);
    if (input.systemPrompt && input.systemPrompt.trim().length > 0) {
      args.push("--system-prompt", input.systemPrompt);
    }
  }

  if (input.turnMode !== "light") {
    if (input.mcpConfigFile) {
      args.push("--mcp-config", input.mcpConfigFile);
    }
    const allowedList: string[] = [];
    if (input.mcpConfigFile && input.includeAllowedMcpTools !== false) {
      allowedList.push("mcp__criativo_studio__*");
    }
    if (nativeTools) {
      allowedList.push(nativeTools);
    }
    if (allowedList.length > 0) {
      args.push("--allowedTools", allowedList.join(","));
    }
  } else if (attachmentReadOnly && nativeTools) {
    args.push("--allowedTools", nativeTools);
  }

  args.push("--model", input.targetModel);
  return args;
}

class ClaudeSessionCacheManager {
  private readonly sessions = new Map<string, ClaudeSessionEntry>();

  public buildKey(accountId: string, agenteId?: string | null, threadId?: string | null): string {
    return `${accountId}::${agenteId?.trim() || "default"}::${threadId?.trim() || "main"}`;
  }

  public getValid(key: string, fingerprint: string): ClaudeSessionEntry | null {
    const entry = this.sessions.get(key);
    if (!entry) return null;
    if (Date.now() - entry.updatedAtMs > CLAUDE_SESSION_IDLE_TTL_MS) {
      this.sessions.delete(key);
      return null;
    }
    if (entry.fingerprint !== fingerprint) {
      this.sessions.delete(key);
      return null;
    }
    return entry;
  }

  public set(key: string, entry: ClaudeSessionEntry): void {
    this.sessions.set(key, entry);
  }

  public delete(key: string): void {
    this.sessions.delete(key);
  }

  public invalidateByAgentAndThread(agenteId?: string | null, threadId?: string | null): number {
    const cleanAgent = agenteId?.trim() || "default";
    const cleanThread = threadId?.trim();
    let count = 0;
    for (const key of Array.from(this.sessions.keys())) {
      const parts = key.split("::");
      if (parts[1] !== cleanAgent) continue;
      if (cleanThread && parts[2] !== cleanThread) continue;
      this.sessions.delete(key);
      count += 1;
    }
    return count;
  }

  public clearAll(): void {
    this.sessions.clear();
  }
}

export const claudeSessionCache = new ClaudeSessionCacheManager();
