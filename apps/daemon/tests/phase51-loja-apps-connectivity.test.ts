import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { VaultService } from "../src/vault/vault-service.ts";
import { TtsService } from "../src/voice/tts-service.ts";
import { discoverOAuthMetadata } from "../src/mcp/mcp-probe-oauth.ts";
import { CatalogService } from "../src/marketplace/catalog-service.ts";
import { LazyToolRouter } from "../src/engine/tools/lazy-tool-router.ts";
import { buildMcpToolAnnotations } from "../src/mcp/mcp-lazy-catalog.ts";
import { listInstalledSkills } from "../src/server/analytics-skills-service.ts";
import { createDaemonServer, type DaemonRuntime } from "../src/server/daemon-server.ts";
import { STATIC_MIME_TYPES } from "../src/server/static-assets-handler.ts";
import { buildStudioLiveContext } from "../src/server/tools/studio-context-builder.ts";
import { executePhase14ToolCall } from "../src/server/tools/phase14-ui-vault-exec.ts";

/** Fase 51 (LOJA51-01 / LOJA51-02): catálogo de 266 apps, logos locais, TTS Fish Audio e CIMD proprietário. */

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const bundlePath = join(repoRoot, "apps", "daemon", "src", "marketplace", "catalog", "catalog-bundle.json");
const rawBundle = readFileSync(bundlePath, "utf8");

interface BundleFlow { id: string; kind: string; label?: string }
interface BundleApp {
  slug: string;
  logoPath?: string;
  platforms?: string[];
  authFlows: BundleFlow[];
  serverTemplate: { transport?: string; url?: string } | null;
}
const bundle = JSON.parse(rawBundle) as { apps: BundleApp[] };
const bySlug = (slug: string): BundleApp => {
  const app = bundle.apps.find((a) => a.slug === slug);
  assert.ok(app, `app '${slug}' ausente do catálogo`);
  return app;
};

function fakeVault(secrets: Record<string, string>): VaultService {
  return { getSecret: (name: string) => secrets[name] ?? null } as unknown as VaultService;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("Fase 51: catálogo da Loja (266 apps)", () => {
  it("possui 266 apps únicos, incluindo os 4 novos, sem qualquer referência a OpenBot", () => {
    assert.equal(bundle.apps.length, 266);
    assert.equal(new Set(bundle.apps.map((a) => a.slug)).size, 266);
    for (const slug of ["coinmarketcap", "datadog-eu", "hubspot", "mem0"]) bySlug(slug);
    assert.equal(/openbot/i.test(rawBundle), false, "catálogo não pode citar OpenBot");
  });

  it("todos os apps têm logo local real (> 100 bytes, não HTML) em apps/web/public/logos", () => {
    for (const app of bundle.apps) {
      assert.match(app.logoPath ?? "", /^\/logos\/[a-z0-9-]+\.(png|svg|ico)$/, `logoPath inválido em ${app.slug}`);
      const file = join(repoRoot, "apps", "web", "public", app.logoPath as string);
      assert.ok(existsSync(file), `logo ausente para ${app.slug}`);
      assert.ok(statSync(file).size > 100, `logo pequeno demais para ${app.slug}`);
      const head = readFileSync(file).subarray(0, 64).toString("utf8").toLowerCase();
      assert.equal(head.includes("<!doctype html") || head.includes("<html"), false, `logo de ${app.slug} é HTML`);
    }
  });

  it("apps HTTP públicos ficam sem fluxo de auth, mas com servidor MCP HTTPS (kind none)", () => {
    const publicApps = bundle.apps.filter((a) => a.authFlows.length === 0 && Boolean(a.serverTemplate?.url));
    assert.ok(publicApps.length >= 14, `esperado >= 14 apps públicos, obtido ${publicApps.length}`);
    for (const app of publicApps) assert.match(app.serverTemplate?.url ?? "", /^https:\/\//, `${app.slug} sem URL https`);
    assert.ok(publicApps.some((a) => a.slug === "context7"));
  });

  it("omnisend, highlevel e tessie usam chave de API; elevenlabs e github priorizam chave/PAT", () => {
    for (const slug of ["omnisend", "highlevel", "tessie"]) {
      assert.ok(bySlug(slug).authFlows.some((f) => f.kind === "key"), `${slug} sem fluxo key`);
      assert.equal(bySlug(slug).authFlows.some((f) => f.kind === "oauth"), false, `${slug} ainda oauth`);
    }
    assert.equal(bySlug("elevenlabs").authFlows[0]?.kind, "key");
    assert.equal(bySlug("github").authFlows[0]?.id, "github-pat");
  });

  it("paper e apple-apps ficam restritos ao macOS", () => {
    assert.deepEqual(bySlug("paper").platforms, ["darwin"]);
    assert.deepEqual(bySlug("apple-apps").platforms, ["darwin"]);
  });
});

describe("Fase 51: Fish Audio TTS real", () => {
  it("sintetiza MP3 via api.fish.audio com Bearer e grava o arquivo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "criativo-fish-"));
    try {
      const calls: Array<{ url: string; auth: string | null; body: string }> = [];
      const tts = new TtsService({
        vault: fakeVault({ FISH_AUDIO_API_KEY: "fish-secret-123" }),
        fetchImpl: async (url, init) => {
          const headers = new Headers(init?.headers);
          calls.push({ url: String(url), auth: headers.get("authorization"), body: String(init?.body ?? "") });
          return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
        },
      });
      const out = join(dir, "voz.mp3");
      const res = await tts.generateNarration({ text: "Olá", outputPath: out, provider: "fish-audio", voiceId: "voz-1" });
      assert.equal(res.providerUsed, "fish-audio");
      assert.equal(res.bytesWritten, 4);
      assert.equal(calls[0]?.url, "https://api.fish.audio/v1/tts");
      assert.equal(calls[0]?.auth, "Bearer fish-secret-123");
      assert.match(calls[0]?.body ?? "", /"reference_id":"voz-1"/);
      assert.ok(existsSync(out));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falha com erro claro e nunca vaza a chave quando a API responde 401 ou lança erro", async () => {
    const dir = mkdtempSync(join(tmpdir(), "criativo-fish-"));
    try {
      const vault = fakeVault({ FISH_AUDIO_API_KEY: "fish-secret-123" });
      const unauthorized = new TtsService({ vault, fetchImpl: async () => new Response("no", { status: 401 }) });
      await assert.rejects(
        unauthorized.generateNarration({ text: "x", outputPath: join(dir, "a.mp3"), provider: "fish-audio" }),
        (err: Error) => /401/.test(err.message) && !err.message.includes("fish-secret-123")
      );
      const leaking = new TtsService({
        vault,
        fetchImpl: async () => {
          throw new Error("falha de rede com token fish-secret-123 exposto");
        },
      });
      await assert.rejects(
        leaking.generateNarration({ text: "x", outputPath: join(dir, "b.mp3"), provider: "fish-audio" }),
        (err: Error) => !err.message.includes("fish-secret-123")
      );
      const missing = new TtsService({ vault: fakeVault({}), fetchImpl: async () => new Response("", { status: 200 }) });
      await assert.rejects(
        missing.generateNarration({ text: "x", outputPath: join(dir, "c.mp3"), provider: "fish-audio" }),
        /FISH_AUDIO_API_KEY/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Fase 51: descoberta OAuth com CIMD proprietário", () => {
  const authServer = "https://auth.exemplo-mcp.test";
  const makeFetch = (cimd: boolean) => async (url: string | URL | Request): Promise<Response> => {
    const href = String(url);
    if (href.includes("oauth-protected-resource")) {
      return json({ resource: "https://mcp.exemplo-mcp.test/mcp", authorization_servers: [authServer] });
    }
    if (href.startsWith(authServer)) {
      return json({
        issuer: authServer,
        authorization_endpoint: `${authServer}/authorize`,
        token_endpoint: `${authServer}/token`,
        code_challenge_methods_supported: ["S256"],
        client_id_metadata_document_supported: cimd,
      });
    }
    return new Response("not found", { status: 404 });
  };

  it("expõe clientIdMetadataDocumentSupported conforme o servidor de autorização", async () => {
    const withCimd = await discoverOAuthMetadata("https://mcp.exemplo-mcp.test/mcp", null, makeFetch(true));
    const withoutCimd = await discoverOAuthMetadata("https://mcp.exemplo-mcp.test/mcp", null, makeFetch(false));
    assert.equal(withCimd.clientIdMetadataDocumentSupported, true);
    assert.equal(withoutCimd.clientIdMetadataDocumentSupported, false);
  });

  it("o fluxo OAuth lê somente variáveis próprias do CriativoOS para CIMD e relay", () => {
    const flow = readFileSync(join(repoRoot, "apps", "daemon", "src", "mcp", "mcp-oauth-auth-flow.ts"), "utf8");
    assert.match(flow, /CRIATIVO_MCP_CLIENT_METADATA_URL/);
    assert.match(flow, /CRIATIVO_MCP_OAUTH_RELAY_URL/);
    assert.equal(/openbot/i.test(flow), false);
  });
});

describe("Fase 51: CatalogService (conexão pública none e validação real de voz)", () => {
  const runtimes: DaemonRuntime[] = [];
  const dirs: string[] = [];
  let prevSkipProbe: string | undefined;

  before(() => {
    prevSkipProbe = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  });

  after(async () => {
    if (prevSkipProbe === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkipProbe;
    for (const rt of runtimes) await rt.close().catch(() => {});
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  });

  async function makeCatalog(fetchImpl: typeof fetch): Promise<{ catalog: CatalogService; rt: DaemonRuntime }> {
    const dir = mkdtempSync(join(tmpdir(), "criativo-p51-"));
    dirs.push(dir);
    const rt = await createDaemonServer({ workspaceRoot: dir, port: 0, bypassLicense: true });
    runtimes.push(rt);
    return { catalog: new CatalogService({ db: rt.db, vault: rt.vault, workspaceRoot: dir, fetchImpl }), rt };
  }

  it("conecta app público (context7) sem credenciais via kind none e salva o servidor HTTP oficial", async () => {
    const { catalog } = await makeCatalog((async () => new Response("{}", { status: 200 })) as unknown as typeof fetch);
    const res = await catalog.connectCatalogApp("context7", { kind: "none", skipProbe: true, contaRotulo: "Docs" });
    assert.equal(res.ok, true);
    assert.equal(res.kind, "none");
    assert.equal(res.appSlug, "context7");
    assert.equal(res.server?.origemAppSlug, "context7");
    assert.equal(res.server?.transporte, "http");
    assert.match(res.server?.url ?? "", /^https:\/\//);
  });

  for (const spec of [
    { slug: "fish-audio", secret: "FISH_AUDIO_API_KEY", host: "api.fish.audio", header: "authorization", expected: "Bearer chave-teste-51" },
    { slug: "elevenlabs", secret: "ELEVENLABS_API_KEY", host: "api.elevenlabs.io", header: "xi-api-key", expected: "chave-teste-51" },
  ]) {
    it(`valida ${spec.slug} na API oficial: 200 conecta, 401 rejeita e sem chave não chama a rede`, async () => {
      const calls: Array<{ url: string; value: string | null }> = [];
      let status = 200;
      const { catalog, rt } = await makeCatalog((async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), value: new Headers(init?.headers).get(spec.header) });
        return new Response(JSON.stringify({ user_id: "u1", first_name: "Teste", credit: 10 }), {
          status,
          headers: { "content-type": "application/json" },
        });
      }) as unknown as typeof fetch);

      const semChave = await catalog.testNativeApp(spec.slug);
      assert.equal(semChave.ok, false);
      assert.equal(calls.length, 0, "sem chave não deve haver chamada de rede");

      rt.vault.setSecret(spec.secret, "chave-teste-51");
      const ok = await catalog.testNativeApp(spec.slug);
      assert.equal(ok.ok, true, ok.resumo);
      assert.ok(calls[0]?.url.includes(spec.host));
      assert.equal(calls[0]?.value, spec.expected);

      status = 401;
      const negado = await catalog.testNativeApp(spec.slug);
      assert.equal(negado.ok, false);
      assert.equal(negado.resumo.includes("chave-teste-51"), false, "resumo não pode vazar a chave");
    });
  }

  it("list_skills via LazyToolRouter preserva 14 tools iniciais, descobre habilidade sob demanda e respeita licença", async () => {
    const dir = mkdtempSync(join(tmpdir(), "criativo-p51-skills-"));
    dirs.push(dir);
    mkdirSync(join(dir, ".agents", "skills", "skill-extra-teste"), { recursive: true });
    writeFileSync(
      join(dir, ".agents", "skills", "skill-extra-teste", "SKILL.md"),
      "---\nname: skill-extra-teste\ndescription: Auditoria técnica de funil extra\n---\n\n# Manual Completo\nExecutar checklist passo a passo.",
      "utf8"
    );
    mkdirSync(join(dir, ".agents", "skills", "gerador-de-entregaveis"), { recursive: true });
    writeFileSync(
      join(dir, ".agents", "skills", "gerador-de-entregaveis", "SKILL.md"),
      "---\nname: gerador-de-entregaveis\ndescription: Pacote bonus restrito\n---\n\nConteudo bonus.",
      "utf8"
    );

    const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
    const rt = await createDaemonServer({ workspaceRoot: dir, port: 0, bypassLicense: false });
    runtimes.push(rt);
    try {
      const exposed = rt.studioMcpBridge.listMcpExposedToolsForAgent("estrategista");
      assert.equal(exposed.some((t) => t.name === "list_skills"), false, "list_skills não deve entrar no core inicial");
      assert.ok(exposed.length <= 15);
      const searchTool = exposed.find((t) => t.name === "tool_search");
      assert.ok(searchTool?.description.includes("list_skills"), "Catalogo: de tool_search deve indexar list_skills");

      const allAuthorized = rt.studioMcpBridge.listToolsForAgent("estrategista");
      const router = new LazyToolRouter(allAuthorized, { threshold: 12 });
      const searchRes = (await router.executeMetaTool("tool_search", { query: "habilidade manual" }, async () => ({}))) as {
        resultados: Array<{ name: string }>;
        guidance?: string[];
      };
      assert.ok(searchRes.resultados.some((t) => t.name === "list_skills"));
      assert.ok((searchRes.guidance ?? []).some((g) => g.includes("Guia Habilidades")));

      const execCtx = {
        agenteId: "estrategista",
        canalId: "agente:estrategista",
        turnId: "turn-list-skills-test",
        origemTurno: "usuario_local" as const,
        isOneToOneUserChat: true,
      };
      const execServices = {
        db: rt.db,
        workspaceRoot: dir,
      };
      const listed = (await router.executeMetaTool(
        "tool_call",
        { tool_name: "list_skills", arguments: { query: "funil" } },
        async (name, args) => executePhase14ToolCall(name, args, execCtx, execServices)
      )) as {
        ok: boolean;
        skills: Array<Record<string, unknown>>;
      };
      assert.equal(listed.ok, true);
      assert.equal(listed.skills.some((s) => s.slug === "skill-extra-teste"), true);
      assert.equal(listed.skills.some((s) => s.slug === "gerador-de-entregaveis"), false, "skill bonus bloqueada não deve aparecer sem licença");
      const sample = listed.skills.find((s) => s.slug === "skill-extra-teste")!;
      assert.equal("conteudo_preview" in sample, false, "retorno deve ser enxuto sem preview pesado");

      const loaded = (await executePhase14ToolCall("load_skill", { slug: "skill-extra-teste" }, execCtx, execServices)) as {
        ok: boolean;
        content?: string;
      };
      assert.equal(loaded.ok, true);
      assert.match(loaded.content ?? "", /Executar checklist passo a passo/);

      // W-06: annotations READ_ONLY e INTERNAL em list_skills + compact/light sem mencionar tool_search/list_skills
      const ann = buildMcpToolAnnotations("list_skills");
      assert.deepEqual(ann, { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      const compactPrompt = buildStudioLiveContext({
        db: rt.db,
        vault: rt.vault,
        providerConnection: rt.providerConnection,
        workspaceRoot: dir,
        compact: true,
      });
      assert.equal(compactPrompt.includes("list_skills"), false);

      // W-07: suporte MIME .ico para logos .ico da Loja
      assert.equal(STATIC_MIME_TYPES[".ico"], "image/x-icon");

      // W-05: agentes_vinculados retorna agente_id canônico mesmo para skills apenas em disco
      rt.db.connection
        .prepare("UPDATE projecao_agentes SET config_json = ? WHERE agente_id = ?;")
        .run(JSON.stringify({ skill_slug: "skill-extra-teste" }), "estrategista");
      const discovered = listInstalledSkills(rt.db, undefined, dir);
      const extraSkill = discovered.find((s) => s.id === "skill-extra-teste");
      assert.ok(extraSkill?.agentes_vinculados.includes("estrategista"));
    } finally {
      if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
      else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    }
  });

  it("permite GET /api/mcps/oauth/callback sem token Bearer global mantendo validação de state PKCE", async () => {
    const dir = mkdtempSync(join(tmpdir(), "criativo-p51-cb-"));
    dirs.push(dir);
    const rt = await createDaemonServer({
      workspaceRoot: dir,
      port: 0,
      bypassLicense: true,
      accessToken: "segredo-servidor-teste",
    });
    runtimes.push(rt);
    const baseUrl = `http://127.0.0.1:${rt.port}`;

    const blocked = await fetch(`${baseUrl}/api/loja/catalogo`);
    assert.equal(blocked.status, 401);

    const callbackResp = await fetch(`${baseUrl}/api/mcps/oauth/callback?code=c1&state=invalido-123`);
    assert.notEqual(callbackResp.status, 401, "callback OAuth não pode ser barrado por 401 antes do handleCallback PKCE");
  });
});
