import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { CriativoDatabase } from "../src/database/client.ts";
import { sanitizeChildEnv } from "../src/engine/sandbox/process-confinement.ts";
import { assertSafeNavigationUrl, assertSafeResolvedNavigationUrl } from "../src/engine/tools/browser-snapshot.ts";
import { resolveMetaCredentials } from "../src/engine/tools/meta-insights.ts";
import { NativeAppConnectionsStore } from "../src/marketplace/native-app-connections-store.ts";
import { McpServerStore } from "../src/mcp/mcp-server-store.ts";
import { VaultService } from "../src/vault/vault-service.ts";
import { assertSafeWindowsBatchArgs } from "../src/mcp/mcp-probe-stdio.ts";
import { stripUntrustedLlmApprovalArgs } from "../src/mcp/mcp-redaction.ts";
import { evaluateMessagingAccess } from "../src/messaging/channel-allowlist.ts";
import { isSafeExternalAuthLaunchUrl } from "../src/providers/cli-oauth/cli-types-and-helpers.ts";
import { createDaemonServer, type DaemonRuntime } from "../src/server/daemon-server.ts";
import { HttpRateLimiter } from "../src/server/http-rate-limiter.ts";
import {
  isAllowedStudioOrigin,
  isTrustedHostHeader,
  redactUrlQuerySecrets,
  safeDecodeUriComponent,
} from "../src/server/http-security-headers.ts";
import { browseLocalFolders, checkRestrictedBrowsePath } from "../src/server/local-folder-browser.ts";
import { isLoopbackRemoteAddress } from "../src/server/native-folder-picker.ts";
import { executeShowcaseTool, ShowcaseSiteService } from "../src/server/showcase-service.ts";
import { toolBelongsToScopes } from "../src/server/turn-context-planner.ts";
import { validateAllowedFolderPath } from "../src/server/tools/phase15-governance.ts";
import { verifyMetaWebhookHmac } from "../src/social/meta-relay-client.ts";
import { enforceGlobalTeamRbac, resolveTeamActor } from "../src/team/rbac-middleware.ts";
import { TeamService } from "../src/team/team-service.ts";
import { BitwardenDriver } from "../src/vault/password-managers/bitwarden-driver.ts";
import { isSafeExternalPasswordId } from "../src/vault/password-managers/driver-types.ts";
import { evaluateDeterministicClause } from "../src/workflows/workflow-deterministic-condition.ts";
import { isDaemonHealthPayloadValid } from "../../desktop/src/daemon-launcher.ts";
import { parseCriativoDeepLink } from "../../desktop/src/deep-link-router.ts";
import { loadOrCreateSafeVaultMasterKey } from "../../desktop/src/safe-vault-key.ts";

describe("Security Hardening Audit — Regressão P0/P1/P2 (Ondas 1–3)", () => {
  const tempDirs: string[] = [];
  const runtimes: DaemonRuntime[] = [];

  after(async () => {
    for (const rt of runtimes) {
      await rt.close().catch(() => {});
    }
    for (const dir of tempDirs) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      } catch {
        // ignora handle residual
      }
    }
  });

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it("SEC-C01/C02/A01/A05/B04: CORS restrito, /health sem dbPath, XSS bloqueado em /api/arquivos/raw e URI malformada retorna 400", async () => {
    assert.equal(isAllowedStudioOrigin("http://127.0.0.1:3000", 3000), true);
    assert.equal(isAllowedStudioOrigin("http://localhost:5173", 3000), true);
    assert.equal(isAllowedStudioOrigin("https://evil.example", 3000), false);
    assert.equal(safeDecodeUriComponent("%E0%A4%A"), null);
    const redacted = redactUrlQuerySecrets("/ws?token=supersegredo123&other=ok");
    assert.equal(redacted.includes("supersegredo123"), false);
    assert.equal(redacted.includes("other=ok"), true);

    const dir = makeTempDir("crv-sec-http-");
    mkdirSync(join(dir, "recursos"), { recursive: true });
    writeFileSync(
      join(dir, "recursos", "poc.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      "utf8",
    );

    const rt = await createDaemonServer({
      dbPath: join(dir, "dados", "criativo.db"),
      workspaceRoot: dir,
      port: 0,
      autoStartLoops: false,
      autoBootWhatsApp: false,
    });
    runtimes.push(rt);
    const baseUrl = `http://127.0.0.1:${rt.port}`;

    // 1. Origin malicioso em API e preflight deve retornar 403 e jamais ACAO:*
    const evilGet = await fetch(`${baseUrl}/api/agentes`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(evilGet.status, 403);
    assert.notEqual(evilGet.headers.get("access-control-allow-origin"), "*");

    const evilOpt = await fetch(`${baseUrl}/api/agentes`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(evilOpt.status, 403);

    // 2. /health não expõe dbPath absoluto e mantém contrato compatível com Desktop launcher
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.service, "criativo-daemon");
    assert.equal(healthJson.dbConfigured, true);
    assert.equal(healthJson.dbPath, undefined);
    assert.equal(isDaemonHealthPayloadValid(healthJson), true);
    assert.equal(isDaemonHealthPayloadValid({ status: "ok", service: "criativo-daemon" }), true);
    assert.equal(isDaemonHealthPayloadValid({ ok: true, service: "criativo-daemon" }), true);
    assert.equal(isDaemonHealthPayloadValid({ status: "ok", service: "outro-servico" }), false);
    assert.equal(isDaemonHealthPayloadValid({ ok: false, status: "error" }), false);

    // 3. SVG em /api/arquivos/raw exige Content-Disposition: attachment + CSP sandbox + nosniff
    const svgRes = await fetch(`${baseUrl}/api/arquivos/raw?path=recursos/poc.svg`);
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(svgRes.headers.get("content-disposition"), "attachment");
    assert.match(svgRes.headers.get("content-security-policy") ?? "", /sandbox/i);
    assert.notEqual(svgRes.headers.get("access-control-allow-origin"), "*");

    // 4. URI malformada retorna 400 em qualquer rota (não 500)
    const badUriRes = await fetch(`${baseUrl}/api/arquivos/raw/%E0%A4%A`);
    assert.equal(badUriRes.status, 400);
    const badSecondaryUriRes = await fetch(`${baseUrl}/api/agentes/%E0%A4%A/mensagens`);
    assert.equal(badSecondaryUriRes.status, 400);

    // 5. SEC2-A01: Proteção anti-DNS Rebinding bloqueia Host/Origin malicioso em modo local sem token
    assert.equal(isTrustedHostHeader("127.0.0.1:3000", 3000), true);
    assert.equal(isTrustedHostHeader("evil.example:3000", 3000), false);
    assert.equal(isTrustedHostHeader("evil.example:3000", 3000, { allowProxyWithToken: true }), true);
    assert.equal(isAllowedStudioOrigin("http://evil.example:3000", 3000, [], "evil.example:3000", false), false);

    const rebindStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port: rt.port,
          path: "/api/sistema/explorar-pastas",
          method: "GET",
          headers: {
            Host: `evil.example:${rt.port}`,
            Origin: `http://evil.example:${rt.port}`,
          },
        },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        },
      );
      req.on("error", rejectStatus);
      req.end();
    });
    assert.equal(rebindStatus, 403);

    // 6. SEC2-A03: /api/rotinas/eventos e visual-pages jamais retornam Access-Control-Allow-Origin: *
    const routinesSseController = new AbortController();
    const routinesSse = await fetch(`${baseUrl}/api/rotinas/eventos`, {
      signal: routinesSseController.signal,
    });
    assert.equal(routinesSse.status, 200);
    assert.notEqual(routinesSse.headers.get("access-control-allow-origin"), "*");
    routinesSseController.abort();
  });

  it("SEC-C03: bind em 0.0.0.0 sem CRIATIVO_SERVER_ACCESS_TOKEN recusa iniciar (fail-closed)", async () => {
    const dir = makeTempDir("crv-sec-bind-");
    const prevToken = process.env.CRIATIVO_SERVER_ACCESS_TOKEN;
    const prevAllow = process.env.CRIATIVO_ALLOW_UNAUTHENTICATED_LAN;
    delete process.env.CRIATIVO_SERVER_ACCESS_TOKEN;
    delete process.env.CRIATIVO_ALLOW_UNAUTHENTICATED_LAN;
    try {
      await assert.rejects(
        () =>
          createDaemonServer({
            dbPath: join(dir, "dados", "criativo.db"),
            workspaceRoot: dir,
            host: "0.0.0.0",
            port: 0,
          }),
        /CRV-SEC-001/,
      );
    } finally {
      if (prevToken !== undefined) process.env.CRIATIVO_SERVER_ACCESS_TOKEN = prevToken;
      if (prevAllow !== undefined) process.env.CRIATIVO_ALLOW_UNAUTHENTICATED_LAN = prevAllow;
    }
  });

  it("SEC-C05/C06: argumentos de auto-aprovação forjados pelo LLM são removidos e Showcase ignora args.aprovadoPorHumano", () => {
    const stripped = stripUntrustedLlmApprovalArgs(
      "fs_delete",
      { path: "/tmp/x", confirmed_by_human: true, aprovadoPorHumano: true },
      false,
    );
    assert.equal(stripped.confirmed_by_human, undefined);
    assert.equal(stripped.aprovadoPorHumano, undefined);

    const kept = stripUntrustedLlmApprovalArgs(
      "fs_delete",
      { path: "/tmp/x", confirmed_by_human: true },
      true,
    );
    assert.equal(kept.confirmed_by_human, true);

    const dir = makeTempDir("crv-sec-showcase-");
    const siteSrcDir = join(dir, "saidas", "site-demo");
    mkdirSync(siteSrcDir, { recursive: true });
    writeFileSync(join(siteSrcDir, "index.html"), "<html><body>ok</body></html>", "utf8");
    const db = new CriativoDatabase({ dbPath: ":memory:" });
    db.initializeDatabase();
    const svc = new ShowcaseSiteService({ db, workspaceRoot: dir });
    const res = executeShowcaseTool(
      svc,
      "publish_site",
      {
        slug: "teste-site",
        titulo: "Teste",
        sourceDir: siteSrcDir,
        aprovadoPorHumano: true,
      },
      { agenteId: "dev", aprovadoPorHumano: false },
    );
    assert.equal(res.requiresApproval, true);
    assert.equal(svc.listSites().length, 0);
    db.close();
  });

  it("SEC-C04: RBAC fecha bypass por omissão de X-Criativo-Member-Token e bloqueia viewer", () => {
    const db = new CriativoDatabase({ dbPath: ":memory:" });
    db.initializeDatabase();
    const team = new TeamService(db);
    const { inviteToken } = team.createInvite({
      email: "viewer@exemplo.local",
      role: "viewer",
    });
    const { memberToken } = team.acceptInvite({
      inviteToken,
      displayName: "Viewer Teste",
    });

    const reqSemToken = { headers: {} } as unknown as IncomingMessage;
    assert.throws(
      () => resolveTeamActor(reqSemToken, team, { hasServerOwnerToken: false }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 401,
    );

    // Com owner token do servidor local/desktop, mantém papel owner
    const ownerCtx = resolveTeamActor(reqSemToken, team, { hasServerOwnerToken: true });
    assert.equal(ownerCtx.role, "owner");

    // Viewer não pode fazer POST em /api/agentes nem ler /api/cofre
    const reqViewer = {
      headers: { "x-criativo-member-token": memberToken },
    } as unknown as IncomingMessage;
    assert.throws(
      () =>
        enforceGlobalTeamRbac({
          req: reqViewer,
          method: "POST",
          path: "/api/agentes",
          teamService: team,
          hasServerOwnerToken: false,
        }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403,
    );
    assert.throws(
      () =>
        enforceGlobalTeamRbac({
          req: reqViewer,
          method: "GET",
          path: "/api/cofre",
          teamService: team,
          hasServerOwnerToken: false,
        }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403,
    );
    assert.throws(
      () =>
        enforceGlobalTeamRbac({
          req: reqViewer,
          method: "DELETE",
          path: "/api/vault/chave",
          teamService: team,
          hasServerOwnerToken: false,
        }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403,
    );
    db.close();
  });

  it("SEC-A11/A16: sanitizeChildEnv nunca vaza segredos críticos e assertSafeWindowsBatchArgs bloqueia metacaracteres", () => {
    const prevVault = process.env.CRIATIVO_VAULT_KEY;
    const prevAccess = process.env.CRIATIVO_SERVER_ACCESS_TOKEN;
    const prevSafe = process.env.CRIATIVO_SAFE_TEST_VAR;
    process.env.CRIATIVO_VAULT_KEY = "segredo-mestre-nao-vazar";
    process.env.CRIATIVO_SERVER_ACCESS_TOKEN = "token-servidor-nao-vazar";
    process.env.CRIATIVO_SAFE_TEST_VAR = "ok-passar";
    try {
      const { env } = sanitizeChildEnv({
        passthroughKeys: [
          "CRIATIVO_VAULT_KEY",
          "CRIATIVO_SERVER_ACCESS_TOKEN",
          "CRIATIVO_SAFE_TEST_VAR",
        ],
      });
      assert.equal(env.CRIATIVO_VAULT_KEY, undefined);
      assert.equal(env.CRIATIVO_SERVER_ACCESS_TOKEN, undefined);
      assert.equal(env.CRIATIVO_SAFE_TEST_VAR, "ok-passar");
    } finally {
      if (prevVault === undefined) delete process.env.CRIATIVO_VAULT_KEY;
      else process.env.CRIATIVO_VAULT_KEY = prevVault;
      if (prevAccess === undefined) delete process.env.CRIATIVO_SERVER_ACCESS_TOKEN;
      else process.env.CRIATIVO_SERVER_ACCESS_TOKEN = prevAccess;
      if (prevSafe === undefined) delete process.env.CRIATIVO_SAFE_TEST_VAR;
      else process.env.CRIATIVO_SAFE_TEST_VAR = prevSafe;
    }

    assert.doesNotThrow(() => assertSafeWindowsBatchArgs(["--port", "3000", "server"]));
    assert.throws(() => assertSafeWindowsBatchArgs(["foo&calc.exe"]), /bloqueado/i);
    assert.throws(() => assertSafeWindowsBatchArgs(["foo|whoami"]), /bloqueado/i);
  });

  it("SEC-C08/C09: allowlist vazia bloqueia por padrão e HMAC de webhook rejeita secret vazio ou assinatura inválida", () => {
    const res = evaluateMessagingAccess({
      policy: {
        channel: "telegram",
        enabled: true,
        allowlist: [],
        allowedChannelIds: [],
        defaultAgentId: null,
        updatedAt: new Date().toISOString(),
      },
      senderId: "123456789",
    });
    assert.equal(res.allowed, false);
    assert.equal(verifyMetaWebhookHmac(Buffer.from("{}"), "sha256=deadbeef", ""), false);
    assert.equal(verifyMetaWebhookHmac(Buffer.from("{}"), "sha256=deadbeef", "secret"), false);
  });

  it("SEC-A02/A03/A05/A07/M05/M08/M10: governança de credenciais, SSRF IPv4-mapped IPv6, ReDoS, Vault seguro, rate limit, drivers e deep links", async () => {
    // Governança bloqueia .env, criativo.db, vault.key.enc, ~/.claude e dados/contas
    const baseRoot = process.platform === "win32" ? "C:\\Users\\Teste" : "/home/teste";
    for (const blockedPath of [
      join(baseRoot, "projeto", ".env"),
      join(baseRoot, "projeto", "dados", "criativo.db"),
      join(baseRoot, "projeto", "vault.key.enc"),
      join(baseRoot, ".claude"),
      join(baseRoot, ".codex"),
      join(baseRoot, ".gemini"),
      join(baseRoot, "app", "dados", "contas"),
    ]) {
      const check = validateAllowedFolderPath(blockedPath);
      assert.equal(check.ok, false, `Deveria bloquear caminho sensível: ${blockedPath}`);
    }

    // SSRF IPv4-mapped IPv6 em hex e *.localhost
    assert.throws(() => assertSafeNavigationUrl("http://[::ffff:127.0.0.1]/"), /anti-SSRF/i);
    assert.throws(() => assertSafeNavigationUrl("http://[::ffff:169.254.169.254]/latest/meta-data/"), /anti-SSRF/i);
    assert.throws(() => assertSafeNavigationUrl("http://sub.localhost/admin"), /anti-SSRF/i);

    // ReDoS em workflow bloqueado instantaneamente
    const t0 = Date.now();
    const redosMatched = evaluateDeterministicClause(
      { fieldRef: "input", operator: "regex", value: "(a+)+$" },
      {},
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!",
    );
    assert.equal(redosMatched, false);
    assert.ok(Date.now() - t0 < 100);

    // Drivers de gerenciador de senhas bloqueiam flag injection
    assert.equal(isSafeExternalPasswordId("--session=evil"), false);
    assert.equal(isSafeExternalPasswordId("item-uuid-1234"), true);
    let cliCalled = false;
    const bw = new BitwardenDriver(async () => {
      cliCalled = true;
      return { exitCode: 0, stdout: "{}", stderr: "" };
    });
    assert.equal(await bw.revealSecret("--session=evil"), null);
    assert.equal(cliCalled, false);

    // Rate Limiter aplica 429 após exceder janela
    const limiter = new HttpRateLimiter(true);
    const fakeReq = { socket: { remoteAddress: "10.0.0.1" } } as unknown as IncomingMessage;
    for (let i = 0; i < 6; i += 1) {
      assert.equal(limiter.check(fakeReq, "POST", "/api/studio/updates/apply").allowed, true);
    }
    const blocked = limiter.check(fakeReq, "POST", "/api/studio/updates/apply");
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);

    // Deep link exige HTTPS remoto e bloqueia credenciais embutidas
    assert.throws(() => parseCriativoDeepLink("criativo://server/connect?url=http://vps.exemplo.com:3777"));
    assert.throws(() => parseCriativoDeepLink("criativo://server/connect?url=https://user:pass@vps.exemplo.com"));
    const okDeep = parseCriativoDeepLink("criativo://server/connect?url=https://vps.exemplo.com");
    assert.equal(okDeep.kind, "server_connect");

    // request_folder_access pertence ao escopo core e seletor nativo aceita apenas loopback
    assert.equal(toolBelongsToScopes("request_folder_access", new Set(["core"])), true);
    assert.equal(isLoopbackRemoteAddress("127.0.0.1"), true);
    assert.equal(isLoopbackRemoteAddress("::1"), true);
    assert.equal(isLoopbackRemoteAddress("::ffff:127.0.0.1"), true);
    assert.equal(isLoopbackRemoteAddress("192.168.1.50"), false);

    // browseLocalFolders lista somente diretórios, oculta .ssh e marca caminhos críticos como restritos
    const browseRoot = makeTempDir("crv-sec-browse-");
    mkdirSync(join(browseRoot, "projetos"), { recursive: true });
    mkdirSync(join(browseRoot, "assets"), { recursive: true });
    mkdirSync(join(browseRoot, ".ssh"), { recursive: true });
    writeFileSync(join(browseRoot, "arquivo-ignorado.txt"), "nao-listar", "utf8");
    const snap = browseLocalFolders({ rawPath: browseRoot });
    assert.equal(snap.currentRestricted, false);
    assert.deepEqual(
      snap.directories.map((d) => d.name),
      ["assets", "projetos"],
    );
    assert.equal(checkRestrictedBrowsePath("C:\\Windows", "win32").restricted, true);
    assert.equal(checkRestrictedBrowsePath("C:\\", "win32").restricted, true);
    assert.equal(checkRestrictedBrowsePath("/etc", "linux").restricted, true);
    assert.equal(checkRestrictedBrowsePath("/", "linux").restricted, true);
    assert.equal(checkRestrictedBrowsePath(join(browseRoot, ".ssh")).restricted, true);

    // SEC2-M01/M02/A02: UNC paths, openExternalUrlIfNeeded e bloqueio DNS SSRF
    assert.equal(validateAllowedFolderPath("\\\\evil-smb.example\\share").ok, false);
    assert.equal(validateAllowedFolderPath("//evil-smb.example/share").ok, false);
    assert.throws(() => browseLocalFolders({ rawPath: "\\\\evil-smb.example\\share" }), /UNC/i);
    assert.equal(isSafeExternalAuthLaunchUrl("https://claude.ai/oauth/authorize?x=1")?.startsWith("https://"), true);
    assert.equal(isSafeExternalAuthLaunchUrl("file:///C:/Windows/System32/calc.exe"), null);
    assert.equal(isSafeExternalAuthLaunchUrl("javascript:alert(1)"), null);
    assert.equal(isSafeExternalAuthLaunchUrl("-e /etc/passwd"), null);
    await assert.rejects(() => assertSafeResolvedNavigationUrl("file:///etc/passwd"), /Protocolo/i);
    await assert.rejects(() => assertSafeResolvedNavigationUrl("http://169.254.169.254/latest/meta-data/"), /anti-SSRF/i);

    // Rate limit dedicado em /api/sistema/escolher-pasta
    const sysReq = { socket: { remoteAddress: "127.0.0.1" } } as unknown as IncomingMessage;
    for (let i = 0; i < 10; i += 1) {
      assert.equal(limiter.check(sysReq, "POST", "/api/sistema/escolher-pasta").allowed, true);
    }
    assert.equal(limiter.check(sysReq, "POST", "/api/sistema/escolher-pasta").allowed, false);

    // safe-vault-key nunca sobrescreve vault.key.enc existente quando decryptString falha
    const vaultDir = makeTempDir("crv-sec-vault-");
    const encFile = join(vaultDir, "vault.key.enc");
    const originalCipher = Buffer.from("encrypted-bytes-preserved");
    writeFileSync(encFile, originalCipher);
    const prevKeyEnv = process.env.CRIATIVO_VAULT_KEY;
    delete process.env.CRIATIVO_VAULT_KEY;
    try {
      assert.throws(
        () =>
          loadOrCreateSafeVaultMasterKey(vaultDir, {
            isEncryptionAvailable: () => true,
            encryptString: () => Buffer.from("overwritten"),
            decryptString: () => {
              throw new Error("Keyring locked");
            },
          }),
        /CRV-VAULT-002/,
      );
      assert.deepEqual(readFileSync(encFile), originalCipher);
    } finally {
      if (prevKeyEnv !== undefined) process.env.CRIATIVO_VAULT_KEY = prevKeyEnv;
    }

    // Resiliência CRV-VAULT-002: credenciais salvas com chave mestra antiga não derrubam chat/MCPs/Meta
    const vaultResilientDir = makeTempDir("crv-vault-resilient-");
    const dbResilient = new CriativoDatabase(join(vaultResilientDir, "resilient.db"));
    const oldVault = new VaultService(dbResilient, "master-key-antiga-0001");
    oldVault.setSecret("instagram_access_token", "EAA_ANTIGO_TOKEN");
    oldVault.setSecret("opencode_api_key", "oc_antigo_token");
    oldVault.setSecret("mcp_ext_token", "mcp_segredo_antigo");
    const nativeOld = new NativeAppConnectionsStore({ db: dbResilient, vault: oldVault });
    nativeOld.upsertAccount({
      appSlug: "instagram",
      contaRotulo: "Antiga",
      fields: { META_ACCESS_TOKEN: "EAA_ANTIGO_2", IG_USER_ID: "123456" },
      flowFields: [
        { key: "META_ACCESS_TOKEN", label: "Token", secret: true, required: true },
        { key: "IG_USER_ID", label: "ID", secret: false, required: true },
      ],
    });
    const mcpOld = new McpServerStore({ db: dbResilient, vault: oldVault });
    mcpOld.saveServer({
      mcp_id: "mcp-legado",
      nome: "MCP Legado",
      transporte: "http",
      url: "https://mcp.exemplo.com/rpc",
      headers: { Authorization: "Bearer mcp_segredo_antigo" },
      ativo: true,
    });

    // Abre com chave mestra nova (simulando troca de PC/DPAPI ou dev->prod)
    const newVault = new VaultService(dbResilient, "master-key-nova-9999");
    newVault.setSecret("chave_valida_nova", "ok-novo-segredo-123");
    assert.equal(newVault.tryGetSecret("instagram_access_token"), null);
    assert.equal(newVault.tryGetSecret("opencode_api_key"), null);
    assert.equal(newVault.tryGetSecret("chave_valida_nova"), "ok-novo-segredo-123");
    const health = newVault.listSecretsHealth();
    assert.equal(health.find((h) => h.chave_nome === "instagram_access_token")?.legivel, false);
    assert.equal(health.find((h) => h.chave_nome === "chave_valida_nova")?.legivel, true);

    const metaCreds = resolveMetaCredentials(newVault);
    assert.equal(metaCreds.configured, false);
    const nativeNew = new NativeAppConnectionsStore({ db: dbResilient, vault: newVault });
    const nativeAccounts = nativeNew.listAccounts("instagram");
    assert.ok(nativeAccounts.length >= 1);
    const antigaAccount = nativeAccounts.find((a) => a.conta_rotulo === "Antiga");
    assert.ok(antigaAccount, "Conta 'Antiga' deve ser listada mesmo com segredo ilegível");
    assert.match(antigaAccount.ultimo_erro ?? "", /chave mestra/i);
    const mcpNew = new McpServerStore({ db: dbResilient, vault: newVault });
    assert.equal(mcpNew.listServersForClient().length, 1);
    assert.equal(mcpNew.listServers({ resolveSecrets: true }).length, 1);
    dbResilient.close();
  });
});
