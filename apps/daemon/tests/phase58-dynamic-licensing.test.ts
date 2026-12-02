import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type {
  LicenseActivationStatus,
  LicenseCertificate,
  LicensePayload,
  LicensePlanTier,
  LicenseUpgradeSlug,
  ServerQuotaSummary,
  StudioServerRecord,
} from "@criativo/contracts";
import { getPlanLimits } from "@criativo/contracts";
import { generateLicenseKeyPair, signLicensePayload } from "@criativo/contracts/license-crypto-node";
import { initializeDatabase } from "../src/database/client.ts";
import { createDaemonServer, type DaemonRuntime } from "../src/server/daemon-server.ts";
import { evaluateServerQuota } from "../src/servers/server-quota.ts";
import { VaultService } from "../src/vault/vault-service.ts";

interface HubMockState {
  licenseKey: string;
  migratedFromKey?: string;
  planTier: LicensePlanTier;
  planLabel: string;
  maxServers: number;
  baseMaxServers: number;
  extraServers: number;
  maxMachines: number;
  upgrades: LicenseUpgradeSlug[];
}

describe("Fase 58 — Contratos Dinâmicos, Cota Unificada, Sync Inteligente & Downgrade Não-Destrutivo", () => {
  const tempDirs: string[] = [];
  const runtimes: DaemonRuntime[] = [];
  const closeHooks: Array<() => Promise<void> | void> = [];

  after(async () => {
    for (const rt of runtimes) {
      await rt.close().catch(() => {});
    }
    for (const fn of closeHooks) {
      await fn();
    }
    for (const dir of tempDirs) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      } catch {
        // ignora handle residual no Windows
      }
    }
  });

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  function makeServerStub(
    id: string,
    kind: StudioServerRecord["kind"],
    isPaused = false,
  ): StudioServerRecord {
    return {
      server_id: id,
      nome: `Servidor ${id}`,
      slug: id,
      kind,
      status: isPaused ? "paused" : "online",
      cor_hex: "#E88B2D",
      base_url: "http://127.0.0.1:3000",
      is_active: id === "primary",
      is_paused: isPaused,
      created_at: new Date().toISOString(),
    };
  }

  async function startMockLicenseHub(initial: HubMockState) {
    const keys = generateLicenseKeyPair();
    const state: HubMockState = { ...initial };
    const heartbeatCalls: Array<{ license_key: string; machine_id: string; reason?: string }> = [];

    function issueCert(machineId: string): LicenseCertificate {
      const now = new Date();
      const grace = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const payload: LicensePayload = {
        version: 2,
        license_id: "lic_p58_01",
        license_key: state.licenseKey,
        customer_email: "cliente.p58@exemplo.invalid",
        customer_name: "Cliente Teste Fase 58",
        plan_tier: state.planTier,
        plan_label: state.planLabel,
        status: "active",
        max_servers: state.maxServers,
        base_max_servers: state.baseMaxServers,
        extra_servers: state.extraServers,
        max_machines: state.maxMachines,
        upgrades: [...state.upgrades],
        machine_id: machineId,
        migrated_from_key: state.migratedFromKey,
        issued_at: now.toISOString(),
        last_verified_at: now.toISOString(),
        grace_until: grace.toISOString(),
        expires_at: null,
      };
      return signLicensePayload(payload, keys.privateKeyPem);
    }

    async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    }

    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const path = (req.url ?? "/").split("?")[0];
      const send = (code: number, data: unknown) => {
        res.statusCode = code;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(data));
      };

      if (req.method === "POST" && path === "/api/licenses/activate") {
        const body = await readBody(req);
        const machineId = String(body.machine_id || "mach-default");
        const cert = issueCert(machineId);
        return send(200, {
          ok: true,
          current_license_key: state.licenseKey,
          migrated_from_key: state.migratedFromKey ?? null,
          certificate: cert,
          devices: [
            {
              machine_id: machineId,
              hostname: String(body.hostname || "PC-TEST"),
              os_platform: String(body.os_platform || "win32"),
              first_activated_at: new Date().toISOString(),
              last_heartbeat_at: new Date().toISOString(),
            },
          ],
        });
      }

      if (req.method === "POST" && path === "/api/licenses/heartbeat") {
        const body = await readBody(req);
        const machineId = String(body.machine_id || "mach-default");
        const queriedKey = String(body.license_key || "");
        heartbeatCalls.push({
          license_key: queriedKey,
          machine_id: machineId,
          reason: typeof body.reason === "string" ? body.reason : undefined,
        });
        const cert = issueCert(machineId);
        return send(200, {
          ok: true,
          current_license_key: state.licenseKey,
          migrated_from_key: queriedKey !== state.licenseKey ? queriedKey : state.migratedFromKey ?? null,
          certificate: cert,
          devices: [
            {
              machine_id: machineId,
              hostname: "PC-TEST",
              os_platform: "win32",
              first_activated_at: new Date().toISOString(),
              last_heartbeat_at: new Date().toISOString(),
            },
          ],
        });
      }

      return send(404, { error: "not_found" });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    const hubUrl = `http://127.0.0.1:${addr.port}`;
    closeHooks.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    return { keys, state, hubUrl, heartbeatCalls };
  }

  async function startDaemonAndActivate(options: {
    hubUrl: string;
    publicKeyPem: string;
    licenseKey: string;
    email?: string;
    serverAccessToken?: string;
  }): Promise<DaemonRuntime> {
    const root = makeTempDir("criativo-p58-daemon-");
    if (options.serverAccessToken) {
      process.env.CRIATIVO_SERVER_ACCESS_TOKEN = options.serverAccessToken;
    }
    const rt = await createDaemonServer({
      port: 0,
      host: "127.0.0.1",
      dbPath: join(root, "dados", "criativo.db"),
      workspaceRoot: root,
      autoStartLoops: false,
      autoBootWhatsApp: false,
      controlSocketPath: null,
      enforceLicense: true,
      licenseHubUrl: options.hubUrl,
      licensePublicKeyPem: options.publicKeyPem,
      machineSeedOverride: `p58-mach-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    });
    delete process.env.CRIATIVO_SERVER_ACCESS_TOKEN;
    runtimes.push(rt);

    if (!options.serverAccessToken) {
      const actRes = await fetch(`http://127.0.0.1:${rt.port}/api/studio/license/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          license_key: options.licenseKey,
          email: options.email ?? "cliente.p58@exemplo.invalid",
        }),
      });
      assert.equal(actRes.status, 200);
    }
    return rt;
  }

  it("1. Contratos suportam planos customizados + extras e respeitam cota unificada com servidores pausados", () => {
    const limitsCustom = getPlanLimits("agencia_5", {
      plan_label: "Agência 5 + Extras",
      max_servers: 7,
      base_max_servers: 5,
      extra_servers: 2,
      max_machines: 3,
    });
    assert.equal(limitsCustom.nome_exibicao, "Agência 5 + Extras");
    assert.equal(limitsCustom.max_servers, 7);
    assert.equal(limitsCustom.base_max_servers, 5);
    assert.equal(limitsCustom.extra_servers, 2);
    assert.equal(limitsCustom.permite_multimarca, true);

    const statusCustom: LicenseActivationStatus = {
      valid: true,
      status_code: "active",
      plan_tier: "agencia_5",
      plan_label: "Agência 5 + Extras",
      max_servers: 7,
      base_max_servers: 5,
      extra_servers: 2,
      servers_used: 2,
      max_machines: 3,
      machines_used: 1,
      upgrades: ["bonus"],
      devices: [],
      hub_url: "http://127.0.0.1:3007",
    };

    // 6 ativos + 2 pausados = 6 contabilizados contra 7 permitidos -> permitido!
    const servers = [
      makeServerStub("primary", "primary"),
      makeServerStub("srv-1", "local_child"),
      makeServerStub("srv-2", "remote_vps"),
      makeServerStub("srv-3", "local_child"),
      makeServerStub("srv-4", "remote_vps"),
      makeServerStub("srv-5", "local_child"),
      makeServerStub("srv-paused-1", "local_child", true),
      makeServerStub("srv-paused-2", "remote_vps", true),
    ];
    const quotaOk = evaluateServerQuota(statusCustom, servers, "local_child");
    assert.equal(quotaOk.allowed, true);
    assert.equal(quotaOk.servers_used, 6);
    assert.equal(quotaOk.paused_servers_count, 2);
    assert.equal(quotaOk.quota_exceeded, false);
    assert.equal(quotaOk.max_servers, 7);
  });

  it("2. Rotação silenciosa no sync (CRIA-IND -> CRIA-AGIL), propagação peer e syncIfQuotaBlocked()", async () => {
    const hub = await startMockLicenseHub({
      licenseKey: "CRIA-IND-P58-0001-AAAA",
      planTier: "individual",
      planLabel: "Licença Individual",
      maxServers: 2,
      baseMaxServers: 2,
      extraServers: 0,
      maxMachines: 2,
      upgrades: [],
    });

    const primary = await startDaemonAndActivate({
      hubUrl: hub.hubUrl,
      publicKeyPem: hub.keys.publicKeyPem,
      licenseKey: hub.state.licenseKey,
    });
    const peerToken = "tok_peer_p58_secret";
    const peerDaemon = await startDaemonAndActivate({
      hubUrl: hub.hubUrl,
      publicKeyPem: hub.keys.publicKeyPem,
      licenseKey: hub.state.licenseKey,
      serverAccessToken: peerToken,
    });

    // Registra o peerDaemon como VPS remota no primário (ocupa slot 2/2 no Individual)
    const peerRecord = primary.localServerManager!.registerRemoteServer({
      nome: "VPS Cliente Beta",
      kind: "remote_vps",
      base_url: `http://127.0.0.1:${peerDaemon.port}`,
      access_token: peerToken,
    });
    assert.equal(peerRecord.kind, "remote_vps");

    // Hub migra silenciosamente para plano customizado agencia_5 com rotação de chave
    hub.state.licenseKey = "CRIA-AG05-P58-9999-BBBB";
    hub.state.planTier = "agencia_5";
    hub.state.planLabel = "Agência 5";
    hub.state.maxServers = 5;
    hub.state.baseMaxServers = 5;
    hub.state.extraServers = 0;
    hub.state.upgrades = ["bonus", "video"];

    // Teste 2A: criar servidor local agora bate na cota local em cache (2/2), aciona syncIfQuotaBlocked()
    // silenciosamente contra o Hub, obtém a nova chave + cota 5 e libera a criação em 201!
    const createRes = await fetch(`http://127.0.0.1:${primary.port}/api/studio/servers/local`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome: "Filho Auto-Sync", cor_hex: "#31CF76" }),
    });
    assert.equal(createRes.status, 201);
    const createJson = (await createRes.json()) as {
      ok: boolean;
      server: StudioServerRecord;
      quota: ServerQuotaSummary;
    };
    assert.equal(createJson.quota.max_servers, 5);
    assert.equal(createJson.quota.servers_used, 3);
    assert.equal(
      hub.heartbeatCalls.some((c) => c.reason === "quota_check"),
      true,
    );

    // Verifica que status do Primário e do Peer já estão atualizados com a nova chave/plano
    const stRes = await (await fetch(`http://127.0.0.1:${primary.port}/api/studio/license/status`)).json() as {
      license: LicenseActivationStatus;
    };
    assert.equal(stRes.license.plan_tier, "agencia_5");
    assert.equal(stRes.license.plan_label, "Agência 5");
    assert.match(stRes.license.masked_key || "", /^CRIA-AG05-/);
    assert.equal(stRes.license.last_migration?.old_key, "CRIA-IND-P58-0001-AAAA");
    assert.equal(stRes.license.last_migration?.new_key, "CRIA-AG05-P58-9999-BBBB");
    assert.deepEqual(stRes.license.upgrades, ["bonus", "video"]);

    // Aguarda microtick de propagação async para peer e valida
    await new Promise((r) => setTimeout(r, 150));
    const peerStRes = await (
      await fetch(`http://127.0.0.1:${peerDaemon.port}/api/studio/license/status`, {
        headers: { Authorization: `Bearer ${peerToken}` },
      })
    ).json() as { license: LicenseActivationStatus };
    assert.equal(peerStRes.license.plan_tier, "agencia_5");
    assert.equal(peerStRes.license.max_servers, 5);

    // Encerra filho antes de finalizar o teste
    await primary.localServerManager!.stopLocalChild(createJson.server.server_id);
  });

  it("3. Downgrade não-destrutivo preserva arquivos, bloqueia criações, permite pausar e bloqueia retomar sem vaga", async () => {
    const hub = await startMockLicenseHub({
      licenseKey: "CRIA-AG05-DWN-0001-AAAA",
      planTier: "agencia_5",
      planLabel: "Agência 5",
      maxServers: 5,
      baseMaxServers: 5,
      extraServers: 0,
      maxMachines: 3,
      upgrades: ["bonus"],
    });

    const primary = await startDaemonAndActivate({
      hubUrl: hub.hubUrl,
      publicKeyPem: hub.keys.publicKeyPem,
      licenseKey: hub.state.licenseKey,
    });

    // Cria 1 filho local real + 1 remoto registrado => 3 servidores ativos ao todo
    const localRes = await fetch(`http://127.0.0.1:${primary.port}/api/studio/servers/local`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome: "Marca Preservada", cor_hex: "#E88B2D" }),
    });
    assert.equal(localRes.status, 201);
    const localChild = ((await localRes.json()) as { server: StudioServerRecord }).server;
    assert.ok(localChild.workspace_path);
    mkdirSync(localChild.workspace_path!, { recursive: true });
    const markerFile = join(localChild.workspace_path!, "dados-cliente.txt");
    writeFileSync(markerFile, "conteudo-intacto", "utf8");

    primary.localServerManager!.registerRemoteServer({
      nome: "VPS Dois",
      kind: "remote_vps",
      base_url: "http://127.0.0.1:59999",
      access_token: "tok_vps_dois",
    });

    // Hub faz downgrade para individual (max_servers = 2) -> excesso de 1 servidor
    hub.state.licenseKey = "CRIA-IND-DWN-0002-BBBB";
    hub.state.planTier = "individual";
    hub.state.planLabel = "Licença Individual";
    hub.state.maxServers = 2;
    hub.state.baseMaxServers = 2;
    hub.state.upgrades = [];

    const syncRes = await (
      await fetch(`http://127.0.0.1:${primary.port}/api/studio/license/sync`, { method: "POST" })
    ).json() as {
      ok: boolean;
      license: LicenseActivationStatus;
      migrated: boolean;
    };
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.migrated, true);
    assert.equal(syncRes.license.quota_exceeded, true);
    assert.equal(syncRes.license.excess_servers_count, 1);
    assert.equal(syncRes.license.servers_used, 3);

    // Arquivo em disco continua intacto após o sync de downgrade
    assert.equal(existsSync(markerFile), true);
    assert.equal(readFileSync(markerFile, "utf8"), "conteudo-intacto");

    // Criação de novo servidor deve ser bloqueada com 403
    const blockedCreate = await fetch(`http://127.0.0.1:${primary.port}/api/studio/servers/local`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome: "Bloqueado" }),
    });
    assert.equal(blockedCreate.status, 403);

    // Pausar Servidor Principal deve ser proibido (400)
    const pausePrimary = await fetch(`http://127.0.0.1:${primary.port}/api/studio/servers/primary/pause`, {
      method: "POST",
    });
    assert.equal(pausePrimary.status, 400);

    // Pausa o filho local excedente -> arquivo permanece no disco, servers_used cai para 2, quota_exceeded vira false
    const pauseChildRes = await fetch(
      `http://127.0.0.1:${primary.port}/api/studio/servers/${encodeURIComponent(localChild.server_id)}/pause`,
      { method: "POST" },
    );
    assert.equal(pauseChildRes.status, 200);
    const pauseJson = (await pauseChildRes.json()) as {
      ok: boolean;
      server: StudioServerRecord;
      quota: ServerQuotaSummary;
    };
    assert.equal(pauseJson.server.status, "paused");
    assert.equal(pauseJson.server.is_paused, true);
    assert.equal(pauseJson.quota.servers_used, 2);
    assert.equal(pauseJson.quota.paused_servers_count, 1);
    assert.equal(pauseJson.quota.quota_exceeded, false);
    assert.equal(readFileSync(markerFile, "utf8"), "conteudo-intacto");

    // Tentar retomar enquanto ainda está 2/2 no Individual deve retornar 403
    const blockedResume = await fetch(
      `http://127.0.0.1:${primary.port}/api/studio/servers/${encodeURIComponent(localChild.server_id)}/resume`,
      { method: "POST" },
    );
    assert.equal(blockedResume.status, 403);

    // Hub volta para Agência 5 -> sync e retoma com sucesso (200)
    hub.state.planTier = "agencia_5";
    hub.state.planLabel = "Agência 5";
    hub.state.maxServers = 5;
    hub.state.baseMaxServers = 5;
    await fetch(`http://127.0.0.1:${primary.port}/api/studio/license/sync`, { method: "POST" });

    const resumeOk = await fetch(
      `http://127.0.0.1:${primary.port}/api/studio/servers/${encodeURIComponent(localChild.server_id)}/resume`,
      { method: "POST" },
    );
    assert.equal(resumeOk.status, 200);
    const resumeJson = (await resumeOk.json()) as {
      ok: boolean;
      server: StudioServerRecord;
      quota: ServerQuotaSummary;
    };
    assert.equal(resumeJson.server.is_paused, false);
    assert.notEqual(resumeJson.server.status, "paused");
    assert.equal(resumeJson.quota.servers_used, 3);
    assert.equal(resumeJson.quota.paused_servers_count, 0);
  });

  it("4. VaultService cacheia leituras em memória (<100ms em 50x) sem comprometer detecção de adulteração no SQLite", () => {
    const dir = makeTempDir("criativo-p58-vault-");
    const db = initializeDatabase({ dbPath: join(dir, "dados", "criativo.db") });
    closeHooks.push(() => {
      try {
        db.close();
      } catch {
        // já fechado
      }
    });

    const vault = new VaultService(db, "chave-mestra-teste-phase58");
    vault.setSecret("segredo_perf", "valor-inicial-123");

    const t0 = performance.now();
    for (let i = 0; i < 50; i += 1) {
      assert.equal(vault.getSecret("segredo_perf"), "valor-inicial-123");
    }
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 100, `50 leituras em cache deveriam levar <100ms (levou ${elapsedMs.toFixed(1)}ms)`);

    // Atualização via setSecret atualiza o cache imediatamente
    vault.setSecret("segredo_perf", "valor-atualizado-456");
    assert.equal(vault.getSecret("segredo_perf"), "valor-atualizado-456");

    // Adulteração direta no SQLite deve causar cache miss e falha de autenticação AES-256-GCM
    const tamperedCipher = Buffer.from("adulterado-no-banco").toString("base64");
    db.connection
      .prepare("UPDATE cofre_segredos SET valor_criptografado = ? WHERE chave_nome = ?;")
      .run(tamperedCipher, "segredo_perf");
    assert.throws(() => {
      vault.getSecret("segredo_perf");
    }, /Unsupported state or unable to authenticate data|unable to authenticate/i);

    // Restaura/grava e valida exclusão limpa
    vault.setSecret("segredo_perf", "valor-restaurado-789");
    assert.equal(vault.getSecret("segredo_perf"), "valor-restaurado-789");
    assert.equal(vault.deleteSecret("segredo_perf"), true);
    assert.equal(vault.getSecret("segredo_perf"), null);
  });
});
