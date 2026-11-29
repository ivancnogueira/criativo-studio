import type { ToolDefinition } from "@criativo/contracts";
import { getToolGuidanceForNames } from "./tool-guidance-registry.ts";
import { rankToolsBm25 } from "./tool-search-synonyms.ts";

export interface IndexedToolSummary {
  name: string;
  origin: "native" | "mcp";
  category: string;
  summary: string;
  definition: ToolDefinition;
  paramKeys?: string[];
}

export const LAZY_META_TOOL_NAMES = new Set(["tool_search", "tool_describe", "tool_call"]);

/**
 * Núcleo mínimo de ferramentas expostas diretamente quando o roteamento preguiçoso está ativo.
 * Mantém ferramentas essenciais de interação, memória e controle assíncrono de longa duração.
 */
export const DEFAULT_CORE_EXPOSED_TOOLS = new Set<string>([
  "load_skill",
  "ask_user",
  "ask_ui",
  "attach_files_to_response",
  "list_agents",
  "send_message",
  "enviar_mensagem_agente",
  "handoff_agente",
  "start_task",
  "wait_for",
  "send_acknowledge_request",
  "send_ui_block",
  "memory_recall",
  "remember",
  "forget_memory",
  "buscar_memorias",
  "salvar_memoria",
  "pesquisar_historico",
  "generate_image",
  "request_api_key",
  "schedule_wakeup",
  "list_wakeups",
  "cancel_wakeup",
  "start_background_job",
  "list_background_jobs",
  "get_background_job",
  "cancel_background_job",
]);

export const LAZY_META_TOOLS_SCHEMA: ToolDefinition[] = [
  {
    name: "tool_search",
    description:
      "Busca ferramentas secundárias (nativas ou MCP) por palavra-chave (`query` ou `queries`) ou categoria. Retorna resumos curtos e, para os até 3 melhores matches fortes, já inclui `inputSchema` + guia de uso.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Palavra-chave da ação desejada." },
        queries: {
          type: "array",
          items: { type: "string" },
          description: "Lista opcional de consultas curtas (alternativa a `query`).",
        },
        categoria: { type: "string", description: "Filtro opcional (browser, meta, workflow, rotina, arquivos, mcp, midia, dados)." },
        limite: { type: "number", description: "Máximo de resultados (padrão 5, máximo 10)." },
      },
    },
  },
  {
    name: "tool_describe",
    description: "Carrega schema JSON completo e guia de uso para 1 ou até 10 ferramentas encontradas via tool_search (`tool_name`, `name` ou `names`).",
    parameters: {
      type: "object",
      properties: {
        tool_name: { type: "string", description: "Nome exato da ferramenta." },
        name: { type: "string", description: "Alias opcional para tool_name." },
        names: {
          type: "array",
          items: { type: "string" },
          description: "Lista com até 10 nomes exatos de ferramentas.",
        },
      },
    },
  },
  {
    name: "tool_call",
    description:
      "Executa uma ferramenta secundária autorizada pelo nome (`tool_name` ou `name`) e argumentos JSON, respeitando todas as permissões do agente.",
    parameters: {
      type: "object",
      properties: {
        tool_name: { type: "string", description: "Nome exato da ferramenta." },
        name: { type: "string", description: "Alias opcional para tool_name." },
        arguments: { type: "object", description: "Objeto JSON com os parâmetros da ferramenta." },
        arguments_json: { type: "string", description: "JSON opcional." },
      },
    },
  },
];

function inferToolCategory(name: string): string {
  const lower = name.toLowerCase();
  if (lower.startsWith("mcp_")) return "mcp";
  if (lower.includes("browser") || lower.includes("url") || lower.includes("cua_")) return "browser";
  if (lower.includes("meta_") || lower.includes("instagram")) return "meta";
  if (lower.includes("workflow")) return "workflow";
  if (
    lower.includes("rotina") ||
    lower.includes("routine") ||
    lower.includes("wakeup") ||
    lower.includes("background_job")
  ) {
    return "rotina";
  }
  if (lower.includes("whatsapp") || lower.startsWith("messaging_")) return "whatsapp";
  if (lower.includes("tabela") || lower.includes("table") || lower.includes("sql") || lower.includes("_data")) return "dados";
  if (lower.includes("image") || lower.includes("video") || lower.includes("remotion") || lower.includes("ffmpeg")) return "midia";
  if (lower.startsWith("fs_") || lower.includes("library_folders")) return "arquivos";
  return "geral";
}

function extractToolParamKeys(tool: ToolDefinition): string[] {
  const props = (tool.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return [];
  return Object.keys(props);
}

function summarizeOneLine(text: string): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= 120) return clean;
  return `${clean.slice(0, 117)}...`;
}

export class LazyToolRouter {
  private readonly index = new Map<string, IndexedToolSummary>();
  private readonly orderedEntries: IndexedToolSummary[] = [];
  private readonly coreNames: Set<string>;
  private readonly threshold: number;
  private readonly enabled: boolean;

  constructor(
    authorizedTools: ToolDefinition[],
    options: {
      coreNames?: Set<string>;
      threshold?: number;
      enabled?: boolean;
    } = {}
  ) {
    this.coreNames = options.coreNames ?? DEFAULT_CORE_EXPOSED_TOOLS;
    this.threshold = Math.max(1, options.threshold ?? 12);
    this.enabled = options.enabled !== false;

    for (const tool of authorizedTools) {
      if (!tool?.name || LAZY_META_TOOL_NAMES.has(tool.name) || this.index.has(tool.name)) {
        continue;
      }
      const entry: IndexedToolSummary = {
        name: tool.name,
        origin: tool.name.startsWith("mcp_") ? "mcp" : "native",
        category: inferToolCategory(tool.name),
        summary: summarizeOneLine(tool.description || tool.name),
        definition: tool,
        paramKeys: extractToolParamKeys(tool),
      };
      this.index.set(tool.name, entry);
      this.orderedEntries.push(entry);
    }
  }

  public isLazyActive(): boolean {
    return this.enabled && this.orderedEntries.length > this.threshold;
  }

  public getTotalIndexed(): number {
    return this.orderedEntries.length;
  }

  /**
   * Índice compacto das ferramentas secundárias agrupadas por categoria (`cat{a,b};cat2{c}`),
   * preservando categorias inteiras até `maxChars` sem truncar identificadores no meio.
   */
  public formatCatalogIndex(maxChars = 2400): string {
    const groups = new Map<string, string[]>();
    for (const entry of this.orderedEntries) {
      if (this.coreNames.has(entry.name)) continue;
      const list = groups.get(entry.category) ?? [];
      list.push(entry.name);
      groups.set(entry.category, list);
    }
    if (groups.size === 0) return "";

    const orderedGroups = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const segments: string[] = [];
    let currentLen = 0;
    let remainingTools = 0;

    for (let i = 0; i < orderedGroups.length; i += 1) {
      const [cat, names] = orderedGroups[i]!;
      const seg = `${cat}{${names.join(",")}}`;
      const sepLen = segments.length > 0 ? 1 : 0;
      const tailReserve = i < orderedGroups.length - 1 ? 10 : 0;
      if (currentLen + sepLen + seg.length + tailReserve <= maxChars) {
        segments.push(seg);
        currentLen += sepLen + seg.length;
      } else {
        for (let j = i; j < orderedGroups.length; j += 1) {
          remainingTools += orderedGroups[j]![1].length;
        }
        break;
      }
    }

    if (remainingTools > 0) {
      segments.push(`...(+${remainingTools})`);
    }
    return segments.join(";");
  }

  /**
   * Retorna todas as tools se estiver abaixo do limiar (ou desativado),
   * ou apenas o conjunto core + (`tool_search`, `tool_describe`, `tool_call`).
   */
  public selectExposedTools(options?: {
    includeCatalogInSearch?: boolean;
    maxCatalogChars?: number;
  }): ToolDefinition[] {
    if (!this.isLazyActive()) {
      return this.orderedEntries.map((e) => e.definition);
    }

    const exposed: ToolDefinition[] = [];
    for (const entry of this.orderedEntries) {
      if (this.coreNames.has(entry.name)) {
        exposed.push(entry.definition);
      }
    }

    const includeCatalog = options?.includeCatalogInSearch !== false;
    const catalogIndex = includeCatalog ? this.formatCatalogIndex(options?.maxCatalogChars ?? 2400) : "";
    const metaTools = LAZY_META_TOOLS_SCHEMA.map((t) =>
      t.name === "tool_search" && catalogIndex
        ? { ...t, description: `${t.description} Catalogo: ${catalogIndex}` }
        : t
    );
    return [...exposed, ...metaTools];
  }

  public search(params: {
    query?: string;
    queries?: string[];
    categoria?: string;
    limite?: number;
  }): Array<{
    name: string;
    origin: "native" | "mcp";
    category: string;
    summary: string;
    inputSchema?: ToolDefinition["parameters"];
  }> {
    const queryStrings = [
      ...(typeof params.query === "string" ? [params.query] : []),
      ...(Array.isArray(params.queries) ? params.queries.filter((q): q is string => typeof q === "string") : []),
    ];
    const catFilter = params.categoria?.trim().toLowerCase();
    const limit = Math.max(1, Math.min(10, Number(params.limite) || 5));

    const candidates = this.orderedEntries
      .filter((entry) => !catFilter || entry.category === catFilter)
      .map((entry) => ({
        entry,
        name: entry.name,
        category: entry.category,
        summary: entry.summary,
        paramKeys: entry.paramKeys ?? [],
      }));

    const ranked = rankToolsBm25(candidates, queryStrings, { limit });
    let strongIncluded = 0;
    return ranked.map(({ doc, strong }) => {
      const { entry } = doc;
      const includeSchema = (strong || strongIncluded === 0) && strongIncluded < 3;
      if (includeSchema) {
        strongIncluded += 1;
      }
      return {
        name: entry.name,
        origin: entry.origin,
        category: entry.category,
        summary: entry.summary,
        ...(includeSchema ? { inputSchema: entry.definition.parameters } : {}),
      };
    });
  }

  public describe(toolName: string): ToolDefinition {
    const clean = String(toolName ?? "").trim();
    const found = this.index.get(clean);
    if (!found) {
      throw new Error(
        `[CRV-AUTH-002] Ferramenta '${clean}' não está disponível ou não autorizada para este agente.`
      );
    }
    return found.definition;
  }

  public describeMany(toolNames: string[]): {
    schemas: ToolDefinition[];
    guidance: string[];
  } {
    const uniqueNames = Array.from(
      new Set(toolNames.map((n) => String(n ?? "").trim()).filter(Boolean))
    ).slice(0, 10);
    const schemas = uniqueNames.map((n) => this.describe(n));
    return {
      schemas,
      guidance: getToolGuidanceForNames(uniqueNames),
    };
  }

  public validateCall(toolName: string, rawArgs: unknown): {
    toolName: string;
    arguments: Record<string, unknown>;
  } {
    const cleanTarget = String(toolName ?? "").trim();
    if (LAZY_META_TOOL_NAMES.has(cleanTarget)) {
      throw new Error(`Chamada recursiva proibida para meta-ferramenta '${cleanTarget}'.`);
    }
    const def = this.describe(cleanTarget);
    const args =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    const requiredFields = Array.isArray((def.parameters as { required?: unknown })?.required)
      ? ((def.parameters as { required: string[] }).required)
      : [];
    for (const reqField of requiredFields) {
      if (args[reqField] === undefined) {
        throw new Error(`Parâmetro obrigatório ausente para '${def.name}': '${reqField}'.`);
      }
    }
    return { toolName: def.name, arguments: args };
  }

  public async executeMetaTool(
    metaName: string,
    rawArgs: Record<string, unknown>,
    dispatchFn: (targetToolName: string, targetArgs: Record<string, unknown>) => Promise<unknown>
  ): Promise<unknown> {
    if (metaName === "tool_search") {
      const results = this.search({
        query: typeof rawArgs.query === "string" ? rawArgs.query : undefined,
        queries: Array.isArray(rawArgs.queries)
          ? rawArgs.queries.filter((q): q is string => typeof q === "string")
          : undefined,
        categoria: typeof rawArgs.categoria === "string" ? rawArgs.categoria : undefined,
        limite: typeof rawArgs.limite === "number" ? rawArgs.limite : undefined,
      });
      const schemaNames = results.filter((r) => Boolean(r.inputSchema)).map((r) => r.name);
      const guidance = getToolGuidanceForNames(schemaNames);
      if (results.length === 0) {
        const sugestaoCategorias: Record<string, number> = {};
        for (const entry of this.orderedEntries) {
          sugestaoCategorias[entry.category] = (sugestaoCategorias[entry.category] ?? 0) + 1;
        }
        return {
          ok: true,
          total_indexed: this.orderedEntries.length,
          resultados: results,
          sugestao_categorias: sugestaoCategorias,
          call_instruction:
            "Nenhum resultado encontrado. Consulte os nomes exatos listados em `Catalogo:` na descrição de `tool_search` ou pesquise por uma das categorias em `sugestao_categorias` (para operações `fs_*` em pastas externas, solicite autorização de Pasta Autorizada ao usuário).",
        };
      }
      return {
        ok: true,
        total_indexed: this.orderedEntries.length,
        resultados: results,
        ...(guidance.length > 0 ? { guidance } : {}),
        call_instruction: "Execute ferramentas encontradas usando `tool_call` com `tool_name` (ou `name`) e `arguments`.",
      };
    }

    if (metaName === "tool_describe") {
      const rawNames = Array.isArray(rawArgs.names)
        ? rawArgs.names.map(String)
        : [String(rawArgs.tool_name ?? rawArgs.name ?? "")];
      if (rawNames.length === 1) {
        const schema = this.describe(rawNames[0]!);
        const guidance = getToolGuidanceForNames([schema.name]);
        return { ok: true, schema, ...(guidance.length > 0 ? { guidance } : {}) };
      }
      const multi = this.describeMany(rawNames);
      return { ok: true, schemas: multi.schemas, ...(multi.guidance.length > 0 ? { guidance: multi.guidance } : {}) };
    }

    if (metaName === "tool_call") {
      const targetName = String(rawArgs.tool_name ?? rawArgs.name ?? rawArgs.tool ?? "");
      let effectiveArgs: unknown = rawArgs.arguments;
      if (typeof effectiveArgs === "string") {
        const trimmedJson = effectiveArgs.trim();
        if (trimmedJson) {
          try {
            effectiveArgs = JSON.parse(trimmedJson);
          } catch {
            throw new Error("JSON inválido fornecido em 'arguments'.");
          }
        } else {
          effectiveArgs = undefined;
        }
      }
      const hasEmptyArgsObj =
        Boolean(effectiveArgs) &&
        typeof effectiveArgs === "object" &&
        !Array.isArray(effectiveArgs) &&
        Object.keys(effectiveArgs as Record<string, unknown>).length === 0;
      if (effectiveArgs === undefined || hasEmptyArgsObj) {
        const rawJsonFallback =
          typeof rawArgs.arguments_json === "string"
            ? rawArgs.arguments_json
            : typeof rawArgs.args_json === "string"
              ? rawArgs.args_json
              : "";
        if (rawJsonFallback.trim()) {
          try {
            effectiveArgs = JSON.parse(rawJsonFallback.trim());
          } catch {
            throw new Error("JSON inválido fornecido em 'arguments_json'.");
          }
        }
      }
      const validated = this.validateCall(targetName, effectiveArgs);
      return await dispatchFn(validated.toolName, validated.arguments);
    }

    throw new Error(`Meta-ferramenta desconhecida: ${metaName}`);
  }
}
