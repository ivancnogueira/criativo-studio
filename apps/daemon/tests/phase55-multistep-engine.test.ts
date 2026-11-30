import assert from "node:assert/strict";
import test from "node:test";
import { CriativoDatabase } from "../src/database/client.ts";
import { MetaCommentDmClient } from "../src/social/meta-comment-dm-client.ts";
import { MetaCommentDmEngine } from "../src/social/meta-comment-dm-engine.ts";
import { MetaCommentDmService } from "../src/social/meta-comment-dm-service.ts";
import { VaultService } from "../src/vault/vault-service.ts";

function setupHarness(followStatusMode: "following" | "not_following_then_yes" | "unknown") {
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-mestra-teste-fase55");
  vault.setSecret("IG_ACCESS_TOKEN", "IG_TEST_TOKEN_55");
  vault.setSecret("IG_USER_ID", "178414000000055");
  vault.setSecret("IG_LOGIN_MODE", "instagram");

  const sentBodies: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  let followCalls = 0;

  const client = new MetaCommentDmClient({
    vault,
    fetchImpl: async (url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      sentBodies.push({ url, method, body });

      if (url.includes("fields=is_user_follow_business")) {
        followCalls += 1;
        if (followStatusMode === "unknown") {
          return { ok: false, status: 403, text: async () => JSON.stringify({ error: { message: "permission denied" } }) } as Response;
        }
        if (followStatusMode === "following") {
          return { ok: true, status: 200, text: async () => JSON.stringify({ is_user_follow_business: true }) } as Response;
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ is_user_follow_business: followCalls >= 2 }),
        } as Response;
      }

      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ message_id: `mid_${sentBodies.length}` }),
      } as Response;
    },
  });

  const engine = new MetaCommentDmEngine({ db, client });
  const service = new MetaCommentDmService({ db, engine });
  return { db, service, engine, sentBodies };
}

test("IG55-04: follow_gate libera direto se ja segue, exige confirmacao se nao segue e aceita fallback seguro quando API retorna unknown", async () => {
  // Caso A: já segue -> libera sem mandar pedido de seguir
  {
    const h = setupHarness("following");
    try {
      const rule = h.service.createRule({
        nome: "Follow Gate Direto",
        ativo: true,
        match_mode: "contains",
        keywords: ["guia"],
        post_scope: "all_posts",
        opening_message: { text: "Oi! Toque abaixo:", button_label: "Quero o guia", button_payload: "open" },
        flow_nodes: [
          {
            node_id: "fg1",
            type: "follow_gate",
            follow_prompt_text: "Siga antes!",
            follow_button_label: "Ja estou seguindo",
            next_node_id: "msg1",
          },
          {
            node_id: "msg1",
            type: "send_message",
            messages: ["Link liberado!"],
            buttons: [
              { id: "b1", label: "ACESSAR", kind: "web_url", url: "https://seusite.com/guia" },
              { id: "b2", label: "IP BLOQUEADO", kind: "web_url", url: "https://127.0.0.1/segredo" },
            ],
          },
        ],
      });

      await h.engine.handleIncomingComment({
        contaId: "principal",
        commentId: "c_fg_1",
        mediaId: "m1",
        senderIgId: "user_1",
        text: "quero guia",
        timestamp: new Date().toISOString(),
        sourceMode: "direct_webhook",
      });
      const res = await h.engine.handleIncomingDmInteraction({
        contaId: "principal",
        senderIgId: "user_1",
        postbackPayload: "open",
        timestamp: new Date().toISOString(),
      });
      assert.equal(res.outcome, "flow_completed");

      // Verifica envio do botão web_url válido e bloqueio do IP bruto
      const dmCall = h.sentBodies.find(
        (c) => c.method === "POST" && JSON.stringify(c.body).includes("Link liberado!"),
      );
      assert.ok(dmCall, "Deveria enviar mensagem com botão web_url");
      const raw = JSON.stringify(dmCall.body);
      assert.match(raw, /https:\/\/seusite\.com\/guia/);
      assert.doesNotMatch(raw, /127\.0\.0\.1/);
      assert.equal(h.service.listLogs(20).some((l) => l.reason === "unsafe_or_ip_button_url"), true);
      assert.equal(rule.rule_id.length > 0, true);
    } finally {
      h.db.close();
    }
  }

  // Caso B: não segue inicialmente -> envia botão -> postback recheca e libera
  {
    const h = setupHarness("not_following_then_yes");
    try {
      h.service.createRule({
        nome: "Follow Gate 2 Passos",
        ativo: true,
        match_mode: "contains",
        keywords: ["link"],
        post_scope: "all_posts",
        opening_message: { text: "Oi!", button_label: "Quero", button_payload: "open" },
        flow_nodes: [
          {
            node_id: "fg2",
            type: "follow_gate",
            follow_prompt_text: "Siga o perfil primeiro!",
            follow_button_label: "Ja estou seguindo",
            next_node_id: "msg2",
          },
          { node_id: "msg2", type: "send_message", messages: ["Pronto, acesso liberado!"] },
        ],
      });

      await h.engine.handleIncomingComment({
        contaId: "principal",
        commentId: "c_fg_2",
        mediaId: "m2",
        senderIgId: "user_2",
        text: "manda link",
        timestamp: new Date().toISOString(),
        sourceMode: "direct_webhook",
      });
      const step1 = await h.engine.handleIncomingDmInteraction({
        contaId: "principal",
        senderIgId: "user_2",
        postbackPayload: "open",
        timestamp: new Date().toISOString(),
      });
      assert.equal(step1.outcome, "waiting_follow_gate");

      const step2 = await h.engine.handleIncomingDmInteraction({
        contaId: "principal",
        senderIgId: "user_2",
        postbackPayload: "follow_check:fg2",
        timestamp: new Date().toISOString(),
      });
      assert.equal(step2.outcome, "flow_completed");
      assert.ok(h.sentBodies.some((c) => JSON.stringify(c.body).includes("Pronto, acesso liberado!")));
    } finally {
      h.db.close();
    }
  }

  // Caso C: API retorna unknown (403) -> exige 1 reconfirmação antes do fallback seguro (não libera cegamente no 1º clique)
  {
    const h = setupHarness("unknown");
    try {
      h.service.createRule({
        nome: "Follow Gate Fallback",
        ativo: true,
        match_mode: "any",
        post_scope: "all_posts",
        opening_message: { text: "Oi!", button_label: "Abrir", button_payload: "open" },
        flow_nodes: [
          { node_id: "fg3", type: "follow_gate", next_node_id: "msg3" },
          { node_id: "msg3", type: "send_message", messages: ["Liberado via fallback!"] },
        ],
      });
      await h.engine.handleIncomingComment({
        contaId: "principal",
        commentId: "c_fg_3",
        mediaId: "m3",
        senderIgId: "user_3",
        text: "ola",
        timestamp: new Date().toISOString(),
        sourceMode: "direct_webhook",
      });
      const s1 = await h.engine.handleIncomingDmInteraction({
        contaId: "principal",
        senderIgId: "user_3",
        postbackPayload: "open",
        timestamp: new Date().toISOString(),
      });
      assert.equal(s1.outcome, "waiting_follow_gate");
      const s2 = await h.engine.handleIncomingDmInteraction({
        contaId: "principal",
        senderIgId: "user_3",
        postbackPayload: "follow_check:fg3",
        timestamp: new Date().toISOString(),
      });
      assert.equal(s2.outcome, "follow_gate_retry");
      const s3 = await h.engine.handleIncomingDmInteraction({
        contaId: "principal",
        senderIgId: "user_3",
        postbackPayload: "follow_check:fg3",
        timestamp: new Date().toISOString(),
      });
      assert.equal(s3.outcome, "flow_completed");
    } finally {
      h.db.close();
    }
  }
});

test("IG55-05: branch_buttons salta para target_node_id nao-adjacente e delay_followup dispara ou cancela automaticamente apos clique/expiracao", async () => {
  const h = setupHarness("following");
  try {
    const rule = h.service.createRule({
      nome: "Branch + Followup",
      ativo: true,
      match_mode: "any",
      post_scope: "all_posts",
      opening_message: { text: "Bem-vindo!", button_label: "Comecar", button_payload: "open" },
      flow_nodes: [
        {
          node_id: "br1",
          type: "branch_buttons",
          branch_prompt: "O que voce prefere?",
          buttons: [
            { id: "opt_a", label: "Opcao A", kind: "postback", target_node_id: "node_a" },
            { id: "opt_b", label: "Opcao B", kind: "postback", target_node_id: "node_b" },
          ],
        },
        { node_id: "node_a", type: "send_message", messages: ["Rota A"], next_node_id: null },
        { node_id: "node_b", type: "send_message", messages: ["Rota B escolhida!"], next_node_id: "fup1" },
        {
          node_id: "fup1",
          type: "delay_followup",
          followup_delay_minutes: 30,
          followup_text: "Lembrete: ainda da tempo!",
          cancel_if_clicked: true,
          cancel_if_replied: true,
        },
      ],
    });

    // Usuário 1: escolhe Opcao B -> agenda followup -> vence prazo sem clique -> envia lembrete
    await h.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "c_br_1",
      mediaId: "m10",
      senderIgId: "u_branch_1",
      text: "oi",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });
    const r1 = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_branch_1",
      postbackPayload: "open",
      timestamp: new Date().toISOString(),
    });
    assert.equal(r1.outcome, "waiting_branch");

    const r2 = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_branch_1",
      postbackPayload: "branch:br1:opt_b",
      timestamp: new Date().toISOString(),
    });
    assert.equal(r2.outcome, "scheduled_followup");
    assert.ok(h.sentBodies.some((c) => JSON.stringify(c.body).includes("Rota B escolhida!")));
    assert.equal(h.sentBodies.some((c) => JSON.stringify(c.body).includes("Rota A")), false);

    // Força vencimento do agendamento
    h.db.connection
      .prepare("UPDATE meta_dm_flow_sessions SET next_run_at = ? WHERE session_id = ?;")
      .run(new Date(Date.now() - 5000).toISOString(), r2.sessionId);

    const processed = await h.service.processDueScheduledNodes();
    assert.equal(processed, 1);
    assert.ok(h.sentBodies.some((c) => JSON.stringify(c.body).includes("Lembrete: ainda da tempo!")));

    // Usuário 2: clica no link antes do follow-up -> lembrete deve ser cancelado
    await h.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "c_br_2",
      mediaId: "m10",
      senderIgId: "u_branch_2",
      text: "oi",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });
    await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_branch_2",
      postbackPayload: "open",
      timestamp: new Date().toISOString(),
    });
    const u2Step = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_branch_2",
      postbackPayload: "branch:br1:opt_b",
      timestamp: new Date().toISOString(),
    });
    assert.equal(u2Step.outcome, "scheduled_followup");

    const nowIso = new Date().toISOString();
    h.db.connection
      .prepare(
        `INSERT INTO meta_dm_link_clicks (click_id, token, rule_id, session_id, conta_id, target_url, button_label, clicks_count, first_clicked_at, last_clicked_at, criado_em)
         VALUES ('clk_55', 'tok_test_55', ?, ?, 'principal', 'https://seusite.com/x', 'Abrir', 1, ?, ?, ?);`,
      )
      .run(rule.rule_id, u2Step.sessionId, nowIso, nowIso, nowIso);

    h.db.connection
      .prepare("UPDATE meta_dm_flow_sessions SET next_run_at = ? WHERE session_id = ?;")
      .run(new Date(Date.now() - 5000).toISOString(), u2Step.sessionId);

    const beforeCount = h.sentBodies.length;
    await h.service.processDueScheduledNodes();
    assert.equal(h.sentBodies.length, beforeCount, "Nao deveria enviar lembrete apos clique no link");
    assert.equal(h.service.listLogs(30).some((l) => l.reason === "followup_cancelled_converted"), true);

    // Usuário 3: janela 24h expirada -> marca expired sem enviar
    await h.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "c_br_3",
      mediaId: "m10",
      senderIgId: "u_branch_3",
      text: "oi",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });
    await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_branch_3",
      postbackPayload: "open",
      timestamp: new Date().toISOString(),
    });
    const u3Step = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_branch_3",
      postbackPayload: "branch:br1:opt_b",
      timestamp: new Date().toISOString(),
    });
    h.db.connection
      .prepare("UPDATE meta_dm_flow_sessions SET next_run_at = ?, window_24h_expires_at = ? WHERE session_id = ?;")
      .run(new Date(Date.now() - 5000).toISOString(), new Date(Date.now() - 60_000).toISOString(), u3Step.sessionId);

    const beforeU3 = h.sentBodies.length;
    await h.service.processDueScheduledNodes();
    assert.equal(h.sentBodies.length, beforeU3, "Nao deveria enviar lembrete com janela 24h expirada");
    assert.equal(h.service.listLogs(30).some((l) => l.reason === "followup_skipped_window_closed"), true);
  } finally {
    h.db.close();
  }
});

test("BLOCKER-2 (IG55-05): send_message com botao postback pausa em waiting_input e roteia para target_node_id ao clicar", async () => {
  const h = setupHarness("following");
  try {
    h.service.createRule({
      nome: "Mensagem com Botao Postback",
      ativo: true,
      match_mode: "any",
      post_scope: "all_posts",
      opening_message: { text: "Oi!", button_label: "Comecar", button_payload: "open_msgbtn", next_node_id: "m_choice" },
      flow_nodes: [
        {
          node_id: "m_choice",
          type: "send_message",
          messages: ["Escolha o formato desejado:"],
          buttons: [
            { id: "btn_pdf", label: "Quero PDF", kind: "postback", target_node_id: "m_pdf" },
            { id: "btn_video", label: "Quero Video", kind: "postback", target_node_id: "m_video" },
          ],
          next_node_id: null,
        },
        { node_id: "m_pdf", type: "send_message", messages: ["PDF entregue!"], next_node_id: null },
        { node_id: "m_video", type: "send_message", messages: ["Video entregue!"], next_node_id: null },
      ],
    });

    await h.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "c_msgbtn_1",
      mediaId: "m_mb",
      senderIgId: "u_msgbtn_1",
      text: "quero",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });

    const step1 = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_msgbtn_1",
      postbackPayload: "open_msgbtn",
      timestamp: new Date().toISOString(),
    });
    assert.equal(step1.outcome, "waiting_message_button");
    assert.ok(h.sentBodies.some((c) => JSON.stringify(c.body).includes("Escolha o formato desejado:")));
    assert.equal(h.sentBodies.some((c) => JSON.stringify(c.body).includes("PDF entregue!")), false);

    // Texto livre enquanto aguarda clique no botao nao deve avancar erroneamente como collect_input
    const freeTextStep = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_msgbtn_1",
      text: "oi, qual opcao devo clicar?",
      timestamp: new Date().toISOString(),
    });
    assert.equal(freeTextStep.outcome, "awaiting_button_click");
    assert.equal(h.sentBodies.some((c) => JSON.stringify(c.body).includes("PDF entregue!")), false);

    const step2 = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "u_msgbtn_1",
      postbackPayload: "msgbtn:m_choice:btn_pdf",
      timestamp: new Date().toISOString(),
    });
    assert.equal(step2.outcome, "flow_completed");
    assert.ok(h.sentBodies.some((c) => JSON.stringify(c.body).includes("PDF entregue!")));
    assert.equal(h.sentBodies.some((c) => JSON.stringify(c.body).includes("Video entregue!")), false);
  } finally {
    h.db.close();
  }
});

test("BLOCKER-4 (IG52-04): divergencia de IGSID entre comentario e Direct persiste ig_user_id no SQLite para passos seguintes", async () => {
  const h = setupHarness("following");
  try {
    h.service.createRule({
      nome: "Divergencia IGSID + Collect Input",
      ativo: true,
      match_mode: "any",
      post_scope: "all_posts",
      opening_message: { text: "Oi!", button_label: "Quero", button_payload: "open_igsid_test", next_node_id: "ask_mail" },
      flow_nodes: [
        { node_id: "ask_mail", type: "collect_input", input_kind: "email", prompt_text: "Envie seu melhor e-mail:", next_node_id: "done_mail" },
        { node_id: "done_mail", type: "send_message", messages: ["E-mail salvo com sucesso!"], next_node_id: null },
      ],
    });

    // Comentario chega com ID do comentario
    await h.engine.handleIncomingComment({
      contaId: "principal",
      commentId: "c_igsid_1",
      mediaId: "m_igsid",
      senderIgId: "comment_scoped_user_111",
      text: "quero",
      timestamp: new Date().toISOString(),
      sourceMode: "direct_webhook",
    });

    // Clique no botao de abertura chega com IGSID do Direct (diferente do comentario)
    const step1 = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "dm_scoped_igsid_999",
      postbackPayload: "open_igsid_test",
      timestamp: new Date().toISOString(),
    });
    assert.equal(step1.outcome, "waiting_input");

    // Verifica que o SQLite persistiu o novo ig_user_id
    const row = h.db.connection
      .prepare("SELECT ig_user_id, status FROM meta_dm_flow_sessions WHERE session_id = ? LIMIT 1;")
      .get(step1.sessionId) as { ig_user_id?: string; status?: string };
    assert.equal(row.ig_user_id, "dm_scoped_igsid_999");
    assert.equal(row.status, "waiting_input");

    // Passo seguinte (envio do e-mail) vem do IGSID do Direct e deve casar com a sessao aberta
    const step2 = await h.engine.handleIncomingDmInteraction({
      contaId: "principal",
      senderIgId: "dm_scoped_igsid_999",
      text: "lead@exemplo.com",
      timestamp: new Date().toISOString(),
    });
    assert.equal(step2.outcome, "flow_completed");
    assert.ok(h.sentBodies.some((c) => JSON.stringify(c.body).includes("E-mail salvo com sucesso!")));
  } finally {
    h.db.close();
  }
});
