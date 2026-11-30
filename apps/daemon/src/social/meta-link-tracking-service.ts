import { randomBytes, randomUUID } from "node:crypto";
import type { CriativoDatabase } from "../database/client.ts";
import { isSafePublicHttpsUrl } from "./meta-comment-dm-node-runners.ts";

/**
 * Valida se o domínio público HTTPS configurado pelo usuário pode hospedar o
 * redirecionador `/api/instagram/t/:token` (Zero-IP bruto, sem HTTP/localhost).
 */
export function isSafePublicHttpsBase(rawUrl?: string | null): string | null {
  const raw = String(rawUrl ?? "").trim();
  if (!raw) return null;
  const candidate = raw.startsWith("https://") ? raw : raw.includes("://") ? raw : `https://${raw}`;
  if (!isSafePublicHttpsUrl(candidate)) return null;
  try {
    const parsed = new URL(candidate);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export class MetaLinkTrackingService {
  private readonly db: CriativoDatabase;

  constructor(deps: { db: CriativoDatabase }) {
    this.db = deps.db;
  }

  public wrapOutboundLink(input: {
    contaId: string;
    ruleId: string;
    sessionId?: string | null;
    targetUrl: string;
    buttonLabel?: string | null;
    publicHttpsDomain?: string | null;
  }): string {
    const cleanTarget = input.targetUrl.trim();
    if (!isSafePublicHttpsUrl(cleanTarget)) {
      throw new Error("URL de destino inválida ou insegura (use HTTPS público sem IP bruto).");
    }

    const safeBase = isSafePublicHttpsBase(input.publicHttpsDomain);
    if (!safeBase) {
      // Sem domínio HTTPS público válido: preserva a URL destino original sem jamais expor IP local
      return cleanTarget;
    }

    const token = randomBytes(9).toString("base64url");
    const nowIso = new Date().toISOString();
    this.db.connection
      .prepare(
        `INSERT INTO meta_dm_link_clicks (
           click_id, token, rule_id, session_id, conta_id, target_url,
           button_label, clicks_count, first_clicked_at, last_clicked_at, criado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?);`,
      )
      .run(
        `clk-${randomUUID().slice(0, 12)}`,
        token,
        input.ruleId,
        input.sessionId ?? null,
        input.contaId,
        cleanTarget,
        input.buttonLabel ?? null,
        nowIso,
      );

    return `${safeBase}/api/instagram/t/${encodeURIComponent(token)}`;
  }

  public resolveAndRecordClick(token: string): {
    ok: boolean;
    targetUrl?: string;
    sessionId?: string | null;
    ruleId?: string;
  } {
    const cleanToken = token.trim();
    if (!cleanToken || cleanToken.length > 64) {
      return { ok: false };
    }
    const row = this.db.connection
      .prepare(
        `SELECT click_id, rule_id, session_id, target_url FROM meta_dm_link_clicks
         WHERE token = ? LIMIT 1;`,
      )
      .get(cleanToken) as
      | { click_id: string; rule_id: string; session_id: string | null; target_url: string }
      | undefined;

    if (!row || !isSafePublicHttpsUrl(row.target_url)) {
      return { ok: false };
    }

    const nowIso = new Date().toISOString();
    this.db.connection
      .prepare(
        `UPDATE meta_dm_link_clicks
         SET clicks_count = clicks_count + 1,
             first_clicked_at = COALESCE(first_clicked_at, ?),
             last_clicked_at = ?
         WHERE click_id = ?;`,
      )
      .run(nowIso, nowIso, row.click_id);

    return {
      ok: true,
      targetUrl: row.target_url,
      sessionId: row.session_id,
      ruleId: row.rule_id,
    };
  }

  public recordPostbackClick(input: {
    contaId: string;
    ruleId: string;
    sessionId: string;
    buttonLabel?: string | null;
  }): void {
    const nowIso = new Date().toISOString();
    this.db.connection
      .prepare(
        `INSERT INTO meta_dm_link_clicks (
           click_id, token, rule_id, session_id, conta_id, target_url,
           button_label, clicks_count, first_clicked_at, last_clicked_at, criado_em
         ) VALUES (?, ?, ?, ?, ?, 'https://postback.local.invalid/click', ?, 1, ?, ?, ?);`,
      )
      .run(
        `clk-${randomUUID().slice(0, 12)}`,
        `pb_${randomBytes(8).toString("base64url")}`,
        input.ruleId,
        input.sessionId,
        input.contaId,
        input.buttonLabel ?? "postback",
        nowIso,
        nowIso,
        nowIso,
      );
  }

  public hasSessionClicked(sessionId: string): boolean {
    const row = this.db.connection
      .prepare(
        `SELECT 1 AS hit FROM meta_dm_link_clicks
         WHERE session_id = ? AND clicks_count > 0 LIMIT 1;`,
      )
      .get(sessionId) as { hit: number } | undefined;
    return Boolean(row?.hit);
  }
}
