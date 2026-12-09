import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const WEB_ROOT = resolve(import.meta.dirname, "..");

const vite = await createServer({
  root: WEB_ROOT,
  server: { middlewareMode: true },
  appType: "custom",
});

after(async () => {
  await vite.close();
});

const AGENTES_MOCK = [
  {
    agente_id: "estrategista",
    nome: "Estrategista Editorial",
    papel_sistema: "Direção criativa",
    modelo_padrao: "gemini-2.5-pro",
    status: "ativo",
    avatar: "",
    criado_em: "2026-12-01T10:00:00.000Z",
    atualizado_em: "2026-12-01T10:00:00.000Z",
  },
];

describe("Cofre (Vault) — Redesign, categorias, edição e exclusão", () => {
  it("1. classifyVaultSecret separa APIs/IA, Meta/Redes, Apps/MCP, Sistema e escopo por agente", async () => {
    const { classifyVaultSecret } = await vite.ssrLoadModule(
      "/src/features/pages/connectors/vault-helpers.ts",
    );
    const agentNames = new Map([["estrategista", "Estrategista Editorial"]]);

    const gemini = classifyVaultSecret("GEMINI_API_KEY", agentNames);
    assert.equal(gemini.category, "api_ia");
    assert.equal(gemini.scopeLabel, "Todos os Criativos");
    assert.equal(gemini.isProtectedSystem, false);

    const scoped = classifyVaultSecret("agente:estrategista:ELEVENLABS_API_KEY", agentNames);
    assert.equal(scoped.category, "api_ia");
    assert.equal(scoped.agentId, "estrategista");
    assert.equal(scoped.scopeLabel, "Criativo: Estrategista Editorial");

    const meta = classifyVaultSecret("META_ACCESS_TOKEN", agentNames);
    assert.equal(meta.category, "redes_meta");

    const mcp = classifyVaultSecret("mcp/github-demo/header/Authorization", agentNames);
    assert.equal(mcp.category, "apps_mcp");
    assert.equal(mcp.isProtectedSystem, true);
    assert.equal(mcp.readOnlySystem, false);
    assert.equal(mcp.lockKeyName, true);

    const license = classifyVaultSecret("license_certificate_json", agentNames);
    assert.equal(license.category, "sistema");
    assert.equal(license.isProtectedSystem, true);
    assert.equal(license.readOnlySystem, true);

    const proxy = classifyVaultSecret("browser_proxy:prx-1", agentNames);
    assert.equal(proxy.category, "sistema");
    assert.equal(proxy.readOnlySystem, true);

    const serverToken = classifyVaultSecret("server_token_srv_local_1", agentNames);
    assert.equal(serverToken.category, "sistema");
    assert.equal(serverToken.readOnlySystem, true);

    const serverVaultKey = classifyVaultSecret("server_vault_key_srv_local_1", agentNames);
    assert.equal(serverVaultKey.category, "sistema");
    assert.equal(serverVaultKey.readOnlySystem, true);
  });

  it("2. Renderiza ConnectorsVaultTab com cabeçalho, abas, busca, status de leitura e botões Editar/Excluir sem <select> nem window.confirm", async () => {
    const vaultTabSrc = readFileSync(
      resolve(WEB_ROOT, "src/features/pages/connectors/ConnectorsVaultTab.tsx"),
      "utf8",
    );
    const modalsSrc = readFileSync(
      resolve(WEB_ROOT, "src/features/pages/connectors/ConnectorsVaultModals.tsx"),
      "utf8",
    );
    assert.doesNotMatch(vaultTabSrc + modalsSrc, /window\.confirm/);
    assert.doesNotMatch(vaultTabSrc + modalsSrc, /<select[\s>]/i);

    const { ConnectorsVaultTab } = await vite.ssrLoadModule(
      "/src/features/pages/connectors/ConnectorsVaultTab.tsx",
    );

    const html = renderToStaticMarkup(
      React.createElement(ConnectorsVaultTab, {
        ctrl: {
          hubTab: "cofre",
          showToast: () => {},
        },
        props: {
          provedores: [],
          whatsappStatus: "desconectado",
          onConnectProvider: async () => {},
          onDisconnectProvider: async () => {},
          onSaveVaultSecret: async () => {},
          onUpdateVaultSecret: async () => {},
          onDeleteVaultSecret: async () => {},
          onOpenWhatsAppModal: () => {},
          onReopenOnboarding: () => {},
          agentes: AGENTES_MOCK,
          vaultKeys: [
            {
              chave_nome: "GEMINI_API_KEY",
              atualizado_em: "2026-12-01T12:00:00.000Z",
              configurada: true,
              legivel: true,
            },
            {
              chave_nome: "META_ACCESS_TOKEN",
              atualizado_em: "2026-12-02T12:00:00.000Z",
              configurada: true,
              legivel: false,
            },
            {
              chave_nome: "mcp/github/header/Authorization",
              atualizado_em: "2026-12-03T12:00:00.000Z",
              configurada: true,
              legivel: true,
            },
            {
              chave_nome: "license_certificate_json",
              atualizado_em: "2026-12-04T12:00:00.000Z",
              configurada: true,
              legivel: true,
            },
          ],
        },
      }),
    );

    assert.match(html, /Chaves e segredos salvos/);
    assert.match(html, /Nova chave/);
    assert.match(html, /AES-256-GCM Local/);
    assert.match(html, /1 requer\(em\) regravação/);
    assert.match(html, /GEMINI_API_KEY/);
    assert.match(html, /META_ACCESS_TOKEN/);
    assert.match(html, /Requer regravação/);
    assert.match(html, /Editar chave GEMINI_API_KEY/);
    assert.match(html, /Excluir chave GEMINI_API_KEY/);
    assert.match(html, /vault-readonly-badge-license_certificate_json/);
    assert.doesNotMatch(html, /Editar chave license_certificate_json/);
    assert.doesNotMatch(html, /Excluir chave license_certificate_json/);
    assert.match(html, /Somente leitura/);
    assert.match(html, /Buscar no Cofre\.\.\./);
    assert.equal(/<select[\s>]/i.test(html), false);
  });

  it("3. Renderiza modais de criação, edição (com chave ilegível e nome travado em MCP) e confirmação sem vazar segredos", async () => {
    const {
      VaultSecretEditorModal,
      VaultDeleteConfirmModal,
    } = await vite.ssrLoadModule("/src/features/pages/connectors/ConnectorsVaultModals.tsx");

    const createHtml = renderToStaticMarkup(
      React.createElement(VaultSecretEditorModal, {
        mode: "create",
        initialEntry: null,
        agentes: AGENTES_MOCK,
        onClose: () => {},
        onSubmitCreate: async () => {},
        onSubmitEdit: async () => {},
      }),
    );
    assert.match(createHtml, /Adicionar nova chave ao Cofre/);
    assert.match(createHtml, /Todos os Criativos \(Global\)/);
    assert.match(createHtml, /Criativo específico/);

    const editHtml = renderToStaticMarkup(
      React.createElement(VaultSecretEditorModal, {
        mode: "edit",
        initialEntry: {
          chave_nome: "META_ACCESS_TOKEN",
          atualizado_em: "2026-12-04T12:00:00.000Z",
          configurada: true,
          legivel: false,
        },
        agentes: AGENTES_MOCK,
        onClose: () => {},
        onSubmitCreate: async () => {},
        onSubmitEdit: async () => {},
      }),
    );
    assert.match(editHtml, /Editar chave do Cofre/);
    assert.match(editHtml, /META_ACCESS_TOKEN/);
    assert.match(editHtml, /outra chave mestra/);

    const editMcpHtml = renderToStaticMarkup(
      React.createElement(VaultSecretEditorModal, {
        mode: "edit",
        initialEntry: {
          chave_nome: "mcp/github/header/Authorization",
          atualizado_em: "2026-12-04T12:00:00.000Z",
          configurada: true,
          legivel: true,
        },
        agentes: AGENTES_MOCK,
        onClose: () => {},
        onSubmitCreate: async () => {},
        onSubmitEdit: async () => {},
      }),
    );
    assert.match(editMcpHtml, /Identificador fixo/);
    assert.match(editMcpHtml, /Identificador vinculado ao ID desta integração/);

    const deleteHtml = renderToStaticMarkup(
      React.createElement(VaultDeleteConfirmModal, {
        target: {
          chave_nome: "mcp/github/header/Authorization",
          atualizado_em: "2026-12-04T12:00:00.000Z",
          configurada: true,
          legivel: true,
        },
        onClose: () => {},
        onConfirmDelete: async () => {},
      }),
    );
    assert.match(deleteHtml, /Excluir chave do Cofre\?/);
    assert.match(deleteHtml, /mcp\/github\/header\/Authorization/);
    assert.match(deleteHtml, /licença ou conector integrado/);
  });
});
