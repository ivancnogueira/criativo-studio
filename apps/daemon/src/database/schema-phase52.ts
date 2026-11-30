import type { SchemaTableDefinition } from "./schema-core.ts";

/**
 * Tabelas SQLite aditivas da Fase 52 (Milestone v1.2.0 — Fluxos Instagram Pro):
 * Pastas de automações, catálogo de mídias com thumbnails reais, tracking seguro
 * de cliques/CTR e cooldown anti-spam para Resposta Padrão (`default_reply`).
 * Mantém `apps/daemon/src/database/migrations.ts` estritamente congelado.
 */
export const SCHEMA_PHASE52_TABLES: readonly SchemaTableDefinition[] = [
  {
    nome: "meta_automation_folders",
    sql: `
      CREATE TABLE IF NOT EXISTS meta_automation_folders (
        folder_id TEXT PRIMARY KEY,
        conta_id TEXT,
        nome TEXT NOT NULL,
        cor_hex TEXT NOT NULL DEFAULT '#42A0FF',
        ordem INTEGER NOT NULL DEFAULT 0,
        criado_em TEXT NOT NULL,
        atualizado_em TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_meta_automation_folders_ordem
        ON meta_automation_folders (ordem ASC, nome ASC);
    `,
  },
  {
    nome: "meta_media_catalog_cache",
    sql: `
      CREATE TABLE IF NOT EXISTS meta_media_catalog_cache (
        media_id TEXT PRIMARY KEY,
        conta_id TEXT NOT NULL,
        media_type TEXT NOT NULL,
        media_product_type TEXT NOT NULL,
        caption TEXT NOT NULL DEFAULT '',
        media_url TEXT,
        thumbnail_url TEXT,
        permalink TEXT,
        published_at TEXT,
        like_count INTEGER,
        comments_count INTEGER,
        raw_json TEXT NOT NULL DEFAULT '{}',
        sincronizado_em TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_meta_media_catalog_conta_pub
        ON meta_media_catalog_cache (conta_id, published_at DESC, sincronizado_em DESC);
    `,
  },
  {
    nome: "meta_dm_link_clicks",
    sql: `
      CREATE TABLE IF NOT EXISTS meta_dm_link_clicks (
        click_id TEXT PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        rule_id TEXT NOT NULL,
        session_id TEXT,
        conta_id TEXT NOT NULL,
        target_url TEXT NOT NULL,
        button_label TEXT,
        clicks_count INTEGER NOT NULL DEFAULT 0,
        first_clicked_at TEXT,
        last_clicked_at TEXT,
        criado_em TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_meta_dm_link_clicks_rule
        ON meta_dm_link_clicks (rule_id, clicks_count);
      CREATE INDEX IF NOT EXISTS idx_meta_dm_link_clicks_session
        ON meta_dm_link_clicks (session_id, clicks_count);
    `,
  },
  {
    nome: "meta_dm_default_reply_cooldowns",
    sql: `
      CREATE TABLE IF NOT EXISTS meta_dm_default_reply_cooldowns (
        conta_id TEXT NOT NULL,
        ig_user_id TEXT NOT NULL,
        last_sent_at TEXT NOT NULL,
        PRIMARY KEY (conta_id, ig_user_id)
      );
    `,
  },
];

export const SCHEMA_PHASE52_TABLE_NAMES = [
  "meta_automation_folders",
  "meta_media_catalog_cache",
  "meta_dm_link_clicks",
  "meta_dm_default_reply_cooldowns",
] as const;
