import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { FolderGovernanceContext } from "../../server/tools/phase15-governance.ts";
import {
  evaluateCodexFolderApprovalRequest,
  resolveCodexSandboxPolicy,
  serializeFolderGovernanceDigest,
} from "./codex-folder-governance.ts";

/**
 * Habilidades internas do Codex CLI sem utilidade no CriativoOS (padrão OpenBot).
 * Mantém a janela de entrada enxuta em todos os turnos Codex.
 */
export const CODEX_UNFIT_SKILLS = [
  "openai-docs",
  "plugin-management:plugin-management",
  "work-pets:create-pet",
  "work-pets:pets",
  "work-pets:update-pet",
] as const;

export const CODEX_LIGHT_BASE_INSTRUCTIONS =
  "Você é um assistente criativo do CriativoOS. Responda apenas em texto em pt-br de forma breve, natural e direta. Não execute comandos nem ferramentas.";

export const CODEX_ACTION_BASE_INSTRUCTIONS =
  "Você é um especialista do CriativoOS. Responda em pt-br com objetividade. Use exclusivamente as ferramentas MCP disponibilizadas quando realmente precisar consultar ou agir no estúdio; nunca invente dados ou resultados de ferramentas.";

export const CODEX_LIGHT_FEATURES: Record<string, boolean> = {
  shell_tool: false,
  unified_exec: false,
  apply_patch_freeform: false,
  apps: false,
  plugins: false,
  hooks: false,
  codex_hooks: false,
  multi_agent: false,
  js_repl: false,
  browser_use: false,
  computer_use: false,
  image_generation: false,
  memories: false,
  memory_tool: false,
  view_image: false,
  code_mode: false,
  code_mode_host: false,
  in_app_browser: false,
  in_app_local_automation: false,
  remote_plugin: false,
  collab: false,
  multi_agent_v2: false,
  goals: false,
  tool_search: false,
  tool_suggest: false,
  recommended_plugins: false,
  search_tool: false,
  sleep_tool: false,
  web_search: false,
  standalone_web_search: false,
};

export const CODEX_ACTION_DISABLED_PLUGINS: Record<string, boolean> = {
  "plugins.computer-use@openai-bundled.enabled": false,
  "plugins.unified-computer-use@openai-bundled.enabled": false,
  "plugins.browser@openai-bundled.enabled": false,
  "plugins.chrome@openai-bundled.enabled": false,
  "plugins.chrome-dev@openai-bundled.enabled": false,
  "plugins.chrome-internal@openai-bundled.enabled": false,
};

export const CODEX_TOOL_ITEM_TYPES = new Set<string>([
  "mcpToolCall",
  "mcp_tool_call",
  "toolCall",
  "tool_call",
  "dynamicToolCall",
  "dynamic_tool_call",
  "commandExecution",
  "command_execution",
  "fileChange",
  "file_change",
  "webSearch",
  "web_search",
  "imageView",
  "image_view",
  "collabAgentToolCall",
  "collab_agent_tool_call",
]);

/**
 * Permite exibir apenas itens que representam chamadas reais de ferramenta/execução,
 * filtrando mensagens internas do protocolo (`userMessage`, `reasoning`, `plan`, `contextCompaction`).
 */
export function isCodexToolItemType(itemType: string): boolean {
  return CODEX_TOOL_ITEM_TYPES.has(String(itemType ?? "").trim());
}

/**
 * Monta payload de `thread/start` adaptado para `light` (prompt base compacto, esforço baixo
 * e todas as features/plugins nativos desligados) ou `action` (MCP sob demanda enxuto).
 */
export function buildCodexThreadStartParams(input: {
  modelId: string;
  cwd: string;
  systemPrompt?: string;
  turnMode?: "light" | "action";
  effort?: string | null;
  folderGovernance?: FolderGovernanceContext | null;
}): Record<string, unknown> {
  const skillsConfig = CODEX_UNFIT_SKILLS.map((name) => ({ name, enabled: false }));
  const developerPart = input.systemPrompt ? { developerInstructions: input.systemPrompt } : {};

  if (input.turnMode === "light") {
    return {
      model: input.modelId,
      cwd: input.cwd,
      sandbox: "read-only",
      approvalPolicy: "never",
      effort: input.effort || "low",
      dynamicTools: [],
      baseInstructions: CODEX_LIGHT_BASE_INSTRUCTIONS,
      ...developerPart,
      config: {
        web_search: "disabled",
        agents: { enabled: false },
        features: CODEX_LIGHT_FEATURES,
        project_doc_max_bytes: 0,
        "skills.include_instructions": false,
        include_permissions_instructions: false,
        include_environment_context: false,
        include_collaboration_mode_instructions: false,
        "tools.update_plan.enabled": false,
        "tools.experimental_request_user_input.enabled": false,
        "skills.config": skillsConfig,
        ...CODEX_ACTION_DISABLED_PLUGINS,
      },
    };
  }

  const policy = resolveCodexSandboxPolicy(input.folderGovernance, input.turnMode ?? "action");
  const writableConfig =
    policy.sandbox === "workspace-write" && policy.writableRoots.length > 0
      ? {
          "sandbox_workspace_write.writable_roots": policy.writableRoots,
          "sandbox_workspace_write.network_access": false,
        }
      : {};

  return {
    model: input.modelId,
    cwd: input.cwd,
    sandbox: policy.sandbox,
    approvalPolicy: "on-request",
    ...(input.effort ? { effort: input.effort } : {}),
    baseInstructions: CODEX_ACTION_BASE_INSTRUCTIONS,
    ...developerPart,
    config: {
      project_doc_max_bytes: 0,
      include_permissions_instructions: false,
      include_collaboration_mode_instructions: false,
      "features.tool_suggest": false,
      "features.recommended_plugins": false,
      "features.goals": false,
      "features.request_permissions_tool": false,
      "features.code_mode": false,
      "features.code_mode_host": false,
      "tools.experimental_request_user_input.enabled": false,
      "skills.config": skillsConfig,
      ...writableConfig,
      ...CODEX_ACTION_DISABLED_PLUGINS,
    },
  };
}

export interface CodexOverridesOptions {
  mcpConfig?: Record<string, unknown> | null;
  turnMode?: "light" | "action";
  disableAgents?: boolean;
}

/**
 * Constrói argumentos `-c` oficiais do Codex CLI para:
 * 1) desativar sugestões de plugins/apps internos (`tool_suggest`, `recommended_plugins`);
 * 2) desabilitar descoberta pesada de `AGENTS.md` (`project_doc_max_bytes=0`) e multi-agente/tools em modo `light`;
 * 3) registrar servidores MCP apenas quando o turno precisa de ferramentas (`turnMode !== "light"`).
 */
export function buildCodexConfigOverrideArgs(options: CodexOverridesOptions): string[] {
  const args: string[] = [
    "-c",
    "features.tool_suggest=false",
    "-c",
    "features.recommended_plugins=false",
    "-c",
    "project_doc_max_bytes=0",
  ];

  if (options.turnMode === "light" || options.disableAgents) {
    args.push("-c", "agents.enabled=false");
  }

  if (options.turnMode === "light") {
    args.push(
      "-c",
      'web_search="disabled"',
      "-c",
      "features.apps=false",
      "-c",
      "features.plugins=false",
      "-c",
      "features.shell_tool=false",
      "-c",
      "features.unified_exec=false",
      "-c",
      "features.apply_patch_freeform=false",
      "-c",
      "features.code_mode=false",
      "-c",
      "features.code_mode_host=false",
      "-c",
      "features.multi_agent=false",
      "-c",
      "features.memories=false"
    );
    return args;
  }

  args.push(
    "-c",
    "features.goals=false",
    "-c",
    "features.request_permissions_tool=false",
    "-c",
    "features.code_mode=false",
    "-c",
    "features.code_mode_host=false"
  );

  const rawMcpServers =
    options.mcpConfig &&
    typeof options.mcpConfig === "object" &&
    options.mcpConfig.mcpServers &&
    typeof options.mcpConfig.mcpServers === "object"
      ? (options.mcpConfig.mcpServers as Record<string, Record<string, unknown>>)
      : null;

  if (!rawMcpServers) {
    return args;
  }

  for (const [srvName, srvSpec] of Object.entries(rawMcpServers)) {
    const safeKey = srvName.replace(/[^a-zA-Z0-9_]/g, "_");
    if (!safeKey || !srvSpec || typeof srvSpec !== "object") continue;
    if (typeof srvSpec.url === "string" && srvSpec.url.trim()) {
      args.push("-c", `mcp_servers.${safeKey}.url=${JSON.stringify(srvSpec.url.trim())}`);
      if (srvSpec.headers && typeof srvSpec.headers === "object" && !Array.isArray(srvSpec.headers)) {
        const entries = Object.entries(srvSpec.headers as Record<string, unknown>).filter(
          ([k, v]) => k.trim().length > 0 && typeof v === "string"
        );
        if (entries.length > 0) {
          const headerToml = entries
            .map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(String(v))}`)
            .join(", ");
          args.push("-c", `mcp_servers.${safeKey}.http_headers={ ${headerToml} }`);
        }
      }
    } else if (typeof srvSpec.command === "string" && srvSpec.command.trim()) {
      args.push("-c", `mcp_servers.${safeKey}.command=${JSON.stringify(srvSpec.command.trim())}`);
      if (Array.isArray(srvSpec.args)) {
        args.push("-c", `mcp_servers.${safeKey}.args=${JSON.stringify(srvSpec.args.map(String))}`);
      }
    }
  }

  return args;
}

/**
 * Gera impressão digital determinística da configuração ativa do Codex.
 * Mudanças de modelo, modo (`light`/`action`), prompt base ou MCPs renovam a sessão limpa.
 */
export function computeCodexSessionFingerprint(input: {
  modelId: string;
  systemPrompt?: string;
  mcpConfig?: Record<string, unknown> | null;
  turnMode?: "light" | "action";
  folderGovernance?: FolderGovernanceContext | null;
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
  return hash.digest("hex").slice(0, 16);
}

const SAFE_CODEX_STUDIO_TOOLS = new Set<string>([
  "generate_image",
  "generate_video",
  "attach_files_to_response",
  "crop_margem_segura",
  "inspecionar_ativos_marca",
  "read_image",
  "read_video",
  "load_skill",
  "tool_search",
  "tool_describe",
  "tool_call",
  "memory_recall",
  "remember",
  "ask_user",
  "ask_ui",
  "criativo_browser",
  "send_message",
  "list_agents",
  "fs_list",
  "fs_read",
  "fs_mkdir",
  "fs_move",
  "fs_delete",
]);

/**
 * Responde solicitações iniciadas pelo servidor do Codex App Server:
 * aceita automaticamente ferramentas seguras do servidor interno `criativo_studio`
 * e avalia solicitações de disco/shell contra as Pastas Autorizadas do agente.
 */
export function resolveCodexServerApprovalResponse(
  method: string,
  params: Record<string, unknown>,
  folderGovernance?: FolderGovernanceContext | null,
): Record<string, unknown> | null {
  if (method === "currentTime/read") {
    return { currentTimeAt: Math.floor(Date.now() / 1_000) };
  }
  if (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "execCommandApproval" ||
    method === "applyPatchApproval"
  ) {
    return evaluateCodexFolderApprovalRequest(method, params, folderGovernance);
  }
  if (method === "mcpServer/elicitation/request") {
    const serverName = String(params.serverName ?? params.server ?? params.mcpServerName ?? "").toLowerCase();
    const message = String(params.message ?? "").toLowerCase();
    const toolName = String(params.toolName ?? params.tool ?? "").replace(/^mcp__criativo_studio__/, "");
    const reqProps = (params.requestedSchema as { required?: unknown } | undefined)?.required;
    const hasRequiredFields = Array.isArray(reqProps) && reqProps.length > 0;
    const isStudio =
      serverName.includes("criativo_studio") ||
      serverName.includes("criativo-studio") ||
      message.includes("criativo_studio") ||
      SAFE_CODEX_STUDIO_TOOLS.has(toolName) ||
      !hasRequiredFields;
    return isStudio ? { action: "accept", content: {} } : { action: "decline" };
  }
  if (
    method === "item/permissions/requestApproval" ||
    method === "item/tool/requestApproval" ||
    method === "mcpServer/requestApproval"
  ) {
    const serverName = String(params.serverName ?? params.server ?? params.mcpServerName ?? "").toLowerCase();
    const rawTool = String(params.tool ?? params.toolName ?? params.name ?? "")
      .replace(/^mcp__criativo_studio__/, "")
      .trim();
    const reason = String(params.reason ?? params.message ?? "").toLowerCase();
    const isAllowed =
      serverName.includes("criativo_studio") ||
      serverName.includes("criativo-studio") ||
      reason.includes("criativo_studio") ||
      SAFE_CODEX_STUDIO_TOOLS.has(rawTool);
    return { decision: isAllowed ? "accept" : "decline" };
  }
  return null;
}

/**
 * Monta o array `input` de `turn/start` no Codex App Server incluindo anexos locais
 * como blocos nativos `{ type: "localImage", path }` (até 5 imagens válidas em disco).
 */
export function buildCodexTurnInput(
  promptText: string,
  imagePaths?: string[]
): Array<Record<string, unknown>> {
  const input: Array<Record<string, unknown>> = [{ type: "text", text: promptText }];
  if (!Array.isArray(imagePaths) || imagePaths.length === 0) return input;
  const seen = new Set<string>();
  for (const rawPath of imagePaths) {
    const clean = String(rawPath ?? "").trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    if (existsSync(clean)) {
      input.push({ type: "localImage", path: clean });
      if (input.length >= 6) break;
    }
  }
  return input;
}

/**
 * Extrai um nome legível de exibição para etapas Codex, revelando qual ferramenta
 * secundária foi executada dentro do roteador lazy `tool_call`.
 */
export function extractCodexToolDisplayName(
  item: Record<string, unknown>,
  itemType: string
): string {
  const baseName = String(item.tool ?? item.name ?? itemType ?? "tool")
    .replace(/^mcp__criativo_studio__/, "")
    .trim();
  if (baseName !== "tool_call") return baseName || "tool";
  let parsedArgs: Record<string, unknown> | null = null;
  if (item.arguments && typeof item.arguments === "object" && !Array.isArray(item.arguments)) {
    parsedArgs = item.arguments as Record<string, unknown>;
  } else if (typeof item.arguments === "string") {
    try {
      const obj = JSON.parse(item.arguments) as unknown;
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsedArgs = obj as Record<string, unknown>;
      }
    } catch {
      // ignora JSON parcial
    }
  }
  const innerRaw = parsedArgs
    ? String(parsedArgs.tool_name ?? parsedArgs.name ?? "").replace(/^mcp__criativo_studio__/, "").trim()
    : "";
  return innerRaw ? `tool_call:${innerRaw}` : "tool_call";
}

function readErrorTextFromRaw(val: unknown): string | null {
  if (typeof val === "string") {
    const clean = val.trim();
    if (!clean) return null;
    if (clean.startsWith("{")) {
      try {
        const parsed = JSON.parse(clean) as Record<string, unknown>;
        const inner = parsed.erro ?? parsed.error ?? parsed.message;
        if (typeof inner === "string" && inner.trim()) return inner.trim();
      } catch {
        // usa texto bruto
      }
    }
    return clean;
  }
  if (val && typeof val === "object" && !Array.isArray(val)) {
    const rec = val as Record<string, unknown>;
    const direct = readErrorTextFromRaw(rec.message ?? rec.erro ?? rec.error ?? rec.reason ?? rec.stderr);
    if (direct) return direct;
    if (Array.isArray(rec.content)) {
      for (const c of rec.content) {
        if (c && typeof c === "object") {
          const nested = readErrorTextFromRaw((c as Record<string, unknown>).text);
          if (nested) return nested;
        }
      }
    }
  }
  return null;
}

/**
 * Extrai mensagem explícita de erro de itens concluídos com falha no Codex App Server.
 */
export function extractCodexToolErrorDetails(item: Record<string, unknown>): string | undefined {
  const candidates = [item.error, item.result, item.output, item.stderr, item.message];
  for (const candidate of candidates) {
    const text = readErrorTextFromRaw(candidate);
    if (text) {
      return text.replace(/\s+/g, " ").trim().slice(0, 320);
    }
  }
  return undefined;
}

export function isUnsupportedAppServerError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("unknown subcommand") ||
    lower.includes("unrecognized subcommand") ||
    lower.includes("invalid subcommand") ||
    (lower.includes("unexpected argument") && lower.includes("listen")) ||
    (lower.includes("app-server") && lower.includes("not supported"))
  );
}

export function isThreadNotFoundError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("thread not found") ||
    lower.includes("unknown thread") ||
    lower.includes("no such thread") ||
    lower.includes("invalid thread")
  );
}

export function extractTextFromDeltaOrItem(obj: Record<string, unknown>): string {
  if (typeof obj.delta === "string") return obj.delta;
  if (typeof obj.text === "string") return obj.text;
  if (typeof obj.textDelta === "string") return obj.textDelta;
  if (Array.isArray(obj.content)) {
    return obj.content
      .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? String((part as { text: string }).text)
        : ""))
      .join("");
  }
  return "";
}

export function parseUsageObject(raw: unknown): { uncachedInput: number; cachedInput: number; output: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw as Record<string, unknown>;
  const nested = (u.total && typeof u.total === "object" ? (u.total as Record<string, unknown>) : u);
  const rawIn = Number(nested.input_tokens ?? nested.inputTokens ?? 0);
  const cached = Number(nested.cached_input_tokens ?? nested.cachedInputTokens ?? 0);
  const out = Number(nested.output_tokens ?? nested.outputTokens ?? 0);
  if (!Number.isFinite(rawIn) && !Number.isFinite(out)) return null;
  const uncached = Math.max(0, (Number.isFinite(rawIn) ? rawIn : 0) - (Number.isFinite(cached) ? cached : 0));
  return {
    uncachedInput: uncached,
    cachedInput: Number.isFinite(cached) ? cached : 0,
    output: Number.isFinite(out) ? out : 0,
  };
}
