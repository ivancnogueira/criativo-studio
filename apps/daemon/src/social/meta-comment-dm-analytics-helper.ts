import type {
  CommentDmActionLog,
  CommentDmAnalyticsSummary,
  CommentDmRule,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import { normalizeMetaAccountScope } from "./meta-comment-dm-matcher.ts";

export interface PaginatedLogsResult {
  logs: CommentDmActionLog[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export function listLogsPaginatedSql(
  db: CriativoDatabase,
  options?: {
    page?: number;
    pageSize?: number;
    filter?: "all" | "dms" | "issues" | "system";
    contaId?: string | null;
  },
): PaginatedLogsResult {
  const safePageSize = Math.max(10, Math.min(200, Math.round(Number(options?.pageSize ?? 25) || 25)));
  const safePage = Math.max(1, Math.round(Number(options?.page ?? 1) || 1));
  const filter = options?.filter ?? "all";
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (options?.contaId) {
    clauses.push("conta_id = ?");
    params.push(normalizeMetaAccountScope(options.contaId));
  }
  if (filter === "dms") {
    clauses.push("event_kind IN ('private_reply', 'dm_24h') AND outcome = 'sent'");
  } else if (filter === "issues") {
    clauses.push("event_kind NOT IN ('relay', 'handover', 'polling', 'dm_poll') AND outcome != 'sent'");
  } else if (filter === "system") {
    clauses.push("event_kind IN ('relay', 'handover', 'polling', 'dm_poll')");
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const countRow = db.connection
    .prepare(`SELECT COUNT(*) AS cnt FROM meta_comment_action_logs ${where};`)
    .get(...params) as { cnt?: number };
  const total = Number(countRow?.cnt ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const effectivePage = Math.min(safePage, totalPages);
  const offset = (effectivePage - 1) * safePageSize;

  const rows = db.connection
    .prepare(
      `SELECT * FROM meta_comment_action_logs ${where} ORDER BY criado_em DESC LIMIT ? OFFSET ?;`,
    )
    .all(...params, safePageSize, offset) as Array<Record<string, unknown>>;

  const logs: CommentDmActionLog[] = rows.map((r) => ({
    log_id: String(r.log_id),
    conta_id: String(r.conta_id),
    rule_id: r.rule_id ? String(r.rule_id) : null,
    session_id: r.session_id ? String(r.session_id) : null,
    comment_id: r.comment_id ? String(r.comment_id) : null,
    event_kind: String(r.event_kind),
    outcome: String(r.outcome),
    reason: r.reason ? String(r.reason) : null,
    details: (() => {
      try {
        return JSON.parse(String(r.details_json ?? "{}")) as Record<string, unknown>;
      } catch {
        return {};
      }
    })(),
    criado_em: String(r.criado_em),
  }));

  return {
    logs,
    total,
    page: effectivePage,
    page_size: safePageSize,
    total_pages: totalPages,
  };
}

export function getAnalyticsSql(
  db: CriativoDatabase,
  input: {
    rules: CommentDmRule[];
    contaId?: string | null;
    hourlyRequestsUsed: number;
    hourlyRequestsLimit: number;
  },
): CommentDmAnalyticsSummary {
  const normConta = input.contaId ? normalizeMetaAccountScope(input.contaId) : null;
  const whereConta = normConta ? "WHERE conta_id = ?" : "";
  const contaArgs = normConta ? [normConta] : [];

  // Conta exclusivamente DMs reais enviadas pela Meta API (abertura Private Reply + DMs janela 24h),
  // sem somar eventos de infraestrutura (`relay`, `handover`, `polling`, `dm_poll`).
  const sentRow = db.connection
    .prepare(
      `SELECT COUNT(*) AS cnt FROM meta_comment_action_logs
       ${whereConta ? `${whereConta} AND` : "WHERE"} event_kind IN ('private_reply', 'dm_24h') AND outcome = 'sent';`,
    )
    .get(...contaArgs) as { cnt?: number };
  const totalSent = Number(sentRow?.cnt ?? 0);

  const skippedRows = db.connection
    .prepare(
      `SELECT COALESCE(reason, outcome) AS grp, COUNT(*) AS cnt FROM meta_comment_action_logs
       ${whereConta ? `${whereConta} AND` : "WHERE"} outcome IN ('skipped', 'deferred_rate_limit')
         AND event_kind NOT IN ('relay', 'handover', 'polling', 'dm_poll')
       GROUP BY COALESCE(reason, outcome);`,
    )
    .all(...contaArgs) as Array<{ grp: string; cnt: number }>;
  const skippedByReason: Record<string, number> = {};
  let totalSkipped = 0;
  for (const r of skippedRows) {
    const c = Number(r.cnt ?? 0);
    totalSkipped += c;
    skippedByReason[String(r.grp)] = c;
  }

  const totalLogsRow = db.connection
    .prepare(`SELECT COUNT(*) AS cnt FROM meta_comment_action_logs ${whereConta};`)
    .get(...contaArgs) as { cnt?: number };
  const totalLogs = Number(totalLogsRow?.cnt ?? 0);

  const totalSessionsRow = db.connection
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN window_24h_expires_at IS NOT NULL THEN 1 ELSE 0 END) AS opened
       FROM meta_dm_flow_sessions ${whereConta};`,
    )
    .get(...contaArgs) as { total: number; opened: number | null };
  const totalSess = Number(totalSessionsRow.total ?? 0);
  const opened24h = Number(totalSessionsRow.opened ?? 0);

  const pendingRow = db.connection
    .prepare(
      `SELECT COUNT(*) AS cnt FROM meta_comment_pending_approvals
       WHERE status = 'pending'${normConta ? " AND conta_id = ?" : ""};`,
    )
    .get(...contaArgs) as { cnt: number };

  const clickSumRow = db.connection
    .prepare(`SELECT COALESCE(SUM(clicks_count), 0) AS total_clicks FROM meta_dm_link_clicks ${whereConta};`)
    .get(...contaArgs) as { total_clicks?: number };
  const totalClicks = Number(clickSumRow?.total_clicks ?? 0);
  const overallCtr = totalSess > 0 ? Math.round((totalClicks / totalSess) * 1000) / 10 : 0;

  return {
    conta_id: normConta,
    total_rules: input.rules.length,
    active_rules: input.rules.filter((r) => r.ativo).length,
    total_sent: totalSent,
    total_skipped: totalSkipped,
    skipped_by_reason: skippedByReason,
    window_24h_opened: opened24h,
    window_24h_open_rate_pct: totalSess > 0 ? Math.round((opened24h / totalSess) * 100) : 0,
    hourly_requests_used: input.hourlyRequestsUsed,
    hourly_requests_limit: input.hourlyRequestsLimit,
    pending_approvals: Number(pendingRow.cnt ?? 0),
    total_logs: totalLogs,
    total_clicks: totalClicks,
    overall_ctr_pct: overallCtr,
  };
}
