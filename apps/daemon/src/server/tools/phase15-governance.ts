import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AgentAllowedFolder, BackupModelsConfig, PermissionLevel } from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import { parseBackupModelsJson } from "../../engine/runner/backup-models-resolver.ts";

export interface FolderGovernanceContext {
  permissionLevel: PermissionLevel;
  allowedFolders: AgentAllowedFolder[];
  workspaceRoot: string;
}

export interface AgentGovernanceState {
  agenteId: string;
  permissionLevel: PermissionLevel;
  allowNewChat: boolean;
  allowQuickAck: boolean;
  browserProfileId: string | null;
  backupModels: BackupModelsConfig;
  allowedFolders: AgentAllowedFolder[];
  autoMemoryEnabled: boolean;
}

const MAX_AGENT_ALLOWED_FOLDERS = 20;

const BLOCKED_SYSTEM_PATHS_LOWER = [
  "c:\\windows",
  "c:\\program files",
  "c:\\program files (x86)",
  "c:\\programdata",
  "c:\\$recycle.bin",
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/system",
  "/library",
  "/private/etc",
  "/var/root",
];

function normalizePathForCompare(p: string): string {
  const clean = resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? clean.toLowerCase() : clean;
}

function isDriveOrRoot(p: string): boolean {
  const clean = p.trim();
  if (clean === "/" || clean === "\\") return true;
  if (/^[a-zA-Z]:[\\/]?$/.test(clean)) return true;
  return false;
}

function checkDangerousSystemOrCredentialPath(normalized: string): string | null {
  if (isDriveOrRoot(normalized)) {
    return "Por segurança, não é permitido autorizar a unidade/raiz inteira do sistema (ex.: C:\\ ou /).";
  }

  const lower = normalized.toLowerCase();
  const baseName = basename(normalized).toLowerCase();
  const home = homedir();
  const sensitiveUserDirs = [
    join(home, ".ssh"),
    join(home, ".gnupg"),
    join(home, ".aws"),
    join(home, ".claude"),
    join(home, ".codex"),
    join(home, ".gemini"),
    join(home, ".kube"),
    join(home, ".docker"),
    join(home, ".azure"),
    join(home, ".op"),
    join(home, ".password-store"),
    join(home, ".config", "gcloud"),
  ].map((d) => normalizePathForCompare(d));

  for (const sensitive of sensitiveUserDirs) {
    if (lower === sensitive || lower.startsWith(sensitive + sep) || lower.startsWith(sensitive + "/")) {
      return "Por segurança, pastas sensíveis de credenciais (.ssh, .gnupg, .aws, .claude, .codex, .gemini, .kube, .docker) não podem ser autorizadas.";
    }
  }

  if (/[\\/]\.(?:ssh|gnupg|aws|claude|codex|gemini|kube|docker|azure)(?:[\\/]|$)/i.test(normalized)) {
    return "Por segurança, pastas sensíveis de credenciais (.ssh, .gnupg, .aws, .claude, .codex, .gemini, .kube, .docker) não podem ser autorizadas.";
  }

  if (/[\\/]dados[\\/]contas(?:[\\/]|$)/i.test(normalized)) {
    return "Por segurança, o diretório interno de credenciais de contas (dados/contas) não pode ser acessado por agentes.";
  }

  const isSensitiveEnvFile =
    (baseName === ".env" || baseName.startsWith(".env.")) &&
    baseName !== ".env.example" &&
    baseName !== ".env.sample" &&
    baseName !== ".env.template";
  const isSensitiveCredentialFile =
    isSensitiveEnvFile ||
    baseName === "vault.key.enc" ||
    baseName === "vault.key.fallback" ||
    baseName === "criativo.db" ||
    baseName === "criativo.db-wal" ||
    baseName === "criativo.db-shm" ||
    baseName === "shared-tables.db" ||
    baseName === "shared-tables.db-wal" ||
    baseName === "shared-tables.db-shm" ||
    baseName === ".npmrc" ||
    baseName === ".netrc" ||
    baseName === ".pypirc";
  if (isSensitiveCredentialFile) {
    return `Por segurança, arquivos de credenciais, banco interno ou chave mestra (${baseName}) não podem ser acessados por agentes.`;
  }

  for (const blocked of BLOCKED_SYSTEM_PATHS_LOWER) {
    const bNorm = blocked.replace(/[\\/]+$/, "");
    if (
      lower === bNorm ||
      lower.startsWith(bNorm + "\\") ||
      lower.startsWith(bNorm + "/")
    ) {
      return `Por segurança, diretórios críticos do sistema (${normalized}) não podem ser autorizados.`;
    }
  }

  return null;
}

export function isUncNetworkPath(rawPath: string): boolean {
  const clean = String(rawPath ?? "").trim();
  if (!clean) return false;
  if (/^(?:\\\\|\/\/)/.test(clean)) return true;
  if (/^\\\\\?\\UNC\\/i.test(clean)) return true;
  return false;
}

export function validateAllowedFolderPath(rawPath: string):
  | { ok: true; normalized: string }
  | { ok: false; error: string } {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed || trimmed.includes("\0")) {
    return { ok: false, error: "Informe um caminho de pasta válido." };
  }
  if (isUncNetworkPath(trimmed)) {
    return {
      ok: false,
      error: "Por segurança, caminhos de rede UNC (\\\\servidor\\compartilhamento) não podem ser autorizados.",
    };
  }
  if (!isAbsolute(trimmed)) {
    return {
      ok: false,
      error: "A pasta autorizada deve ser um caminho absoluto (ex.: D:\\Projetos\\Marca ou /home/usuario/projetos).",
    };
  }
  const normalized = resolve(trimmed).replace(/([\\/]+)$/, (m) =>
    isDriveOrRoot(resolve(trimmed)) ? m[0]! : "",
  );
  const dangerErr = checkDangerousSystemOrCredentialPath(normalized);
  if (dangerErr) {
    return { ok: false, error: dangerErr };
  }

  return { ok: true, normalized };
}

export function normalizeAllowedFolders(raw: unknown): AgentAllowedFolder[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AgentAllowedFolder[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { path?: unknown; mode?: unknown; added_at?: unknown };
    if (typeof rec.path !== "string") continue;
    const validated = validateAllowedFolderPath(rec.path);
    if (!validated.ok) continue;
    const key = normalizePathForCompare(validated.normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      path: validated.normalized,
      mode: rec.mode === "read" ? "read" : "read_write",
      ...(typeof rec.added_at === "string" && rec.added_at ? { added_at: rec.added_at } : {}),
    });
    if (out.length >= MAX_AGENT_ALLOWED_FOLDERS) break;
  }
  return out;
}

export function sanitizeAllowedFoldersList(
  raw: unknown,
): { ok: true; folders: AgentAllowedFolder[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "Campo 'allowed_folders' deve ser uma lista." };
  }
  if (raw.length > MAX_AGENT_ALLOWED_FOLDERS) {
    return {
      ok: false,
      error: `Limite máximo de ${MAX_AGENT_ALLOWED_FOLDERS} pastas autorizadas por agente.`,
    };
  }
  const seen = new Set<string>();
  const out: AgentAllowedFolder[] = [];
  for (const item of raw) {
    const rawPath =
      typeof item === "string"
        ? item
        : item && typeof item === "object" && typeof (item as { path?: unknown }).path === "string"
          ? (item as { path: string }).path
          : "";
    const validated = validateAllowedFolderPath(rawPath);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }
    const key = normalizePathForCompare(validated.normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    const modeRaw =
      item && typeof item === "object" ? (item as { mode?: unknown }).mode : undefined;
    const addedAtRaw =
      item && typeof item === "object" ? (item as { added_at?: unknown }).added_at : undefined;
    out.push({
      path: validated.normalized,
      mode: modeRaw === "read" ? "read" : "read_write",
      added_at: typeof addedAtRaw === "string" && addedAtRaw ? addedAtRaw : new Date().toISOString(),
    });
  }
  return { ok: true, folders: out };
}

export function isPathInsideAllowedFolders(
  absTarget: string,
  folders: readonly AgentAllowedFolder[],
  operation: "read" | "write" | "publish",
): boolean {
  if (!folders || folders.length === 0) return false;
  const resolvedTarget = resolve(absTarget);
  const normTarget =
    process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
  for (const folder of folders) {
    if (operation !== "read" && folder.mode === "read") {
      continue;
    }
    const baseResolved = resolve(folder.path);
    const normBase =
      process.platform === "win32" ? baseResolved.toLowerCase() : baseResolved;
    const rel = relative(normBase, normTarget);
    if (
      rel === "" ||
      (!rel.startsWith("..") && !rel.includes(`..${sep}`) && !isAbsolute(rel))
    ) {
      return true;
    }
  }
  return false;
}

export function readAgentGovernance(
  db: CriativoDatabase,
  agenteId: string,
): AgentGovernanceState {
  const row = db.connection
    .prepare(
      `SELECT permission_level, allow_new_chat, allow_quick_ack, browser_profile_id, backup_models_json, config_json
       FROM projecao_agentes
       WHERE agente_id = ?
       LIMIT 1;`,
    )
    .get(agenteId) as
    | {
        permission_level?: string | null;
        allow_new_chat?: number | null;
        allow_quick_ack?: number | null;
        browser_profile_id?: string | null;
        backup_models_json?: string | null;
        config_json?: string | null;
      }
    | undefined;

  const perm: PermissionLevel =
    row?.permission_level === "ask" || row?.permission_level === "full"
      ? row.permission_level
      : "workspace";

  let parsedCfg: Record<string, unknown> = {};
  if (row?.config_json) {
    try {
      const p = JSON.parse(row.config_json) as Record<string, unknown>;
      if (p && typeof p === "object") parsedCfg = p;
    } catch {
      parsedCfg = {};
    }
  }

  return {
    agenteId,
    permissionLevel: perm,
    allowNewChat: row?.allow_new_chat !== 0,
    allowQuickAck: row?.allow_quick_ack !== 0,
    browserProfileId: row?.browser_profile_id ?? null,
    backupModels: parseBackupModelsJson(row?.backup_models_json),
    allowedFolders: normalizeAllowedFolders(parsedCfg.allowed_folders),
    autoMemoryEnabled: parsedCfg.auto_memory_enabled !== false,
  };
}

export class PermissionEscalationRequiredError extends Error {
  public readonly code = "permission_ask_required";
  constructor(message: string) {
    super(message);
    this.name = "PermissionEscalationRequiredError";
  }
}

export function assertAgentPermissionForPath(params: {
  rawPath: string;
  workspaceRoot: string;
  permissionLevel: PermissionLevel;
  agenteId: string;
  operation: "read" | "write" | "publish";
  allowedFolders?: readonly AgentAllowedFolder[];
}): void {
  const trimmed = String(params.rawPath ?? "").trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error("Caminho de arquivo inválido.");
  }

  const rootAbs = resolve(params.workspaceRoot);
  const absTarget = isAbsolute(trimmed) ? resolve(trimmed) : resolve(rootAbs, trimmed);

  if (
    params.allowedFolders &&
    params.allowedFolders.length > 0 &&
    isPathInsideAllowedFolders(absTarget, params.allowedFolders, params.operation)
  ) {
    return;
  }

  const relToRoot = relative(rootAbs, absTarget);
  const insideWorkspace =
    relToRoot === "" ||
    (!relToRoot.startsWith("..") && !relToRoot.includes(`..${sep}`) && !isAbsolute(relToRoot));

  if (!insideWorkspace) {
    if (params.permissionLevel === "ask" && params.operation !== "read") {
      throw new PermissionEscalationRequiredError(
        `Nível de permissão 'ask': confirme com o usuário antes de ${params.operation === "publish" ? "publicar" : "gravar"} fora do workspace (${trimmed}).`,
      );
    }
    throw new Error(
      `Acesso bloqueado fora do workspace raiz e das Pastas Autorizadas (${trimmed}) no nível de permissão '${params.permissionLevel}'.`,
    );
  }

  if (params.permissionLevel === "workspace") {
    const allowedWorkspaceRoots = [
      resolve(rootAbs, "conteudos"),
      resolve(rootAbs, "recursos"),
      resolve(rootAbs, "saidas"),
      resolve(rootAbs, "previas"),
      resolve(rootAbs, "dados", "agent-sandbox"),
      resolve(rootAbs, "dados", "agentes", params.agenteId),
    ];
    const inStrictDirs = allowedWorkspaceRoots.some((allowed) => {
      const subRel = relative(allowed, absTarget);
      return (
        subRel === "" ||
        (!subRel.startsWith("..") && !subRel.includes(`..${sep}`) && !isAbsolute(subRel))
      );
    });
    if (!inStrictDirs) {
      throw new Error(
        `Nível de permissão 'workspace': '${trimmed}' está fora de conteudos/, recursos/, saidas/, previas/, dados/agent-sandbox/, dados/agentes/${params.agenteId}/ ou Pastas Autorizadas do agente. Adicione a pasta ou altere a permissão em Controle se necessário.`,
      );
    }
  } else if (params.permissionLevel === "ask" && params.operation !== "read") {
    const allowedWriteRoots = [
      resolve(rootAbs, "conteudos"),
      resolve(rootAbs, "recursos"),
      resolve(rootAbs, "saidas"),
      resolve(rootAbs, "previas"),
    ];
    const inStandardOut = allowedWriteRoots.some((allowed) => {
      const subRel = relative(allowed, absTarget);
      return (
        subRel === "" ||
        (!subRel.startsWith("..") && !subRel.includes(`..${sep}`) && !isAbsolute(subRel))
      );
    });
    if (!inStandardOut) {
      throw new PermissionEscalationRequiredError(
        `Nível de permissão 'ask': operação '${params.operation}' em '${trimmed}' requer confirmação humana.`,
      );
    }
  }
}

export function buildFolderGovernanceContext(
  gov: AgentGovernanceState,
  workspaceRoot: string,
): FolderGovernanceContext {
  return {
    permissionLevel: gov.permissionLevel,
    allowedFolders: gov.allowedFolders,
    workspaceRoot: resolve(workspaceRoot),
  };
}

export function resolveExistingRealPath(targetAbs: string): string {
  const resolved = resolve(targetAbs);
  if (existsSync(resolved)) {
    try {
      return realpathSync(resolved);
    } catch {
      return resolved;
    }
  }
  const pendingSegments: string[] = [];
  let cursor = resolved;
  while (true) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      return resolved;
    }
    pendingSegments.push(basename(cursor));
    cursor = parent;
    if (existsSync(cursor)) {
      try {
        const realAncestor = realpathSync(cursor);
        return join(realAncestor, ...pendingSegments.reverse());
      } catch {
        return resolved;
      }
    }
  }
}

export function resolveRealContainedPath(params: {
  rawPath: string;
  workspaceRoot: string;
  permissionLevel: PermissionLevel;
  agenteId: string;
  operation: "read" | "write" | "publish";
  allowedFolders?: readonly AgentAllowedFolder[];
}): { nominalPath: string; realPath: string } {
  const trimmed = String(params.rawPath ?? "").trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error("Caminho de arquivo inválido.");
  }

  const rootAbs = resolve(params.workspaceRoot);
  const nominalPath = isAbsolute(trimmed) ? resolve(trimmed) : resolve(rootAbs, trimmed);

  if (
    params.operation !== "read" &&
    params.allowedFolders &&
    params.allowedFolders.length > 0 &&
    !isPathInsideAllowedFolders(nominalPath, params.allowedFolders, params.operation) &&
    isPathInsideAllowedFolders(nominalPath, params.allowedFolders, "read")
  ) {
    throw new Error(
      `Acesso bloqueado: Pasta autorizada em modo somente leitura (${trimmed}). Altere o modo para 'leitura e escrita' em Controle se desejar modificar arquivos.`,
    );
  }

  assertAgentPermissionForPath(params);

  const realPath = resolveExistingRealPath(nominalPath);
  const dangerErr = checkDangerousSystemOrCredentialPath(realPath);
  if (dangerErr) {
    throw new Error(`Acesso bloqueado por segurança (caminho real resolvido): ${dangerErr}`);
  }

  const realWorkspaceRoot = resolveExistingRealPath(rootAbs);
  const realAllowedFolders = params.allowedFolders?.map((f) => ({
    ...f,
    path: resolveExistingRealPath(resolve(f.path)),
  }));

  if (
    params.operation !== "read" &&
    realAllowedFolders &&
    realAllowedFolders.length > 0 &&
    !isPathInsideAllowedFolders(realPath, realAllowedFolders, params.operation) &&
    isPathInsideAllowedFolders(realPath, realAllowedFolders, "read")
  ) {
    throw new Error(
      `Acesso bloqueado: Pasta autorizada em modo somente leitura (${trimmed}). Altere o modo para 'leitura e escrita' em Controle se desejar modificar arquivos.`,
    );
  }

  assertAgentPermissionForPath({
    ...params,
    rawPath: realPath,
    workspaceRoot: realWorkspaceRoot,
    allowedFolders: realAllowedFolders,
  });

  return { nominalPath, realPath };
}

export function isProtectedGovernanceRoot(
  realPath: string,
  workspaceRoot: string,
  allowedFolders: readonly AgentAllowedFolder[],
): boolean {
  const normTarget = normalizePathForCompare(resolveExistingRealPath(realPath));
  const rootAbs = resolve(workspaceRoot);
  const protectedCandidates = [
    rootAbs,
    resolve(rootAbs, "recursos"),
    resolve(rootAbs, "saidas"),
    resolve(rootAbs, "previas"),
    resolve(rootAbs, "conteudos"),
    resolve(rootAbs, "dados"),
    ...allowedFolders.map((f) => resolve(f.path)),
  ];
  for (const candidate of protectedCandidates) {
    if (normalizePathForCompare(candidate) === normTarget) return true;
    if (normalizePathForCompare(resolveExistingRealPath(candidate)) === normTarget) return true;
  }
  return false;
}

export function formatAllowedFoldersPromptSection(gov: AgentGovernanceState): string {
  if (gov.allowedFolders.length > 0) {
    const list = gov.allowedFolders
      .map((f) => `\`${f.path}\` (${f.mode === "read" ? "somente leitura" : "leitura e escrita"})`)
      .join(", ");
    return (
      `- Pastas Autorizadas do Agente: ${list}. ` +
      `Use \`fs_list\`, \`fs_read\`, \`fs_mkdir\`, \`fs_move\` e \`fs_delete\` (ou ferramentas nativas equivalentes) respeitando estritamente essas raízes e modos; ` +
      `\`fs_delete\` exige confirmação humana explícita via \`ask_ui\` (\`confirmed_by_human: true\`).`
    );
  }
  if (gov.permissionLevel === "full" || gov.permissionLevel === "ask") {
    return (
      `- Nível de permissão do agente: \`${gov.permissionLevel}\`. Ferramentas \`fs_*\` estão disponíveis via \`tool_search\`/\`tool_call\`; ` +
      `\`fs_delete\` exige confirmação humana obrigatória (\`confirmed_by_human: true\`).`
    );
  }
  return (
    `- Pastas Autorizadas externas: nenhuma configurada. Se o usuário pedir acesso a pastas como Downloads/Documentos, ` +
    `chame \`request_folder_access\` (via \`tool_call\`) com o caminho absoluto e \`mode\` ('read' ou 'read_write'); ` +
    `assim que o usuário aprovar, \`fs_list\` e \`fs_read\` ficam liberados imediatamente no mesmo turno.`
  );
}
