import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initializeDatabase } from "../src/database/client.ts";
import { createPhase47Runtime } from "../src/social/phase47-runtime.ts";

describe("Fase 53 — Backend de Pastas, Lixeira, Duplicação, Bulk-Move e Métricas CTR", () => {
  it("IG53-04: CRUD de pastas preserva automações ao excluir pasta e suporta bulk-move", () => {
    const db = initializeDatabase({ dbPath: ":memory:" });
    const rt = createPhase47Runtime({ db, workspaceRoot: process.cwd() });

    const folder = rt.foldersService.createFolder({ nome: "Campanhas Reels", cor_hex: "#42A0FF" });
    assert.ok(folder.folder_id.startsWith("dmfld-"));

    const r1 = rt.service.createRule({
      nome: "Auto-DM Guia",
      ativo: true,
      match_mode: "contains",
      keywords: ["guia"],
      post_scope: "all_posts",
      opening_message: { text: "Oi!", button_label: "Quero" },
    });
    const r2 = rt.service.createRule({
      nome: "Auto-DM Oferta",
      ativo: false,
      match_mode: "contains",
      keywords: ["preco"],
      post_scope: "all_posts",
      opening_message: { text: "Olá!", button_label: "Ver preço" },
    });

    const moved = rt.foldersService.bulkMoveRules([r1.rule_id, r2.rule_id], folder.folder_id);
    assert.equal(moved, 2);

    const listedFolders = rt.foldersService.listFolders();
    assert.equal(listedFolders[0]?.rule_count, 2);

    const inFolder = rt.service.listRules(undefined, { folderId: folder.folder_id });
    assert.equal(inFolder.length, 2);

    const renamed = rt.foldersService.renameFolder(folder.folder_id, { nome: "Lançamentos" });
    assert.equal(renamed.nome, "Lançamentos");

    // Excluir pasta mantém as regras intactas na raiz
    assert.equal(rt.foldersService.deleteFolder(folder.folder_id), true);
    const afterDelete = rt.service.listRules();
    assert.equal(afterDelete.length, 2);
    assert.equal(afterDelete.every((r) => r.folder_id === null), true);

    rt.dispose();
    db.close();
  });

  it("IG53-03 + IG53-04: duplicação, ciclo soft-delete/restore/purge e cálculo de Execuções/CTR/Capa", () => {
    const db = initializeDatabase({ dbPath: ":memory:" });
    const rt = createPhase47Runtime({ db, workspaceRoot: process.cwd() });
    const nowIso = new Date().toISOString();

    db.connection
      .prepare(
        `INSERT INTO meta_media_catalog_cache (
           media_id, conta_id, media_type, media_product_type, caption,
           media_url, thumbnail_url, permalink, published_at, sincronizado_em
         ) VALUES ('media_capa_1', 'principal', 'VIDEO', 'REELS', 'Post exemplo',
           NULL, 'https://scontent.cdninstagram.com/capa_1.jpg', NULL, ?, ?);`,
      )
      .run(nowIso, nowIso);

    const orig = rt.service.createRule({
      nome: "Auto-DM Link Principal",
      ativo: true,
      match_mode: "contains",
      keywords: ["link"],
      post_scope: "specific_posts",
      target_media_ids: ["media_capa_1"],
      opening_message: { text: "Oi!", button_label: "Me envie o link" },
    });

    // Registra 4 sessões (2 com janela 24h aberta) e 1 clique -> CTR = 25%
    for (let i = 1; i <= 4; i += 1) {
      db.connection
        .prepare(
          `INSERT INTO meta_dm_flow_sessions (
             session_id, rule_id, conta_id, comment_id, media_id, ig_user_id,
             anchor_spent, window_24h_expires_at, status, criado_em, atualizado_em
           ) VALUES (?, ?, 'principal', ?, 'media_capa_1', ?, 1, ?, 'completed', ?, ?);`,
        )
        .run(
          `sess_${i}`,
          orig.rule_id,
          `cm_${i}`,
          `usr_${i}`,
          i <= 2 ? nowIso : null,
          nowIso,
          nowIso,
        );
    }
    db.connection
      .prepare(
        `INSERT INTO meta_dm_link_clicks (
           click_id, token, rule_id, session_id, conta_id, target_url, clicks_count, criado_em
         ) VALUES ('clk_1', 'tok_abc', ?, 'sess_1', 'principal', 'https://seusite.com/guia', 1, ?);`,
      )
      .run(orig.rule_id, nowIso);

    const rulesWithMetrics = rt.service.listRules();
    assert.equal(rulesWithMetrics.length, 1);
    assert.equal(rulesWithMetrics[0]?.metrics?.executions, 4);
    assert.equal(rulesWithMetrics[0]?.metrics?.opened_24h, 2);
    assert.equal(rulesWithMetrics[0]?.metrics?.clicks, 1);
    assert.equal(rulesWithMetrics[0]?.metrics?.ctr_pct, 25);
    assert.ok(rulesWithMetrics[0]?.cover_thumbnail_url?.includes("/api/instagram/comment-dm/media-proxy?url="));

    // Duplicação nasce pausada
    const copy = rt.foldersService.duplicateRule(orig.rule_id);
    assert.equal(copy.ativo, false);
    assert.equal(copy.nome, "Auto-DM Link Principal (Cópia)");

    // Soft-delete -> aparece só na Lixeira -> restaurar -> purge definitivo
    assert.equal(rt.foldersService.softDeleteRule(copy.rule_id), true);
    assert.equal(rt.service.listRules().length, 1);
    assert.equal(rt.service.listRules(undefined, { onlyTrashed: true }).length, 1);

    const restored = rt.foldersService.restoreRule(copy.rule_id);
    assert.ok(restored);
    assert.equal(rt.service.listRules().length, 2);

    assert.equal(rt.foldersService.purgeRule(copy.rule_id), true);
    assert.equal(rt.service.listRules().length, 1);

    rt.dispose();
    db.close();
  });
});
