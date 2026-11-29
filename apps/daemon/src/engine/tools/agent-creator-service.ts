import { randomUUID } from "node:crypto";
import type { AgentAllowedFolder, AgentNotificationLevel, AvatarStyle, CanalEquipe, CanalNavegadorModo, PermissionLevel } from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import { DEFAULT_FALLBACK_FREE_MODEL, pickBestAvailableModel } from "../../providers/default-model-resolver.ts";
import type { ProviderConnectionService } from "../../providers/provider-connection-service.ts";
import { resolveAgentIdFromDb } from "../../server/agent-resolver.ts";
import { getBrandIdentity, hasConfiguredBrand, interpolateBrandPlaceholders } from "../../server/brand-identity-service.ts";
import { mutateSidebarLayout } from "../../server/sidebar-service.ts";
import { PermissionEscalationRequiredError, readAgentGovernance, sanitizeAllowedFoldersList } from "../../server/tools/phase15-governance.ts";
import type { WebSocketHub } from "../../server/websocket-hub.ts";
import { getSetupCompatibleRoster, markNativeAgentDeleted } from "../runner/roster-defaults.ts";

export class AgentCreatorValidationError extends Error {
  constructor(message: string) { super(message); this.name = "AgentCreatorValidationError"; }
}
export interface AgentCreatorServiceDeps { db: CriativoDatabase; wsHub?: WebSocketHub; providerConnection?: ProviderConnectionService; }
export interface RawAgentDbRow {
  agente_id: string; nome: string; papel: string; modelo_padrao: string; status: string;
  skills_paths_json: string; memoria_resumo: string | null; ordem_exibicao: number; config_json: string;
  backup_models_json?: string | null; permission_level?: string | null; allow_new_chat?: number | null;
  allow_quick_ack?: number | null; browser_profile_id?: string | null; pinned?: number | null;
  hidden?: number | null; section_id?: string | null; notification_level?: string | null; atualizado_em: string;
}
export interface AgentMutableFields {
  nome?: string; papel?: string; prompt_base?: string; modelo_padrao?: string; effort?: string;
  pasta?: string; section_id?: string | null; avatar_shape?: string; avatar_color?: string;
  avatar_style?: string; avatar_variant?: string; avatar_image_url?: string | null;
  permission_level?: string; allowed_folders?: unknown; cua_enabled?: boolean;
}
export interface CreateCustomAgentInput extends AgentMutableFields {
  nome: string; config?: Record<string, unknown>; skills_sugeridas?: string[];
  requer_pasta_externa?: boolean | string; source?: "http" | "tool";
}
export interface UpdateAgentProfileInput extends AgentMutableFields {
  agente_id: string; allow_new_chat?: boolean; allow_quick_ack?: boolean; notification_level?: string;
  humanApprovedEscalation?: boolean; skipBroadcast?: boolean;
}
export interface CreateTeamChannelInput {
  nome: string; descricao?: string; instrucoes?: string; pasta?: string;
  membros_agentes: string[]; lider_agente_id?: string; navegador_modo?: CanalNavegadorModo; manter_memorias?: boolean;
}

const PROTECTED_SPECIAL_ASSISTANTS = new Set(["assistente_setup", "assistente_servidor_vps", "arquiteto_criativos"]);
const VALID_AVATAR_STYLES = new Set<AvatarStyle>(["classic", "plush", "cartoon", "robots", "personas", "pets", "monsters", "image"]);
const PERM_RANK: Record<PermissionLevel, number> = { workspace: 0, ask: 1, full: 2 };
const MAX_BATCH_UPDATE = 50;

const parseJsonObj = (raw: string | null | undefined): Record<string, unknown> => {
  if (!raw) return {};
  try { const p = JSON.parse(raw) as unknown; return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {}; } catch { return {}; }
};
const nonEmptyStr = (...vals: unknown[]): string | undefined => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim();
  return undefined;
};
const sanitizeStyle = (raw: unknown): AvatarStyle | undefined =>
  typeof raw === "string" && VALID_AVATAR_STYLES.has(raw as AvatarStyle) ? (raw as AvatarStyle) : undefined;
const broadcastSidebar = (wsHub?: WebSocketHub): void => wsHub?.broadcast("sidebar:updated", { revision: Date.now() });

function assertValidSectionId(db: CriativoDatabase, sectionId: string): string {
  const row = db.connection.prepare(`SELECT section_id FROM projecao_sidebar_secoes WHERE section_id = ? LIMIT 1;`).get(sectionId) as { section_id: string } | undefined;
  if (!row) throw new AgentCreatorValidationError(`Pasta/seção '${sectionId}' não encontrada na barra lateral.`);
  return row.section_id;
}

function buildVisualConfigPatch(fields: AgentMutableFields, fallbackCfg: Record<string, unknown>): Record<string, unknown> {
  const style = sanitizeStyle(fields.avatar_style) ?? sanitizeStyle(fallbackCfg.avatar_style);
  const variant = nonEmptyStr(fields.avatar_variant, fallbackCfg.avatar_variant);
  const imgUrl = fields.avatar_image_url !== undefined ? fields.avatar_image_url : (nonEmptyStr(fallbackCfg.avatar_image_url) ?? null);
  return {
    ...(nonEmptyStr(fields.effort) ? { effort: nonEmptyStr(fields.effort) } : {}),
    ...(nonEmptyStr(fields.pasta) ? { pasta: nonEmptyStr(fields.pasta) } : {}),
    ...(nonEmptyStr(fields.avatar_shape) ? { avatar_shape: nonEmptyStr(fields.avatar_shape) } : {}),
    ...(nonEmptyStr(fields.avatar_color) ? { avatar_color: nonEmptyStr(fields.avatar_color) } : {}),
    ...(style ? { avatar_style: style } : {}),
    ...(variant ? { avatar_variant: variant } : {}),
    ...(imgUrl !== undefined && imgUrl !== null ? { avatar_image_url: imgUrl } : fields.avatar_image_url === null ? { avatar_image_url: null } : {}),
  };
}

export function wouldWidenAgentPermissions(
  current: { permissionLevel: PermissionLevel; cuaEnabled: boolean; allowedFolders: readonly AgentAllowedFolder[] } | null,
  requested: { permission_level?: unknown; access?: unknown; cua_enabled?: unknown; computer_use?: unknown; allowed_folders?: unknown },
): boolean {
  const basePerm = current?.permissionLevel ?? "workspace";
  const rawPerm = requested.permission_level ?? requested.access;
  if (typeof rawPerm === "string" && rawPerm.trim()) {
    const p = rawPerm.trim().toLowerCase();
    if (p === "irrestrito" || p === "full") { if (PERM_RANK[basePerm] < PERM_RANK.full) return true; }
    else if (p === "ask") { if (PERM_RANK[basePerm] < PERM_RANK.ask) return true; }
    else if (p !== "workspace") return true;
  }
  if ((requested.cua_enabled === true || requested.computer_use === true) && !current?.cuaEnabled) return true;
  if (Array.isArray(requested.allowed_folders) && requested.allowed_folders.length > 0) {
    const existingSet = new Set((current?.allowedFolders ?? []).map((f) => f.path.toLowerCase()));
    const check = sanitizeAllowedFoldersList(requested.allowed_folders);
    if (!check.ok || check.folders.some((f) => !existingSet.has(f.path.toLowerCase()))) return true;
  }
  return false;
}

function assertNoEscalation(
  current: { permissionLevel: PermissionLevel; cuaEnabled: boolean; allowedFolders: readonly AgentAllowedFolder[] } | null,
  requested: { permission_level?: unknown; access?: unknown; cua_enabled?: unknown; computer_use?: unknown; allowed_folders?: unknown },
): void {
  if (wouldWidenAgentPermissions(current, requested)) {
    throw new PermissionEscalationRequiredError(
      "Bloqueio de segurança: não é permitido conceder acesso irrestrito fora do workspace, liberar novas pastas ou ativar Computer Use via tool sem aprovação humana explícita na UI.",
    );
  }
}

export async function createCustomAgentRecord(deps: AgentCreatorServiceDeps, input: CreateCustomAgentInput) {
  const nome = nonEmptyStr(input.nome) ?? "";
  if (!nome) throw new AgentCreatorValidationError("Campo obrigatório: 'nome'.");
  const incomingCfg = input.config && typeof input.config === "object" ? input.config : {};
  if (input.source === "tool") {
    assertNoEscalation(null, {
      permission_level: input.permission_level ?? incomingCfg.permission_level,
      cua_enabled: input.cua_enabled ?? incomingCfg.cua_enabled,
      allowed_folders: input.allowed_folders ?? incomingCfg.allowed_folders,
    });
  }
  const slugBase = nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const agenteId = `custom_${slugBase || "agente"}_${randomUUID().slice(0, 4)}`;
  const maxOrderRow = deps.db.connection.prepare(`SELECT COALESCE(MAX(ordem_exibicao), 15) as max_ordem FROM projecao_agentes;`).get() as { max_ordem: number };
  const agora = new Date().toISOString();
  const brand = deps.providerConnection ? getBrandIdentity(deps.providerConnection) : null;
  const hasBrand = brand ? hasConfiguredBrand(brand) : false;
  const rawPrompt = nonEmptyStr(input.prompt_base) ?? `Você é ${nome}, agente customizado do CriativoOS para [NOME_DA_MARCA].`;
  const resolvedPrompt = brand && hasBrand ? interpolateBrandPlaceholders(rawPrompt, brand) : rawPrompt;
  const rawPapel = nonEmptyStr(input.papel) ?? resolvedPrompt.slice(0, 120);
  const papel = brand && hasBrand ? interpolateBrandPlaceholders(rawPapel, brand) : rawPapel;
  const rawModel = nonEmptyStr(input.modelo_padrao) ?? "";
  const modeloPadrao = rawModel || (deps.providerConnection ? pickBestAvailableModel(await deps.providerConnection.getProvidersStatus(false).catch(() => [])) : DEFAULT_FALLBACK_FREE_MODEL);
  const shouldPinModel = Boolean(rawModel && incomingCfg.modelo_fixado_usuario !== false && rawModel !== DEFAULT_FALLBACK_FREE_MODEL);
  const sectionId = nonEmptyStr(input.section_id) ? assertValidSectionId(deps.db, nonEmptyStr(input.section_id)!) : null;
  const visualPatch = buildVisualConfigPatch(input, incomingCfg);
  const config = {
    frente: "custom", pasta: nonEmptyStr(input.pasta) ?? "Agentes Customizados", skill_slug: "custom-agent",
    avatar_shape: nonEmptyStr(input.avatar_shape) ?? "rounded_square", avatar_color: nonEmptyStr(input.avatar_color) ?? "#38bdf8",
    avatar_style: "classic" as const, effort: nonEmptyStr(input.effort) ?? "alto", ...visualPatch,
    prompt_base: resolvedPrompt, customizado: true, permission_level: "workspace" as const, cua_enabled: false,
    ...(sectionId ? { section_id: sectionId } : {}), ...(shouldPinModel ? { modelo_fixado_usuario: true } : {}),
  };

  const skillsVinculadas: string[] = [];
  const skillsPendentes: string[] = [];
  deps.db.runInTransaction(() => {
    deps.db.connection.prepare(
      `INSERT INTO projecao_agentes (agente_id, nome, papel, modelo_padrao, status, skills_paths_json, memoria_resumo, ordem_exibicao, config_json, permission_level, section_id, atualizado_em)
       VALUES (?, ?, ?, ?, 'ocioso', '[]', NULL, ?, ?, 'workspace', ?, ?);`,
    ).run(agenteId, nome, papel, modeloPadrao, Number(maxOrderRow.max_ordem) + 1, JSON.stringify(config), sectionId, agora);
    deps.db.connection.prepare(
      `INSERT INTO projecao_conversas_chat (mensagem_id, canal_id, agente_id, autor, autor_nome, conteudo_markdown, anexos_json, steps_json, tarefa_id, lida, criado_em)
       VALUES (?, ?, ?, 'agente', ?, ?, '[]', '[]', NULL, 0, ?);`,
    ).run(`msg-${randomUUID()}`, `agente:${agenteId}`, agenteId, nome, `Olá! Sou **${nome}**. ${config.prompt_base}\n\nEnvie sua instrução abaixo ou anexe imagens no botão **+**.`, agora);
    for (const rawSkill of input.skills_sugeridas ?? []) {
      const clean = rawSkill.trim();
      if (!clean) continue;
      const skillRow = deps.db.connection.prepare(`SELECT skill_id, slug FROM projecao_habilidades_catalogo WHERE skill_id = ? OR slug = ? LIMIT 1;`).get(clean, clean) as { skill_id: string; slug: string } | undefined;
      if (skillRow) {
        deps.db.connection.prepare(`INSERT OR IGNORE INTO projecao_agente_habilidades (agente_id, skill_id, habilitada, instalada_em, atualizado_em) VALUES (?, ?, 1, ?, ?);`).run(agenteId, skillRow.skill_id, agora, agora);
        skillsVinculadas.push(skillRow.slug);
      } else skillsPendentes.push(clean);
    }
  });

  const row = deps.db.connection.prepare(`SELECT * FROM projecao_agentes WHERE agente_id = ?;`).get(agenteId) as RawAgentDbRow | undefined;
  if (!row) throw new Error(`Falha ao carregar agente criado '${agenteId}'.`);
  broadcastSidebar(deps.wsHub);
  const extFolder = nonEmptyStr(input.requer_pasta_externa) ?? (input.requer_pasta_externa === true ? "pasta externa" : null);
  return {
    row, brand, skills_vinculadas: skillsVinculadas, skills_pendentes: skillsPendentes,
    ...(extFolder ? { requer_aprovacao_humana: true, aviso_permissao: `Criativo '${nome}' criado com acesso padrão ao workspace. Para atuar em '${extFolder}', solicite aprovação explícita do usuário (ask_ui) ou oriente liberar a pasta em Controle do Agente.` } : {}),
  };
}

export function readAgentProfile(db: CriativoDatabase, rawAgentId: string) {
  const agenteId = resolveAgentIdFromDb(db, rawAgentId) ?? rawAgentId.trim();
  const row = db.connection.prepare(`SELECT * FROM projecao_agentes WHERE agente_id = ? LIMIT 1;`).get(agenteId) as RawAgentDbRow | undefined;
  if (!row) throw new AgentCreatorValidationError(`Agente '${rawAgentId}' não encontrado.`);
  const cfg = parseJsonObj(row.config_json);
  const gov = readAgentGovernance(db, agenteId);
  let skillsPaths: string[] = [];
  try { const p = JSON.parse(row.skills_paths_json || "[]") as unknown; if (Array.isArray(p)) skillsPaths = p.filter((x): x is string => typeof x === "string"); } catch { /* ignora */ }
  const habilidades = db.connection.prepare(
    `SELECT c.slug, c.nome, ah.habilitada FROM projecao_agente_habilidades ah JOIN projecao_habilidades_catalogo c ON c.skill_id = ah.skill_id WHERE ah.agente_id = ? ORDER BY c.nome ASC;`,
  ).all(agenteId) as Array<{ slug: string; nome: string; habilitada: number }>;
  return {
    agente_id: row.agente_id, nome: row.nome, papel: row.papel, modelo_padrao: row.modelo_padrao, status: row.status,
    frente: nonEmptyStr(cfg.frente) ?? "custom", pasta: nonEmptyStr(cfg.pasta) ?? "Agentes Customizados", section_id: row.section_id ?? null,
    effort: nonEmptyStr(cfg.effort) ?? "medio", avatar_shape: nonEmptyStr(cfg.avatar_shape) ?? "rounded_square",
    avatar_color: nonEmptyStr(cfg.avatar_color) ?? "#38bdf8", avatar_style: nonEmptyStr(cfg.avatar_style) ?? "classic",
    prompt_base: typeof cfg.prompt_base === "string" ? cfg.prompt_base : "", skills_paths: skillsPaths,
    habilidades: habilidades.map((h) => ({ slug: h.slug, nome: h.nome, habilitada: h.habilitada === 1 })),
    permission_level: gov.permissionLevel, allow_new_chat: gov.allowNewChat, allow_quick_ack: gov.allowQuickAck,
    cua_enabled: cfg.cua_enabled === true, allowed_folders: gov.allowedFolders, customizado: cfg.customizado === true, atualizado_em: row.atualizado_em,
  };
}

export function updateAgentProfile(deps: AgentCreatorServiceDeps, input: UpdateAgentProfileInput) {
  const agenteId = resolveAgentIdFromDb(deps.db, input.agente_id) ?? input.agente_id.trim();
  const row = deps.db.connection.prepare(`SELECT * FROM projecao_agentes WHERE agente_id = ? LIMIT 1;`).get(agenteId) as RawAgentDbRow | undefined;
  if (!row) throw new AgentCreatorValidationError(`Agente '${input.agente_id}' não encontrado.`);
  const cfg = parseJsonObj(row.config_json);
  const gov = readAgentGovernance(deps.db, agenteId);
  if (input.humanApprovedEscalation !== true) {
    assertNoEscalation({ permissionLevel: gov.permissionLevel, cuaEnabled: cfg.cua_enabled === true, allowedFolders: gov.allowedFolders }, input);
  }
  const hasAny = [input.nome, input.papel, input.prompt_base, input.modelo_padrao, input.effort, input.pasta, input.section_id,
    input.avatar_shape, input.avatar_color, input.avatar_style, input.avatar_variant, input.avatar_image_url,
    input.permission_level, input.allowed_folders, input.cua_enabled, input.allow_new_chat, input.allow_quick_ack, input.notification_level].some((v) => v !== undefined);
  if (!hasAny) throw new AgentCreatorValidationError("Informe ao menos um campo para atualizar no agente.");

  const nextSectionId = input.section_id === undefined ? (row.section_id ?? null) : !input.section_id ? null : assertValidSectionId(deps.db, input.section_id.trim());
  const nextPerm: PermissionLevel = input.permission_level === "workspace" ? "workspace"
    : input.humanApprovedEscalation === true && (input.permission_level === "ask" || input.permission_level === "full") ? input.permission_level : gov.permissionLevel;
  const nextNotif: AgentNotificationLevel = input.notification_level === "mentions" || input.notification_level === "muted" || input.notification_level === "all"
    ? input.notification_level : row.notification_level === "mentions" || row.notification_level === "muted" ? row.notification_level : "all";
  const nextAllowNew = typeof input.allow_new_chat === "boolean" ? input.allow_new_chat : gov.allowNewChat;
  const nextAllowAck = typeof input.allow_quick_ack === "boolean" ? input.allow_quick_ack : gov.allowQuickAck;
  const nextModel = nonEmptyStr(input.modelo_padrao) ?? row.modelo_padrao;
  const nextCfg: Record<string, unknown> = {
    ...cfg, ...buildVisualConfigPatch(input, {}),
    ...(nextModel !== row.modelo_padrao ? { modelo_fixado_usuario: true } : {}),
    ...(typeof input.prompt_base === "string" ? { prompt_base: input.prompt_base.trim() } : {}),
    ...(input.cua_enabled === false ? { cua_enabled: false } : {}),
    ...(Array.isArray(input.allowed_folders) && input.allowed_folders.length === 0 ? { allowed_folders: [] } : {}),
    permission_level: nextPerm, allow_new_chat: nextAllowNew, allow_quick_ack: nextAllowAck, notification_level: nextNotif, section_id: nextSectionId,
  };
  deps.db.connection.prepare(
    `UPDATE projecao_agentes SET nome = ?, papel = ?, modelo_padrao = ?, config_json = ?, permission_level = ?, allow_new_chat = ?, allow_quick_ack = ?, notification_level = ?, section_id = ?, atualizado_em = ? WHERE agente_id = ?;`,
  ).run(nonEmptyStr(input.nome) ?? row.nome, nonEmptyStr(input.papel) ?? row.papel, nextModel, JSON.stringify(nextCfg),
    nextPerm, nextAllowNew ? 1 : 0, nextAllowAck ? 1 : 0, nextNotif, nextSectionId, new Date().toISOString(), agenteId);
  if (!input.skipBroadcast) broadcastSidebar(deps.wsHub);
  return readAgentProfile(deps.db, agenteId);
}

export function updateAgentsBatch(deps: AgentCreatorServiceDeps, input: Omit<UpdateAgentProfileInput, "agente_id" | "skipBroadcast"> & { agente_ids: string[] }) {
  const uniqueIds = Array.from(new Set(input.agente_ids.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0 || uniqueIds.length > MAX_BATCH_UPDATE) {
    throw new AgentCreatorValidationError(`Informe entre 1 e ${MAX_BATCH_UPDATE} agente(s) em 'agente_ids'.`);
  }
  const resultados = uniqueIds.map((rawId) => {
    try {
      const updated = updateAgentProfile(deps, { ...input, agente_id: rawId, skipBroadcast: true });
      return { agente_id: updated.agente_id, ok: true as const, nome: updated.nome, modelo_padrao: updated.modelo_padrao, pasta: updated.pasta, permission_level: updated.permission_level };
    } catch (err) {
      return { agente_id: rawId, ok: false as const, erro: err instanceof Error ? err.message : String(err) };
    }
  });
  const atualizado = resultados.filter((r) => r.ok).length;
  if (atualizado > 0) broadcastSidebar(deps.wsHub);
  return { atualizado, falhou: resultados.length - atualizado, resultados };
}

export function deleteAgentRecord(deps: AgentCreatorServiceDeps, params: { agentId: string; confirmedByHuman: boolean }) {
  if (params.confirmedByHuman !== true) {
    throw new AgentCreatorValidationError("Exclusão bloqueada: informe 'confirmed_by_human: true' após confirmar explicitamente com o usuário.");
  }
  const agenteId = resolveAgentIdFromDb(deps.db, params.agentId) ?? params.agentId.trim();
  if (PROTECTED_SPECIAL_ASSISTANTS.has(agenteId)) {
    throw new AgentCreatorValidationError(`Assistente especial '${agenteId}' é protegido e não pode ser excluído.`);
  }
  const existing = deps.db.connection.prepare(`SELECT agente_id, nome FROM projecao_agentes WHERE agente_id = ? LIMIT 1;`).get(agenteId) as { agente_id: string; nome: string } | undefined;
  if (!existing) throw new AgentCreatorValidationError(`Agente '${params.agentId}' não encontrado.`);
  const isNative = getSetupCompatibleRoster().some((a) => a.agente_id === agenteId);
  try { mutateSidebarLayout(deps.db, { op: "set_pin", agentId: agenteId, pinned: false }); } catch { /* ignora se não fixado */ }
  deps.db.runInTransaction(() => {
    deps.db.connection.prepare(`UPDATE projecao_tarefas SET agente_id = NULL WHERE agente_id = ?;`).run(agenteId);
    deps.db.connection.prepare(`DELETE FROM projecao_agentes WHERE agente_id = ?;`).run(agenteId);
    if (isNative) markNativeAgentDeleted(deps.db, agenteId);
  });
  broadcastSidebar(deps.wsHub);
  return { ok: true, agente_id: agenteId, nome: existing.nome, nativo: isNative };
}

export function createTeamChannelRecord(deps: AgentCreatorServiceDeps, input: CreateTeamChannelInput): { canal: CanalEquipe } {
  const nome = nonEmptyStr(input.nome) ?? "";
  if (!nome) throw new AgentCreatorValidationError("Campo obrigatório: 'nome' do canal.");
  const resolved = Array.from(new Set((input.membros_agentes ?? []).map((m) => resolveAgentIdFromDb(deps.db, m) ?? m.trim()).filter(Boolean)));
  if (resolved.length === 0) throw new AgentCreatorValidationError("Informe ao menos 1 agente válido em 'membros_agentes'.");
  const existingSet = new Set((deps.db.connection.prepare(`SELECT agente_id FROM projecao_agentes;`).all() as Array<{ agente_id: string }>).map((r) => r.agente_id));
  const missing = resolved.filter((id) => !existingSet.has(id));
  if (missing.length > 0) throw new AgentCreatorValidationError(`Agente(s) não encontrado(s): ${missing.join(", ")}.`);

  const leaderCand = input.lider_agente_id ? (resolveAgentIdFromDb(deps.db, input.lider_agente_id) ?? input.lider_agente_id.trim()) : resolved[0]!;
  const lider = resolved.includes(leaderCand) ? leaderCand : resolved[0]!;
  const canalId = `canal-${randomUUID().slice(0, 8)}`;
  const agora = new Date().toISOString();
  const pasta = nonEmptyStr(input.pasta) ?? "Canais em Equipe";
  const descricao = typeof input.descricao === "string" ? input.descricao.trim() : "";
  const instrucoes = typeof input.instrucoes === "string" ? input.instrucoes.trim() : "";
  const navModo: CanalNavegadorModo = input.navegador_modo === "leader" || input.navegador_modo === "none" ? input.navegador_modo : "all";
  const manterMemorias = input.manter_memorias === true;
  const welcome = `Canal **${nome}** criado com ${resolved.length} membro(s): ${resolved.map((id) => `@${id}`).join(", ")}.`;

  deps.db.runInTransaction(() => {
    deps.db.connection.prepare(
      `INSERT INTO projecao_grupos_equipe (canal_id, nome, descricao, instrucoes, pasta, membros_agentes_json, lider_agente_id, navegador_modo, manter_memorias, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    ).run(canalId, nome, descricao, instrucoes, pasta, JSON.stringify(resolved), lider, navModo, manterMemorias ? 1 : 0, agora, agora);
    deps.db.connection.prepare(
      `INSERT INTO projecao_conversas_chat (mensagem_id, canal_id, agente_id, autor, autor_nome, conteudo_markdown, anexos_json, steps_json, tarefa_id, item_type, status, lida, criado_em)
       VALUES (?, ?, NULL, 'sistema', 'Sistema', ?, '[]', '[]', NULL, 'mensagem', 'completed', 1, ?);`,
    ).run(`msg-${randomUUID()}`, canalId, welcome, agora);
  });
  broadcastSidebar(deps.wsHub);
  return {
    canal: {
      canal_id: canalId, nome, descricao, instrucoes, pasta, membros_agentes: resolved, lider_agente_id: lider,
      navegador_modo: navModo, manter_memorias: manterMemorias, context_cutoff_at: null, context_summary: null,
      memorias_count: 0, rotinas_count: 0, nao_lidas: 0, ultima_mensagem: welcome.slice(0, 90), criado_em: agora, atualizado_em: agora,
    },
  };
}
