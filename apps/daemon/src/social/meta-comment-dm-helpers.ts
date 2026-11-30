import { randomUUID } from "node:crypto";
import type {
  CommentDmActionLog,
  CommentDmRule,
  CommentDmSession,
  DryRunSimulationInput,
  DryRunSimulationResult,
  DryRunTraceStep,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import { evaluateCommentTrigger, evaluateDmOrStoryTrigger } from "./meta-comment-dm-matcher.ts";

export function currentHourBucketUtc(date = new Date()): string {
  return date.toISOString().slice(0, 13);
}

export function isValidEmailInput(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw.trim());
}

export function isValidWhatsappInput(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export function pickRandomMessage(items: string[], fallback = ""): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return fallback;
  return clean[Math.floor(Math.random() * clean.length)]!;
}

export function consumeRateQuotaSql(
  db: CriativoDatabase,
  contaId: string,
  limit: number,
): { allowed: boolean; used: number; limit: number } {
  const bucket = currentHourBucketUtc();
  const nowIso = new Date().toISOString();
  const row = db.connection
    .prepare("SELECT request_count FROM meta_comment_rate_buckets WHERE conta_id = ? AND hour_bucket_utc = ? LIMIT 1;")
    .get(contaId, bucket) as { request_count: number } | undefined;
  const used = Number(row?.request_count ?? 0);
  if (used >= limit) return { allowed: false, used, limit };
  db.connection
    .prepare(
      `INSERT INTO meta_comment_rate_buckets (conta_id, hour_bucket_utc, request_count, atualizado_em)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(conta_id, hour_bucket_utc) DO UPDATE SET
         request_count = meta_comment_rate_buckets.request_count + 1,
         atualizado_em = excluded.atualizado_em;`,
    )
    .run(contaId, bucket, nowIso);
  return { allowed: true, used: used + 1, limit };
}

export function logCommentDmActionSql(
  db: CriativoDatabase,
  input: Omit<CommentDmActionLog, "log_id" | "criado_em">,
): void {
  db.connection
    .prepare(
      `INSERT INTO meta_comment_action_logs (
         log_id, conta_id, rule_id, session_id, comment_id, event_kind, outcome, reason, details_json, criado_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    )
    .run(
      `cdlog-${randomUUID().slice(0, 12)}`,
      input.conta_id,
      input.rule_id,
      input.session_id,
      input.comment_id,
      input.event_kind,
      input.outcome,
      input.reason,
      JSON.stringify(input.details ?? {}),
      new Date().toISOString(),
    );
}

export function updateDmSessionSql(db: CriativoDatabase, session: CommentDmSession): void {
  session.atualizado_em = new Date().toISOString();
  db.connection
    .prepare(
      `UPDATE meta_dm_flow_sessions
       SET ig_user_id = ?, window_24h_expires_at = ?, current_node_id = ?, waiting_for = ?,
           collected_data_json = ?, next_run_at = ?, status = ?, atualizado_em = ?
       WHERE session_id = ?;`,
    )
    .run(
      session.ig_user_id,
      session.window_24h_expires_at,
      session.current_node_id,
      session.waiting_for,
      JSON.stringify(session.collected_data),
      session.next_run_at,
      session.status,
      session.atualizado_em,
      session.session_id,
    );
}

export function insertPendingApprovalSql(
  db: CriativoDatabase,
  input: {
    ruleId: string;
    contaId: string;
    commentId: string;
    mediaId: string;
    senderIgId: string;
    senderUsername: string | null;
    commentText: string;
    publicReply: string | null;
    openingText: string;
  },
): string {
  const approvalId = `cdapr-${randomUUID().slice(0, 12)}`;
  db.connection
    .prepare(
      `INSERT INTO meta_comment_pending_approvals (
         approval_id, rule_id, conta_id, comment_id, media_id, sender_ig_id,
         sender_username, comment_text, proposed_public_reply, proposed_dm_text,
         status, decided_by, criado_em, decided_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL);`,
    )
    .run(
      approvalId,
      input.ruleId,
      input.contaId,
      input.commentId,
      input.mediaId,
      input.senderIgId,
      input.senderUsername,
      input.commentText,
      input.publicReply,
      input.openingText,
      new Date().toISOString(),
    );
  return approvalId;
}

export function checkAndTouchDefaultReplyCooldownSql(
  db: CriativoDatabase,
  contaId: string,
  igUserId: string,
  cooldownSec: number,
): { allowed: boolean; remainingSec: number } {
  const numericCooldown = Number(cooldownSec);
  const safeCooldown = Number.isFinite(numericCooldown) && numericCooldown >= 0 ? numericCooldown : 3600;
  if (safeCooldown <= 0) {
    return { allowed: true, remainingSec: 0 };
  }
  const nowMs = Date.now();
  const row = db.connection
    .prepare(
      `SELECT last_sent_at FROM meta_dm_default_reply_cooldowns
       WHERE conta_id = ? AND ig_user_id = ? LIMIT 1;`,
    )
    .get(contaId, igUserId) as { last_sent_at: string } | undefined;

  if (row?.last_sent_at) {
    const elapsedSec = Math.floor((nowMs - Date.parse(row.last_sent_at)) / 1000);
    if (Number.isFinite(elapsedSec) && elapsedSec < safeCooldown) {
      return { allowed: false, remainingSec: safeCooldown - elapsedSec };
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  db.connection
    .prepare(
      `INSERT INTO meta_dm_default_reply_cooldowns (conta_id, ig_user_id, last_sent_at)
       VALUES (?, ?, ?)
       ON CONFLICT(conta_id, ig_user_id) DO UPDATE SET last_sent_at = excluded.last_sent_at;`,
    )
    .run(contaId, igUserId, nowIso);
  return { allowed: true, remainingSec: 0 };
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapRuleRow(row: Record<string, unknown>): CommentDmRule {
  const rawHide = safeJsonParse<CommentDmRule["hide_rules"]>(row.hide_rules_json, null);
  const hideRules =
    rawHide && typeof rawHide === "object" && "enabled" in rawHide ? rawHide : null;
  const rawGraph = safeJsonParse<CommentDmRule["flow_graph"]>(row.flow_graph_json, null);
  const triggerRaw = String(row.trigger_type ?? "comment");
  const triggerType = (
    ["comment", "story_reply", "story_mention", "dm_keyword", "default_reply"].includes(triggerRaw)
      ? triggerRaw
      : "comment"
  ) as NonNullable<CommentDmRule["trigger_type"]>;
  const builderMode = String(row.builder_mode ?? "guided") === "graph" ? "graph" : "guided";

  return {
    rule_id: String(row.rule_id),
    conta_id: row.conta_id ? String(row.conta_id) : null,
    nome: String(row.nome),
    ativo: Number(row.ativo) === 1,
    trigger_type: triggerType,
    folder_id: row.folder_id ? String(row.folder_id) : null,
    deleted_at: row.deleted_at ? String(row.deleted_at) : null,
    match_mode: String(row.match_mode) as CommentDmRule["match_mode"],
    keywords: safeJsonParse(row.keywords_json, []),
    negative_keywords: safeJsonParse(row.negative_keywords_json, []),
    post_scope: String(row.post_scope) as CommentDmRule["post_scope"],
    target_media_ids: safeJsonParse(row.target_media_ids_json, []),
    include_comment_replies: Number(row.include_comment_replies) === 1,
    allow_live_comments: Number(row.allow_live_comments) === 1,
    reply_once_per_user_per_post: Number(row.reply_once_per_user_per_post) === 1,
    require_human_approval: Number(row.require_human_approval) === 1,
    public_replies: safeJsonParse(row.public_replies_json, []),
    opening_message: safeJsonParse(row.opening_message_json, {
      text: "",
      button_label: "Quero receber",
    }),
    flow_nodes: safeJsonParse(row.flow_nodes_json, []),
    crm_tags: safeJsonParse(row.crm_tags_json, []),
    hide_rules: hideRules,
    flow_graph: rawGraph,
    builder_mode: builderMode,
    cooldown_sec:
      row.cooldown_sec !== undefined && row.cooldown_sec !== null && Number.isFinite(Number(row.cooldown_sec))
        ? Math.max(0, Number(row.cooldown_sec))
        : 3600,
    cover_thumbnail_url: row.cover_thumbnail_url ? String(row.cover_thumbnail_url) : null,
    criado_em: String(row.criado_em),
    atualizado_em: String(row.atualizado_em),
  };
}

export function mapSessionRow(row: Record<string, unknown>): CommentDmSession {
  return {
    session_id: String(row.session_id),
    rule_id: String(row.rule_id),
    conta_id: String(row.conta_id),
    comment_id: String(row.comment_id),
    media_id: String(row.media_id),
    ig_user_id: String(row.ig_user_id),
    ig_username: row.ig_username ? String(row.ig_username) : null,
    anchor_spent: Number(row.anchor_spent) === 1,
    window_24h_expires_at: row.window_24h_expires_at ? String(row.window_24h_expires_at) : null,
    current_node_id: row.current_node_id ? String(row.current_node_id) : null,
    waiting_for: row.waiting_for ? String(row.waiting_for) : null,
    collected_data: safeJsonParse(row.collected_data_json, {}),
    next_run_at: row.next_run_at ? String(row.next_run_at) : null,
    status: String(row.status) as CommentDmSession["status"],
    criado_em: String(row.criado_em),
    atualizado_em: String(row.atualizado_em),
  };
}

export function simulateCommentDmFlow(
  rule: CommentDmRule,
  input: DryRunSimulationInput
): DryRunSimulationResult {
  const effectiveTrigger = input.trigger_type ?? rule.trigger_type ?? "comment";

  if (effectiveTrigger !== "comment") {
    const dmEval = evaluateDmOrStoryTrigger(
      {
        contaId: rule.conta_id ?? "sim-conta",
        text: input.comment_text,
        isStoryReply: effectiveTrigger === "story_reply",
        isStoryMention: effectiveTrigger === "story_mention",
      },
      [{ ...rule, ativo: true }],
      {},
    );
    if (!dmEval.matched) {
      const reason = dmEval.skipReason ?? "trigger_not_matched";
      return {
        matched: false,
        rule_id: rule.rule_id,
        rule_name: rule.nome,
        skip_reason: reason,
        requires_human_approval: rule.require_human_approval,
        public_reply_preview: null,
        opening_dm_preview: null,
        trace: [
          {
            step: 1,
            stage: "trigger_evaluation",
            window_required: "system",
            window_open: true,
            description: `Regra (${effectiveTrigger}) não disparada: ${reason}`,
          },
        ],
      };
    }

    const trace: DryRunTraceStep[] = [];
    let stepNum = 1;
    const triggerLabelMap: Record<string, string> = {
      story_reply: "Resposta de Story",
      story_mention: "Menção em Story",
      dm_keyword: "Palavra-chave no Direct",
      default_reply: "Resposta Padrão do Direct",
    };
    trace.push({
      step: stepNum++,
      stage: effectiveTrigger,
      window_required: "24h_dm_open",
      window_open: true,
      description: `Gatilho '${triggerLabelMap[effectiveTrigger] ?? effectiveTrigger}' recebido — janela oficial de 24h aberta imediatamente.`,
    });
    if (rule.opening_message.text?.trim()) {
      trace.push({
        step: stepNum++,
        stage: "opening_dm_24h",
        window_required: "24h_dm_open",
        window_open: true,
        description: `Mensagem de abertura (DM 24h): "${rule.opening_message.text.trim()}"`,
      });
    }
    for (const node of rule.flow_nodes) {
      trace.push({
        step: stepNum++,
        stage: node.type,
        window_required: "24h_dm_open",
        window_open: true,
        description: `Bloco '${node.type}' (${node.label || node.node_id}) executado dentro da janela de 24h.`,
      });
    }
    return {
      matched: true,
      rule_id: rule.rule_id,
      rule_name: rule.nome,
      skip_reason: null,
      requires_human_approval: rule.require_human_approval,
      public_reply_preview: null,
      opening_dm_preview: rule.opening_message,
      trace,
    };
  }

  const evalRes = evaluateCommentTrigger(
    {
      contaId: rule.conta_id ?? "sim-conta",
      commentId: "sim-comment-1",
      mediaId: input.media_id?.trim() || rule.target_media_ids[0] || "sim-media-1",
      mediaCreatedAt: new Date().toISOString(),
      parentId: input.is_comment_reply ? "sim-parent-comment" : null,
      senderIgId: "sim-user-1",
      senderUsername: input.sender_username ?? "@seguidor_exemplo",
      text: input.comment_text,
      timestamp: new Date().toISOString(),
      isLive: Boolean(input.is_live_comment),
      sourceMode: "dry_run",
    },
    [rule],
    { ignoreInactive: true }
  );

  if (!evalRes.matched) {
    return {
      matched: false,
      rule_id: rule.rule_id,
      rule_name: rule.nome,
      skip_reason: evalRes.skipReason,
      requires_human_approval: rule.require_human_approval,
      public_reply_preview: null,
      opening_dm_preview: null,
      trace: [
        {
          step: 1,
          stage: "trigger_evaluation",
          window_required: "system",
          window_open: true,
          description: `Regra não disparada: ${evalRes.skipReason}`,
        },
      ],
    };
  }

  const publicReplyPreview = evalRes.livePrivateReplyOnly
    ? null
    : pickRandomMessage(rule.public_replies, "") || null;
  const trace: DryRunTraceStep[] = [];
  let stepNum = 1;

  if (publicReplyPreview) {
    trace.push({
      step: stepNum++,
      stage: "public_reply",
      window_required: "public_reply",
      window_open: true,
      description: `Resposta pública no comentário: "${publicReplyPreview}"`,
    });
  }

  trace.push({
    step: stepNum++,
    stage: "opening_private_reply",
    window_required: "7d_private_reply",
    window_open: true,
    description: `Etapa 1 (Private Reply · âncora comment_id): "${rule.opening_message.text}" [Botão: ${rule.opening_message.button_label}]`,
  });

  const clickedOpening =
    (input.simulated_button_clicks ?? []).length > 0 || (input.simulated_inputs ?? []).length > 0;
  if (!clickedOpening) {
    trace.push({
      step: stepNum++,
      stage: "awaiting_24h_open",
      window_required: "24h_dm_open",
      window_open: false,
      description:
        "Fluxo pausado aguardando clique no botão pelo seguidor para abrir a janela de 24h.",
    });
  } else {
    trace.push({
      step: stepNum++,
      stage: "window_24h_opened",
      window_required: "24h_dm_open",
      window_open: true,
      description: "Seguidor clicou no botão CTA — janela oficial de 24h aberta.",
    });
    for (const node of rule.flow_nodes) {
      trace.push({
        step: stepNum++,
        stage: node.type,
        window_required: "24h_dm_open",
        window_open: true,
        description: `Bloco '${node.type}' (${node.label || node.node_id}) executado dentro da janela de 24h.`,
      });
    }
  }

  return {
    matched: true,
    rule_id: rule.rule_id,
    rule_name: rule.nome,
    skip_reason: null,
    requires_human_approval: rule.require_human_approval,
    public_reply_preview: publicReplyPreview,
    opening_dm_preview: rule.opening_message,
    trace,
  };
}
