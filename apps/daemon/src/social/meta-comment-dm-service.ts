import { randomUUID } from "node:crypto";
import type {
  CommentDmActionLog,
  CommentDmAnalyticsSummary,
  CommentDmApprovalItem,
  CommentDmRule,
  CreateCommentDmRuleInput,
  DryRunSimulationInput,
  DryRunSimulationResult,
  MetaConnectionConfig,
  MetaConnectionHealth,
  MetaProfileSnapshot,
  RuleMetricsSummary,
  UpdateCommentDmRuleInput,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import type { MetaCommentResolvedCredentials } from "./meta-comment-dm-client.ts";
import type { MetaCommentDmEngine } from "./meta-comment-dm-engine.ts";
import { HOURLY_DM_RATE_LIMIT } from "./meta-comment-dm-engine.ts";
import { getAnalyticsSql, listLogsPaginatedSql, type PaginatedLogsResult } from "./meta-comment-dm-analytics-helper.ts";
import { mapRuleRow, mapSessionRow } from "./meta-comment-dm-helpers.ts";
import { normalizeMetaAccountScope } from "./meta-comment-dm-matcher.ts";
import { buildProxyThumbnailUrl } from "./meta-media-catalog-service.ts";

/**
 * Serviço de gerenciamento de regras, aprovações, logs, analytics e varredura
 * de delays agendados da Automação Comentário -> Direct (Fase 47).
 */
export class MetaCommentDmService {
  private readonly db: CriativoDatabase;
  private readonly engine: MetaCommentDmEngine;
  private readonly wsHub?: WebSocketHub;
  private delayTimer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(deps: {
    db: CriativoDatabase;
    engine: MetaCommentDmEngine;
    wsHub?: WebSocketHub;
  }) {
    this.db = deps.db;
    this.engine = deps.engine;
    this.wsHub = deps.wsHub;
  }

  public startDelayScheduler(intervalMs = 5_000): void {
    this.dispose();
    this.delayTimer = setInterval(() => {
      void this.processDueScheduledNodes();
    }, Math.max(1_000, intervalMs));
    this.delayTimer.unref?.();
  }

  public dispose(): void {
    if (this.delayTimer) {
      clearInterval(this.delayTimer);
      this.delayTimer = null;
    }
  }

  public listRules(
    contaId?: string | null,
    options?: { includeTrashed?: boolean; onlyTrashed?: boolean; folderId?: string | null },
  ): CommentDmRule[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (options?.onlyTrashed) {
      clauses.push("deleted_at IS NOT NULL");
    } else if (!options?.includeTrashed) {
      clauses.push("deleted_at IS NULL");
    }

    if (contaId) {
      const norm = normalizeMetaAccountScope(contaId);
      if (norm === "principal") {
        clauses.push("(conta_id IS NULL OR conta_id = '' OR conta_id IN ('principal', 'default'))");
      } else {
        clauses.push("(conta_id = ? OR conta_id IS NULL)");
        params.push(norm);
      }
    }

    if (options?.folderId !== undefined && options.folderId !== null && options.folderId !== "") {
      clauses.push("folder_id = ?");
      params.push(options.folderId);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db.connection
      .prepare(`SELECT * FROM meta_comment_rules ${where} ORDER BY atualizado_em DESC;`)
      .all(...params) as Array<Record<string, unknown>>;
    const rules = rows.map(mapRuleRow);
    return this.attachRuleMetricsAndCovers(rules);
  }

  private attachRuleMetricsAndCovers(rules: CommentDmRule[]): CommentDmRule[] {
    if (rules.length === 0) return rules;
    const sessRows = this.db.connection
      .prepare(
        `SELECT rule_id,
                COUNT(*) AS executions,
                SUM(CASE WHEN window_24h_expires_at IS NOT NULL THEN 1 ELSE 0 END) AS opened_24h,
                MAX(criado_em) AS last_triggered_at
         FROM meta_dm_flow_sessions
         GROUP BY rule_id;`,
      )
      .all() as Array<{
        rule_id: string;
        executions: number;
        opened_24h: number | null;
        last_triggered_at: string | null;
      }>;
    const clickRows = this.db.connection
      .prepare(
        `SELECT rule_id, COALESCE(SUM(clicks_count), 0) AS clicks
         FROM meta_dm_link_clicks
         GROUP BY rule_id;`,
      )
      .all() as Array<{ rule_id: string; clicks: number }>;

    const sessMap = new Map(sessRows.map((r) => [r.rule_id, r]));
    const clickMap = new Map(clickRows.map((r) => [r.rule_id, Number(r.clicks ?? 0)]));

    const coverLookup = this.db.connection.prepare(
      "SELECT thumbnail_url, media_url FROM meta_media_catalog_cache WHERE media_id = ? LIMIT 1;",
    );

    return rules.map((rule) => {
      const s = sessMap.get(rule.rule_id);
      const executions = Number(s?.executions ?? 0);
      const opened24h = Number(s?.opened_24h ?? 0);
      const clicks = clickMap.get(rule.rule_id) ?? 0;
      const ctrPct = executions > 0 ? Math.round((clicks / executions) * 1000) / 10 : 0;
      const metrics: RuleMetricsSummary = {
        executions,
        opened_24h: opened24h,
        clicks,
        ctr_pct: ctrPct,
        last_triggered_at: s?.last_triggered_at ?? null,
      };
      let cover = rule.cover_thumbnail_url ?? null;
      if (!cover && rule.post_scope === "specific_posts" && rule.target_media_ids.length > 0) {
        const mediaRow = coverLookup.get(rule.target_media_ids[0]!) as
          | { thumbnail_url?: string | null; media_url?: string | null }
          | undefined;
        if (mediaRow) {
          cover = buildProxyThumbnailUrl(mediaRow.thumbnail_url || mediaRow.media_url || null);
        }
      }
      return {
        ...rule,
        cover_thumbnail_url: cover,
        metrics,
      };
    });
  }

  public getRule(ruleId: string): CommentDmRule | null {
    const row = this.db.connection
      .prepare("SELECT * FROM meta_comment_rules WHERE rule_id = ? LIMIT 1;")
      .get(ruleId) as Record<string, unknown> | undefined;
    return row ? mapRuleRow(row) : null;
  }

  public createRule(input: CreateCommentDmRuleInput): CommentDmRule {
    const nome = String(input.nome ?? "").trim();
    if (!nome) throw new Error("Nome da regra é obrigatório.");
    const triggerType = input.trigger_type ?? "comment";
    if (triggerType === "comment") {
      if (!input.opening_message?.text?.trim()) {
        throw new Error("Texto da mensagem inicial de Private Reply é obrigatório.");
      }
      if (!input.opening_message?.button_label?.trim()) {
        throw new Error("Rótulo do botão inicial de abertura 24h é obrigatório.");
      }
    }

    const ruleId = `dmrule-${randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const normalizedConta = input.conta_id?.trim() ? normalizeMetaAccountScope(input.conta_id) : null;
    this.db.connection
      .prepare(
        `INSERT INTO meta_comment_rules (
           rule_id, conta_id, nome, ativo, trigger_type, folder_id, deleted_at,
           match_mode, keywords_json, negative_keywords_json,
           post_scope, target_media_ids_json, include_comment_replies, allow_live_comments,
           reply_once_per_user_per_post, require_human_approval, public_replies_json,
           opening_message_json, flow_nodes_json, crm_tags_json,
           hide_rules_json, flow_graph_json, builder_mode, cooldown_sec, cover_thumbnail_url,
           criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`
      )
      .run(
        ruleId,
        normalizedConta,
        nome,
        input.ativo === true ? 1 : 0,
        triggerType,
        input.folder_id ?? null,
        input.match_mode ?? "contains",
        JSON.stringify(input.keywords ?? []),
        JSON.stringify(input.negative_keywords ?? []),
        input.post_scope ?? "all_posts",
        JSON.stringify(input.target_media_ids ?? []),
        input.include_comment_replies === true ? 1 : 0,
        input.allow_live_comments === true ? 1 : 0,
        input.reply_once_per_user_per_post === false ? 0 : 1,
        input.require_human_approval === true ? 1 : 0,
        JSON.stringify(input.public_replies ?? []),
        JSON.stringify(
          input.opening_message ?? { text: "Oi! Como posso ajudar?", button_label: "Continuar" },
        ),
        JSON.stringify(input.flow_nodes ?? []),
        JSON.stringify(input.crm_tags ?? []),
        JSON.stringify(input.hide_rules ?? {}),
        input.flow_graph ? JSON.stringify(input.flow_graph) : null,
        input.builder_mode === "graph" ? "graph" : "guided",
        Number.isFinite(Number(input.cooldown_sec)) ? Math.max(0, Number(input.cooldown_sec)) : 3600,
        input.cover_thumbnail_url ?? null,
        nowIso,
        nowIso
      );

    const created = this.getRule(ruleId)!;
    this.wsHub?.broadcast("comment_dm:updated", { tipo: "rule_created", rule_id: ruleId });
    return created;
  }

  public updateRule(ruleId: string, patch: UpdateCommentDmRuleInput): CommentDmRule {
    const existing = this.getRule(ruleId);
    if (!existing) throw new Error(`Regra '${ruleId}' não encontrada.`);

    const next: CommentDmRule = {
      ...existing,
      ...patch,
      conta_id: patch.conta_id !== undefined ? normalizeMetaAccountScope(patch.conta_id) : existing.conta_id,
      nome: patch.nome !== undefined ? String(patch.nome).trim() : existing.nome,
      trigger_type: patch.trigger_type ?? existing.trigger_type ?? "comment",
      folder_id: patch.folder_id !== undefined ? patch.folder_id : existing.folder_id ?? null,
      opening_message: patch.opening_message ?? existing.opening_message,
      flow_nodes: patch.flow_nodes ?? existing.flow_nodes,
      keywords: patch.keywords ?? existing.keywords,
      negative_keywords: patch.negative_keywords ?? existing.negative_keywords,
      target_media_ids: patch.target_media_ids ?? existing.target_media_ids,
      public_replies: patch.public_replies ?? existing.public_replies,
      crm_tags: patch.crm_tags ?? existing.crm_tags,
      hide_rules: patch.hide_rules !== undefined ? patch.hide_rules : existing.hide_rules ?? null,
      flow_graph: patch.flow_graph !== undefined ? patch.flow_graph : existing.flow_graph ?? null,
      builder_mode: patch.builder_mode ?? existing.builder_mode ?? "guided",
      cooldown_sec:
        patch.cooldown_sec !== undefined && Number.isFinite(Number(patch.cooldown_sec))
          ? Math.max(0, Number(patch.cooldown_sec))
          : (existing.cooldown_sec ?? 3600),
      cover_thumbnail_url:
        patch.cover_thumbnail_url !== undefined
          ? patch.cover_thumbnail_url
          : existing.cover_thumbnail_url ?? null,
      atualizado_em: new Date().toISOString(),
    };

    this.db.connection
      .prepare(
        `UPDATE meta_comment_rules SET
           conta_id = ?, nome = ?, ativo = ?, trigger_type = ?, folder_id = ?,
           match_mode = ?, keywords_json = ?,
           negative_keywords_json = ?, post_scope = ?, target_media_ids_json = ?,
           include_comment_replies = ?, allow_live_comments = ?,
           reply_once_per_user_per_post = ?, require_human_approval = ?,
           public_replies_json = ?, opening_message_json = ?, flow_nodes_json = ?,
           crm_tags_json = ?, hide_rules_json = ?, flow_graph_json = ?,
           builder_mode = ?, cooldown_sec = ?, cover_thumbnail_url = ?, atualizado_em = ?
         WHERE rule_id = ?;`
      )
      .run(
        next.conta_id,
        next.nome,
        next.ativo ? 1 : 0,
        next.trigger_type ?? "comment",
        next.folder_id ?? null,
        next.match_mode,
        JSON.stringify(next.keywords),
        JSON.stringify(next.negative_keywords),
        next.post_scope,
        JSON.stringify(next.target_media_ids),
        next.include_comment_replies ? 1 : 0,
        next.allow_live_comments ? 1 : 0,
        next.reply_once_per_user_per_post ? 1 : 0,
        next.require_human_approval ? 1 : 0,
        JSON.stringify(next.public_replies),
        JSON.stringify(next.opening_message),
        JSON.stringify(next.flow_nodes),
        JSON.stringify(next.crm_tags),
        JSON.stringify(next.hide_rules ?? {}),
        next.flow_graph ? JSON.stringify(next.flow_graph) : null,
        next.builder_mode ?? "guided",
        next.cooldown_sec ?? 3600,
        next.cover_thumbnail_url ?? null,
        next.atualizado_em,
        ruleId
      );

    const updated = this.getRule(ruleId)!;
    this.wsHub?.broadcast("comment_dm:updated", { tipo: "rule_updated", rule_id: ruleId });
    return updated;
  }

  public deleteRule(ruleId: string): boolean {
    const res = this.db.connection
      .prepare("DELETE FROM meta_comment_rules WHERE rule_id = ?;")
      .run(ruleId);
    const ok = Number(res.changes ?? 0) > 0;
    if (ok) {
      this.wsHub?.broadcast("comment_dm:updated", { tipo: "rule_deleted", rule_id: ruleId });
    }
    return ok;
  }

  public listApprovals(status: "pending" | "approved" | "rejected" | "all" = "pending"): CommentDmApprovalItem[] {
    const rows =
      status === "all"
        ? (this.db.connection
            .prepare("SELECT * FROM meta_comment_pending_approvals ORDER BY criado_em DESC LIMIT 100;")
            .all() as Array<Record<string, unknown>>)
        : (this.db.connection
            .prepare("SELECT * FROM meta_comment_pending_approvals WHERE status = ? ORDER BY criado_em DESC LIMIT 100;")
            .all(status) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      approval_id: String(r.approval_id),
      rule_id: String(r.rule_id),
      conta_id: String(r.conta_id),
      comment_id: String(r.comment_id),
      media_id: String(r.media_id),
      sender_ig_id: String(r.sender_ig_id),
      sender_username: r.sender_username ? String(r.sender_username) : null,
      comment_text: String(r.comment_text),
      proposed_public_reply: r.proposed_public_reply ? String(r.proposed_public_reply) : null,
      proposed_dm_text: String(r.proposed_dm_text),
      status: String(r.status) as CommentDmApprovalItem["status"],
      decided_by: r.decided_by ? String(r.decided_by) : null,
      criado_em: String(r.criado_em),
      decided_at: r.decided_at ? String(r.decided_at) : null,
    }));
  }

  public async decideApproval(input: {
    approvalId: string;
    approved: boolean;
    decidedBy?: string;
  }): Promise<{ ok: boolean; status: string; erro?: string }> {
    const row = this.db.connection
      .prepare("SELECT * FROM meta_comment_pending_approvals WHERE approval_id = ? LIMIT 1;")
      .get(input.approvalId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Aprovação '${input.approvalId}' não encontrada.`);
    }
    if (String(row.status) !== "pending") {
      return { ok: false, status: String(row.status), erro: "Aprovação já decidida anteriormente." };
    }

    const nowIso = new Date().toISOString();
    const nextStatus = input.approved ? "approved" : "rejected";
    this.db.connection
      .prepare("UPDATE meta_comment_pending_approvals SET status = ?, decided_by = ?, decided_at = ? WHERE approval_id = ?;")
      .run(nextStatus, input.decidedBy ?? "operador", nowIso, input.approvalId);

    if (!input.approved) {
      this.db.connection
        .prepare("UPDATE meta_comment_receipts SET status = 'rejected' WHERE conta_id = ? AND comment_id = ?;")
        .run(String(row.conta_id), String(row.comment_id));
      this.wsHub?.broadcast("comment_dm:updated", { tipo: "approval_rejected", approval_id: input.approvalId });
      return { ok: true, status: "rejected" };
    }

    const rule = this.getRule(String(row.rule_id));
    if (!rule) {
      return { ok: false, status: "failed", erro: "Regra original não existe mais." };
    }
    const dispatched = await this.engine.dispatchOpeningStage({
      rule,
      contaId: String(row.conta_id),
      commentId: String(row.comment_id),
      mediaId: String(row.media_id),
      senderIgId: String(row.sender_ig_id),
      senderUsername: row.sender_username ? String(row.sender_username) : null,
      commentText: String(row.comment_text),
      livePrivateReplyOnly: row.proposed_public_reply === null,
    });
    return {
      ok: dispatched.handled,
      status: dispatched.outcome,
      erro: dispatched.reason ?? undefined,
    };
  }

  public simulateDryRun(input: DryRunSimulationInput): DryRunSimulationResult {
    const rule = this.getRule(input.rule_id);
    if (!rule) throw new Error(`Regra '${input.rule_id}' não encontrada para simulação.`);
    return this.engine.simulateFlow(rule, input);
  }

  public listLogs(limit = 50, contaId?: string | null): CommentDmActionLog[] {
    return this.listLogsPaginated({ page: 1, pageSize: limit, filter: "all", contaId }).logs;
  }

  public listLogsPaginated(options?: {
    page?: number;
    pageSize?: number;
    filter?: "all" | "dms" | "issues" | "system";
    contaId?: string | null;
  }): PaginatedLogsResult {
    return listLogsPaginatedSql(this.db, options);
  }

  public getAnalytics(contaId?: string | null): CommentDmAnalyticsSummary {
    const normConta = contaId ? normalizeMetaAccountScope(contaId) : null;
    const rules = this.listRules(normConta);
    return getAnalyticsSql(this.db, {
      rules,
      contaId: normConta,
      hourlyRequestsUsed: this.engine.getHourlyUsage(normConta ?? "principal"),
      hourlyRequestsLimit: HOURLY_DM_RATE_LIMIT,
    });
  }

  private readRelayFallbackFlag(normContaId: string): boolean {
    try {
      const row = this.db.connection
        .prepare("SELECT valor_json FROM projecao_studio_config WHERE chave = ? LIMIT 1;")
        .get(`meta_relay_fallback_polling:${normContaId}`) as { valor_json?: string } | undefined;
      if (!row?.valor_json) return false;
      const parsed = JSON.parse(row.valor_json) as { enabled?: boolean };
      return parsed.enabled === true;
    } catch {
      return false;
    }
  }

  private writeRelayFallbackFlag(normContaId: string, enabled: boolean): void {
    const nowIso = new Date().toISOString();
    this.db.connection
      .prepare(
        `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
         VALUES (?, ?, ?)
         ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;`,
      )
      .run(`meta_relay_fallback_polling:${normContaId}`, JSON.stringify({ enabled: Boolean(enabled) }), nowIso);
  }

  public getConnectionConfig(contaId = "principal"): MetaConnectionConfig {
    const norm = normalizeMetaAccountScope(contaId);
    const fallbackToPolling = this.readRelayFallbackFlag(norm);
    const row = this.db.connection
      .prepare("SELECT * FROM meta_comment_connection_config WHERE conta_id = ? LIMIT 1;")
      .get(norm) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        conta_id: norm,
        reception_mode: "polling",
        poll_interval_sec: 45,
        relay_channel_id: null,
        relay_verify_token: null,
        relay_enabled: false,
        relay_fallback_to_polling: fallbackToPolling,
        public_https_domain: null,
        last_poll_at: null,
        last_poll_error: null,
        atualizado_em: new Date().toISOString(),
      };
    }
    return {
      conta_id: String(row.conta_id),
      reception_mode: String(row.reception_mode) as MetaConnectionConfig["reception_mode"],
      poll_interval_sec: Number(row.poll_interval_sec ?? 45),
      relay_channel_id: row.relay_channel_id ? String(row.relay_channel_id) : null,
      relay_verify_token: row.relay_verify_token ? String(row.relay_verify_token) : null,
      relay_enabled: Number(row.relay_enabled) === 1,
      relay_fallback_to_polling: fallbackToPolling,
      public_https_domain: row.public_https_domain ? String(row.public_https_domain) : null,
      last_poll_at: row.last_poll_at ? String(row.last_poll_at) : null,
      last_poll_error: row.last_poll_error ? String(row.last_poll_error) : null,
      atualizado_em: String(row.atualizado_em),
    };
  }

  public recordPollStatus(contaId: string, status: { ok: boolean; error?: string | null }): void {
    const norm = normalizeMetaAccountScope(contaId);
    const nowIso = new Date().toISOString();
    const errText = status.ok ? null : (status.error ?? "Erro desconhecido na varredura.");
    this.db.connection
      .prepare(
        `INSERT INTO meta_comment_connection_config (
           conta_id, reception_mode, poll_interval_sec, relay_enabled, last_poll_at, last_poll_error, atualizado_em
         ) VALUES (?, 'polling', 45, 0, ?, ?, ?)
         ON CONFLICT(conta_id) DO UPDATE SET
           last_poll_at = excluded.last_poll_at,
           last_poll_error = excluded.last_poll_error,
           atualizado_em = excluded.atualizado_em;`
      )
      .run(norm, nowIso, errText, nowIso);
  }

  public getConnectionHealth(input: {
    creds: MetaCommentResolvedCredentials;
    contaId?: string;
    cachedMediaCount: number;
    cachedProfile: MetaProfileSnapshot | null;
  }): MetaConnectionHealth {
    const norm = normalizeMetaAccountScope(input.contaId);
    const cfg = this.getConnectionConfig(norm);
    const activeRulesCount = this.listRules(norm).filter((r) => r.ativo).length;
    const avisos: string[] = [];

    if (!input.creds.accessToken || !input.creds.accountId) {
      avisos.push("Token ou Account ID do Instagram não configurados em Credenciais Meta.");
    } else if (input.creds.loginMode === "facebook" && !input.creds.pageId) {
      avisos.push("Modo Facebook Login detectado sem IG_PAGE_ID configurado para envio de DM.");
    }
    if (cfg.last_poll_error) {
      avisos.push(`Última varredura reportou erro: ${cfg.last_poll_error}`);
    }
    if (input.creds.configured && input.cachedMediaCount === 0) {
      avisos.push("Nenhuma publicação em cache ainda. Clique em 'Sincronizar Comentários Agora' ou atualize os posts.");
    }

    return {
      configured: input.creds.configured,
      token_valid: input.creds.configured && !cfg.last_poll_error,
      login_mode: input.creds.loginMode,
      account_id: input.creds.accountId,
      username: input.cachedProfile?.username ?? null,
      profile_picture_url: input.cachedProfile?.profile_picture_url ?? null,
      proxy_avatar_url: input.cachedProfile?.proxy_avatar_url ?? null,
      reception_mode: cfg.reception_mode,
      cached_media_count: input.cachedMediaCount,
      last_poll_at: cfg.last_poll_at ?? null,
      last_poll_error: cfg.last_poll_error ?? null,
      active_rules_count: activeRulesCount,
      avisos,
    };
  }

  public saveConnectionConfig(patch: Partial<MetaConnectionConfig> & { conta_id?: string }): MetaConnectionConfig {
    const contaId = normalizeMetaAccountScope(patch.conta_id);
    const cur = this.getConnectionConfig(contaId);
    const next: MetaConnectionConfig = {
      conta_id: contaId,
      reception_mode: patch.reception_mode ?? cur.reception_mode,
      poll_interval_sec: Math.max(15, Math.min(300, Number(patch.poll_interval_sec ?? cur.poll_interval_sec))),
      relay_channel_id:
        patch.relay_channel_id !== undefined ? (patch.relay_channel_id ?? null) : (cur.relay_channel_id ?? null),
      relay_verify_token:
        patch.relay_verify_token !== undefined ? (patch.relay_verify_token ?? null) : (cur.relay_verify_token ?? null),
      relay_enabled: patch.relay_enabled !== undefined ? Boolean(patch.relay_enabled) : Boolean(cur.relay_enabled),
      relay_fallback_to_polling:
        patch.relay_fallback_to_polling !== undefined
          ? Boolean(patch.relay_fallback_to_polling)
          : Boolean(cur.relay_fallback_to_polling),
      public_https_domain:
        patch.public_https_domain !== undefined
          ? (patch.public_https_domain ?? null)
          : (cur.public_https_domain ?? null),
      last_poll_at: cur.last_poll_at ?? null,
      last_poll_error: cur.last_poll_error ?? null,
      atualizado_em: new Date().toISOString(),
    };
    this.writeRelayFallbackFlag(normalizeMetaAccountScope(contaId), Boolean(next.relay_fallback_to_polling));
    this.db.connection
      .prepare(
        `INSERT INTO meta_comment_connection_config (
           conta_id, reception_mode, poll_interval_sec, relay_channel_id,
           relay_verify_token, relay_enabled, public_https_domain, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(conta_id) DO UPDATE SET
           reception_mode = excluded.reception_mode,
           poll_interval_sec = excluded.poll_interval_sec,
           relay_channel_id = excluded.relay_channel_id,
           relay_verify_token = excluded.relay_verify_token,
           relay_enabled = excluded.relay_enabled,
           public_https_domain = excluded.public_https_domain,
           atualizado_em = excluded.atualizado_em;`
      )
      .run(
        next.conta_id,
        next.reception_mode,
        next.poll_interval_sec,
        next.relay_channel_id ?? null,
        next.relay_verify_token ?? null,
        next.relay_enabled ? 1 : 0,
        next.public_https_domain ?? null,
        next.atualizado_em
      );
    return next;
  }

  public async processDueScheduledNodes(): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const nowIso = new Date().toISOString();
      const dueRows = this.db.connection
        .prepare(
          `SELECT * FROM meta_dm_flow_sessions
           WHERE status = 'waiting_delay' AND next_run_at IS NOT NULL AND next_run_at <= ?
           LIMIT 25;`
        )
        .all(nowIso) as Array<Record<string, unknown>>;

      let count = 0;
      for (const raw of dueRows) {
        const session = mapSessionRow(raw);
        const rule = this.getRule(session.rule_id);
        if (!rule) continue;
        session.status = "running";
        session.next_run_at = null;
        await this.engine.runFlowFromCurrentNode(session, rule);
        count += 1;
      }
      return count;
    } finally {
      this.sweeping = false;
    }
  }
}
