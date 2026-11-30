import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CriativoDatabase } from "../src/database/client.ts";
import { McpGateway } from "../src/mcp/mcp-gateway.ts";
import { McpServerStore } from "../src/mcp/mcp-server-store.ts";
import { VaultService } from "../src/vault/vault-service.ts";
import { CrmService } from "../src/crm/crm-service.ts";
import { ShowcaseSiteService } from "../src/server/showcase-service.ts";
import { assertSafePublicHttpsUrl } from "../src/social/deliverable-url-guard.ts";
import { DeliverablePublisherService } from "../src/social/deliverable-publisher-service.ts";
import { createCommentDmCrmHandoffAdapter } from "../src/social/comment-dm-crm-handoff.ts";
import { MetaCommentDmClient } from "../src/social/meta-comment-dm-client.ts";
import { MetaCommentDmEngine } from "../src/social/meta-comment-dm-engine.ts";
import { MetaCommentDmService } from "../src/social/meta-comment-dm-service.ts";
import { executePhase14ToolCall } from "../src/server/tools/phase14-ui-vault-exec.ts";
import { planTurnContext, toolBelongsToScopes } from "../src/server/turn-context-planner.ts";
import { resolveMcpCoreToolsForAgent } from "../src/mcp/mcp-lazy-catalog.ts";

test("DM47-04 Guarda anti-IP: bloqueia IP bruto de VPS, localhost, redes privadas e HTTP", () => {
  for (const unsafe of [
    "http://exemplo.invalid/guia",
    "https://203.0.113.10/guia.pdf",
    "https://192.168.1.50/guia.pdf",
    "http://localhost:3000/guia",
    "https://127.0.0.1/showcase/a",
    "https://[::1]/showcase/a",
  ]) {
    assert.throws(() => assertSafePublicHttpsUrl(unsafe), /HTTPS|Bloqueado|locais/i);
  }
  const safe = assertSafePublicHttpsUrl("https://exemplo-marca.github.io/entregaveis/guia/");
  assert.equal(safe.hostname, "exemplo-marca.github.io");
});

test("DM47-04 DeliverablePublisherService publica no GitHub Pages e protege Showcase contra IP bruto", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "deliv-pub-47-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-deliv-47");
  vault.setSecret("GITHUB_PAGES_TOKEN", "ghp_teste_000");
  vault.setSecret("GITHUB_PAGES_OWNER", "exemplo-marca");
  vault.setSecret("GITHUB_PAGES_REPO", "materiais-publicos");

  const pdfPath = join(workDir, "checklist.pdf");
  writeFileSync(pdfPath, "%PDF-1.4\n%conteudo exemplo\n", "utf8");

  const githubCalls: string[] = [];
  const fetchImpl = async (url: string, init?: { method?: string }) => {
    if (init?.method === "PUT") {
      githubCalls.push(url);
      return new Response(JSON.stringify({ commit: { sha: "abc123sha" } }), { status: 201 });
    }
    return new Response("", { status: 404 });
  };

  const showcase = new ShowcaseSiteService({ db, workspaceRoot: workDir });
  const publisher = new DeliverablePublisherService({
    db,
    vault,
    showcaseService: showcase,
    workspaceRoot: workDir,
    fetchImpl: fetchImpl as never,
  });

  try {
    const rec = await publisher.publishDeliverable({
      titulo: "Checklist Oferta",
      descricao: "Guia passo a passo",
      source_type: "github_pages",
      local_file_path: "checklist.pdf",
      agente_id: "diretor_entregaveis",
    });

    assert.equal(rec.source_type, "github_pages");
    assert.equal(rec.public_https_url, "https://exemplo-marca.github.io/materiais-publicos/entregaveis/checklist-oferta/");
    assert.equal(rec.github_commit_sha, "abc123sha");
    assert.equal(githubCalls.length, 2, "Deve subir o arquivo e o index.html no GitHub Pages");

    // Showcase com IP bruto deve falhar
    await assert.rejects(
      () =>
        publisher.publishDeliverable({
          titulo: "Tentativa IP",
          source_type: "showcase_https",
          public_base_url: "https://203.0.113.10",
          html_content: "<h1>Oi</h1>",
        }),
      /IPs brutos/i
    );

    // Showcase com dominio HTTPS valido deve funcionar
    const scRec = await publisher.publishDeliverable({
      titulo: "Vitrine Segura",
      source_type: "showcase_https",
      public_base_url: "https://estudio.exemplo.invalid",
      html_content: "<h1>Vitrine</h1>",
    });
    assert.equal(scRec.public_https_url, "https://estudio.exemplo.invalid/showcase/vitrine-segura/");
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("DM47-04 CRM upsert + tags, WorkflowEngine trigger e Handoff IA protegido pela janela 24h", async () => {
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-crm-47");
  vault.setSecret("IG_ACCESS_TOKEN", "ig-tok-crm");
  vault.setSecret("IG_USER_ID", "17841400999");

  const crmService = new CrmService(db);
  const dmSent: Array<Record<string, unknown>> = [];
  const workflowTriggered: Array<{ id: string; inputs: unknown }> = [];

  const client = new MetaCommentDmClient({
    vault,
    fetchImpl: (async (_u: string, init?: { body?: string }) => {
      dmSent.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>);
      return new Response(JSON.stringify({ message_id: "m-crm" }), { status: 200 });
    }) as never,
  });

  const adapter = createCommentDmCrmHandoffAdapter({
    crmService,
    workflowEngine: {
      startRun: async (opts: { workflowId: string; payload?: unknown }) => {
        workflowTriggered.push({ id: opts.workflowId, inputs: opts.payload });
        return { run: { run_id: "run-1" } };
      },
    } as never,
    client,
    agentExecutor: {
      replyInDmWindow: async ({ prompt }) => `Resposta IA contextualizada para: ${prompt.slice(0, 30)}`,
    },
  });

  const engine = new MetaCommentDmEngine({
    db,
    client,
    crmHooks: adapter,
  });
  const service = new MetaCommentDmService({ db, engine });

  service.createRule({
    conta_id: "principal",
    nome: "Funil CRM + IA",
    ativo: true,
    match_mode: "contains",
    keywords: ["quero"],
    post_scope: "all_posts",
    crm_tags: ["lead_instagram"],
    opening_message: { text: "Clique para receber:", button_label: "Sim", next_node_id: "n-email" },
    flow_nodes: [
      {
        node_id: "n-email",
        type: "collect_input",
        input_kind: "email",
        prompt_text: "Seu e-mail:",
        crm_tags: ["email_capturado"],
        next_node_id: "n-wf",
      },
      { node_id: "n-wf", type: "trigger_workflow", workflow_id: "wf-nutricao", next_node_id: "n-ia" },
      { node_id: "n-ia", type: "handoff_agent", handoff_agent_id: "estrategista", handoff_greeting: "Oi, assumi por aqui!" },
    ],
  });

  const openRes = await engine.handleIncomingComment({
    contaId: "principal",
    commentId: "c-crm-1",
    mediaId: "m-crm-1",
    senderIgId: "ig-lead-1",
    senderUsername: "seguidor_vip",
    text: "quero participar",
    timestamp: new Date().toISOString(),
    sourceMode: "direct_webhook",
  });
  assert.equal(openRes.outcome, "sent");

  // Clique abre 24h e pede email
  await engine.handleIncomingDmInteraction({
    contaId: "principal",
    senderIgId: "ig-lead-1",
    postbackPayload: `dm_open:${openRes.sessionId}`,
    timestamp: new Date().toISOString(),
  });

  // Resposta com email -> grava CRM com tags + dispara Workflow + Handoff para estrategista
  const afterEmail = await engine.handleIncomingDmInteraction({
    contaId: "principal",
    senderIgId: "ig-lead-1",
    text: "contato@exemplo.invalid",
    timestamp: new Date().toISOString(),
  });
  assert.equal(afterEmail.outcome, "handed_off");

  const contacts = crmService.listContacts("contato@exemplo.invalid");
  assert.equal(contacts.length, 1);
  assert.ok(contacts[0]!.tags.includes("lead_instagram"));
  assert.ok(contacts[0]!.tags.includes("email_capturado"));
  assert.equal(workflowTriggered.length, 1);
  assert.equal(workflowTriggered[0]!.id, "wf-nutricao");

  // Testa bloqueio fora da janela 24h
  const expiredHandoff = await adapter.handoffToCreativeAgent({
    agentId: "estrategista",
    session: {
      session_id: "s-exp",
      rule_id: "r1",
      conta_id: "principal",
      comment_id: "c1",
      media_id: "m1",
      ig_user_id: "ig-lead-1",
      ig_username: "@seguidor_vip",
      anchor_spent: true,
      window_24h_expires_at: new Date(Date.now() - 10_000).toISOString(),
      current_node_id: null,
      waiting_for: null,
      collected_data: {},
      next_run_at: null,
      status: "handed_off",
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString(),
    },
    rule: service.listRules()[0]!,
    incomingText: "Oi",
  });
  assert.equal(expiredHandoff.ok, false);
  assert.equal(expiredHandoff.erro, "window_24h_closed");

  db.close();
});

test("Entregaveis herdam conector GitHub de Apps e tools nativas publish_deliverable/list_deliverables funcionam para o Agente de Entregaveis", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "deliv-agent-tools-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-deliv-apps");
  vault.setSecret("github_token", "ghp_apps_connector_000");
  db.connection
    .prepare(
      `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
       VALUES ('conector_github_meta', ?, ?);`,
    )
    .run(
      JSON.stringify({ username: "marca-apps", defaultRepo: "marca-apps/biblioteca-pages" }),
      new Date().toISOString(),
    );

  const fetchImpl = async (_url: string, init?: { method?: string }) => {
    if (init?.method === "PUT") {
      return new Response(JSON.stringify({ commit: { sha: "sha_apps_01" } }), { status: 201 });
    }
    return new Response("", { status: 404 });
  };

  const publisher = new DeliverablePublisherService({
    db,
    vault,
    workspaceRoot: workDir,
    fetchImpl: fetchImpl as never,
  });

  try {
    const ghStatus = publisher.getGithubIntegrationStatus();
    assert.equal(ghStatus.connected, true);
    assert.equal(ghStatus.ready_for_pages, true);
    assert.equal(ghStatus.source, "apps_github");
    assert.equal(ghStatus.owner, "marca-apps");
    assert.equal(ghStatus.repo, "biblioteca-pages");

    const pubRes = (await executePhase14ToolCall(
      "publish_deliverable",
      {
        titulo: "Guia Prático",
        descricao: "Material gerado pelo agente",
        html_content: "<h1>Guia</h1>",
      },
      {
        agenteId: "diretor_entregaveis",
        canalId: "canal-1",
        turnId: "turn-1",
        origemTurno: "chat_usuario",
        isOneToOneUserChat: true,
      },
      { db, deliverablePublisher: publisher },
    )) as { ok: boolean; public_https_url: string };

    assert.equal(pubRes.ok, true);
    assert.equal(
      pubRes.public_https_url,
      "https://marca-apps.github.io/biblioteca-pages/entregaveis/guia-pratico/",
    );

    const listRes = (await executePhase14ToolCall(
      "list_deliverables",
      {},
      {
        agenteId: "diretor_entregaveis",
        canalId: "canal-1",
        turnId: "turn-2",
        origemTurno: "chat_usuario",
        isOneToOneUserChat: true,
      },
      { db, deliverablePublisher: publisher },
    )) as { ok: boolean; total: number };

    assert.equal(listRes.ok, true);
    assert.equal(listRes.total, 1);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("GitHub Pages via Apps (McpServerStore): reutiliza PAT MCP, aplica whitelist estrita, suporta domínio customizado e cria repo dedicado", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "deliv-mcp-whitelist-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-deliv-mcp");
  const mcpStore = new McpServerStore(db, vault);

  const savedMcp = mcpStore.saveServer({
    nome: "GitHub Loja",
    transporte: "http",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: "Bearer ghp_mcp_secret_999" },
    origemAppSlug: "github",
    contaRotulo: "Conta Demo",
    ativo: true,
  });

  const apiCalls: Array<{ method: string; url: string; auth: string }> = [];
  const fetchImpl = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const method = init?.method ?? "GET";
    const auth = init?.headers?.Authorization ?? "";
    apiCalls.push({ method, url, auth });

    if (method === "GET" && url === "https://api.github.com/user") {
      return new Response(JSON.stringify({ login: "exemplo-org" }), { status: 200 });
    }
    if (method === "GET" && url.startsWith("https://api.github.com/user/repos")) {
      return new Response(
        JSON.stringify([
          {
            full_name: "exemplo-org/entregaveis-oficiais",
            owner: { login: "exemplo-org" },
            name: "entregaveis-oficiais",
            default_branch: "main",
            private: false,
            has_pages: false,
            html_url: "https://github.com/exemplo-org/entregaveis-oficiais",
          },
          {
            full_name: "exemplo-org/codigo-privado",
            owner: { login: "exemplo-org" },
            name: "codigo-privado",
            default_branch: "main",
            private: true,
            has_pages: false,
            html_url: "https://github.com/exemplo-org/codigo-privado",
          },
        ]),
        { status: 200 },
      );
    }
    if (method === "POST" && url === "https://api.github.com/user/repos") {
      const parsed = JSON.parse(init?.body ?? "{}") as { name?: string };
      return new Response(
        JSON.stringify({
          name: parsed.name ?? "entregaveis-publicos",
          default_branch: "main",
          owner: { login: "exemplo-org" },
        }),
        { status: 201 },
      );
    }
    if (method === "GET" && url.endsWith("/pages")) {
      return new Response("", { status: 404 });
    }
    if (method === "POST" && url.endsWith("/pages")) {
      return new Response(
        JSON.stringify({
          html_url: "https://exemplo-org.github.io/entregaveis-oficiais/",
          status: "building",
        }),
        { status: 201 },
      );
    }
    if (method === "PUT" && url.includes("/contents/")) {
      return new Response(JSON.stringify({ commit: { sha: "sha_whitelist_01" } }), { status: 201 });
    }
    return new Response("", { status: 404 });
  };

  const publisher = new DeliverablePublisherService({
    db,
    vault,
    mcpStore,
    workspaceRoot: workDir,
    fetchImpl: fetchImpl as never,
  });

  try {
    // 1. Antes da whitelist: conectado via MCP, mas ainda sem repositório alvo configurado
    const before = publisher.getGithubIntegrationStatus();
    assert.equal(before.connected, true);
    assert.equal(before.ready_for_pages, false);
    assert.equal(before.mcp_id, savedMcp.mcp_id);

    // 2. Lista repositórios usando o PAT do MCP (sem token duplicado)
    const listed = await publisher.listGithubRepos(savedMcp.mcp_id);
    assert.equal(listed.login, "exemplo-org");
    assert.equal(listed.repos.length, 2);
    assert.ok(apiCalls.some((c) => c.url.includes("/user/repos") && c.auth === "Bearer ghp_mcp_secret_999"));

    // 3. Salva whitelist + domínio customizado HTTPS e ativa GitHub Pages
    const saved = await publisher.saveGithubPagesPublishConfig({
      mcp_id: savedMcp.mcp_id,
      owner: "exemplo-org",
      repo: "entregaveis-oficiais",
      branch: "main",
      custom_base_url: "https://materiais.exemplo.invalid/",
      enable_pages: true,
    });
    assert.equal(saved.status.ready_for_pages, true);
    assert.equal(saved.status.preview_base_url, "https://materiais.exemplo.invalid");
    assert.equal(saved.pages?.enabled, true);

    // 4. Trava de whitelist: tentativa de override para outro repo é ignorada e publicada no repo autorizado
    const pub = await publisher.publishDeliverable({
      titulo: "Checklist MCP",
      html_content: "<h1>Checklist</h1>",
      github_owner: "outro-usuario",
      github_repo: "codigo-privado",
    });
    assert.equal(pub.public_https_url, "https://materiais.exemplo.invalid/entregaveis/checklist-mcp/");
    const putCalls = apiCalls.filter((c) => c.method === "PUT");
    assert.ok(putCalls.length >= 1);
    assert.ok(
      putCalls.every((c) => c.url.startsWith("https://api.github.com/repos/exemplo-org/entregaveis-oficiais/contents/")),
      "Todos os uploads devem respeitar estritamente o repositório na whitelist",
    );

    // 5. Criação de repositório dedicado em 1 clique atualiza a whitelist automaticamente
    const created = await publisher.createDedicatedGithubPagesRepo({
      mcp_id: savedMcp.mcp_id,
      repo_name: "entregaveis-dedicados",
    });
    assert.equal(created.status.owner, "exemplo-org");
    assert.equal(created.status.repo, "entregaveis-dedicados");
    assert.equal(created.status.ready_for_pages, true);
    assert.equal(created.pages.enabled, true);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("GitHub Pages em repositório vazio (HTTP 422 branch must exist) inicializa index.html automaticamente e ativa o Pages", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "deliv-empty-repo-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-deliv-empty");
  const mcpStore = new McpServerStore(db, vault);
  const savedMcp = mcpStore.saveServer({
    nome: "GitHub Repo Vazio",
    transporte: "http",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: "Bearer ghp_empty_repo_123" },
    origemAppSlug: "github",
    ativo: true,
  });

  let initialized = false;
  const calls: string[] = [];
  const fetchImpl = async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (method === "GET" && url.endsWith("/pages")) {
      return new Response("", { status: 404 });
    }
    if (method === "POST" && url.endsWith("/pages")) {
      if (!initialized) {
        return new Response(
          JSON.stringify({ message: "The main branch must exist before GitHub Pages can be built." }),
          { status: 422 },
        );
      }
      return new Response(
        JSON.stringify({ html_url: "https://exemplo-org.github.io/repo-vazio/", status: "building" }),
        { status: 201 },
      );
    }
    if (method === "PUT" && url.endsWith("/contents/index.html")) {
      const parsed = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
      assert.equal(parsed.branch, undefined, "PUT inicial em repo vazio nao deve fixar branch inexistente");
      initialized = true;
      return new Response(JSON.stringify({ commit: { sha: "sha_init_001" } }), { status: 201 });
    }
    return new Response("", { status: 404 });
  };

  const publisher = new DeliverablePublisherService({
    db,
    vault,
    mcpStore,
    workspaceRoot: workDir,
    fetchImpl: fetchImpl as never,
  });

  try {
    const saved = await publisher.saveGithubPagesPublishConfig({
      mcp_id: savedMcp.mcp_id,
      owner: "exemplo-org",
      repo: "repo-vazio",
      branch: "main",
      enable_pages: true,
    });
    assert.equal(saved.status.ready_for_pages, true);
    assert.equal(saved.pages?.enabled, true);
    assert.equal(saved.pages?.html_url, "https://exemplo-org.github.io/repo-vazio/");
    assert.ok(calls.includes("PUT https://api.github.com/repos/exemplo-org/repo-vazio/contents/index.html"));
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("Diretor de Entregáveis recebe escopo data_ui + core tools e gera/publica PDF real em 1 passo", async () => {
  const plan = planTurnContext({
    userPrompt: "gere um documento de teste de duas páginas e publique para minhas automações",
    agenteId: "diretor_entregaveis",
    isGreetingOrCapability: false,
    anexosCount: 0,
    hasOpenBrowserTabs: false,
    hasActiveWakeups: false,
    hasWokenWaits: false,
    isHandoff: false,
    isRoutine: false,
  });
  const scopeSet = new Set(plan.mcpScopes);
  assert.ok(scopeSet.has("data_ui"), "diretor_entregaveis deve sempre receber o escopo data_ui");
  assert.equal(toolBelongsToScopes("publish_deliverable", scopeSet), true);
  assert.equal(toolBelongsToScopes("generate_deliverable_pdf", scopeSet), true);
  assert.equal(toolBelongsToScopes("list_deliverables", scopeSet), true);

  const coreTools = resolveMcpCoreToolsForAgent("diretor_entregaveis");
  assert.ok(coreTools.has("generate_deliverable_pdf"));
  assert.ok(coreTools.has("publish_deliverable"));
  assert.ok(coreTools.has("list_deliverables"));

  const workDir = mkdtempSync(join(tmpdir(), "deliv-pdf-one-shot-"));
  const prevDisableChrome = process.env.CRIATIVO_DISABLE_CHROMIUM;
  process.env.CRIATIVO_DISABLE_CHROMIUM = "1";
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-deliv-pdf");
  const mcpStore = new McpServerStore(db, vault);
  const savedMcp = mcpStore.saveServer({
    nome: "GitHub PDF",
    transporte: "http",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: "Bearer ghp_pdf_secret_001" },
    origemAppSlug: "github",
    ativo: true,
  });

  const uploadedPaths: string[] = [];
  const fetchImpl = async (url: string, init?: { method?: string }) => {
    if (init?.method === "PUT" && url.includes("/contents/")) {
      uploadedPaths.push(url);
      return new Response(JSON.stringify({ commit: { sha: "sha_pdf_001" } }), { status: 201 });
    }
    return new Response("", { status: 404 });
  };

  const publisher = new DeliverablePublisherService({
    db,
    vault,
    mcpStore,
    workspaceRoot: workDir,
    fetchImpl: fetchImpl as never,
  });

  try {
    await publisher.saveGithubPagesPublishConfig({
      mcp_id: savedMcp.mcp_id,
      owner: "exemplo-org",
      repo: "entregaveis-pdf",
      branch: "main",
      enable_pages: false,
    });

    const htmlDoc = `
      <div><h1>Página 1 — Guia Demonstrativo</h1><p>Conteúdo inicial.</p></div>
      <div class="page-break"></div>
      <div><h2>Página 2 — Checklist</h2><ul><li>Item 1</li><li>Item 2</li></ul></div>
    `;

    const pdfGen = (await executePhase14ToolCall(
      "generate_deliverable_pdf",
      { titulo: "Guia Dois Passos", html_content: htmlDoc },
      {
        agenteId: "diretor_entregaveis",
        canalId: "canal-1",
        turnId: "t-pdf-1",
        origemTurno: "chat_usuario",
        isOneToOneUserChat: true,
      },
      { db, deliverablePublisher: publisher },
    )) as { ok: boolean; local_file_path: string; bytes: number };

    assert.equal(pdfGen.ok, true);
    assert.ok(pdfGen.local_file_path.endsWith(".pdf"));
    const rawPdf = readFileSync(join(workDir, pdfGen.local_file_path));
    assert.ok(rawPdf.subarray(0, 5).toString("utf8").startsWith("%PDF-"), "Deve gerar assinatura PDF valida");

    const oneShot = (await executePhase14ToolCall(
      "publish_deliverable",
      {
        titulo: "Guia Automação 2 Páginas",
        descricao: "PDF de demonstração",
        html_content: htmlDoc,
        generate_pdf: true,
      },
      {
        agenteId: "diretor_entregaveis",
        canalId: "canal-1",
        turnId: "t-pdf-2",
        origemTurno: "chat_usuario",
        isOneToOneUserChat: true,
      },
      { db, deliverablePublisher: publisher },
    )) as { ok: boolean; public_https_url: string; pdf_https_url?: string };

    assert.equal(oneShot.ok, true);
    assert.equal(
      oneShot.public_https_url,
      "https://exemplo-org.github.io/entregaveis-pdf/entregaveis/guia-automacao-2-paginas/",
    );
    assert.equal(
      oneShot.pdf_https_url,
      "https://exemplo-org.github.io/entregaveis-pdf/entregaveis/guia-automacao-2-paginas/guia-automacao-2-paginas.pdf",
    );
    assert.ok(uploadedPaths.some((u) => u.endsWith("/guia-automacao-2-paginas.pdf")));
    assert.ok(uploadedPaths.some((u) => u.endsWith("/index.html")));
  } finally {
    if (prevDisableChrome === undefined) delete process.env.CRIATIVO_DISABLE_CHROMIUM;
    else process.env.CRIATIVO_DISABLE_CHROMIUM = prevDisableChrome;
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("GitHub Pages verificação híbrida de propagação (online vs propagating) e McpGateway não dispara OAuth para servidor PAT", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "deliv-prop-oauth-"));
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const vault = new VaultService(db, "chave-deliv-prop");
  const mcpStore = new McpServerStore(db, vault);
  const savedMcp = mcpStore.saveServer({
    nome: "GitHub PAT",
    transporte: "http",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: "Bearer ghp_pat_static_001" },
    origemAppSlug: "github",
    ativo: true,
  });

  // 1. Verifica que McpGateway.getToolsForAgent NÃO dispara popup OAuth no chat mesmo quando MCP PAT devolve 401
  let oauthPromptsTriggered = 0;
  const gateway = new McpGateway({
    db,
    vault,
    fetchImpl: (async () => new Response("Unauthorized", { status: 401 })) as never,
    onOAuthRequired: () => {
      oauthPromptsTriggered++;
    },
  });
  await gateway.getToolsForAgent("diretor_entregaveis");
  assert.equal(oauthPromptsTriggered, 0, "Descoberta passiva de servidor PAT não deve disparar card OAuth no chat");

  // 2. Verifica polling de propagação do GitHub Pages: 404 na 1ª checagem -> 200 na 2ª -> online
  let pagesProbeCount = 0;
  const fetchOnline = async (url: string, init?: { method?: string }) => {
    if (init?.method === "PUT" && url.includes("/contents/")) {
      return new Response(JSON.stringify({ commit: { sha: "sha_online" } }), { status: 201 });
    }
    if (url.startsWith("https://exemplo-org.github.io/")) {
      pagesProbeCount++;
      return pagesProbeCount >= 2 ? new Response("<html>ok</html>", { status: 200 }) : new Response("Not Found", { status: 404 });
    }
    return new Response("", { status: 404 });
  };

  const publisherOnline = new DeliverablePublisherService({
    db,
    vault,
    mcpStore,
    workspaceRoot: workDir,
    fetchImpl: fetchOnline as never,
  });

  // 3. Verifica fallback propagating sem falhar quando continua 404 até estourar o limite
  const fetchStill404 = async (url: string, init?: { method?: string }) => {
    if (init?.method === "PUT" && url.includes("/contents/")) {
      return new Response(JSON.stringify({ commit: { sha: "sha_prop" } }), { status: 201 });
    }
    return new Response("Not Found", { status: 404 });
  };
  const publisherProp = new DeliverablePublisherService({
    db,
    vault,
    mcpStore,
    workspaceRoot: workDir,
    fetchImpl: fetchStill404 as never,
  });

  try {
    await publisherOnline.saveGithubPagesPublishConfig({
      mcp_id: savedMcp.mcp_id,
      owner: "exemplo-org",
      repo: "entregaveis-prop",
      branch: "main",
      enable_pages: false,
    });

    const onlineRes = await publisherOnline.publishDeliverable({
      titulo: "Guia Online",
      html_content: "<h1>Online</h1>",
      wait_for_live_ms: 500,
      poll_interval_ms: 20,
    });
    assert.equal(onlineRes.live_verified, true);
    assert.equal(onlineRes.propagation_status, "online");
    assert.ok(pagesProbeCount >= 2);

    const propRes = await publisherProp.publishDeliverable({
      titulo: "Guia Propagando",
      html_content: "<h1>Propagando</h1>",
      wait_for_live_ms: 80,
      poll_interval_ms: 20,
    });
    assert.equal(propRes.live_verified, false);
    assert.equal(propRes.propagation_status, "propagating");
  } finally {
    gateway.invalidateServer(savedMcp.mcp_id);
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});
