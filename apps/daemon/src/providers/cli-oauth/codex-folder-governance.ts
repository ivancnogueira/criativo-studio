import { resolve } from "node:path";
import {
  resolveRealContainedPath,
  type FolderGovernanceContext,
} from "../../server/tools/phase15-governance.ts";

export interface CodexSandboxPolicy {
  sandbox: "read-only" | "workspace-write";
  writableRoots: string[];
  readableRoots: string[];
}

const DANGEROUS_COMMAND_RE =
  /(\.ssh|\.gnupg|\.aws|criativo_vault_key|rm\s+-rf\s+\/|format\s+[a-z]:|mkfs|shutdown|reg\s+delete|powershell.*encodedcommand)/i;

export function resolveCodexSandboxPolicy(
  folderGovernance?: FolderGovernanceContext | null,
  turnMode?: "light" | "action",
): CodexSandboxPolicy {
  if (turnMode === "light" || !folderGovernance) {
    return { sandbox: "read-only", writableRoots: [], readableRoots: [] };
  }
  const workspaceAbs = resolve(folderGovernance.workspaceRoot);
  const readWriteFolders = folderGovernance.allowedFolders
    .filter((f) => f.mode === "read_write")
    .map((f) => resolve(f.path));
  const allFolders = folderGovernance.allowedFolders.map((f) => resolve(f.path));

  if (folderGovernance.permissionLevel === "full" || readWriteFolders.length > 0) {
    const writableRoots = Array.from(new Set([workspaceAbs, ...readWriteFolders]));
    return {
      sandbox: "workspace-write",
      writableRoots,
      readableRoots: Array.from(new Set([...writableRoots, ...allFolders])),
    };
  }
  return {
    sandbox: "read-only",
    writableRoots: [],
    readableRoots: allFolders.length > 0 ? Array.from(new Set([workspaceAbs, ...allFolders])) : [],
  };
}

export function buildCodexExecSandboxCliArgs(
  folderGovernance?: FolderGovernanceContext | null,
  turnMode?: "light" | "action",
): string[] {
  const policy = resolveCodexSandboxPolicy(folderGovernance, turnMode);
  const roots = policy.sandbox === "workspace-write" ? policy.writableRoots : policy.readableRoots;
  return ["--sandbox", policy.sandbox, ...roots.flatMap((r) => ["--add-dir", r])];
}

function extractFileChangePaths(params: Record<string, unknown>): string[] {
  const paths: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === "string" && v.trim()) paths.push(v.trim());
  };
  push(params.path);
  push(params.file_path);
  push(params.filePath);

  const visitList = (list: unknown[]) => {
    for (const item of list) {
      if (typeof item === "string") push(item);
      else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(rec.path ?? rec.file_path ?? rec.filePath);
      }
    }
  };
  if (Array.isArray(params.files)) visitList(params.files);
  if (Array.isArray(params.changes)) visitList(params.changes);
  else if (params.changes && typeof params.changes === "object") {
    for (const [k, v] of Object.entries(params.changes as Record<string, unknown>)) {
      push(v && typeof v === "object" && typeof (v as Record<string, unknown>).path === "string" ? (v as Record<string, unknown>).path : k);
    }
  }
  return Array.from(new Set(paths));
}

function extractAbsolutePathsFromCommand(rawCmd: string): string[] {
  const matches: string[] = [];
  for (const m of rawCmd.matchAll(/[a-zA-Z]:[\\/][^\s"'`;&|<>]+/g)) {
    if (m[0]) matches.push(m[0]);
  }
  const posixRe = /(?:^|[\s"'=])(\/(?:etc|usr|bin|sbin|var|home|Users|root|tmp|opt|mnt|Volumes|private|System|Library)\/[^\s"'`;&|<>]*)/g;
  for (const m of rawCmd.matchAll(posixRe)) {
    if (m[1]) matches.push(m[1]);
  }
  return Array.from(new Set(matches));
}

export function evaluateCodexFolderApprovalRequest(
  method: string,
  params: Record<string, unknown>,
  folderGovernance?: FolderGovernanceContext | null,
): { decision: "accept" | "decline" } {
  if (!folderGovernance || resolveCodexSandboxPolicy(folderGovernance, "action").writableRoots.length === 0) {
    return { decision: "decline" };
  }
  const checkPath = (rawPath: string, operation: "read" | "write"): boolean => {
    try {
      resolveRealContainedPath({
        rawPath,
        workspaceRoot: folderGovernance.workspaceRoot,
        permissionLevel: folderGovernance.permissionLevel,
        agenteId: "codex-cli",
        operation,
        allowedFolders: folderGovernance.allowedFolders,
      });
      return true;
    } catch {
      return false;
    }
  };

  if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
    const paths = extractFileChangePaths(params);
    return paths.length > 0 && paths.every((p) => checkPath(p, "write"))
      ? { decision: "accept" }
      : { decision: "decline" };
  }

  if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
    const rawCwd = String(params.cwd ?? params.workdir ?? "").trim();
    const rawCmd = Array.isArray(params.command) ? params.command.map(String).join(" ") : String(params.command ?? "");
    if (!rawCwd || !rawCmd.trim() || DANGEROUS_COMMAND_RE.test(rawCmd)) {
      return { decision: "decline" };
    }
    if (!checkPath(rawCwd, "write")) return { decision: "decline" };
    const absRefs = extractAbsolutePathsFromCommand(rawCmd);
    return absRefs.every((ref) => checkPath(ref, "read"))
      ? { decision: "accept" }
      : { decision: "decline" };
  }

  return { decision: "decline" };
}

export function serializeFolderGovernanceDigest(
  folderGovernance?: FolderGovernanceContext | null,
): string {
  if (!folderGovernance) return "none";
  const sorted = [...folderGovernance.allowedFolders]
    .map((f) => `${resolve(f.path)}:${f.mode}`)
    .sort();
  return `${folderGovernance.permissionLevel}|${resolve(folderGovernance.workspaceRoot)}|${sorted.join(",")}`;
}
