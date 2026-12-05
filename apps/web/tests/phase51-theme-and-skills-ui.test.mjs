import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer as createViteServer } from "vite";

/** Fase 51 (LOJA51-03..LOJA51-05): toggle de tema, Habilidades unificadas, logos locais e fluxos da Loja. */

const webRoot = resolve(fileURLToPath(import.meta.url), "../..");

const AGENTE = {
  agente_id: "estrategista",
  nome: "Estrategista Editorial",
  papel: "Planejamento de pautas",
  frente: "conteudo",
  modelo_padrao: "gemini-2.5-pro",
  status: "ocioso",
  skills_paths: [],
  memoria_resumo: null,
  ordem_exibicao: 1,
  config: {},
  atualizado_em: "2026-11-17T10:00:00.000Z",
};

const SKILLS = [
  {
    skillId: "nativa:planejar-conteudo",
    slug: "planejar-conteudo",
    name: "Planejar Conteúdo",
    description: "Estrutura calendários e pautas mensais.",
    category: "Conteúdo & Copy",
    source: "nativa",
    verified: true,
    featured: true,
    installed: true,
    agentIds: ["estrategista"],
    enabledByAgent: { estrategista: true },
    markdownPreview: "# Planejamento Editorial",
  },
  {
    skillId: "loja:checklist-reels",
    slug: "checklist-reels",
    name: "Checklist de Reels",
    description: "Audita retenção nos primeiros 3 segundos.",
    category: "Design & Vídeo",
    source: "loja",
    verified: false,
    featured: false,
    installed: false,
    agentIds: [],
    enabledByAgent: {},
    markdownPreview: "# Checklist",
  },
];

const UPGRADES = [
  {
    id: "bonus",
    nome: "Pacote Bônus",
    descricao: "Entregáveis e consistência de personagem.",
    instalado: false,
    agentes: ["estrategista"],
    comando_cli: "npm run instalar-upgrade -- --pacote bonus",
  },
];

const DISK_SKILLS = [
  {
    id: "gsd-help",
    nome: "GSD Help",
    descricao: "Mostra comandos GSD disponíveis.",
    categoria: "sistema",
    caminho: "~/.gemini/config/skills/gsd-help/SKILL.md",
    agentes_vinculados: [],
    conteudo_preview: "# GSD Help",
  },
];

const APP_PUBLICO = {
  slug: "context7",
  name: "Context7",
  tagline: "Documentação atualizada para o agente.",
  description: "Servidor MCP público oficial.",
  category: "Desenvolvimento",
  creatorName: "Context7",
  verified: true,
  featured: false,
  iconKey: "context7",
  logoPath: "/logos/context7.png",
  isNative: false,
  prompts: [],
  authFlows: [],
  serverTemplate: { name: "Context7 MCP", transport: "http", url: "https://mcp.context7.com/mcp" },
};

const APP_OAUTH = {
  ...APP_PUBLICO,
  slug: "canva",
  name: "Canva",
  iconKey: "canva",
  logoPath: "/logos/canva.png",
  authFlows: [{ id: "oauth", kind: "oauth", label: "OAuth 2.1 oficial" }],
  serverTemplate: { name: "Canva MCP", transport: "http", url: "https://mcp.canva.com/mcp" },
};

const APP_MACOS = {
  ...APP_PUBLICO,
  slug: "paper",
  name: "Paper",
  iconKey: "paper",
  logoPath: "/logos/paper.png",
  platforms: ["darwin"],
  serverTemplate: { name: "Paper", transport: "stdio", command: "npx", args: ["-y", "paper-mcp"] },
};

describe("Fase 51 — Tema, Habilidades unificadas, logos e fluxos da Loja (SSR)", () => {
  let vite;

  before(async () => {
    vite = await createViteServer({
      root: webRoot,
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true, hmr: false },
    });
  });

  after(async () => {
    await vite.close();
  });

  const load = (path) => vite.ssrLoadModule(path);

  it("1. AnimatedThemeToggler e DynamicIsland expõem o botão de tema com rótulo acessível por modo", async () => {
    const { AnimatedThemeToggler } = await load("/src/components/ui/AnimatedThemeToggler.tsx");
    const { DynamicIsland } = await load("/src/components/DynamicIsland.tsx");

    const dark = renderToStaticMarkup(
      React.createElement(AnimatedThemeToggler, { theme: "carbon_dark", onToggle: () => {} })
    );
    const light = renderToStaticMarkup(
      React.createElement(AnimatedThemeToggler, { theme: "light", onToggle: () => {} })
    );
    assert.match(dark, /Mudar para modo claro/);
    assert.match(light, /Mudar para modo escuro/);

    const island = renderToStaticMarkup(
      React.createElement(DynamicIsland, {
        wsConnected: true,
        runningCount: 0,
        pendingCount: 0,
        awaitingApprovalCount: 0,
        whatsappStatus: "desconectado",
        onOpenWhatsAppModal: () => {},
        onOpenVaultModal: () => {},
        notifications: [],
        studioTheme: "light",
        onToggleTheme: () => {},
      })
    );
    assert.match(island, /Mudar para modo escuro/);
  });

  it("2. Habilidades unificadas: grade full-width em 3 colunas, filtros, chips, upgrades e inspeção SKILL.md", async () => {
    const { MarketplacePage } = await load("/src/features/marketplace/MarketplacePage.tsx");
    const html = renderToStaticMarkup(
      React.createElement(MarketplacePage, {
        agentes: [AGENTE],
        initialCatalog: { apps: [APP_PUBLICO], agents: [], skills: SKILLS },
        initialTab: "skills",
        upgrades: UPGRADES,
        habilidades: DISK_SKILLS,
        onInstallUpgrade: async () => {},
      })
    );
    assert.match(html, /Habilidades/);
    assert.match(html, /Todas/);
    assert.match(html, /Verificadas/);
    assert.match(html, /Públicas/);
    assert.match(html, /Criar habilidade/);
    assert.match(html, /Suas habilidades/);
    assert.match(html, /xl:grid-cols-3/);
    assert.match(html, /2xl:grid-cols-4/);
    assert.match(html, /Filtrar habilidades por categoria/);
    assert.match(html, /Pacotes &amp; Upgrades Modulares/);
    assert.match(html, /Pacote Bônus/);
    assert.match(html, /Ativar pacote/);
    assert.match(html, /SKILL\.md/);
    assert.match(html, /Planejar Conteúdo/);
    assert.match(html, /Criativos vinculados \(1\)/);
    // Sidebar e chip "Todas" devem exibir exatamente a mesma contagem unificada (2 catálogo + 1 extra no disco = 3)
    assert.match(html, />Habilidades<\/span><\/span><span[^>]*>3<\/span>/);
    assert.match(html, />Todas<\/span><span[^>]*>3<\/span>/);
    // Marcador visual nítido na opção selecionada da sidebar (Loja)
    assert.match(html, /bg-studio-info\/12/);
    assert.doesNotMatch(html, /<select/i);

    const { SkillInspectModal } = await load("/src/features/marketplace/SkillInspectModal.tsx");
    const modal = renderToStaticMarkup(
      React.createElement(SkillInspectModal, {
        target: {
          skillId: "disco:gsd-help",
          name: "GSD Help",
          category: "Engenharia & GSD",
          sourceLabel: "Disco",
          pathOnDisk: "~/.gemini/config/skills/gsd-help/SKILL.md",
          markdown: "# GSD Help completo",
        },
        onClose: () => {},
      })
    );
    assert.match(modal, /role="dialog"/);
    assert.match(modal, /aria-modal="true"/);
    assert.match(modal, /gsd-help\/SKILL\.md/);
    assert.match(modal, /# GSD Help completo/);
  });

  it("3. A aba duplicada Habilidades de Integrações foi removida sem quebrar ConnectorsPage", () => {
    const dir = join(webRoot, "src", "features", "pages");
    assert.equal(existsSync(join(dir, "connectors", "ConnectorsSkillsTab.tsx")), false);
    const page = readFileSync(join(dir, "ConnectorsPage.tsx"), "utf8");
    assert.equal(page.includes("ConnectorsSkillsTab"), false);
    const types = readFileSync(join(dir, "connectors", "connectors-types.tsx"), "utf8");
    assert.equal(/key:\s*"habilidades"/.test(types), false);
  });

  it("4. AppBrandIcon usa o logo local quando há logoPath e cai em fallback sem imagem remota", async () => {
    const { AppBrandIcon } = await load("/src/components/ui/CarbonControls.tsx");
    const comLogo = renderToStaticMarkup(
      React.createElement(AppBrandIcon, { slug: "canva", name: "Canva", logoPath: "/logos/canva.png", size: 32 })
    );
    assert.match(comLogo, /<img[^>]+src="\/logos\/canva\.png"/);

    const semLogo = renderToStaticMarkup(
      React.createElement(AppBrandIcon, { slug: "servico-inexistente-51", name: "Zeta Corp", size: 32 })
    );
    assert.doesNotMatch(semLogo, /https?:\/\//);
    assert.doesNotMatch(semLogo, /openbot/i);
    assert.match(semLogo, /ZC|Z/);
  });

  it("5. Detalhe do app: conexão pública em um clique, Client ID opcional no OAuth e aviso de macOS", async () => {
    const { MarketplacePage } = await load("/src/features/marketplace/MarketplacePage.tsx");
    const render = (app) =>
      renderToStaticMarkup(
        React.createElement(MarketplacePage, {
          agentes: [AGENTE],
          initialCatalog: { apps: [APP_PUBLICO, APP_OAUTH, APP_MACOS], agents: [], skills: [] },
          initialTab: "apps",
          initialAppSlug: app,
        })
      );

    const publico = render("context7");
    assert.match(publico, /Conectar aplicativo/);
    assert.match(publico, /Rótulo da conta/);
    assert.match(publico, /src="\/logos\/context7\.png"/);

    const oauth = render("canva");
    assert.match(oauth, /Conectar aplicativo/);
    assert.match(oauth, /Client ID personalizado \(opcional\)/);

    if (process.platform !== "darwin") {
      const macos = render("paper");
      assert.match(macos, /Disponível apenas no macOS/);
    }
  });

  it("6. tokens-studio.css define paleta completa para carbon_dark, contraste e light", () => {
    const css = readFileSync(join(webRoot, "src", "styles", "tokens-studio.css"), "utf8");
    assert.match(css, /html\[data-studio-theme="midnight_contrast"\]/);
    assert.match(css, /html\[data-studio-theme="light"\]/);
    assert.match(css, /color-scheme:\s*light/);
    const light = css.slice(css.indexOf('html[data-studio-theme="light"]'));
    for (const token of ["--studio-bg-frame", "--studio-bg-surface", "--studio-text-primary", "--studio-border-strong"]) {
      assert.ok(light.includes(`${token}:`), `light sem ${token}`);
    }
    const tailwind = readFileSync(join(webRoot, "tailwind.config.js"), "utf8");
    assert.match(tailwind, /"studio-primary"/);
  });

  it("7. StudioTooltipLayer em App.tsx, marcador na Rail e largura full em páginas secundárias", async () => {
    const appSrc = readFileSync(join(webRoot, "src", "App.tsx"), "utf8");
    assert.match(appSrc, /StudioTooltipLayer/);
    const { WorkspaceRail } = await load("/src/components/WorkspaceRail.tsx");
    const rail = renderToStaticMarkup(
      React.createElement(WorkspaceRail, {
        activeSection: "loja",
        onSelectSection: () => {},
        whatsappStatus: "desconectado",
        onOpenWhatsAppModal: () => {},
        onOpenSettings: () => {},
        onOpenHelp: () => {},
      })
    );
    assert.match(rail, /bg-studio-info\/14/);

    for (const rel of [
      "features/pages/FilesVaultPage.tsx",
      "features/pages/TasksQueuePage.tsx",
      "features/pages/UsageMetricsPage.tsx",
      "features/pages/ConnectorsPage.tsx",
      "features/social-studio/PublishedGalleryMetricsPage.tsx",
    ]) {
      const pageSrc = readFileSync(join(webRoot, "src", rel), "utf8");
      assert.equal(/max-w-(?:\[\d+px\]|[4-7]xl)\b[^\n"']*mx-auto|mx-auto[^\n"']*max-w-(?:\[\d+px\]|[4-7]xl)\b/.test(pageSrc), false, `${rel} deve ser largura full`);
    }
  });

  it("8. Contagem consistente de avatares nas habilidades e unificação de Criativos no Criador de Criativos", async () => {
    const { MarketplacePage } = await load("/src/features/marketplace/MarketplacePage.tsx");
    const { NewAgentModeContainer } = await load("/src/features/agents/NewAgentModeContainer.tsx");

    const hiddenAssistant = {
      ...AGENTE,
      agente_id: "assistente_servidor_vps",
      nome: "Assistente Servidor VPS",
    };
    const skillWithHiddenAgent = {
      ...SKILLS[0],
      slug: "configurar-instagram",
      name: "Configurar Instagram & Cofre",
      agentIds: ["estrategista", "assistente_servidor_vps"],
      enabledByAgent: { estrategista: true, assistente_servidor_vps: true },
    };

    const skillsHtml = renderToStaticMarkup(
      React.createElement(MarketplacePage, {
        agentes: [AGENTE, hiddenAssistant],
        initialCatalog: {
          apps: [APP_PUBLICO],
          agents: [],
          skills: [skillWithHiddenAgent],
        },
        initialTab: "skills",
        upgrades: [],
        habilidades: [],
      })
    );
    // Mesmo com assistente interno oculto vinculado no backend, card e popover exibem 1/1
    assert.match(skillsHtml, /Criativos vinculados \(1\)/);
    assert.match(skillsHtml, />1<!-- -->\/<!-- -->1<|>1\/1</);
    assert.doesNotMatch(skillsHtml, />2<!-- -->\/<!-- -->1<|>2\/1</);
    // Aba redundante Criativos não aparece mais na navegação da Loja
    assert.doesNotMatch(skillsHtml, />\s*Criativos\s*<\/span>/);

    const creatorHtml = renderToStaticMarkup(
      React.createElement(NewAgentModeContainer, {
        provedores: [],
        onCreateAgent: async () => {},
        initialMode: "manual",
        agentes: [AGENTE],
        initialCatalogAgents: [
          {
            slug: "revisor-codigo",
            name: "Revisor de Código",
            role: "Engenharia & Qualidade",
            description: "Encontra bugs antes do merge.",
            category: "Engenharia",
            verified: true,
            skills: ["gsd-help"],
            mcpSlugs: [],
          },
        ],
      })
    );
    assert.match(creatorHtml, /Modelos Prontos &amp; Especialistas/);
    assert.match(creatorHtml, /Importar repositório/);
    assert.match(creatorHtml, /Revisor de Código/);
    assert.match(creatorHtml, /Instalar Criativo/);
    assert.match(creatorHtml, /Personalizar/);
    assert.doesNotMatch(creatorHtml, /<select/i);
  });

  it("9. Integridade pós-auditoria: bridge Desktop setWindowTheme, contraste WhatsNew, Exportar JSON, fallback nome e /compact em canal", async () => {
    const desktopBridge = readFileSync(join(webRoot, "src", "types", "desktop-bridge.ts"), "utf8");
    assert.match(desktopBridge, /setWindowTheme\?:/);
    const preloadSrc = readFileSync(join(webRoot, "..", "desktop", "src", "preload.cts"), "utf8");
    assert.match(preloadSrc, /criativo:set-window-theme/);
    const settingsSrc = readFileSync(join(webRoot, "src", "features", "settings", "SettingsModal.tsx"), "utf8");
    assert.match(settingsSrc, /setWindowTheme/);

    const whatsNewSrc = readFileSync(join(webRoot, "src", "features", "updates", "VersionWhatsNewBanner.tsx"), "utf8");
    assert.equal(/text-(?:sky|emerald)-300|bg-(?:sky|emerald)-400/.test(whatsNewSrc), false);
    assert.match(whatsNewSrc, /CriativoSymbolLogo/);

    const templatesSrc = readFileSync(join(webRoot, "src", "features", "agents", "NewAgentTemplatesSection.tsx"), "utf8");
    assert.match(templatesSrc, /createObjectURL/);
    assert.match(templatesSrc, /\.catch\(/);

    const switchSrc = readFileSync(join(webRoot, "src", "components", "studio", "StudioSecondaryPagesSwitch.tsx"), "utf8");
    assert.equal(/<ConnectorsPage[^>]*habilidades=/.test(switchSrc), false);
    const cockpitTestSrc = readFileSync(join(webRoot, "tests", "cockpit-components.test.mjs"), "utf8");
    assert.equal(/ConnectorsPage,\s*\{[\s\S]*?habilidades:/m.test(cockpitTestSrc), false);

    const chatCtrlSrc = readFileSync(join(webRoot, "src", "features", "chat", "useChatConversationController.ts"), "utf8");
    assert.match(chatCtrlSrc, /mode === "agent" \|\| mode === "channel"/);
    assert.match(chatCtrlSrc, /allowCompact:/);
    const channelActionsSrc = readFileSync(join(webRoot, "src", "hooks", "useThreadQueueAndChannelActions.ts"), "utf8");
    assert.match(channelActionsSrc, /handleCompactContext/);
    assert.match(channelActionsSrc, /startNewChannelConversation/);

    // Autocomplete / exibe /compact e /novo quando capabilities do canal permitem
    const { buildComposerAutocompleteItems } = await load("/src/features/chat/ComposerAutocomplete.tsx");
    const channelSlashItems = buildComposerAutocompleteItems({
      trigger: { kind: "slash", query: "", startIndex: 0, endIndex: 1 },
      agentes: [AGENTE],
      arquivos: [],
      capabilities: {
        allowNewChat: true,
        allowCompact: true,
        hasSideQuestion: false,
        hasSharedTables: true,
      },
    });
    const slashNames = channelSlashItems
      .filter((it) => it.kind === "slash")
      .map((it) => it.command.command);
    assert.equal(slashNames.includes("/compact"), true);
    assert.equal(slashNames.includes("/novo"), true);
    assert.equal(slashNames.includes("/lateral"), false);

    // Fallback de resolução por nome em skills apenas de disco
    const { MarketplacePage } = await load("/src/features/marketplace/MarketplacePage.tsx");
    const diskSkillByNameHtml = renderToStaticMarkup(
      React.createElement(MarketplacePage, {
        agentes: [AGENTE],
        initialCatalog: { apps: [APP_PUBLICO], agents: [], skills: [] },
        initialTab: "skills",
        upgrades: [],
        habilidades: [
          {
            id: "disco-nome",
            nome: "Skill Disco",
            descricao: "Vinculada por nome legado",
            categoria: "conteudo",
            caminho: "~/.gemini/config/skills/disco-nome/SKILL.md",
            agentes_vinculados: [AGENTE.nome],
            conteudo_preview: "# Skill Disco",
          },
        ],
      })
    );
    assert.match(diskSkillByNameHtml, /Criativos vinculados \(1\)/);
  });
});
