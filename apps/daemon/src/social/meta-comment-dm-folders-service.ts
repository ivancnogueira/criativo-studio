import { randomUUID } from "node:crypto";
import type { AutomationFolderRecord, CommentDmRule } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import { normalizeMetaAccountScope } from "./meta-comment-dm-matcher.ts";
import type { MetaCommentDmService } from "./meta-comment-dm-service.ts";

/**
 * Serviço de Pastas, Lixeira (`soft-delete` / `restore` / `purge`), Duplicação
 * e Movimentação em Lote de Automações Instagram (Fase 53 · IG53-03/04).
 */
export class MetaCommentDmFoldersService {
  private readonly db: CriativoDatabase;
  private readonly service: MetaCommentDmService;
  private readonly wsHub?: WebSocketHub;

  constructor(deps: {
    db: CriativoDatabase;
    service: MetaCommentDmService;
    wsHub?: WebSocketHub;
  }) {
    this.db = deps.db;
    this.service = deps.service;
    this.wsHub = deps.wsHub;
  }

  public listFolders(contaId?: string | null): AutomationFolderRecord[] {
    const rows = contaId
      ? (this.db.connection
          .prepare(
            "SELECT * FROM meta_automation_folders WHERE conta_id = ? OR conta_id IS NULL ORDER BY ordem ASC, nome ASC;",
          )
          .all(normalizeMetaAccountScope(contaId)) as Array<Record<string, unknown>>)
      : (this.db.connection
          .prepare("SELECT * FROM meta_automation_folders ORDER BY ordem ASC, nome ASC;")
          .all() as Array<Record<string, unknown>>);

    const countRows = this.db.connection
      .prepare(
        "SELECT folder_id, COUNT(*) AS cnt FROM meta_comment_rules WHERE deleted_at IS NULL AND folder_id IS NOT NULL GROUP BY folder_id;",
      )
      .all() as Array<{ folder_id: string; cnt: number }>;
    const countMap = new Map(countRows.map((r) => [r.folder_id, Number(r.cnt ?? 0)]));

    return rows.map((row) => ({
      folder_id: String(row.folder_id),
      conta_id: row.conta_id ? String(row.conta_id) : null,
      nome: String(row.nome),
      cor_hex: String(row.cor_hex ?? "#42A0FF"),
      ordem: Number(row.ordem ?? 0),
      rule_count: countMap.get(String(row.folder_id)) ?? 0,
      criado_em: String(row.criado_em),
      atualizado_em: String(row.atualizado_em),
    }));
  }

  public createFolder(input: {
    nome: string;
    cor_hex?: string;
    conta_id?: string | null;
  }): AutomationFolderRecord {
    const nome = String(input.nome ?? "").trim();
    if (!nome) throw new Error("Nome da pasta é obrigatório.");
    const folderId = `dmfld-${randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const corHex = /^#[0-9a-fA-F]{6}$/.test(String(input.cor_hex ?? ""))
      ? String(input.cor_hex)
      : "#42A0FF";
    const maxRow = this.db.connection
      .prepare("SELECT COALESCE(MAX(ordem), -1) AS max_ord FROM meta_automation_folders;")
      .get() as { max_ord?: number };
    const nextOrder = Number(maxRow?.max_ord ?? -1) + 1;
    const contaId = input.conta_id?.trim() ? normalizeMetaAccountScope(input.conta_id) : null;

    this.db.connection
      .prepare(
        `INSERT INTO meta_automation_folders (folder_id, conta_id, nome, cor_hex, ordem, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
      )
      .run(folderId, contaId, nome, corHex, nextOrder, nowIso, nowIso);

    this.wsHub?.broadcast("comment_dm:updated", { tipo: "folder_created", folder_id: folderId });
    return {
      folder_id: folderId,
      conta_id: contaId,
      nome,
      cor_hex: corHex,
      ordem: nextOrder,
      rule_count: 0,
      criado_em: nowIso,
      atualizado_em: nowIso,
    };
  }

  public renameFolder(
    folderId: string,
    patch: { nome?: string; cor_hex?: string },
  ): AutomationFolderRecord {
    const existing = this.listFolders().find((f) => f.folder_id === folderId);
    if (!existing) throw new Error(`Pasta '${folderId}' não encontrada.`);
    const nome = patch.nome !== undefined ? String(patch.nome).trim() : existing.nome;
    if (!nome) throw new Error("Nome da pasta não pode ficar vazio.");
    const corHex =
      patch.cor_hex && /^#[0-9a-fA-F]{6}$/.test(patch.cor_hex) ? patch.cor_hex : existing.cor_hex;
    const nowIso = new Date().toISOString();

    this.db.connection
      .prepare("UPDATE meta_automation_folders SET nome = ?, cor_hex = ?, atualizado_em = ? WHERE folder_id = ?;")
      .run(nome, corHex, nowIso, folderId);

    this.wsHub?.broadcast("comment_dm:updated", { tipo: "folder_updated", folder_id: folderId });
    return { ...existing, nome, cor_hex: corHex, atualizado_em: nowIso };
  }

  public deleteFolder(folderId: string): boolean {
    let deleted = false;
    this.db.runInTransaction(() => {
      this.db.connection
        .prepare("UPDATE meta_comment_rules SET folder_id = NULL WHERE folder_id = ?;")
        .run(folderId);
      const res = this.db.connection
        .prepare("DELETE FROM meta_automation_folders WHERE folder_id = ?;")
        .run(folderId);
      deleted = Number(res.changes ?? 0) > 0;
    });
    if (deleted) {
      this.wsHub?.broadcast("comment_dm:updated", { tipo: "folder_deleted", folder_id: folderId });
    }
    return deleted;
  }

  public bulkMoveRules(ruleIds: string[], folderId: string | null): number {
    const cleanIds = Array.from(new Set(ruleIds.map((id) => id.trim()).filter(Boolean)));
    if (cleanIds.length === 0) return 0;
    if (folderId) {
      const exists = this.db.connection
        .prepare("SELECT 1 AS ok FROM meta_automation_folders WHERE folder_id = ? LIMIT 1;")
        .get(folderId) as { ok?: number } | undefined;
      if (!exists) throw new Error(`Pasta destino '${folderId}' não encontrada.`);
    }
    let moved = 0;
    const nowIso = new Date().toISOString();
    this.db.runInTransaction(() => {
      const stmt = this.db.connection.prepare(
        "UPDATE meta_comment_rules SET folder_id = ?, atualizado_em = ? WHERE rule_id = ?;",
      );
      for (const id of cleanIds) {
        const r = stmt.run(folderId, nowIso, id);
        moved += Number(r.changes ?? 0);
      }
    });
    if (moved > 0) {
      this.wsHub?.broadcast("comment_dm:updated", { tipo: "rules_moved", folder_id: folderId, count: moved });
    }
    return moved;
  }

  public softDeleteRule(ruleId: string): boolean {
    const nowIso = new Date().toISOString();
    const res = this.db.connection
      .prepare("UPDATE meta_comment_rules SET deleted_at = ?, ativo = 0, atualizado_em = ? WHERE rule_id = ? AND deleted_at IS NULL;")
      .run(nowIso, nowIso, ruleId);
    const ok = Number(res.changes ?? 0) > 0;
    if (ok) {
      this.wsHub?.broadcast("comment_dm:updated", { tipo: "rule_trashed", rule_id: ruleId });
    }
    return ok;
  }

  public restoreRule(ruleId: string): CommentDmRule | null {
    const nowIso = new Date().toISOString();
    const res = this.db.connection
      .prepare("UPDATE meta_comment_rules SET deleted_at = NULL, atualizado_em = ? WHERE rule_id = ? AND deleted_at IS NOT NULL;")
      .run(nowIso, ruleId);
    if (Number(res.changes ?? 0) === 0) return null;
    this.wsHub?.broadcast("comment_dm:updated", { tipo: "rule_restored", rule_id: ruleId });
    return this.service.getRule(ruleId);
  }

  public purgeRule(ruleId: string): boolean {
    return this.service.deleteRule(ruleId);
  }

  public duplicateRule(ruleId: string): CommentDmRule {
    const orig = this.service.getRule(ruleId);
    if (!orig) throw new Error(`Regra '${ruleId}' não encontrada para duplicação.`);
    return this.service.createRule({
      conta_id: orig.conta_id,
      nome: `${orig.nome} (Cópia)`,
      ativo: false,
      trigger_type: orig.trigger_type,
      folder_id: orig.folder_id ?? null,
      match_mode: orig.match_mode,
      keywords: [...orig.keywords],
      negative_keywords: [...orig.negative_keywords],
      post_scope: orig.post_scope,
      target_media_ids: [...orig.target_media_ids],
      include_comment_replies: orig.include_comment_replies,
      allow_live_comments: orig.allow_live_comments,
      reply_once_per_user_per_post: orig.reply_once_per_user_per_post,
      require_human_approval: orig.require_human_approval,
      public_replies: [...orig.public_replies],
      opening_message: { ...orig.opening_message },
      flow_nodes: JSON.parse(JSON.stringify(orig.flow_nodes)),
      crm_tags: [...orig.crm_tags],
      hide_rules: orig.hide_rules ? JSON.parse(JSON.stringify(orig.hide_rules)) : null,
      flow_graph: orig.flow_graph ? JSON.parse(JSON.stringify(orig.flow_graph)) : null,
      builder_mode: orig.builder_mode,
      cooldown_sec: orig.cooldown_sec,
      cover_thumbnail_url: orig.cover_thumbnail_url ?? null,
    });
  }
}
