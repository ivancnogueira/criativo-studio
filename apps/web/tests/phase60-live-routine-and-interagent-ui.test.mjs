import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer as createViteServer } from "vite";

const webRoot = resolve(fileURLToPath(import.meta.url), "../..");

describe("Fase 60 — UI Ao Vivo de Rotinas, Troca Inter-Agente & Conclusão Celebrativa do Setup", () => {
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

  it("1. AgentConversationView renderiza badge de rotina ao vivo, botão Parar rotina, card inter-agente, Mesa Redonda e SetupCompletionCard", async () => {
    const { AgentConversationView } = await vite.ssrLoadModule(
      "/src/features/chat/AgentConversationView.tsx",
    );
    const { SetupCompletionCard } = await vite.ssrLoadModule(
      "/src/features/chat/SetupCompletionCard.tsx",
    );
    const { SetupCompletionConfetti } = await vite.ssrLoadModule(
      "/src/features/chat/SetupCompletionConfetti.tsx",
    );
    const { ProviderDetailAccountsSection } = await vite.ssrLoadModule(
      "/src/features/pages/ProviderDetailAccountsSection.tsx",
    );
    const { ChannelMascoteCluster } = await vite.ssrLoadModule(
      "/src/components/MascoteAvatar.tsx",
    );
    const { InstagramMobilePreview } = await vite.ssrLoadModule(
      "/src/features/preview/InstagramMobilePreview.tsx",
    );
    const { ApprovalBridge } = await vite.ssrLoadModule(
      "/src/features/preview/ApprovalBridge.tsx",
    );
    const { InspectorAgentExtraTabs } = await vite.ssrLoadModule(
      "/src/features/inspector/InspectorAgentExtraTabs.tsx",
    );
    const { ChatMessageItem } = await vite.ssrLoadModule(
      "/src/features/chat/ChatMessageItem.tsx",
    );

    const noopAsync = async () => {};
    const html = renderToStaticMarkup(
      React.createElement(AgentConversationView, {
        mode: "agent",
        agente: {
          agente_id: "assistente_setup",
          nome: "Assistente de Configuração",
          papel: "Setup inicial guiado",
          frente: "conteudo",
          pacote: "base",
          modelo_padrao: "opencode/big-pickle",
          config: {},
          atualizado_em: new Date().toISOString(),
        },
        allAgentes: [
          {
            agente_id: "copywriter",
            nome: "Copywriter de Resposta Direta",
            papel: "Copywriting",
            frente: "conteudo",
            pacote: "base",
            modelo_padrao: "opencode/big-pickle",
            config: {},
            atualizado_em: new Date().toISOString(),
          },
        ],
        mensagens: [
          {
            mensagem_id: "msg-ia-1",
            canal_id: "agente:assistente_setup",
            agente_id: "copywriter",
            autor: "agente",
            autor_nome: "Copywriter de Resposta Direta",
            conteudo_markdown:
              "Status: concluido\nEntreguei para @estrategista e @designer_individual (dúvidas: contato@exemplo.invalid).",
            anexos: [],
            steps: [],
            resposta_para_mensagem_id: "req-1",
            metadados: {
              inter_agent: {
                mensagem_id: "req-1",
                de_agente_id: "copywriter",
                de_agente_nome: "Copywriter de Resposta Direta",
                para_agente_id: "estrategista",
                status: "respondida",
                review_round: 1,
                max_review_rounds: 4,
              },
              collab_mode: "mesa_redonda",
              round: 2,
              max_rounds: 3,
            },
            lida: true,
            criado_em: new Date().toISOString(),
          },
        ],
        provedores: [],
        sending: true,
        liveRun: {
          agenteId: "assistente_setup",
          agenteNome: "Assistente de Configuração",
          startedAt: Date.now() - 5000,
          statusText: "Executando rotina: Monitoramento de Marca",
          steps: [
            {
              id: "step-rt-1",
              ferramenta: "inspecionar_url",
              titulo: "Analisando tendências...",
              status: "executando",
            },
          ],
          streamingText: "Parcial ao vivo...",
          isRoutine: true,
          routineId: "rot-1",
          routineExecutionId: "exec-1",
          routineName: "Monitoramento de Marca",
          targetCanalId: "agente:assistente_setup",
        },
        inspectorOpen: false,
        onToggleInspector: () => {},
        onSendMessage: noopAsync,
        onUploadFile: async () => ({
          arquivo_id: "a1",
          nome: "img.png",
          mime_type: "image/png",
          tamanho_bytes: 100,
          url: "/api/arquivos/a1/raw",
          caminho_relativo: "saidas/img.png",
        }),
        onUpdateModelAndEffort: noopAsync,
        onSelectAgent: () => {},
        onStopRoutine: noopAsync,
        interAgentUpdatesByMsg: {
          "req-1": {
            mensagem_id: "req-1",
            de_agente_id: "estrategista",
            para_agente_id: "copywriter",
            status: "respondida",
            review_round: 1,
            max_review_rounds: 4,
          },
        },
        chatFooterExtra: React.createElement(SetupCompletionCard, {
          summary: [
            "Identidade configurada: [NOME_DA_MARCA] ([@SEU_PERFIL])",
            "Credenciais Instagram/Meta protegidas no Cofre AES-256-GCM",
          ],
          onFinishAndHide: noopAsync,
          onContinueConfiguring: () => {},
        }),
      }),
    );

    assert.match(html, /Rotina em execução: Monitoramento de Marca/);
    assert.match(html, /Parar rotina/);
    assert.match(html, /Mesa Redonda · Rodada 2\/3/);
    assert.match(html, /Inter-agente · @copywriter · respondida \(1\/4\)/);
    assert.match(html, /Abrir conversa/);
    assert.match(html, /Configuração inicial concluída com sucesso!/);
    assert.match(html, /Finalizar e ocultar assistente/);
    assert.match(html, /Continuar configurando/);
    assert.match(html, /<span data-mention="true"[^>]*>@estrategista<\/span>/);
    assert.match(html, /<span data-mention="true"[^>]*>@designer_individual<\/span>/);
    assert.doesNotMatch(html, /data-mention="true"[^>]*>@exemplo\.invalid/);

    const accountsHtml = renderToStaticMarkup(
      React.createElement(ProviderDetailAccountsSection, {
        ctrl: {
          authError: null,
          onStartBrowserSignIn: noopAsync,
          onCancelBrowserSignIn: noopAsync,
          onConnectApiKey: noopAsync,
          onRefreshProviders: noopAsync,
          onTogglePool: noopAsync,
          onSetAccountActive: noopAsync,
          onToggleAccountExcluded: noopAsync,
          onRemoveAccount: noopAsync,
          onAddManualAccount: noopAsync,
          onSubmitManualOAuthCallback: noopAsync,
          onShowToast: () => {},
          selectDetailProvider: () => {},
          setModelQuery: () => {},
          setEditingKey: () => {},
          openAccountMenuId: null,
          setOpenAccountMenuId: () => {},
          manualOpen: false,
          setManualOpen: () => {},
          manualEmail: "",
          setManualEmail: () => {},
          manualLabel: "",
          setManualLabel: () => {},
          manualToken: "",
          setManualToken: () => {},
          installingOpenCode: false,
          setInstallingOpenCode: () => {},
          manualCallbackDraft: "",
          setManualCallbackDraft: () => {},
          sendingManualCallback: false,
          setSendingManualCallback: () => {},
          isRemoteServer: false,
          detailProvider: {
            provedor: "gemini",
            rotulo: "Google Gemini",
            conectado: true,
            tipo: "browser",
            modelos: [],
            pool: {
              habilitado: true,
              estrategia: "fill_first",
              contas_excluidas: [],
              conta_em_uso: "acc-2",
            },
          },
          isBrowserProvider: true,
          isAuthorizing: false,
          authLink: null,
          contas: [
            {
              id: "acc-1",
              email: "c1@exemplo.invalid",
              estado: "conectado",
              padrao: true,
              grupos_cota: [
                {
                  nome: "Gemini Models",
                  janela_semanal: { janela: "semanal", restante_percentual: 2, reseta_em_texto: "em 5 d" },
                },
              ],
            },
            {
              id: "acc-2",
              email: "c2@exemplo.invalid",
              estado: "conectado",
              padrao: true,
              grupos_cota: [
                {
                  nome: "Claude",
                  janela_5h: { janela: "5h", restante_percentual: 80, reseta_em_texto: "em 2h" },
                  janela_semanal: { janela: "semanal", restante_percentual: 15, reseta_em_texto: "em 4 d" },
                },
              ],
            },
            { id: "acc-3", email: "c3@exemplo.invalid", estado: "conectado", padrao: false, grupos_cota: [] },
          ],
          agentCount: 16,
          isDefault: true,
          statusBadge: "Conectado",
        },
      }),
    );
    assert.equal((accountsHtml.match(/>Padrão<\/span>/g) ?? []).length, 1);
    assert.equal((accountsHtml.match(/>Disponível<\/span>/g) ?? []).length, 2);
    assert.match(accountsHtml, /2% \(semanal\)/);
    assert.match(accountsHtml, /5h 80% · Sem 15%/);
    assert.match(accountsHtml, /text-studio-danger/);

    const confettiActiveHtml = renderToStaticMarkup(
      React.createElement(SetupCompletionConfetti, { active: true }),
    );
    assert.match(confettiActiveHtml, /data-testid="setup-completion-confetti"/);
    assert.match(confettiActiveHtml, /Configuração concluída com sucesso!/);

    const confettiInactiveHtml = renderToStaticMarkup(
      React.createElement(SetupCompletionConfetti, { active: false }),
    );
    assert.equal(confettiInactiveHtml, "");

    const clusterHtml = renderToStaticMarkup(
      React.createElement(ChannelMascoteCluster, {
        members: [{ agente_id: "copywriter" }, { agente_id: "designer_individual" }],
        workingAgentIds: ["copywriter"],
        size: 38,
      }),
    );
    assert.equal((clusterHtml.match(/ring-studio-accent animate-pulse/g) ?? []).length, 1);

    const previewHtml = renderToStaticMarkup(
      React.createElement(InstagramMobilePreview, {
        tarefa: {
          tarefa_id: "t-prev-1",
          agente_id: "designer_individual",
          canal_origem: "web",
          tipo: "post_individual",
          titulo: "Arte Demonstrativa",
          prioridade: 2,
          status: "aguardando_aprovacao",
          payload: {},
          resultado: {
            arte_url: "saidas/artes/demo-preview.png",
            legenda: "Legenda demonstrativa.",
          },
          erro_detalhes: null,
          tentativas: 1,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
          concluido_em: null,
        },
      }),
    );
    assert.match(previewHtml, /\/api\/arquivos\/raw\?path=saidas%2Fartes%2Fdemo-preview\.png/);
    assert.match(previewHtml, /Legenda demonstrativa\./);

    const bridgeHtml = renderToStaticMarkup(
      React.createElement(ApprovalBridge, {
        tarefa: {
          tarefa_id: "t-prev-1",
          agente_id: "designer_individual",
          canal_origem: "web",
          tipo: "post_individual",
          titulo: "Arte Demonstrativa",
          prioridade: 2,
          status: "aguardando_aprovacao",
          payload: {},
          resultado: { arte_url: "saidas/artes/demo-preview.png" },
          erro_detalhes: null,
          tentativas: 1,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
          concluido_em: null,
        },
        onApprove: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.match(bridgeHtml, /Aprovar e Publicar Agora/);

    const memoriesHtml = renderToStaticMarkup(
      React.createElement(InspectorAgentExtraTabs, {
        ctrl: {
          subView: "memories",
          setSubView: () => {},
          promptDraft: "",
          setPromptDraft: () => {},
          allowedFoldersDraft: [],
          newFolderPath: "",
          setNewFolderPath: () => {},
          newFolderMode: "read_write",
          setNewFolderMode: () => {},
          folderError: null,
          pickingFolder: false,
          folderBrowserOpen: false,
          setFolderBrowserOpen: () => {},
          autoMemoryDraft: true,
          setAutoMemoryDraft: () => {},
          browserProfileDraft: "shared",
          setBrowserProfileDraft: () => {},
          allowNewChatDraft: true,
          setAllowNewChatDraft: () => {},
          allowQuickAckDraft: true,
          setAllowQuickAckDraft: () => {},
          saving: false,
          setSaving: () => {},
          confirmClearHistory: false,
          setConfirmClearHistory: () => {},
          clearingHistory: false,
          setClearingHistory: () => {},
          memoryDraft: "",
          setMemoryDraft: () => {},
          memories: [{ memoria_id: "mem-1", texto: "Regra editorial fictícia", criado_em: new Date().toISOString() }],
          handleSaveConfig: async () => {},
          handleAddMemory: noopAsync,
          handleDeleteMemory: noopAsync,
          deletingMemoryId: null,
          handleAddAllowedFolderPath: noopAsync,
          handlePickNativeFolder: noopAsync,
          handleSelectFolderFromBrowser: noopAsync,
          handleRemoveAllowedFolder: () => {},
          browserProfileOptions: [],
          authorizedFoldersLabel: "Pastas",
        },
        props: {
          open: true,
          agente: {
            agente_id: "estrategista",
            nome: "Estrategista",
            papel: "Planejamento",
            frente: "conteudo",
            pacote: "base",
            modelo_padrao: "opencode/big-pickle",
            config: {},
            atualizado_em: new Date().toISOString(),
          },
          arquivos: [],
          skillsCount: 0,
          previewTarefa: null,
          onClose: () => {},
          onOpenFilesPage: () => {},
          onOpenWhatsAppModal: () => {},
          onSaveAgentSettings: noopAsync,
          onApproveTask: noopAsync,
          onRequestRevision: noopAsync,
        },
      }),
    );
    assert.match(memoriesHtml, /aria-label="Excluir memória"/);

    const tableHtml = renderToStaticMarkup(
      React.createElement(ChatMessageItem, {
        msg: {
          mensagem_id: "msg-tbl-1",
          canal_id: "agente:estrategista",
          agente_id: "estrategista",
          autor: "agente",
          autor_nome: "Estrategista",
          conteudo_markdown: "| Coluna 1 | Coluna 2 |\n| --- | --- |\n| Valor longo sem quebra manual | Outro valor |",
          anexos: [],
          steps: [],
          lida: true,
          criado_em: new Date().toISOString(),
        },
        ctrl: {
          agente: { agente_id: "estrategista", nome: "Estrategista" },
          userBubbleStyle: {},
          solidBubbles: false,
          userIsDarkBg: true,
          copiedMsgId: null,
          handleCopy: () => {},
          expandedSteps: {},
          setExpandedSteps: () => {},
          expandedOutputs: {},
          setExpandedOutputs: () => {},
          pinBusyId: null,
          branchBusyId: null,
          resolvingSkillMsgId: null,
          setResolvingSkillMsgId: () => {},
        },
        props: {
          mode: "agent",
          mensagens: [],
          provedores: [],
          sending: false,
          inspectorOpen: false,
          onToggleInspector: () => {},
          onSendMessage: noopAsync,
          onUploadFile: async () => ({
            arquivo_id: "a1",
            nome: "a.png",
            mime_type: "image/png",
            tamanho_bytes: 1,
            url: "/a.png",
            caminho_relativo: "saidas/a.png",
          }),
          onUpdateModelAndEffort: noopAsync,
        },
      }),
    );
    assert.match(tableHtml, /whitespace-normal break-words/);

    const channelHtml = renderToStaticMarkup(
      React.createElement(AgentConversationView, {
        mode: "channel",
        agente: null,
        canal: {
          canal_id: "canal-equipe-demo",
          nome: "#campanha-teste",
          descricao: "Canal de teste UAT3",
          instrucoes: "Coordenar criação",
          membros_agentes: ["estrategista", "copywriter", "designer_individual"],
          lider_agente_id: "estrategista",
          navegador_modo: "all",
          modo_colaboracao: "mesa_redonda",
          max_rodadas: 2,
          manter_memorias: true,
          nao_lidas: 0,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
        },
        allAgentes: [
          {
            agente_id: "estrategista",
            nome: "Estrategista Editorial",
            papel: "Planejamento",
            frente: "conteudo",
            pacote: "base",
            modelo_padrao: "opencode/big-pickle",
            config: {},
            atualizado_em: new Date().toISOString(),
          },
          {
            agente_id: "copywriter",
            nome: "Copywriter",
            papel: "Copy",
            frente: "conteudo",
            pacote: "base",
            modelo_padrao: "opencode/big-pickle",
            config: {},
            atualizado_em: new Date().toISOString(),
          },
          {
            agente_id: "designer_individual",
            nome: "Designer de Post Individual",
            papel: "Design",
            frente: "conteudo",
            pacote: "base",
            modelo_padrao: "opencode/big-pickle",
            config: {},
            atualizado_em: new Date().toISOString(),
          },
        ],
        mensagens: [],
        provedores: [],
        sending: false,
        workingAgentIds: ["copywriter"],
        inspectorOpen: false,
        onToggleInspector: () => {},
        onSendMessage: noopAsync,
        onUploadFile: async () => ({
          arquivo_id: "a1",
          nome: "a.png",
          mime_type: "image/png",
          tamanho_bytes: 1,
          url: "/a.png",
          caminho_relativo: "saidas/a.png",
        }),
        onUpdateModelAndEffort: noopAsync,
      }),
    );
    assert.match(channelHtml, /#campanha-teste/);
    assert.match(channelHtml, /ring-studio-accent animate-pulse/);

    const brandedPreviewHtml = renderToStaticMarkup(
      React.createElement(InstagramMobilePreview, {
        brandName: "Marca Fictícia Lab",
        brandHandle: "marcademo",
        brandAvatarUrl: "/api/arquivos/raw?path=recursos%2Flogos%2Flogo-demo.png",
        tarefa: {
          tarefa_id: "t-prev-2",
          agente_id: "designer_individual",
          canal_origem: "web",
          tipo: "post_individual",
          titulo: "Arte da Marca",
          prioridade: 2,
          status: "aguardando_aprovacao",
          payload: {},
          resultado: { arte_url: "saidas/artes/demo-preview.png", legenda: "Copy com marca real." },
          erro_detalhes: null,
          tentativas: 1,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
          concluido_em: null,
        },
      }),
    );
    assert.match(brandedPreviewHtml, /@marcademo/);
    assert.match(brandedPreviewHtml, /Marca Fictícia Lab · Prévia|Marca Fictícia Lab • Prévia/);
    assert.match(brandedPreviewHtml, /<img[^>]+src="[^"]*logo-demo\.png"/);
    assert.match(brandedPreviewHtml, /<img[^>]+src="[^"]*demo-preview\.png"/);
    assert.doesNotMatch(brandedPreviewHtml, /\[NOME_DA_MARCA\]/);
    assert.doesNotMatch(bridgeHtml, /✓\s*Aprovar e Publicar Agora/);

    const syntheticBridgeHtml = renderToStaticMarkup(
      React.createElement(ApprovalBridge, {
        tarefa: {
          tarefa_id: "chat-preview:1",
          agente_id: "designer_individual",
          canal_origem: "web",
          tipo: "post_individual",
          titulo: "Prévia sintética",
          prioridade: 3,
          status: "concluido",
          payload: {},
          resultado: null,
          erro_detalhes: null,
          tentativas: 0,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
          concluido_em: new Date().toISOString(),
        },
        onApprove: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.equal(syntheticBridgeHtml, "");

    const { resolveValidatedPreviewCaption } = await vite.ssrLoadModule(
      "/src/features/preview/caption-validation.ts",
    );
    const taskWithoutRealCaption = {
      tarefa_id: "t-prev-nocap",
      agente_id: "designer_individual",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "gere uma arte de conteudo pra mim. veja se ja tem alguma ideia nas pautas se na",
      prioridade: 2,
      status: "aguardando_aprovacao",
      payload: {
        tema: "gere uma arte de conteudo pra mim. veja se ja tem alguma ideia nas pautas se nao tiver pode gerar qualquer conteudo do meu nicho so pra teste",
      },
      resultado: {
        arte_url: "saidas/artes/demo-preview.png",
        copy: "Arte gerada a partir da pauta [pauta.md](file:///C:/demo/pauta.md)\n\n- **Arquivo gerado:** [arte.jpg](file:///C:/demo/arte.jpg)",
      },
      erro_detalhes: null,
      tentativas: 1,
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString(),
      concluido_em: null,
    };
    const resNoCap = resolveValidatedPreviewCaption(taskWithoutRealCaption);
    assert.equal(resNoCap.caption, null);
    assert.equal(resNoCap.isMissingOrTechnical, true);

    const previewNoCapHtml = renderToStaticMarkup(
      React.createElement(InstagramMobilePreview, {
        brandName: "Marca Fictícia Lab",
        brandHandle: "marcademo",
        tarefa: taskWithoutRealCaption,
      }),
    );
    assert.match(previewNoCapHtml, /Sem legenda pronta para publicação/);
    assert.doesNotMatch(previewNoCapHtml, /file:\/\/\//);

    const bridgeNoCapHtml = renderToStaticMarkup(
      React.createElement(ApprovalBridge, {
        tarefa: taskWithoutRealCaption,
        onApprove: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.match(bridgeNoCapHtml, /Gerar Legenda com Copywriter/);
    assert.match(bridgeNoCapHtml, /Escrever legenda manualmente/);

    const copywriterReadyHtml = renderToStaticMarkup(
      React.createElement(ApprovalBridge, {
        tarefa: {
          ...taskWithoutRealCaption,
          resultado: {
            ...taskWithoutRealCaption.resultado,
            legenda: "Automação sem processo só acelera o caos. Estruture o fluxo antes!",
            legenda_origem: "copywriter",
          },
        },
        onApprove: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.match(copywriterReadyHtml, /Legenda do Copywriter pronta/);
    assert.match(copywriterReadyHtml, /Regenerar/);

    const bgGeneratingHtml = renderToStaticMarkup(
      React.createElement(ApprovalBridge, {
        tarefa: {
          ...taskWithoutRealCaption,
          resultado: {
            ...taskWithoutRealCaption.resultado,
            operacao_ativa: {
              tipo: "gerar_legenda",
              status: "executando",
              etapa: "gerando_copy",
              mensagem: "Gerando legenda com o Copywriter em segundo plano...",
              erro: null,
              iniciado_em: new Date().toISOString(),
              atualizado_em: new Date().toISOString(),
              concluido_em: null,
            },
          },
        },
        onApprove: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.match(bgGeneratingHtml, /Gerando legenda com o Copywriter em segundo plano/);
    assert.match(bgGeneratingHtml, /Continua em segundo plano mesmo se você mudar de tela/);

    const bgFailedPublishHtml = renderToStaticMarkup(
      React.createElement(ApprovalBridge, {
        tarefa: {
          ...taskWithoutRealCaption,
          resultado: {
            ...taskWithoutRealCaption.resultado,
            legenda: "Automação com processo previsível funciona melhor.",
            operacao_ativa: {
              tipo: "publicar_instagram",
              status: "falha",
              etapa: "falha",
              mensagem: "Falha ao publicar no Instagram.",
              erro: "Token Meta expirado — reconecte no Cofre.",
              iniciado_em: new Date().toISOString(),
              atualizado_em: new Date().toISOString(),
              concluido_em: new Date().toISOString(),
            },
          },
        },
        onApprove: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.match(bgFailedPublishHtml, /Token Meta expirado — reconecte no Cofre/);

    const { ChatMessageActionsBar } = await vite.ssrLoadModule(
      "/src/features/chat/ChatMessageActionsBar.tsx",
    );
    const userMsgHtml = renderToStaticMarkup(
      React.createElement(ChatMessageItem, {
        msg: {
          mensagem_id: "msg-user-9",
          canal_id: "agente:designer_individual",
          autor: "usuario",
          autor_nome: "Você",
          conteudo_markdown: "Gere um post sobre automação de atendimento.",
          anexos: [],
          steps: [],
          tarefa_id: null,
          lida: true,
          criado_em: new Date().toISOString(),
        },
        ctrl: {
          pageContext: null,
          setPageContext: () => {},
          agentAvatar: null,
          operatorPalette: { bubbleBg: "#1F2937", bubbleBorder: "#374151", textColor: "#F9FAFB" },
          expandedSteps: {},
          setExpandedSteps: () => {},
          copiedId: "msg-user-9",
          handleCopy: noopAsync,
          handleReplyToMessage: () => {},
          handleEditAsDraft: () => {},
          setDraft: () => {},
          openMessageMenuId: null,
          setOpenMessageMenuId: () => {},
        },
        props: {
          mode: "agent",
          agente: {
            agente_id: "designer_individual",
            nome: "Designer de Post",
            papel: "Criativos",
            modelo_padrao: "gemini-4-neon",
            status: "ocioso",
          },
          mensagens: [],
          pins: [{ mensagem_id: "msg-user-9" }],
          onSendMessage: noopAsync,
          onBranchFromMessage: noopAsync,
          onTogglePinMessage: noopAsync,
        },
      }),
    );
    assert.match(userMsgHtml, /Fixada/);
    assert.match(userMsgHtml, /Copiado!/);
    assert.match(userMsgHtml, /Responder mensagem/);
    assert.match(userMsgHtml, /Ramificar conversa/);

    const actionsBarHtml = renderToStaticMarkup(
      React.createElement(ChatMessageActionsBar, {
        msg: {
          mensagem_id: "msg-user-menu",
          canal_id: "agente:designer_individual",
          autor: "usuario",
          autor_nome: "Você",
          conteudo_markdown: "Texto de teste para citar",
          anexos: [],
          steps: [],
          tarefa_id: null,
          lida: true,
          criado_em: new Date().toISOString(),
        },
        isUser: true,
        isPinned: false,
        copiedId: null,
        openMessageMenuId: "msg-user-menu",
        setOpenMessageMenuId: () => {},
        onBranchFromMessage: noopAsync,
        onTogglePinMessage: noopAsync,
        onCopy: noopAsync,
        onReplyToMessage: () => {},
        onEditAsDraft: () => {},
      }),
    );
    assert.match(actionsBarHtml, /Copiar como citação/);
    assert.match(actionsBarHtml, /Editar e reenviar/);
    assert.match(actionsBarHtml, /Fixar mensagem/);

    const { SettingsUpdatesTab } = await vite.ssrLoadModule(
      "/src/features/settings/SettingsUpdatesTab.tsx",
    );
    const settingsUpdHtml = renderToStaticMarkup(
      React.createElement(SettingsUpdatesTab, {
        updateStatus: {
          current_version: "1.2.5",
          latest_version: "1.2.6",
          update_available: true,
          state: "downloading",
          progress_percent: 62,
          downloaded_bytes: 62 * 1024 * 1024,
          total_bytes: 100 * 1024 * 1024,
          bytes_per_second: 12.5 * 1024 * 1024,
          auto_download_enabled: true,
          requires_active_license: true,
          can_apply_in_app: true,
          is_desktop_packaged: true,
          server_id: "primary",
          server_kind: "primary",
          last_checked_at: new Date().toISOString(),
        },
        whatsNew: null,
        activeServerName: "Servidor Principal",
      }),
    );
    assert.match(settingsUpdHtml, /Baixar atualizações automaticamente/);
    assert.match(settingsUpdHtml, /62,0 MB \/ 100,0 MB/);
    assert.match(settingsUpdHtml, /12,5 MB\/s/);

    // Rodada 10: Cartão de Resposta estilo WhatsApp no ChatComposerBar e citação no ChatMessageItem
    const { ChatComposerBar } = await vite.ssrLoadModule("/src/features/chat/ChatComposerBar.tsx");
    const composerReplyHtml = renderToStaticMarkup(
      React.createElement(ChatComposerBar, {
        ctrl: {
          draft: "",
          setDraft: () => {},
          pendingAttachments: [],
          setPendingAttachments: () => {},
          pageContext: null,
          setPageContext: () => {},
          uploading: false,
          plusMenuOpen: false,
          setPlusMenuOpen: () => {},
          setSidePanelOpen: () => {},
          editError: null,
          setEditError: () => {},
          savingEdit: false,
          listeningVoice: false,
          setCursorPos: () => {},
          autocompleteIndex: 0,
          setAutocompleteIndex: () => {},
          setDismissedTriggerKey: () => {},
          recordingSeconds: 0,
          recordingLevel: 0,
          transcribingVoice: false,
          voiceError: null,
          speechDetected: false,
          transcriptionProgress: null,
          maxDurationSec: 60,
          setVoiceError: () => {},
          pendingFailedAudio: null,
          setPendingFailedAudio: () => {},
          textareaRef: { current: null },
          fileInputRef: { current: null },
          isWorking: false,
          currentThreadId: "main:copywriter",
          titleName: "Copywriter",
          handlePickFiles: noopAsync,
          handlePaste: () => {},
          handleSend: noopAsync,
          replyingTo: {
            mensagemId: "msg-origem-1",
            autor: "agente",
            autorNome: "Copywriter de Resposta Direta",
            conteudoCompleto: "Sou o Copywriter. Qual peça precisamos escrever hoje para sua campanha?",
            previewTexto: "Sou o Copywriter. Qual peça precisamos escrever hoje para sua campanha?",
            hasMedia: false,
            mediaLabel: null,
          },
          setReplyingTo: () => {},
          triggerKey: null,
          activeTrigger: null,
          autocompleteItems: [],
          applyComposerItem: () => {},
          formatRecordingTimer: () => "00:00",
          stopRecordingAndTranscribe: () => {},
          cancelVoiceRecording: () => {},
          handleAttachFailedAudio: noopAsync,
          handleVoiceDictation: () => {},
        },
        props: {
          mode: "agent",
          agente: {
            agente_id: "copywriter",
            nome: "Copywriter de Resposta Direta",
            papel: "Copy",
            modelo_padrao: "gemini-4-neon",
            status: "ocioso",
          },
          mensagens: [],
          provedores: [],
          sending: false,
          inspectorOpen: true,
          onToggleInspector: () => {},
          onSendMessage: noopAsync,
          onUploadFile: async () => ({
            arquivo_id: "x",
            nome: "x",
            caminho_relativo: "x",
            url: "x",
            mime_type: "text/plain",
            tamanho_bytes: 1,
          }),
          onUpdateModelAndEffort: noopAsync,
        },
      }),
    );
    assert.match(composerReplyHtml, /data-testid="composer-reply-preview"/);
    assert.match(composerReplyHtml, /Copywriter de Resposta Direta/);
    assert.match(composerReplyHtml, /Qual peça precisamos escrever hoje para sua campanha\?/);
    assert.match(composerReplyHtml, /aria-label="Cancelar resposta"/);
    assert.doesNotMatch(composerReplyHtml, /<textarea[^>]*>&gt; /);

    const quotedMsgHtml = renderToStaticMarkup(
      React.createElement(ChatMessageItem, {
        msg: {
          mensagem_id: "msg-user-reply-10",
          canal_id: "agente:copywriter",
          autor: "usuario",
          autor_nome: "Você",
          conteudo_markdown:
            "> **Respondendo a Copywriter de Resposta Direta**\n> Linha 1 completa da pergunta original\n> Linha 2 completa da pergunta original\n\nQuero um post individual agora!",
          anexos: [],
          steps: [],
          tarefa_id: null,
          lida: true,
          criado_em: new Date().toISOString(),
        },
        ctrl: {
          pageContext: null,
          setPageContext: () => {},
          agentAvatar: null,
          operatorPalette: { bubbleBg: "#1F2937", bubbleBorder: "#374151", textColor: "#F9FAFB" },
          expandedSteps: {},
          setExpandedSteps: () => {},
          copiedId: null,
          handleCopy: noopAsync,
          handleReplyToMessage: () => {},
          handleEditAsDraft: () => {},
          setDraft: () => {},
          openMessageMenuId: null,
          setOpenMessageMenuId: () => {},
        },
        props: {
          mode: "agent",
          agente: {
            agente_id: "copywriter",
            nome: "Copywriter de Resposta Direta",
            papel: "Copy",
            modelo_padrao: "gemini-4-neon",
            status: "ocioso",
          },
          mensagens: [],
          pins: [],
          onSendMessage: noopAsync,
        },
      }),
    );
    assert.match(quotedMsgHtml, /data-testid="quoted-reply-card"/);
    assert.match(quotedMsgHtml, /Linha 2 completa da pergunta original/);
    assert.match(quotedMsgHtml, /Quero um post individual agora!/);

    // Rodada 10: Preview blindado contra .md (evita imagem quebrada Lâmina 1)
    const { isVisualMediaRef, taskHasPublishableMedia } = await vite.ssrLoadModule(
      "/src/features/preview/caption-validation.ts",
    );
    assert.equal(isVisualMediaRef("/api/arquivos/raw?path=saidas%2Fcopy%2Flegenda.md"), false);
    assert.equal(isVisualMediaRef("saidas/copy/roteiro.md"), false);
    assert.equal(isVisualMediaRef("/api/arquivos/raw?path=saidas%2Fartes%2Fpost.png"), true);
    assert.equal(isVisualMediaRef("saidas/videos/reel.mp4"), true);

    const taskOnlyMd = {
      tarefa_id: "t-copy-md-only",
      agente_id: "copywriter",
      canal_origem: "web",
      tipo: "post_individual",
      titulo: "[Solicitação de agência]",
      prioridade: 2,
      status: "aguardando_aprovacao",
      payload: {},
      resultado: {
        previews: ["saidas/copy/legenda-pauta.md"],
        arte_url: "/api/arquivos/raw?path=saidas%2Fcopy%2Flegenda-pauta.md",
        anexos: [
          {
            arquivo_id: "arq-md",
            nome: "legenda-pauta.md",
            caminho_relativo: "saidas/copy/legenda-pauta.md",
            url: "/api/arquivos/raw?path=saidas%2Fcopy%2Flegenda-pauta.md",
            mime_type: "text/markdown",
            tamanho_bytes: 500,
          },
        ],
      },
      erro_detalhes: null,
      tentativas: 1,
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString(),
      concluido_em: null,
    };
    assert.equal(taskHasPublishableMedia(taskOnlyMd), false);

    const previewOnlyMdHtml = renderToStaticMarkup(
      React.createElement(InstagramMobilePreview, {
        brandName: "Marca Fictícia Lab",
        brandHandle: "marcademo",
        tarefa: taskOnlyMd,
      }),
    );
    assert.doesNotMatch(previewOnlyMdHtml, /<img[^>]*alt="Lâmina 1"/);
    assert.match(previewOnlyMdHtml, /Prévia estruturada/);

    const { TasksSidePanel } = await vite.ssrLoadModule("/src/features/tasks/TasksSidePanel.tsx");
    const panelOnlyTextHtml = renderToStaticMarkup(
      React.createElement(TasksSidePanel, {
        open: true,
        thread: {
          thread_id: "th-copy-10",
          agente_id: "copywriter",
          tarefa_id: taskOnlyMd.tarefa_id,
          origem: "agente",
          titulo: "Solicitação de Copy",
          titulo_origem: "auto",
          estado: "ociosa",
          desfecho: "sucesso",
          erro: null,
          progresso_atual: null,
          turno_ativo_id: null,
          sessao_provedor_id: null,
          branch: null,
          rotina_id: "rot-1",
          ultima_mensagem_lida_id: null,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
          arquivada_em: null,
          ultima_sequencia_evento: 1,
          mensagens_enfileiradas: [],
          fila: [],
        },
        tarefa: taskOnlyMd,
        agente: {
          agente_id: "copywriter",
          nome: "Copywriter de Resposta Direta",
          papel: "Copy",
          modelo_padrao: "gemini-4-neon",
          status: "ocioso",
        },
        pagina: {
          thread_id: "th-copy-10",
          mensagens: [],
          has_older: false,
          has_newer: false,
          older_cursor: null,
        },
        onClose: () => {},
        onOpenInChat: () => {},
        onToggleArchive: noopAsync,
        onSendMessage: noopAsync,
        onApproveTask: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.doesNotMatch(panelOnlyTextHtml, /Vitrine Mobile Instagram|aspect-\[4\/5\]/);

    const panelWithImgHtml = renderToStaticMarkup(
      React.createElement(TasksSidePanel, {
        open: true,
        thread: {
          thread_id: "th-art-10",
          agente_id: "designer_individual",
          tarefa_id: "t-prev-visual-10",
          origem: "agente",
          titulo: "Arte da Rotina",
          titulo_origem: "auto",
          estado: "ociosa",
          desfecho: "sucesso",
          erro: null,
          progresso_atual: null,
          turno_ativo_id: null,
          sessao_provedor_id: null,
          branch: null,
          rotina_id: "rot-2",
          ultima_mensagem_lida_id: null,
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
          arquivada_em: null,
          ultima_sequencia_evento: 1,
          mensagens_enfileiradas: [],
          fila: [],
        },
        tarefa: {
          ...taskOnlyMd,
          tarefa_id: "t-prev-visual-10",
          agente_id: "designer_individual",
          resultado: {
            previews: ["saidas/artes/demo-rotina.png"],
            arte_url: "saidas/artes/demo-rotina.png",
            legenda: "Legenda validada da rotina visual!",
          },
        },
        agente: {
          agente_id: "designer_individual",
          nome: "Designer de Post Individual",
          papel: "Design",
          modelo_padrao: "gemini-4-neon",
          status: "ocioso",
        },
        pagina: {
          thread_id: "th-art-10",
          mensagens: [],
          has_older: false,
          has_newer: false,
          older_cursor: null,
        },
        brandProfile: { brandName: "Marca Fictícia Lab", brandHandle: "@marcademo" },
        onClose: () => {},
        onOpenInChat: () => {},
        onToggleArchive: noopAsync,
        onSendMessage: noopAsync,
        onApproveTask: noopAsync,
        onRequestRevision: noopAsync,
      }),
    );
    assert.match(panelWithImgHtml, /demo-rotina\.png/);
    assert.match(panelWithImgHtml, /Legenda validada da rotina visual!/);
  });
});
