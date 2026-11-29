import type { CanalNavegadorModo, ToolDefinition } from "@criativo/contracts";
import type { StudioExtensionToolDeps } from "../../server/tools/phase10-tools-schema.ts";
import { readStringArg, readStringArrayArg } from "../../server/tools/studio-tool-helpers.ts";
import {
  createCustomAgentRecord,
  createTeamChannelRecord,
  deleteAgentRecord,
  readAgentProfile,
  updateAgentProfile,
  updateAgentsBatch,
} from "./agent-creator-service.ts";

export const AGENT_CREATOR_TOOLS_SCHEMA: ToolDefinition[] = [
  {
    name: "create_agent",
    description:
      "Cria um novo Criativo (agente customizado) com acesso seguro restrito ao workspace por padrão. Se o agente precisar acessar pastas fora do workspace, informe 'requer_pasta_externa' e peça aprovação humana explícita.",
    parameters: {
      type: "object",
      properties: {
        nome: { type: "string", description: "Nome de exibição do novo Criativo." },
        papel: { type: "string", description: "Resumo curto do papel/especialidade do agente." },
        prompt_base: { type: "string", description: "Instruções completas (system prompt) do agente." },
        modelo_padrao: { type: "string", description: "ID opcional do modelo; se omitido usa o melhor modelo disponível." },
        effort: { type: "string", enum: ["baixo", "medio", "alto", "extra_alto"], description: "Nível de raciocínio (padrão 'alto')." },
        pasta: { type: "string", description: "Nome da pasta na barra lateral (padrão 'Agentes Customizados')." },
        section_id: { type: "string", description: "ID opcional de seção criada via create_section." },
        avatar_shape: { type: "string", enum: ["hex", "blob", "pill", "triangle", "diamond", "cloud", "rounded_square", "octo"] },
        avatar_color: { type: "string", description: "Cor hex do avatar (ex.: '#38bdf8')." },
        avatar_style: { type: "string", enum: ["classic", "plush", "cartoon", "robots", "personas", "pets", "monsters"] },
        skills_sugeridas: { type: "array", items: { type: "string" }, description: "Slugs de habilidades existentes para vincular automaticamente." },
        requer_pasta_externa: { type: "string", description: "Opcional: pasta fora do workspace necessária (ex.: 'Downloads'). Nunca libera sem aprovação humana." },
      },
      required: ["nome", "papel", "prompt_base"],
    },
  },
  {
    name: "read_agent",
    description: "Lê o perfil completo, modelo, pasta, habilidades vinculadas e governança segura de um agente (ou do próprio agente atual se omitido).",
    parameters: {
      type: "object",
      properties: {
        agente_id: { type: "string", description: "ID, nome ou @apelido do agente. Omitir consulta o agente atual." },
      },
    },
  },
  {
    name: "update_agent",
    description:
      "Atualiza perfil, instruções, modelo, avatar ou pasta de um agente existente. Bloqueado para ampliar acesso fora do workspace ou ativar Computer Use sem aprovação humana.",
    parameters: {
      type: "object",
      properties: {
        agente_id: { type: "string", description: "ID, nome ou @apelido do agente alvo." },
        nome: { type: "string" },
        papel: { type: "string" },
        prompt_base: { type: "string" },
        modelo_padrao: { type: "string" },
        effort: { type: "string", enum: ["baixo", "medio", "alto", "extra_alto"] },
        pasta: { type: "string" },
        section_id: { type: "string", description: "ID da seção na sidebar (ou vazio para remover)." },
        avatar_shape: { type: "string", enum: ["hex", "blob", "pill", "triangle", "diamond", "cloud", "rounded_square", "octo"] },
        avatar_color: { type: "string" },
        avatar_style: { type: "string", enum: ["classic", "plush", "cartoon", "robots", "personas", "pets", "monsters"] },
        permission_level: { type: "string", enum: ["workspace"], description: "Somente 'workspace' pode ser definido via ferramenta." },
        cua_enabled: { type: "boolean", description: "Somente false (desativar) é permitido via ferramenta." },
        notification_level: { type: "string", enum: ["all", "mentions", "muted"] },
      },
      required: ["agente_id"],
    },
  },
  {
    name: "update_agents",
    description:
      "Atualiza configurações padronizadas em lote para até 50 agentes (ex.: modelo, esforço, pasta ou seção após montar uma equipe), retornando relatório por item.",
    parameters: {
      type: "object",
      properties: {
        agente_ids: { type: "array", items: { type: "string" }, description: "Lista com até 50 IDs/@apelidos dos agentes." },
        modelo_padrao: { type: "string" },
        effort: { type: "string", enum: ["baixo", "medio", "alto", "extra_alto"] },
        pasta: { type: "string" },
        section_id: { type: "string" },
        permission_level: { type: "string", enum: ["workspace"] },
        cua_enabled: { type: "boolean" },
        notification_level: { type: "string", enum: ["all", "mentions", "muted"] },
      },
      required: ["agente_ids"],
    },
  },
  {
    name: "delete_agent",
    description:
      "Remove um agente customizado ou oculta um agente nativo (preservando assistentes especiais do sistema). Exige confirmed_by_human=true após confirmação explícita do usuário.",
    parameters: {
      type: "object",
      properties: {
        agente_id: { type: "string", description: "ID, nome ou @apelido do agente a remover." },
        confirmed_by_human: { type: "boolean", description: "Obrigatório ser true somente após o usuário confirmar explicitamente a exclusão." },
      },
      required: ["agente_id", "confirmed_by_human"],
    },
  },
  {
    name: "create_channel",
    description: "Cria um novo canal de equipe compartilhado vinculando múltiplos Criativos existentes e define o líder inicial.",
    parameters: {
      type: "object",
      properties: {
        nome: { type: "string", description: "Nome do canal (ex.: '#atendimento-[NOME_DA_MARCA]')." },
        descricao: { type: "string", description: "Objetivo e escopo do canal." },
        instrucoes: { type: "string", description: "Regras operacionais compartilhadas entre os membros." },
        pasta: { type: "string", description: "Pasta na sidebar (padrão 'Canais em Equipe')." },
        membros_agentes: { type: "array", items: { type: "string" }, description: "IDs ou @apelidos dos agentes membros do canal." },
        lider_agente_id: { type: "string", description: "ID/@apelido opcional do agente líder do canal." },
        navegador_modo: { type: "string", enum: ["all", "leader", "none"] },
        manter_memorias: { type: "boolean" },
      },
      required: ["nome", "membros_agentes"],
    },
  },
];

export const AGENT_CREATOR_TOOL_NAMES: ReadonlySet<string> = new Set(
  AGENT_CREATOR_TOOLS_SCHEMA.map((t) => t.name),
);

export function isAgentCreatorToolName(name: string): boolean {
  return AGENT_CREATOR_TOOL_NAMES.has(name);
}

function readOptionalBool(args: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    if (typeof args[key] === "boolean") return args[key] as boolean;
  }
  return undefined;
}

export async function executeAgentCreatorTool(
  toolName: string,
  args: Record<string, unknown>,
  deps: StudioExtensionToolDeps,
): Promise<unknown> {
  const svcDeps = { db: deps.db, wsHub: deps.wsHub, providerConnection: deps.providerConnection };

  switch (toolName) {
    case "create_agent": {
      const extRaw = typeof args.requer_pasta_externa === "boolean"
        ? args.requer_pasta_externa
        : readStringArg(args, "requer_pasta_externa", "requerPastaExterna");
      const created = await createCustomAgentRecord(svcDeps, {
        nome: readStringArg(args, "nome", "name") ?? "",
        papel: readStringArg(args, "papel", "role"),
        prompt_base: readStringArg(args, "prompt_base", "promptBase", "instructions", "instrucoes"),
        modelo_padrao: readStringArg(args, "modelo_padrao", "modelo", "model"),
        effort: readStringArg(args, "effort", "esforco"),
        pasta: readStringArg(args, "pasta", "folder"),
        section_id: readStringArg(args, "section_id", "sectionId"),
        avatar_shape: readStringArg(args, "avatar_shape", "avatarShape"),
        avatar_color: readStringArg(args, "avatar_color", "avatarColor"),
        avatar_style: readStringArg(args, "avatar_style", "avatarStyle"),
        skills_sugeridas: readStringArrayArg(args, "skills_sugeridas", "skillsSugeridas", "skills"),
        requer_pasta_externa: extRaw,
        permission_level: readStringArg(args, "permission_level", "access"),
        cua_enabled: readOptionalBool(args, "cua_enabled", "computer_use"),
        allowed_folders: args.allowed_folders,
        source: "tool",
      });
      return {
        ok: true,
        agente: readAgentProfile(deps.db, created.row.agente_id),
        skills_vinculadas: created.skills_vinculadas,
        skills_pendentes: created.skills_pendentes,
        ...(created.requer_aprovacao_humana ? {
          requer_aprovacao_humana: true,
          aviso_permissao: created.aviso_permissao,
        } : {}),
      };
    }

    case "read_agent": {
      const targetId = readStringArg(args, "agente_id", "agentId", "agent_id") ?? deps.agenteId;
      if (!targetId) throw new Error("Informe 'agente_id' do Criativo a consultar.");
      return { ok: true, agente: readAgentProfile(deps.db, targetId) };
    }

    case "update_agent": {
      const agenteId = readStringArg(args, "agente_id", "agentId", "agent_id");
      if (!agenteId) throw new Error("Informe 'agente_id' do Criativo a atualizar.");
      const hasSection = "section_id" in args || "sectionId" in args;
      const updated = updateAgentProfile(svcDeps, {
        agente_id: agenteId,
        nome: readStringArg(args, "nome", "name"),
        papel: readStringArg(args, "papel", "role"),
        prompt_base: readStringArg(args, "prompt_base", "promptBase", "instructions"),
        modelo_padrao: readStringArg(args, "modelo_padrao", "modelo", "model"),
        effort: readStringArg(args, "effort", "esforco"),
        pasta: readStringArg(args, "pasta", "folder"),
        section_id: hasSection ? (args.section_id === null ? null : readStringArg(args, "section_id", "sectionId") ?? null) : undefined,
        avatar_shape: readStringArg(args, "avatar_shape", "avatarShape"),
        avatar_color: readStringArg(args, "avatar_color", "avatarColor"),
        avatar_style: readStringArg(args, "avatar_style", "avatarStyle"),
        permission_level: readStringArg(args, "permission_level", "access"),
        cua_enabled: readOptionalBool(args, "cua_enabled", "computer_use"),
        allowed_folders: args.allowed_folders,
        notification_level: readStringArg(args, "notification_level", "notificationLevel"),
        humanApprovedEscalation: false,
      });
      return { ok: true, agente: updated };
    }

    case "update_agents": {
      const agenteIds = readStringArrayArg(args, "agente_ids", "agentIds", "agent_ids");
      const hasSection = "section_id" in args || "sectionId" in args;
      const batchRes = updateAgentsBatch(svcDeps, {
        agente_ids: agenteIds,
        modelo_padrao: readStringArg(args, "modelo_padrao", "modelo", "model"),
        effort: readStringArg(args, "effort", "esforco"),
        pasta: readStringArg(args, "pasta", "folder"),
        section_id: hasSection ? (args.section_id === null ? null : readStringArg(args, "section_id", "sectionId") ?? null) : undefined,
        permission_level: readStringArg(args, "permission_level", "access"),
        cua_enabled: readOptionalBool(args, "cua_enabled", "computer_use"),
        allowed_folders: args.allowed_folders,
        notification_level: readStringArg(args, "notification_level", "notificationLevel"),
        humanApprovedEscalation: false,
      });
      return { ok: true, ...batchRes };
    }

    case "delete_agent": {
      const agenteId = readStringArg(args, "agente_id", "agentId", "agent_id");
      if (!agenteId) throw new Error("Informe 'agente_id' do Criativo a remover.");
      const confirmedByHuman = args.confirmed_by_human === true || args.confirmedByHuman === true;
      return deleteAgentRecord(svcDeps, { agentId: agenteId, confirmedByHuman });
    }

    case "create_channel": {
      const rawNav = readStringArg(args, "navegador_modo", "navegadorModo");
      const navModo: CanalNavegadorModo | undefined = rawNav === "leader" || rawNav === "none" || rawNav === "all" ? rawNav : undefined;
      const result = createTeamChannelRecord(svcDeps, {
        nome: readStringArg(args, "nome", "name") ?? "",
        descricao: readStringArg(args, "descricao", "description"),
        instrucoes: readStringArg(args, "instrucoes", "instructions"),
        pasta: readStringArg(args, "pasta", "folder"),
        membros_agentes: readStringArrayArg(args, "membros_agentes", "membros", "member_agent_ids", "agentIds"),
        lider_agente_id: readStringArg(args, "lider_agente_id", "leaderAgentId"),
        navegador_modo: navModo,
        manter_memorias: readOptionalBool(args, "manter_memorias", "manterMemorias"),
      });
      return { ok: true, ...result };
    }

    default:
      throw new Error(`Ferramenta de criação de agentes não suportada: ${toolName}`);
  }
}
