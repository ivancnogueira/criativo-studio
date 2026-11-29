import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer as createViteServer } from "vite";

const webRoot = resolve(fileURLToPath(import.meta.url), "../..");

describe("Fase 49 — UI SSR: NewAgentModeContainer (Criar com IA | Formulário Manual) e Sidebar sem arquiteto_criativos", () => {
  let vite;

  before(async () => {
    vite = await createViteServer({
      root: webRoot,
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
    });
  });

  after(async () => {
    await vite.close();
  });

  function makeSampleAgents() {
    const now = new Date().toISOString();
    return [
      {
        agente_id: "estrategista",
        nome: "Estrategista Editorial",
        papel: "Planejamento editorial",
        frente: "conteudo",
        modelo_padrao: "gemini-2.5-pro",
        status: "ocioso",
        nao_lidas: 1,
        skills_paths: [],
        memoria_resumo: null,
        ordem_exibicao: 1,
        config: { upgrade_desbloqueado: true, frente: "conteudo" },
        atualizado_em: now,
      },
      {
        agente_id: "arquiteto_criativos",
        nome: "Criador de Criativos",
        papel: "Arquiteto especialista em criar novos Criativos e equipes",
        frente: "conteudo",
        modelo_padrao: "gemini-2.5-pro",
        status: "ocioso",
        nao_lidas: 4,
        skills_paths: [],
        memoria_resumo: null,
        ordem_exibicao: 0,
        config: {
          upgrade_desbloqueado: true,
          marked_unread: true,
          avatar_shape: "octo",
          avatar_color: "#38bdf8",
        },
        atualizado_em: now,
      },
    ];
  }

  it("1. Renderiza NewAgentModeContainer em Criar com IA (padrão + 3 cartões rápidos), fallback e Formulário Manual", async () => {
    const { NewAgentModeContainer } = await vite.ssrLoadModule(
      "/src/features/agents/NewAgentModeContainer.tsx",
    );

    const agents = makeSampleAgents();
    const creatorAgent = agents[1];
    const baseConversationProps = {
      allAgentes: agents,
      arquivos: [],
      mensagens: [],
      sending: false,
      liveRun: null,
      inspectorOpen: false,
      onToggleInspector: () => {},
      onSendMessage: async () => {},
      onUploadFile: async () => ({
        anexo_id: "anx-1",
        nome: "referencia.png",
        mime_type: "image/png",
        tamanho_bytes: 128,
        url: "/referencia.png",
      }),
      onUpdateModelAndEffort: async () => {},
    };

    const aiHtml = renderToStaticMarkup(
      React.createElement(NewAgentModeContainer, {
        provedores: [],
        onCreateAgent: async () => {},
        creatorAgent,
        conversationProps: baseConversationProps,
      }),
    );
    assert.match(aiHtml, /role="tab"[^>]*aria-selected="true"[^>]*>[\s\S]*Criar com IA/);
    assert.match(aiHtml, /Formulário Manual/);
    assert.match(aiHtml, /Criador de Criativos/);
    assert.match(aiHtml, /Organizador de pasta Downloads/);
    assert.match(aiHtml, /Montar equipe \+ pasta \+ canal/);
    assert.match(aiHtml, /Especialista em legendas com IA/);
    assert.match(aiHtml, /\[NOME_DA_MARCA\]/);
    assert.match(aiHtml, /\[@SEU_PERFIL\]/);
    assert.doesNotMatch(aiHtml, /<select[\s>]/i);

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(NewAgentModeContainer, {
        provedores: [],
        onCreateAgent: async () => {},
        creatorAgent: null,
        conversationProps: null,
        onRetryLoadAgents: () => {},
      }),
    );
    assert.match(fallbackHtml, /Criador de Criativos ainda não carregado/);
    assert.match(fallbackHtml, /Ir para Formulário Manual/);
    assert.match(fallbackHtml, /Recarregar agentes/);
    assert.doesNotMatch(fallbackHtml, /<select[\s>]/i);

    const manualHtml = renderToStaticMarkup(
      React.createElement(NewAgentModeContainer, {
        provedores: [],
        onCreateAgent: async () => {},
        initialMode: "manual",
      }),
    );
    assert.match(manualHtml, /role="tab"[^>]*aria-selected="true"[^>]*>[\s\S]*Formulário Manual/);
    assert.match(manualHtml, /Nome/);
    assert.match(manualHtml, /Em que este Criativo deve ajudar\?/);
    assert.match(manualHtml, /Criar Criativo/);
    assert.doesNotMatch(manualHtml, /<select[\s>]/i);
  });

  it("2. Sidebar oculta arquiteto_criativos de pastas permanentes, fixados, ocultos e contagem Roster (N Criativos)", async () => {
    const { Sidebar } = await vite.ssrLoadModule("/src/components/Sidebar.tsx");
    const agents = makeSampleAgents();

    const sidebarHtml = renderToStaticMarkup(
      React.createElement(Sidebar, {
        agentes: agents,
        selectedAgentId: "estrategista",
        onSelectAgent: () => {},
        sidebarLayout: {
          pins: ["estrategista", "arquiteto_criativos"],
          hiddenAgentIds: ["arquiteto_criativos"],
          sections: [],
          agentAssignments: {},
          order: [],
          agentOrder: [],
        },
      }),
    );

    assert.match(sidebarHtml, /aria-label="Roster \(1 Criativos\)"/);
    assert.match(sidebarHtml, /Estrategista Editorial/);
    assert.doesNotMatch(sidebarHtml, /Criador de Criativos/);
    assert.doesNotMatch(sidebarHtml, /arquiteto_criativos/);
    assert.doesNotMatch(sidebarHtml, /Ocultos \(/);
    assert.doesNotMatch(sidebarHtml, /<select[\s>]/i);
  });

  it("3. Auditoria clean-room: zero <select> nativos e zero imports proibidos nos arquivos da Fase 49", () => {
    const phase49Files = [
      "src/features/agents/NewAgentModeContainer.tsx",
      "src/components/studio/StudioAgentCenterPane.tsx",
      "src/components/Sidebar.tsx",
      "src/components/sidebar/useSidebarController.ts",
      "src/components/sidebar/sidebar-types-helpers.ts",
      "src/features/chat/AgentConversationView.tsx",
      "src/features/chat/ChatHeaderBar.tsx",
      "src/features/chat/chat-types.ts",
      "src/hooks/useChatSendActions.ts",
      "src/hooks/useThreadQueueAndChannelActions.ts",
    ];

    for (const relPath of phase49Files) {
      const content = readFileSync(resolve(webRoot, relPath), "utf8");
      assert.doesNotMatch(content, /<select[\s>]/i, `<select> nativo proibido encontrado em ${relPath}`);
      assert.doesNotMatch(
        content,
        /from\s+['"](?:electron|node:[^'"]+)['"]/,
        `Import electron/node: proibido encontrado em ${relPath}`,
      );
    }
  });
});
