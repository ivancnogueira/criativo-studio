import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveMetaGraphApiVersion,
  type AgentAllowedFolder,
  type AgentNotificationLevel,
  type AnexoChat,
  type AprendizadoConfig,
  type ArquivoStudio,
  type AvatarStyle,
  type BackupModelChoice,
  type BackupModelsConfig,
  type CanalEquipe,
  type CanalMemoria,
  type CanalNavegadorModo,
  type ChatVisualMeta,
  type ConversationMessage,
  type ConversationUiBlock,
  type DeletedNativeAgentInfo,
  type MemoriaInclusao,
  type MemoryReviewAlteracao,
  type MensagemChat,
  type OnboardingEstado,
  type PassoChat,
  type PermissionLevel,
  type ProviderName,
  type SkillSugestaoItem,
  type ToolDefinition,
  type UiBlockSubmitPayload,
  type UsageLimitAskPayload,
  type WorkflowAresta,
  type WorkflowNo,
  type WorkflowTraco,
  type WorkflowVisual,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import {
  getDeletedNativeAgentsMeta,
  getSetupCompatibleRoster,
  markNativeAgentDeleted,
  ROSTER_15_AGENTES,
  SETUP_ASSISTANT_AGENT_DEF,
  unmarkNativeAgentDeleted,
} from "../../engine/runner/roster-defaults.ts";
import { LicenseValidationError, type LicenseClientService } from "../../license/license-service.ts";
import {
  activateUpgradePackage,
  computeUnlockedAgentsSummary,
  evaluateAndSyncSetupCompletion,
  getBrandIdentity,
  hasConfiguredBrand,
  importBrandPdfFromBuffer,
  interpolateBrandPlaceholders,
  isSetupAssistantVisible,
  isVpsAssistantVisible,
  listUpgradePackages,
  saveBrandIdentity,
  setSetupAssistantState,
  setVpsAssistantState,
  syncBrandPlaceholdersInDatabase,
} from "../brand-onboarding-service.ts";
import {
  buildPhase13SystemGuidance,
  buildStudioLiveContext,
  executeChatWorkflowTool,
  executePhase13Tool,
  executePhase14ToolCall,
  executePhase15ChatTool,
  executeStudioExtensionTool,
  executeStudioRoutineTool,
  getChatWorkflowToolCatalog,
  HIDDEN_CATALOG_TOOL_NAMES,
  isAgentAuthorizedForStudioTool,
  isPhase10ExtensionTool,
  isPhase13ToolName,
  isPhase14ToolName,
  isPhase15ToolName,
  isRoutineToolName,
  isUpgradeUnlocked,
  isWorkflowToolName,
  PHASE10_TOOL_DEFINITIONS,
  PHASE13_TOOLS_SCHEMA,
  PHASE14_TOOLS_SCHEMA,
  PHASE15_TOOLS_SCHEMA,
  readAgentContextCutoffAt,
  readAgentGovernance,
  ROUTINE_AGENT_TOOLS_SCHEMA,
  sanitizeAllowedFoldersList,
  selectBalancedVisualAssets,
  syncWorkspaceFilesToDatabase,
  validateMetaIntegration,
  type LabeledVisualAsset,
  type Phase14ToolServices,
} from "../studio-tools-bridge.ts";
import {
  BackupModelsResolver,
  isRetryableQuotaOrProviderError,
  MAX_BACKUP_MODELS,
  parseBackupModelsJson,
} from "../../engine/runner/backup-models-resolver.ts";
import { inferTipoUso, safeJsonParse, type BrandSummary, type StudioRoutesDeps } from "./route-helpers.ts";

export function enrichAgentRow(
  db: CriativoDatabase,
  row: {
    agente_id: string;
    nome: string;
    papel: string;
    modelo_padrao: string;
    status: string;
    skills_paths_json: string;
    memoria_resumo: string | null;
    ordem_exibicao: number;
    config_json: string;
    backup_models_json?: string | null;
    permission_level?: string | null;
    allow_new_chat?: number | null;
    allow_quick_ack?: number | null;
    browser_profile_id?: string | null;
    pinned?: number | null;
    hidden?: number | null;
    section_id?: string | null;
    notification_level?: string | null;
    atualizado_em: string;
  },
  workspaceRoot = process.cwd(),
  licenseService?: LicenseClientService,
  brand?: BrandSummary | null,
) {
  const canalId = `agente:${row.agente_id}`;
  const unreadRow = db.connection
    .prepare(
      `SELECT COUNT(*) as total FROM projecao_conversas_chat WHERE canal_id = ? AND lida = 0;`
    )
    .get(canalId) as { total: number };
  const lastRow = db.connection
    .prepare(
      `SELECT conteudo_markdown, criado_em FROM projecao_conversas_chat WHERE canal_id = ? ORDER BY criado_em DESC LIMIT 1;`
    )
    .get(canalId) as { conteudo_markdown: string; criado_em: string } | undefined;

  const def =
    ROSTER_15_AGENTES.find((a) => a.agente_id === row.agente_id) ??
    (row.agente_id === SETUP_ASSISTANT_AGENT_DEF.agente_id ? SETUP_ASSISTANT_AGENT_DEF : undefined);
  const parsedConfig = safeJsonParse<Record<string, unknown>>(row.config_json, {});
  const pacote = (
    parsedConfig.pacote === "bonus" || parsedConfig.pacote === "video"
      ? parsedConfig.pacote
      : def?.pacote ?? "base"
  ) as "base" | "bonus" | "video";
  const upgradeDesbloqueado = isUpgradeUnlocked(db, workspaceRoot, pacote, licenseService);
  const rawPromptBase =
    typeof parsedConfig.prompt_base === "string" && parsedConfig.prompt_base.trim().length > 0
      ? parsedConfig.prompt_base
      : def?.prompt_base ?? "";
  const activeBrand = brand && hasConfiguredBrand(brand) ? brand : null;
  const promptBase = activeBrand
    ? interpolateBrandPlaceholders(rawPromptBase, activeBrand)
    : rawPromptBase;
  const resolvedPapel = activeBrand
    ? interpolateBrandPlaceholders(row.papel, activeBrand)
    : row.papel;

  const backupModels = parseBackupModelsJson(row.backup_models_json);
  const permissionLevel: PermissionLevel =
    row.permission_level === "ask" || row.permission_level === "full"
      ? row.permission_level
      : "workspace";
  const allowNewChat = row.allow_new_chat !== 0;
  const allowQuickAck = row.allow_quick_ack !== 0;
  const browserProfileId = row.browser_profile_id ?? null;
  const notificationLevel: AgentNotificationLevel =
    row.notification_level === "mentions" || row.notification_level === "muted"
      ? row.notification_level
      : "all";
  const pinned = row.pinned === 1;
  const hidden = row.hidden === 1;
  const sectionId = row.section_id ?? null;

  const config = {
    ...parsedConfig,
    pacote,
    upgrade_desbloqueado: upgradeDesbloqueado,
    skill_slug: parsedConfig.skill_slug ?? def?.skill_slug,
    ferramentas: Array.isArray(parsedConfig.ferramentas)
      ? parsedConfig.ferramentas
      : def?.ferramentas ?? ["handoff_agente"],
    prompt_base: promptBase,
    backup_models: backupModels,
    permission_level: permissionLevel,
    allow_new_chat: allowNewChat,
    allow_quick_ack: allowQuickAck,
    allow_quick_acknowledgement: allowQuickAck,
    browser_profile_id: browserProfileId,
    notification_level: notificationLevel,
    pinned,
    hidden,
    section_id: sectionId,
  };

  const rawLastMessage = lastRow
    ? lastRow.conteudo_markdown.replace(/\s+/g, " ").slice(0, 96)
    : null;
  const resolvedLastMessage =
    rawLastMessage && activeBrand
      ? interpolateBrandPlaceholders(rawLastMessage, activeBrand)
      : rawLastMessage;

  const rawUnreadCount = Number(unreadRow?.total ?? 0);
  const naoLidasFinal =
    parsedConfig.marked_unread === true ? Math.max(1, rawUnreadCount) : rawUnreadCount;

  return {
    ...row,
    papel: resolvedPapel,
    config,
    backup_models: backupModels,
    permission_level: permissionLevel,
    allow_new_chat: allowNewChat,
    allow_quick_ack: allowQuickAck,
    browser_profile_id: browserProfileId,
    notification_level: notificationLevel,
    pinned,
    hidden,
    section_id: sectionId,
    nao_lidas: naoLidasFinal,
    ultima_mensagem: resolvedLastMessage,
    ultima_mensagem_em: lastRow?.criado_em ?? row.atualizado_em,
  };
}

export interface ChatProgressReport {
  fase: "iniciado" | "etapa" | "chunk" | "concluido" | "erro";
  mensagem_status?: string;
  step?: PassoChat;
  delta?: string;
}

const STRAY_IMAGE_PATH_RE =
  /(file:\/\/\/[^\s)"'\]<>`]+?\.(?:png|jpe?g|webp)|(?:[A-Za-z]:[\\/]|\/)[^\r\n"'()\[\]<>`]*?dados[\\/](?:\.light-cwd|agent-sandbox|contas[\\/]gemini)[\\/][^\r\n"'()\[\]<>`]*?\.(?:png|jpe?g|webp)|dados[\\/](?:\.light-cwd|agent-sandbox|contas[\\/]gemini)[\\/][^\r\n"'()\[\]<>`]*?\.(?:png|jpe?g|webp))/gi;

function inferMimeTypeFromExtension(ext: string): string {
  const lower = ext.toLowerCase();
  if (lower === ".png") return "image/png";
  if (lower === ".webp") return "image/webp";
  return "image/jpeg";
}

function resolveStrayDadosImagePath(rawMatch: string, workspaceRoot: string): string | null {
  let candidate = rawMatch.trim();
  if (/^file:\/\//i.test(candidate)) {
    try {
      const sanitizedUri = candidate.replace(/\\/g, "/");
      candidate = fileURLToPath(sanitizedUri);
    } catch {
      return null;
    }
  }
  const absPath = isAbsolute(candidate) ? resolve(candidate) : resolve(workspaceRoot, candidate);
  const dadosRoot = resolve(workspaceRoot, "dados");
  const relFromDados = relative(dadosRoot, absPath);
  if (!relFromDados || relFromDados.startsWith("..") || isAbsolute(relFromDados)) {
    return null;
  }
  if (!/^(?:\.light-cwd|agent-sandbox|contas[\\/]gemini)(?:[\\/]|$)/i.test(relFromDados)) {
    return null;
  }
  return existsSync(absPath) ? absPath : null;
}

/**
 * Captura imagens geradas acidentalmente em diretórios internos (`dados/.light-cwd`,
 * `dados/agent-sandbox` ou `dados/contas/gemini/.../brain`), copia para `saidas/artes/`,
 * registra na Biblioteca (`projecao_arquivos`) e atualiza o Markdown e `anexosGerados`.
 */
export function captureStrayGeneratedImagesFromMarkdown(params: {
  db: CriativoDatabase;
  workspaceRoot: string;
  agenteId: string;
  tarefaId?: string | null;
  markdown: string;
  anexosGerados: AnexoChat[];
}): { markdown: string; capturedCount: number } {
  const rawMarkdown = String(params.markdown ?? "");
  if (!rawMarkdown) {
    return { markdown: rawMarkdown, capturedCount: 0 };
  }
  const matches = Array.from(rawMarkdown.matchAll(STRAY_IMAGE_PATH_RE));
  if (matches.length === 0) {
    return { markdown: rawMarkdown, capturedCount: 0 };
  }

  const capturedByHash = new Map<string, string>();
  for (const existing of params.anexosGerados) {
    try {
      const existingDisk = resolve(params.workspaceRoot, existing.caminho_relativo);
      if (existsSync(existingDisk)) {
        const hash = createHash("sha1").update(readFileSync(existingDisk)).digest("hex");
        capturedByHash.set(hash, existing.caminho_relativo.replace(/\\/g, "/"));
      }
    } catch {
      // ignora anexo já registrado inacessível
    }
  }

  let updatedMarkdown = rawMarkdown;
  let capturedCount = 0;
  const rawReplacements = new Map<string, string>();
  const seenPaths = new Set(params.anexosGerados.map((a) => a.caminho_relativo.replace(/\\/g, "/")));

  for (const m of matches) {
    const rawToken = m[0];
    if (!rawToken || rawReplacements.has(rawToken)) continue;
    const diskPath = resolveStrayDadosImagePath(rawToken, params.workspaceRoot);
    if (!diskPath) continue;

    try {
      const buf = readFileSync(diskPath);
      const sha1 = createHash("sha1").update(buf).digest("hex");
      let relPath = capturedByHash.get(sha1);

      if (!relPath) {
        const rawExt = extname(diskPath).toLowerCase();
        const ext = rawExt === ".png" || rawExt === ".webp" || rawExt === ".jpeg" || rawExt === ".jpg"
          ? rawExt
          : ".png";
        const arquivoId = `arte-${randomUUID().slice(0, 8)}`;
        const fileName = `${arquivoId}${ext}`;
        const outDir = resolve(params.workspaceRoot, "saidas", "artes");
        mkdirSync(outDir, { recursive: true });
        writeFileSync(resolve(outDir, fileName), buf);
        relPath = `saidas/artes/${fileName}`;
        const urlRaw = `/api/arquivos/raw?path=${encodeURIComponent(relPath)}`;
        const mimeType = inferMimeTypeFromExtension(ext);
        const agora = new Date().toISOString();

        params.db.connection
          .prepare(
            `INSERT INTO projecao_arquivos (arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso, agente_id, tarefa_id, criado_em)
             VALUES (?, ?, ?, ?, ?, 'gerado', ?, ?, ?);`
          )
          .run(arquivoId, fileName, relPath, mimeType, buf.length, params.agenteId, params.tarefaId ?? null, agora);

        if (!seenPaths.has(relPath)) {
          seenPaths.add(relPath);
          params.anexosGerados.push({
            arquivo_id: arquivoId,
            nome: fileName,
            caminho_relativo: relPath,
            url: urlRaw,
            mime_type: mimeType,
            tamanho_bytes: buf.length,
            tipo_uso: "gerado",
          });
        }
        capturedByHash.set(sha1, relPath);
        capturedCount += 1;
      }

      rawReplacements.set(rawToken, relPath);
    } catch {
      // ignora erro pontual ao copiar imagem residual
    }
  }

  for (const [rawToken, relPath] of rawReplacements.entries()) {
    updatedMarkdown = updatedMarkdown.split(rawToken).join(relPath);
  }

  return { markdown: updatedMarkdown, capturedCount };
}

/**
 * Sincroniza anexos gerados pelo agente neste turno no banco (`gerado` ou `video`),
 * respeitando a seleção explícita via `attach_files_to_response` quando informada.
 */
export function syncTurnGeneratedMediaAttachments(
  db: CriativoDatabase,
  agenteId: string,
  turnStartedIso: string,
  anexosGerados: AnexoChat[],
  explicitAttachedPaths?: string[] | null,
): void {
  try {
    const normalizeRel = (raw: string) => raw.replace(/\\/g, "/").trim();

    if (Array.isArray(explicitAttachedPaths) && explicitAttachedPaths.length > 0) {
      const seenNormalized = new Set<string>();
      const existingByRel = new Map<string, AnexoChat>(
        anexosGerados.map((a) => [normalizeRel(a.caminho_relativo), a])
      );
      const selected: AnexoChat[] = [];

      for (const rawPath of explicitAttachedPaths) {
        const cleanRel = normalizeRel(rawPath);
        if (!cleanRel || seenNormalized.has(cleanRel)) continue;
        seenNormalized.add(cleanRel);

        const cached = existingByRel.get(cleanRel);
        if (cached) {
          selected.push(cached);
          continue;
        }

        const row = db.connection
          .prepare(
            `SELECT arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso
             FROM projecao_arquivos
             WHERE replace(caminho_relativo, '\\', '/') = ?
             ORDER BY criado_em DESC
             LIMIT 1;`
          )
          .get(cleanRel) as
          | {
              arquivo_id: string;
              nome_original: string;
              caminho_relativo: string;
              mime_type: string;
              tamanho_bytes: number;
              tipo_uso: string;
            }
          | undefined;

        if (row) {
          selected.push({
            arquivo_id: row.arquivo_id,
            nome: row.nome_original,
            caminho_relativo: row.caminho_relativo,
            url: `/api/arquivos/raw?path=${encodeURIComponent(row.caminho_relativo)}`,
            mime_type: row.mime_type,
            tamanho_bytes: row.tamanho_bytes,
            tipo_uso: row.tipo_uso === "video" ? "video" : row.tipo_uso === "gerado" ? "gerado" : undefined,
          });
        }
      }

      if (selected.length > 0) {
        anexosGerados.splice(0, anexosGerados.length, ...selected);
        return;
      }
    }

    const existingIds = new Set(anexosGerados.map((a) => a.arquivo_id));
    const existingPaths = new Set(anexosGerados.map((a) => normalizeRel(a.caminho_relativo)));
    const rows = db.connection
      .prepare(
        `SELECT arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso
         FROM projecao_arquivos
         WHERE agente_id = ?
           AND tipo_uso IN ('gerado', 'video')
           AND criado_em >= ?
         ORDER BY criado_em ASC;`
      )
      .all(agenteId, turnStartedIso) as Array<{
      arquivo_id: string;
      nome_original: string;
      caminho_relativo: string;
      mime_type: string;
      tamanho_bytes: number;
      tipo_uso: string;
    }>;

    for (const row of rows) {
      if (existingIds.has(row.arquivo_id) || existingPaths.has(normalizeRel(row.caminho_relativo))) {
        continue;
      }
      anexosGerados.push({
        arquivo_id: row.arquivo_id,
        nome: row.nome_original,
        caminho_relativo: row.caminho_relativo,
        url: `/api/arquivos/raw?path=${encodeURIComponent(row.caminho_relativo)}`,
        mime_type: row.mime_type,
        tamanho_bytes: row.tamanho_bytes,
        tipo_uso: row.tipo_uso === "video" ? "video" : "gerado",
      });
    }
  } catch {
    // ignora caso tabela não esteja disponível em cenários mínimos
  }
}

/**
 * Valida se o texto acumulado antes de uma ferramenta é uma fala legível segura
 * para exibição intermediária no chat (descartando chamadas XML cruas ou avisos 403).
 */
export function isSafeIntermediateSpeech(rawText: string): boolean {
  const trimmed = String(rawText ?? "").trim();
  if (trimmed.length < 15) return false;
  if (/<\/?(?:tool_call|execute)\b/i.test(trimmed)) return false;
  if (/(?:⚠\s*verification required\b|validation_required|verify your account)/i.test(trimmed)) {
    return false;
  }
  return true;
}

/**
 * Remove do markdown final os segmentos já enviados progressivamente durante o turno
 * para evitar duplicação da fala intermediária no balão de conclusão.
 */
export function stripFlushedIntermediatePrefix(
  fullMarkdown: string,
  flushedSegments: readonly string[]
): string {
  let remaining = String(fullMarkdown ?? "").replace(/\r\n/g, "\n").trimStart();
  for (const rawSeg of flushedSegments) {
    const seg = String(rawSeg ?? "").replace(/\r\n/g, "\n").trim();
    if (!seg) continue;
    if (remaining.startsWith(seg)) {
      remaining = remaining.slice(seg.length).trimStart();
    }
  }
  return remaining.trim();
}
