import assert from "node:assert/strict";
import test from "node:test";
import { CriativoDatabase } from "../src/database/client.ts";
import { createPhase47Runtime } from "../src/social/phase47-runtime.ts";
import { dispatchParsedMetaWebhookPayload } from "../src/social/meta-relay-client.ts";
import { isSafePublicHttpsBase } from "../src/social/meta-link-tracking-service.ts";
import { VaultService } from "../src/vault/vault-service.ts";

function setupPhase56Env(options?: { failHide?: boolean }) {
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-mestra-fase56");
  vault.setSecret("IG_ACCESS_TOKEN", "ig-token-fase56-secret");
  vault.setSecret("IG_USER_ID", "178414000000056");
  vault.setSecret("IG_LOGIN_MODE", "instagram");

  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const rt = createPhase47Runtime({
    db,
    vault,
    workspaceRoot: process.cwd(),
    fetchImpl: async (url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, method, body });

      if (body && body.hide === true && options?.failHide) {
        return { ok: false, status: 403, text: async () => JSON.stringify({ error: { message: "missing permission" } }) } as Response;
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ message_id: `mid_${calls.length}`, success: true }),
      } as Response;
    },
  });

  return { db, rt, calls };
}

test("IG56-01 + IG56-02: Stories (reply/mention), DM Keyword e Default Reply com cooldown e anti-echo", async () => {
  const { db, rt, calls } = setupPhase56Env();
  try {
    rt.service.createRule({
      nome: "Boas-vindas Menção Story",
      ativo: true,
      trigger_type: "story_mention",
      match_mode: "any",
      post_scope: "all_posts",
      opening_message: { text: "Valeu por marcar a gente no seu Story!", button_label: "Ok" },
      flow_nodes: [],
    });

    rt.service.createRule({
      nome: "Resposta Story VIP",
      ativo: true,
      trigger_type: "story_reply",
      match_mode: "contains",
      keywords: ["vip"],
      post_scope: "all_posts",
      opening_message: { text: "Acesso VIP liberado no Story!", button_label: "Ok" },
      flow_nodes: [],
    });

    rt.service.createRule({
      nome: "DM Palavra Preço",
      ativo: true,
      trigger_type: "dm_keyword",
      match_mode: "contains",
      keywords: ["preco", "valor"],
      negative_keywords: ["caro"],
      post_scope: "all_posts",
      opening_message: { text: "Aqui está nossa tabela oficial!", button_label: "Ok" },
      flow_nodes: [],
    });

    rt.service.createRule({
      nome: "Resposta Padrão DM",
      ativo: true,
      trigger_type: "default_reply",
      match_mode: "any",
      post_scope: "all_posts",
      cooldown_sec: 3600,
      opening_message: { text: "Olá! Já vamos te responder por aqui.", button_label: "Ok" },
      flow_nodes: [],
    });

    // 1. Menção em Story via webhook payload
    await dispatchParsedMetaWebhookPayload(
      {
        entry: [
          {
            messaging: [
              {
                sender: { id: "u_story_mention" },
                timestamp: Date.now(),
                message: {
                  attachments: [{ type: "story_mention", payload: { id: "story_100" } }],
                },
              },
            ],
          },
        ],
      },
      rt.engine,
      "principal",
      "direct_webhook",
    );
    assert.ok(calls.some((c) => JSON.stringify(c.body).includes("Valeu por marcar")));

    // 2. Resposta em Story com palavra "vip"
    await dispatchParsedMetaWebhookPayload(
      {
        entry: [
          {
            messaging: [
              {
                sender: { id: "u_story_reply" },
                timestamp: Date.now(),
                message: {
                  text: "Quero entrar no VIP",
                  reply_to: { story: { id: "story_200" } },
                },
              },
            ],
          },
        ],
      },
      rt.engine,
      "principal",
      "direct_webhook",
    );
    assert.ok(calls.some((c) => JSON.stringify(c.body).includes("Acesso VIP liberado")));

    // 3. DM Keyword ("preço") dispara; negativa ("muito caro preço") cai no default_reply
    await rt.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_dm_kw",
      text: "Qual o preço?",
      timestamp: new Date().toISOString(),
    });
    assert.ok(calls.some((c) => JSON.stringify(c.body).includes("tabela oficial")));

    // 4. Default Reply dispara 1ª vez e bloqueia 2ª vez imediata pelo cooldown
    const firstDefault = await rt.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_default_1",
      text: "Oi tudo bem?",
      timestamp: new Date().toISOString(),
    });
    assert.equal(firstDefault.handled, true);

    const secondDefault = await rt.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_default_1",
      text: "Tem alguem ai?",
      timestamp: new Date().toISOString(),
    });
    assert.equal(secondDefault.handled, false);
    assert.equal(secondDefault.outcome, "default_reply_cooldown");

    // 5. Anti-echo jamais dispara
    const echoRes = await rt.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_echo",
      text: "Qual o preço?",
      isEcho: true,
      timestamp: new Date().toISOString(),
    });
    assert.equal(echoRes.outcome, "ignored_echo");
  } finally {
    rt.dispose();
    db.close();
  }
});

test("IG56-03: Moderação automática oculta comentários com link/telefone/palavra proibida e é fail-open", async () => {
  // Caso sucesso
  {
    const { db, rt, calls } = setupPhase56Env({ failHide: false });
    try {
      rt.service.createRule({
        nome: "DM + Ocultar Spam",
        ativo: true,
        match_mode: "any",
        post_scope: "all_posts",
        opening_message: { text: "Oi!", button_label: "Ver" },
        hide_rules: { enabled: true, hide_links: true, hide_phones: true, hide_keywords: ["golpe"] },
        flow_nodes: [],
      });

      const res = await rt.engine.handleIncomingComment({
        contaId: "principal",
        commentId: "cmt_hide_1",
        mediaId: "m1",
        senderIgId: "u_spam",
        text: "Acesse https://spam.exemplo.com ou chame 11 98888-7777",
        timestamp: new Date().toISOString(),
        sourceMode: "direct_webhook",
      });
      assert.equal(res.outcome, "sent");
      assert.ok(calls.some((c) => c.url.includes("/cmt_hide_1") && c.body?.hide === true));
      assert.ok(rt.service.listLogs(20).some((l) => l.event_kind === "comment_hide" && l.outcome === "hidden"));
    } finally {
      rt.dispose();
      db.close();
    }
  }

  // Caso fail-open: erro 403 no hide não aborta o envio da DM
  {
    const { db, rt } = setupPhase56Env({ failHide: true });
    try {
      rt.service.createRule({
        nome: "DM + Ocultar Fail-Open",
        ativo: true,
        match_mode: "any",
        post_scope: "all_posts",
        opening_message: { text: "Oi!", button_label: "Ver" },
        hide_rules: { enabled: true, hide_after_reply: true },
        flow_nodes: [],
      });
      const res = await rt.engine.handleIncomingComment({
        contaId: "principal",
        commentId: "cmt_hide_2",
        mediaId: "m2",
        senderIgId: "u_ok",
        text: "eu quero",
        timestamp: new Date().toISOString(),
        sourceMode: "direct_webhook",
      });
      assert.equal(res.outcome, "sent");
      assert.ok(rt.service.listLogs(20).some((l) => l.event_kind === "comment_hide" && l.outcome === "failed"));
    } finally {
      rt.dispose();
      db.close();
    }
  }
});

test("IG56-04: Tracking Seguro CTR (Zero-IP, anti-open-redirect, métricas e cancelamento automático de follow-up)", async () => {
  assert.equal(isSafePublicHttpsBase("https://fluxos.seudominio.com"), "https://fluxos.seudominio.com");
  assert.equal(isSafePublicHttpsBase("https://127.0.0.1:3117"), null);
  assert.equal(isSafePublicHttpsBase("http://fluxos.seudominio.com"), null);
  assert.equal(isSafePublicHttpsBase("https://localhost"), null);

  const { db, rt, calls } = setupPhase56Env();
  try {
    // 1. Sem domínio público -> passthrough intacto (Zero-IP)
    const rawPass = rt.linkTracker.wrapOutboundLink({
      contaId: "principal",
      ruleId: "r_raw",
      targetUrl: "https://seusite.com/guia",
      publicHttpsDomain: "http://192.168.0.5:3117",
    });
    assert.equal(rawPass, "https://seusite.com/guia");

    // 2. Com domínio público HTTPS válido -> gera link rastreável, registra clique, alimenta CTR e cancela follow-up
    rt.service.saveConnectionConfig({
      conta_id: "principal",
      public_https_domain: "https://fluxos.seudominio.com",
    });

    const rule = rt.service.createRule({
      nome: "Funil com CTR + Lembrete",
      ativo: true,
      match_mode: "contains",
      keywords: ["oferta"],
      post_scope: "all_posts",
      opening_message: { text: "Toque abaixo:", button_label: "Quero", button_payload: "open" },
      flow_nodes: [
        {
          node_id: "dm_link",
          type: "send_message",
          messages: ["Aqui está o link:"],
          buttons: [{ id: "b1", label: "ACESSAR", kind: "web_url", url: "https://seusite.com/oferta" }],
          next_node_id: "fup_1",
        },
        {
          node_id: "fup_1",
          type: "delay_followup",
          followup_delay_minutes: 30,
          followup_text: "Ainda dá tempo!",
          cancel_if_clicked: true,
        },
      ],
    });

    await rt.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "cmt_ctr_1",
      mediaId: "m_ctr",
      senderIgId: "u_ctr",
      text: "quero oferta",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });

    const step = await rt.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_ctr",
      postbackPayload: "open",
      timestamp: new Date().toISOString(),
    });
    assert.equal(step.outcome, "scheduled_followup");

    // Extrai URL rastreável enviada na DM
    const linkCall = calls.find((c) => JSON.stringify(c.body).includes("/api/instagram/t/"));
    assert.ok(linkCall, "Deveria enviar URL rastreável com domínio HTTPS público");
    const match = JSON.stringify(linkCall.body).match(/\/api\/instagram\/t\/([^"\\]+)/);
    assert.ok(match?.[1]);
    const token = decodeURIComponent(match[1]);

    // Token desconhecido falha (anti-open-redirect)
    assert.equal(rt.linkTracker.resolveAndRecordClick("token_inexistente").ok, false);

    // Token válido registra clique e retorna URL destino original
    const click = rt.linkTracker.resolveAndRecordClick(token);
    assert.equal(click.ok, true);
    assert.equal(click.targetUrl, "https://seusite.com/oferta");

    // Verifica CTR atualizado na listagem
    const listed = rt.service.listRules().find((r) => r.rule_id === rule.rule_id);
    assert.equal(listed?.metrics?.clicks, 1);
    assert.ok((listed?.metrics?.ctr_pct ?? 0) > 0);

    // Vence prazo do follow-up -> deve ser cancelado automaticamente pois o usuário já clicou
    db.connection
      .prepare("UPDATE meta_dm_flow_sessions SET next_run_at = ? WHERE session_id = ?;")
      .run(new Date(Date.now() - 5000).toISOString(), step.sessionId);

    const countBefore = calls.length;
    await rt.service.processDueScheduledNodes();
    assert.equal(calls.length, countBefore, "Lembrete deve ser cancelado após clique rastreado");
    assert.ok(rt.service.listLogs(30).some((l) => l.reason === "followup_cancelled_converted"));
  } finally {
    rt.dispose();
    db.close();
  }
});

test("BLOCKER-3 (IG56-01/02): Simulador Dry-Run funciona para story_reply, story_mention, dm_keyword e default_reply", () => {
  const { db, rt } = setupPhase56Env();
  try {
    const storyReplyRule = rt.service.createRule({
      nome: "Story Reply Sim",
      ativo: true,
      trigger_type: "story_reply",
      match_mode: "contains",
      keywords: ["eu quero"],
      opening_message: { text: "Obrigado por responder o Story!", button_label: "" },
      flow_nodes: [{ node_id: "sr_1", type: "send_message", messages: ["Material enviado!"] }],
    });
    const simSr = rt.service.simulateDryRun({
      rule_id: storyReplyRule.rule_id,
      comment_text: "Oi, eu quero o material!",
      trigger_type: "story_reply",
    });
    assert.equal(simSr.matched, true);
    assert.ok(simSr.trace.some((st) => st.stage === "story_reply" && st.window_required === "24h_dm_open"));

    const dmKwRule = rt.service.createRule({
      nome: "DM Keyword Sim",
      ativo: true,
      trigger_type: "dm_keyword",
      match_mode: "contains",
      keywords: ["preco"],
      opening_message: { text: "Confira nossos planos:", button_label: "" },
      flow_nodes: [],
    });
    const simDmOk = rt.service.simulateDryRun({
      rule_id: dmKwRule.rule_id,
      comment_text: "Qual o preço?",
      trigger_type: "dm_keyword",
    });
    assert.equal(simDmOk.matched, true);
    const simDmNo = rt.service.simulateDryRun({
      rule_id: dmKwRule.rule_id,
      comment_text: "Bom dia tudo bem?",
      trigger_type: "dm_keyword",
    });
    assert.equal(simDmNo.matched, false);

    const defRule = rt.service.createRule({
      nome: "Default Reply Sim",
      ativo: true,
      trigger_type: "default_reply",
      match_mode: "any",
      opening_message: { text: "Recebemos sua mensagem!", button_label: "" },
      flow_nodes: [],
    });
    const simDef = rt.service.simulateDryRun({
      rule_id: defRule.rule_id,
      comment_text: "Qualquer mensagem",
      trigger_type: "default_reply",
    });
    assert.equal(simDef.matched, true);
    assert.ok(simDef.trace.some((st) => st.stage === "default_reply"));
  } finally {
    rt.dispose();
    db.close();
  }
});

test("WARNING-2 (IG56-03): Moderacao de spam oculta comentario com link/palavra proibida mesmo sem match de keyword positiva", async () => {
  const { db, rt, calls } = setupPhase56Env({ failHide: false });
  try {
    rt.service.createRule({
      nome: "Regra com keyword especifica + anti-spam",
      ativo: true,
      match_mode: "contains",
      keywords: ["guia"],
      post_scope: "all_posts",
      opening_message: { text: "Oi!", button_label: "Ver" },
      hide_rules: { enabled: true, hide_links: true, hide_phones: true, hide_keywords: ["piramide"] },
      flow_nodes: [],
    });

    const res = await rt.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "cmt_spam_nomatch",
      mediaId: "m_spam",
      senderIgId: "u_spammer",
      text: "Ganhe dinheiro facil em https://spam.exemplo.com",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });
    assert.equal(res.outcome, "skipped");
    assert.ok(calls.some((c) => c.url.includes("/cmt_spam_nomatch") && c.body?.hide === true));
    assert.ok(rt.service.listLogs(20).some((l) => l.comment_id === "cmt_spam_nomatch" && l.event_kind === "comment_hide" && l.outcome === "hidden"));
  } finally {
    rt.dispose();
    db.close();
  }
});

test("WARNING-3 (IG52-04): saveConnectionConfig normaliza 'default' -> 'principal' e getAnalytics isola metricas por conta_id", () => {
  const { db, rt } = setupPhase56Env();
  try {
    const saved = rt.service.saveConnectionConfig({ conta_id: "default", reception_mode: "relay" });
    assert.equal(saved.conta_id, "principal");
    assert.equal(rt.service.getConnectionConfig("principal").reception_mode, "relay");

    const nowIso = new Date().toISOString();
    db.connection
      .prepare(
        `INSERT INTO meta_dm_flow_sessions (
           session_id, rule_id, conta_id, comment_id, media_id, ig_user_id, ig_username,
           anchor_spent, window_24h_expires_at, current_node_id, waiting_for,
           collected_data_json, next_run_at, status, criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, NULL, NULL, '{}', NULL, 'completed', ?, ?);`,
      )
      .run("sess_a", "r_a", "conta_a", "c_a", "m_a", "u_a", nowIso, nowIso, nowIso);
    db.connection
      .prepare(
        `INSERT INTO meta_dm_flow_sessions (
           session_id, rule_id, conta_id, comment_id, media_id, ig_user_id, ig_username,
           anchor_spent, window_24h_expires_at, current_node_id, waiting_for,
           collected_data_json, next_run_at, status, criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, NULL, NULL, '{}', NULL, 'completed', ?, ?);`,
      )
      .run("sess_b", "r_b", "conta_b", "c_b", "m_b", "u_b", nowIso, nowIso, nowIso);

    const anA = rt.service.getAnalytics("conta_a");
    assert.equal(anA.conta_id, "conta_a");
    assert.equal(anA.window_24h_opened, 1);

    const anEmpty = rt.service.getAnalytics("conta_inexistente");
    assert.equal(anEmpty.window_24h_opened, 0);
    assert.equal(anEmpty.total_clicks, 0);
  } finally {
    rt.dispose();
    db.close();
  }
});
