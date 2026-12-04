import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer as createViteServer } from "vite";

const webRoot = resolve(fileURLToPath(import.meta.url), "../..");

describe("Fase 59 — UI Dinâmica de Licenças, Downgrade Não-Destrutivo & Portões Dual-Theme", () => {
  let vite;

  before(async () => {
    vite = await createViteServer({
      root: webRoot,
      server: { middlewareMode: true },
      appType: "custom",
    });
  });

  after(async () => {
    await vite.close();
  });

  it("1. SettingsLicenseTab renderiza plano customizado, composição base+extras, pausados e last_migration", async () => {
    const { SettingsLicenseTab } = await vite.ssrLoadModule(
      "/src/features/settings/SettingsLicenseTab.tsx",
    );

    const html = renderToStaticMarkup(
      React.createElement(SettingsLicenseTab, {
        status: {
          valid: true,
          status_code: "active",
          plan_tier: "agencia_5",
          plan_label: "Agência 5",
          customer_email: "cliente@exemplo.invalid",
          masked_key: "CRIA-AG05-••••-9999",
          max_servers: 7,
          base_max_servers: 5,
          extra_servers: 2,
          servers_used: 4,
          paused_servers_count: 1,
          quota_exceeded: false,
          excess_servers_count: 0,
          max_machines: 3,
          machines_used: 1,
          upgrades: ["bonus"],
          offline_days_remaining: 7,
          last_migration: {
            old_key: "CRIA-IND-1111-2222-3333",
            new_key: "CRIA-AG05-4444-5555-9999",
            old_plan: "individual",
            new_plan: "agencia_5",
            new_plan_label: "Agência 5",
            migrated_at: new Date().toISOString(),
          },
          devices: [],
          hub_url: "http://127.0.0.1:3007",
        },
        onRefreshLicense: async () => {},
      }),
    );

    assert.match(html, /Agência 5/);
    assert.match(html, /\+2 extras/);
    assert.match(html, /CRIA-AG05-••••-9999/);
    assert.match(html, /4 \/ 7/);
    assert.match(html, /5 do plano base \+ 2 extras = 7 servidores unificados/);
    assert.match(html, /\(1 pausado\(s\)\)/);
    assert.match(html, /Licença migrada automaticamente/);
    assert.match(html, /CRIA-IND-••••-3333/);
    assert.match(html, /CRIA-AG05-••••-9999/);
    assert.equal(html.includes("CRIA-IND-1111-2222-3333"), false);
    assert.equal(html.includes("CRIA-AG05-4444-5555-9999"), false);
    assert.match(html, /Sincronizar licença \/ Verificar upgrades/);
  });

  it("2. ServerQuotaExceededBanner aparece apenas quando quota_exceeded=true com garantia não-destrutiva", async () => {
    const { ServerQuotaExceededBanner } = await vite.ssrLoadModule(
      "/src/features/servers/ServerQuotaExceededBanner.tsx",
    );

    const hiddenHtml = renderToStaticMarkup(
      React.createElement(ServerQuotaExceededBanner, {
        quota: {
          allowed: true,
          servers_used: 2,
          max_servers: 5,
          quota_exceeded: false,
          excess_servers_count: 0,
          local_used: 2,
          max_local_servers: 5,
          remote_used: 0,
          max_remote_servers: 5,
        },
      }),
    );
    assert.equal(hiddenHtml, "");

    const visibleHtml = renderToStaticMarkup(
      React.createElement(ServerQuotaExceededBanner, {
        quota: {
          allowed: false,
          plan_label: "Licença Individual",
          servers_used: 3,
          max_servers: 2,
          quota_exceeded: true,
          excess_servers_count: 1,
          local_used: 2,
          max_local_servers: 2,
          remote_used: 1,
          max_remote_servers: 2,
        },
        onSyncLicense: async () => {},
        onManageServers: () => {},
      }),
    );

    assert.match(visibleHtml, /Cota de servidores excedida em 1 servidor/);
    assert.match(visibleHtml, /3 ativos de 2 permitidos em Licença Individual/);
    assert.match(visibleHtml, /Nenhum dado, criativo ou arquivo foi apagado/);
    assert.match(visibleHtml, /Sincronizar licença/);
    assert.match(visibleHtml, /Gerenciar servidores/);
  });

  it("3. ServerSwitcherPopover exibe cota unificada, badge Pausado e botões Pausar/Retomar", async () => {
    const { ServerSwitcherPopover } = await vite.ssrLoadModule(
      "/src/features/servers/ServerSwitcherPopover.tsx",
    );

    const html = renderToStaticMarkup(
      React.createElement(ServerSwitcherPopover, {
        open: true,
        activeServerId: "primary",
        quota: {
          allowed: false,
          servers_used: 3,
          max_servers: 2,
          paused_servers_count: 1,
          quota_exceeded: true,
          excess_servers_count: 1,
          local_used: 2,
          max_local_servers: 2,
          remote_used: 1,
          max_remote_servers: 2,
        },
        servers: [
          {
            server_id: "primary",
            nome: "Principal",
            slug: "primary",
            kind: "primary",
            status: "online",
            cor_hex: "#E88B2D",
            base_url: "http://127.0.0.1:3000",
            is_active: true,
            created_at: new Date().toISOString(),
          },
          {
            server_id: "srv_local_1",
            nome: "Marca Ativa",
            slug: "marca-ativa",
            kind: "local_child",
            status: "online",
            cor_hex: "#31CF76",
            base_url: "http://127.0.0.1:4001",
            is_active: false,
            is_paused: false,
            created_at: new Date().toISOString(),
          },
          {
            server_id: "srv_vps_paused",
            nome: "Marca Pausada",
            slug: "marca-pausada",
            kind: "remote_vps",
            status: "paused",
            cor_hex: "#4E8DFF",
            base_url: "http://198.51.100.20:3000",
            is_active: false,
            is_paused: true,
            created_at: new Date().toISOString(),
          },
        ],
        onClose: () => {},
        onSelectServer: () => {},
        onPauseServer: async () => {},
        onResumeServer: async () => {},
        onOpenNewLocalModal: () => {},
        onOpenNewRemoteModal: () => {},
        onOpenJoinModal: () => {},
        onOpenServerSettings: () => {},
      }),
    );

    assert.match(html, /3 de 2/);
    assert.match(html, /Excesso \(1\)/);
    assert.match(html, /Pausar/);
    assert.match(html, /Pausado/);
    assert.match(html, /Retomar/);
    assert.match(html, /Cota cheia/);
  });

  it("4. Helpers de cota unificada e auditoria zero <select> / zero hex proibido nos arquivos novos", async () => {
    const { isLocalQuotaBlocked, isRemoteQuotaBlocked } = await vite.ssrLoadModule(
      "/src/features/servers/server-modals-helpers.ts",
    );

    const quotaAtLimit = {
      allowed: false,
      servers_used: 2,
      max_servers: 2,
      local_used: 1,
      max_local_servers: 2,
      remote_used: 1,
      max_remote_servers: 2,
    };
    const localBlock = isLocalQuotaBlocked(quotaAtLimit);
    const remoteBlock = isRemoteQuotaBlocked(quotaAtLimit);
    assert.equal(localBlock.blocked, true);
    assert.equal(remoteBlock.blocked, true);
    assert.match(localBlock.message || "", /2 de 2/);

    const files = [
      resolve(webRoot, "src/features/servers/ServerQuotaExceededBanner.tsx"),
      resolve(webRoot, "src/features/servers/ServerSwitcherPopover.tsx"),
      resolve(webRoot, "src/features/settings/SettingsLicenseTab.tsx"),
      resolve(webRoot, "src/hooks/useLicenseAutoSync.ts"),
    ];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      assert.equal(/<select[\s>]/i.test(content), false, `Arquivo ${file} não deve conter <select> nativo`);
    }
    const bannerContent = readFileSync(files[0], "utf8");
    assert.equal(/#[0-9a-fA-F]{3,8}/.test(bannerContent), false, "ServerQuotaExceededBanner não deve conter hex hardcoded");
  });
});
