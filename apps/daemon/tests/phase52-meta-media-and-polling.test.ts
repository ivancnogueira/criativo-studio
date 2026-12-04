import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initializeDatabase } from "../src/database/client.ts";
import type { FetchLike } from "../src/engine/providers/provider-interface.ts";
import {
  matchesMetaAccountScope,
  normalizeMetaAccountScope,
} from "../src/social/meta-comment-dm-matcher.ts";
import {
  buildProxyThumbnailUrl,
  isAllowedMetaCdnUrl,
} from "../src/social/meta-media-catalog-service.ts";
import { createPhase47Runtime } from "../src/social/phase47-runtime.ts";
import type { VaultService } from "../src/vault/vault-service.ts";

function makeMemoryVault(secrets: Record<string, string>): VaultService {
  const map = new Map(Object.entries(secrets));
  return {
    getSecret: (key: string) => map.get(key) ?? null,
    tryGetSecret: (key: string) => map.get(key) ?? null,
    setSecret: (key: string, value: string) => {
      map.set(key, value);
    },
  } as unknown as VaultService;
}

describe("Fase 52 — Fundação Meta Real, Catálogo de Mídias, Proxy Anti-SSRF e Resgate do Polling", () => {
  it("IG52-06: schema-phase52.ts + applyPhase52Migrations são idempotentes e criam tabelas/colunas v1.2", () => {
    const db = initializeDatabase({ dbPath: ":memory:" });
    db.initializeDatabase(); // 2ª execução idempotente
    const tables = db.listTables();
    assert.ok(tables.includes("meta_automation_folders"));
    assert.ok(tables.includes("meta_media_catalog_cache"));
    assert.ok(tables.includes("meta_dm_link_clicks"));
    assert.ok(tables.includes("meta_dm_default_reply_cooldowns"));

    const ruleCols = db.connection
      .prepare("PRAGMA table_info(meta_comment_rules);")
      .all() as Array<{ name: string }>;
    const colSet = new Set(ruleCols.map((c) => c.name));
    for (const expected of [
      "trigger_type",
      "folder_id",
      "deleted_at",
      "hide_rules_json",
      "flow_graph_json",
      "builder_mode",
      "cooldown_sec",
      "cover_thumbnail_url",
    ]) {
      assert.ok(colSet.has(expected), `coluna esperada ausente: ${expected}`);
    }
    db.close();
  });

  it("IG52-02: isAllowedMetaCdnUrl aceita CDNs oficiais Meta e bloqueia SSRF/IP/HTTP", () => {
    assert.equal(
      isAllowedMetaCdnUrl("https://scontent-gru1-1.cdninstagram.com/v/t51/foto_demo.jpg"),
      true,
    );
    assert.equal(
      isAllowedMetaCdnUrl("https://scontent.xx.fbcdn.net/v/t51/reel_capa.jpg"),
      true,
    );
    assert.ok(
      buildProxyThumbnailUrl("https://scontent.cdninstagram.com/a.jpg")?.startsWith(
        "/api/instagram/comment-dm/media-proxy?url=",
      ),
    );
    // Bloqueios anti-SSRF
    assert.equal(isAllowedMetaCdnUrl("http://scontent.cdninstagram.com/a.jpg"), false);
    assert.equal(isAllowedMetaCdnUrl("https://127.0.0.1/secret"), false);
    assert.equal(isAllowedMetaCdnUrl("https://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedMetaCdnUrl("https://localhost:3117/api/health"), false);
    assert.equal(isAllowedMetaCdnUrl("https://evil.example.com/cdninstagram.com.png"), false);
    assert.equal(isAllowedMetaCdnUrl("https://user:pass@scontent.cdninstagram.com/a.jpg"), false);
  });

  it("IG52-01 + IG52-03 + IG52-04 + IG52-05: catálogo dual-host, polling sem erro SQL, normalização de conta e /health", async () => {
    const db = initializeDatabase({ dbPath: ":memory:" });
    const calledUrls: string[] = [];

    const fetchMock: FetchLike = async (url: string) => {
      calledUrls.push(url);
      if (url.includes("/media?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "media_reel_001",
                caption: "Comente QUERO para receber o guia",
                media_type: "VIDEO",
                media_product_type: "REELS",
                media_url: "https://video.cdninstagram.com/reel.mp4",
                thumbnail_url: "https://scontent.cdninstagram.com/thumb_reel_001.jpg",
                permalink: "https://www.instagram.com/reel/demo1/",
                timestamp: new Date().toISOString(),
                like_count: 120,
                comments_count: 14,
              },
              {
                id: "media_post_002",
                caption: "Carrossel educativo de exemplo",
                media_type: "CAROUSEL_ALBUM",
                media_product_type: "FEED",
                media_url: "https://scontent.cdninstagram.com/post_002.jpg",
                permalink: "https://www.instagram.com/p/demo2/",
                timestamp: new Date().toISOString(),
              },
            ],
          }),
          text: async () => "",
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      if (url.includes("/comments?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "comment_live_101",
                text: "Eu quero muito!",
                timestamp: new Date().toISOString(),
                from: { id: "ig_follower_77", username: "seguidor_demo" },
              },
            ],
          }),
          text: async () => "",
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      if (url.includes("/messages") || url.includes("/replies")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ message_id: "mid_sent_1", id: "rep_1" }),
          text: async () => JSON.stringify({ message_id: "mid_sent_1", id: "rep_1" }),
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      // Perfil
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "ig_acct_999",
          username: "criador_demo",
          name: "Estúdio Demo",
          profile_picture_url: "https://scontent.cdninstagram.com/avatar_demo.jpg",
        }),
        text: async () => "",
      } as unknown as Awaited<ReturnType<FetchLike>>;
    };

    const vault = makeMemoryVault({
      IG_ACCESS_TOKEN: "tok_demo_secret_52",
      IG_USER_ID: "ig_acct_999",
      IG_LOGIN_MODE: "instagram",
    });

    const rt = createPhase47Runtime({
      db,
      vault,
      workspaceRoot: process.cwd(),
      fetchImpl: fetchMock,
    });

    // Regra em all_posts salva com conta_id "principal"
    const rule = rt.service.createRule({
      conta_id: "principal",
      nome: "Auto-DM Guia Demo",
      ativo: true,
      match_mode: "contains",
      keywords: ["quero"],
      post_scope: "all_posts",
      public_replies: ["Te mandei no Direct!"],
      opening_message: { text: "Oi! Clique abaixo:", button_label: "Me envie o link" },
      flow_nodes: [],
    });
    assert.equal(rule.trigger_type, "comment");

    // Polling com cache inicialmente VAZIO deve buscar mídias em graph.instagram.com sem erro SQL e disparar regra
    const scan = await rt.pollingWorker.scanOnce();
    assert.equal(scan.error, null);
    assert.equal(scan.mediaScanned, 2);
    assert.ok(scan.processed >= 1);
    assert.equal(scan.recovered, 1);
    assert.ok(
      calledUrls.some((u) => u.startsWith("https://graph.instagram.com/") && u.includes("/media?")),
      "deve consultar mídias em graph.instagram.com no modo instagram",
    );
    assert.ok(
      calledUrls.some((u) => u.startsWith("https://graph.instagram.com/") && u.includes("/comments?")),
      "deve consultar comentários em graph.instagram.com no modo instagram",
    );

    // Filtragem do catálogo por reels vs posts
    const reelsOnly = await rt.mediaCatalog.fetchAndCacheMedia({ type: "reels" });
    assert.equal(reelsOnly.ok, true);
    assert.equal(reelsOnly.items.length, 1);
    assert.equal(reelsOnly.items[0]?.media_id, "media_reel_001");
    assert.ok(reelsOnly.items[0]?.proxy_thumbnail_url?.includes("thumb_reel_001"));
    assert.equal(reelsOnly.profile?.username, "criador_demo");

    // Normalização de conta_id
    assert.equal(normalizeMetaAccountScope("default"), "principal");
    assert.equal(normalizeMetaAccountScope(null), "principal");
    assert.equal(matchesMetaAccountScope("principal", "default"), true);
    assert.equal(matchesMetaAccountScope("principal", "ig_acct_999", "ig_acct_999"), true);
    assert.equal(matchesMetaAccountScope("principal", "cliente_b", "ig_acct_999"), false);

    // Health sem expor token
    const health = rt.service.getConnectionHealth({
      creds: rt.client.getCredentials(),
      cachedMediaCount: rt.mediaCatalog.countCachedMedia(),
      cachedProfile: rt.mediaCatalog.readCachedProfile("principal"),
    });
    assert.equal(health.configured, true);
    assert.equal(health.login_mode, "instagram");
    assert.equal(health.username, "criador_demo");
    assert.equal(health.cached_media_count, 2);
    assert.equal(health.active_rules_count, 1);
    assert.equal(JSON.stringify(health).includes("tok_demo_secret_52"), false);

    rt.dispose();
    db.close();
  });

  it("IG52-07: poller de conversas DM faz fallback em 2 etapas, detecta clique postback vazio e entrega link 24h", async () => {
    const db = initializeDatabase({ dbPath: ":memory:" });
    const sentBodies: Array<Record<string, unknown>> = [];

    const fetchMock: FetchLike = async (url: string, init?: { method?: string; body?: string }) => {
      if (url.includes("/me/accounts")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "fb_page_demo_52",
                name: "Pagina Demo",
                access_token: "EAA_PAGE_TOKEN_DEMO",
                instagram_business_account: { id: "ig_acct_demo_52" },
              },
            ],
          }),
          text: async () => "",
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      if (url.includes("/comments?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [] }),
          text: async () => "",
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      // Simula fast lookup por user_id retornando vazio e fallback leve limit=3 retornando a conversa
      if (url.includes("/fb_page_demo_52/conversations") && url.includes("user_id=")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ data: [] }),
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      if (url.includes("/fb_page_demo_52/conversations") && url.includes("limit=3")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              data: [{ id: "conv_ig_demo_1", updated_time: new Date().toISOString() }],
            }),
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      if (url.includes("/conv_ig_demo_1/messages?")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              data: [
                {
                  id: "mid_click_postback_1",
                  message: "",
                  created_time: new Date().toISOString(),
                  from: { id: "igsid_follower_demo", username: "seguidor_teste" },
                },
              ],
            }),
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      if (url.includes("/messages") && init?.method === "POST") {
        const parsed = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        sentBodies.push(parsed);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ message_id: "mid_24h_sent_1", recipient_id: "igsid_follower_demo" }),
        } as unknown as Awaited<ReturnType<FetchLike>>;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        text: async () => "{}",
      } as unknown as Awaited<ReturnType<FetchLike>>;
    };

    const vault = makeMemoryVault({
      IG_ACCESS_TOKEN: "EAA_USER_TOKEN_DEMO",
      IG_USER_ID: "ig_acct_demo_52",
    });

    const rt = createPhase47Runtime({
      db,
      vault,
      workspaceRoot: process.cwd(),
      fetchImpl: fetchMock,
    });

    const rule = rt.service.createRule({
      conta_id: "principal",
      nome: "Fluxo Link Demo",
      ativo: true,
      match_mode: "contains",
      keywords: ["link"],
      post_scope: "specific_posts",
      target_media_ids: ["media_demo_52"],
      opening_message: {
        text: "Clique abaixo para receber o link:",
        button_label: "Me envie o link",
        button_payload: "open_flow",
        next_node_id: "node_link_1",
      },
      flow_nodes: [
        {
          node_id: "node_link_1",
          type: "send_message",
          messages: ["Aqui está o seu acesso!"],
          buttons: [{ id: "lnk_1", label: "Acessar agora", kind: "web_url", url: "https://exemplo.com/acesso" }],
        },
      ],
    });

    const nowIso = new Date().toISOString();
    db.connection
      .prepare(
        `INSERT INTO meta_dm_flow_sessions (
           session_id, rule_id, conta_id, comment_id, media_id, ig_user_id, ig_username,
           anchor_spent, window_24h_expires_at, current_node_id, waiting_for,
           collected_data_json, next_run_at, status, criado_em, atualizado_em
         ) VALUES (?, ?, 'principal', 'c_demo_1', 'media_demo_52', 'old_comment_uid', 'seguidor_teste', 1, NULL, 'node_link_1', 'open_flow', '{}', NULL, 'awaiting_postback', ?, ?);`,
      )
      .run("dmsess-demo-52", rule.rule_id, nowIso, nowIso);

    const scan = await rt.pollingWorker.scanOnce(undefined, { forceIgnoreMode: true });
    assert.equal(scan.dmError, null);
    assert.equal(scan.dmAdvanced, 1);
    assert.equal(sentBodies.length, 1);
    assert.deepEqual(sentBodies[0]?.recipient, { id: "igsid_follower_demo" });

    const sessRow = db.connection
      .prepare("SELECT status, ig_user_id, window_24h_expires_at FROM meta_dm_flow_sessions WHERE session_id = 'dmsess-demo-52';")
      .get() as { status: string; ig_user_id: string; window_24h_expires_at: string | null };
    assert.equal(sessRow.status, "completed");
    assert.equal(sessRow.ig_user_id, "igsid_follower_demo");
    assert.ok(sessRow.window_24h_expires_at);

    const dm24Log = db.connection
      .prepare("SELECT outcome FROM meta_comment_action_logs WHERE event_kind = 'dm_24h' LIMIT 1;")
      .get() as { outcome?: string } | undefined;
    assert.equal(dm24Log?.outcome, "sent");

    rt.dispose();
    db.close();
  });
});
