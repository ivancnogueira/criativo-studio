import type {
  AgenteEspera,
  AgenteRegistro,
  AgenteThreadBranch,
  AgenteThreadRegistro,
  AgenteThreadsSnapshot,
  AnexoChat,
  ArquivoStudio,
  AvatarShape,
  BackupModelChoice,
  BibliotecasPastasSnapshot,
  BrowserProfileInfo,
  BrowserProfileProxyPayload,
  BrowserProxyConfig,
  BrowserSecretRequest,
  BrowserStatusReport,
  BrowserTabSummary,
  BrowserTakeoverSession,
  CanalEquipe,
  CaptureScreenConsentRequest,
  ConectorIntegracaoInfo,
  DeletedNativeAgentInfo,
  FilaChatEntrega,
  FilaChatSnapshot,
  HabilidadeInstaladaInfo,
  LicenseActivationStatus,
  MensagemChat,
  MensagemFixada,
  NivelEsforco,
  OnboardingEstado,
  PacoteUpgradeInfo,
  PaginaConversaThread,
  PassoChat,
  ProvedorStatusInfo,
  ProviderName,
  RelatorioAnalyticsHost,
  ServerClaimTicket,
  ServerQuotaSummary,
  ShowcaseSiteSummary,
  SidebarLayoutMutation,
  SidebarLayoutSnapshot,
  StatusMensageria,
  StorageUsageSnapshot,
  StudioServerRecord,
  StudioUserSettings,
  TarefaRegistro,
  UiBlockSubmitPayload,
  UpdateStatusSnapshot,
  UsageLimitAskPayload,
  UserBrowsingStep,
  UsoProvedoresSnapshot,
  WhatsAppContaResumo,
  WhatsNewReleaseInfo,
  WorkflowAresta,
  WorkflowNo,
  WorkflowVisual,
} from "@criativo/contracts";
import { isHiddenSystemAssistant } from "../sidebar/sidebar-types-helpers";
import { NewAgentModeContainer } from "../../features/agents/NewAgentModeContainer";
import {
  AgentConversationView,
  type AgentConversationViewProps,
  type ChatLiveRunState,
  type McpSignInCardState,
} from "../../features/chat/AgentConversationView";
import { resolveAgentAvatarConfig } from "../../components/MascoteAvatar";
import { SetupCompletionCard } from "../../features/chat/SetupCompletionCard";
import { SetupCompletionConfetti } from "../../features/chat/SetupCompletionConfetti";
import { RoutineFlowsCanvas } from "../../features/routines/RoutineFlowsCanvas";
import {
  LiveVoiceBar,
  QuickAgentDrawer,
} from "../../features/settings/LiveVoiceAndQuickDrawer";
import {
  daemonApi,
  getActiveServerId,
  setActiveServerId,
  setOnLicenseRequiredHandler,
  WebSocketClient,
} from "../../services/websocket-client";
import { DEFAULT_INSPECTOR_WIDTH, DEFAULT_SIDEBAR_WIDTH, getAgentAvatar, getThreadLaneKey, INSPECTOR_WIDTH_KEY, mergeUniqueMessages, SIDEBAR_WIDTH_KEY, writeStoredWidth } from "../../utils/studio-storage";
import type { StudioUiCtx } from "./studio-ui-ctx";

export function StudioAgentCenterPane({ ctx }: { ctx: StudioUiCtx }) {
  const { state, boot, nav, derived, chatSend, threadActions } = ctx;
  const {
    setActiveSection,
    centerMode,
    inspectorOpen,
    setInspectorOpen,
    agentes,
    setAgentes,
    setCanais,
    arquivos,
    provedores,
    pendingMcpSignIn,
    setPendingMcpSignIn,
    setLojaInitialAppSlug,
    prefilledChatPrompt,
    setPrefilledChatPrompt,
    chatByKey,
    setChatByKey,
    liveRunByChat,
    setLiveRunByChat,
    interAgentUpdatesByMsg,
    sendingChatByKey,
    sidebarViewMode,
    setSidebarViewMode,
    flowRefreshNonce,
    setRoutineInspectorSignal,
    activeSideThreadId,
    setActiveSideThreadId,
    threadsByAgent,
    threadPaginationById,
    setThreadPaginationById,
    waitsByAgent,
    queueByLane,
    editingQueueByLane,
    pinsByAgent,
    highlightedMessageId,
    setSharedTablesOpen,
    setPreviewFile,
    setLightboxImage,
    userSettings,
    setActiveBrowserTabId,
    setBrowserPanelMode,
    takeoverByAgent,
    setTakeoverByAgent,
    secretRequestByAgent,
    setSecretRequestByAgent,
    captureByAgent,
    setCaptureByAgent,
    usageLimitAskByAgent,
    setUsageLimitAskByAgent,
    liveVoiceActive,
    setLiveVoiceActive,
    setupReadyToFinish,
    setSetupReadyToFinish,
    setupCompletionSummary,
    showSetupConfetti,
    setShowSetupConfetti,
  } = state;
  const { refreshAgentThreadsState, hydrateAll } = boot;

  const { handleSelectAgent, handleSelectThreadInAgent, handleDismissThreadTab, handleCreateNewTopic } = nav;
  const {
    activeAgent,
    activeChannel,
    activeThread,
    activeMessages,
    activeLiveRun,
    activePaginationState,
    activeQueueSnapshot,
    activeEditingEntry,
    workingAgentIds,
  } = derived;
  const {
    handleUploadFile,
    handleSubmitUiBlock,
    handleSaveSkillSuggestion,
    handleDismissSkillSuggestion,
    handleSendChatMessage,
  } = chatSend;
  const {
    handleLoadOlderMessages,
    handleJumpToLatest,
    handleJumpToMessage,
    handleNavigateBranchOrigin,
    handleBranchFromMessage,
    handleTogglePinMessage,
    handleAskSideQuestion,
    handleStartNewChat,
    handleCompactContext,
    handleCloseWait,
    handleBeginEditQueueItem,
    handleSaveEditQueueItem,
    handleDiscardEditQueueItem,
    handleCancelOrDeleteQueueItem,
    handleReorderQueue,
    handleSteerQueueItem,
    handleMoveQueueItemToTask,
    handleInterruptTurn,
    handleCreateCustomAgent,
  } = threadActions;

  const activeChatSendKey =
    centerMode.type === "thread"
      ? `thread:${centerMode.threadId}`
      : centerMode.type === "channel" && activeChannel
        ? activeChannel.canal_id
        : activeAgent
          ? `agente:${activeAgent.agente_id}`
          : "";
  const isActiveChatSending = Boolean(activeChatSendKey && sendingChatByKey[activeChatSendKey]);

  const buildConversationViewProps = (
    targetAgent: AgenteRegistro | null,
    overrideAgentId?: string
  ): Omit<
    AgentConversationViewProps,
    "mode" | "agente" | "provedores" | "onOpenConnectors" | "emptyStateFooter" | "hideInspectorToggle"
  > => {
    const isOverride = Boolean(overrideAgentId);
    const targetId = targetAgent?.agente_id ?? null;
    const isChannel = !isOverride && centerMode.type === "channel";
    const isThread = !isOverride && centerMode.type === "thread";
    const chatKey = isOverride ? (targetId ? `agente:${targetId}` : "") : activeChatSendKey;
    const messages = isOverride ? (chatKey ? chatByKey[chatKey] ?? [] : []) : activeMessages;
    const liveRun = isOverride
      ? (chatKey ? liveRunByChat[chatKey] ?? null : null)
      : activeLiveRun;
    const sending = Boolean(chatKey && sendingChatByKey[chatKey]);
    const threadKey = isOverride ? (targetId ? `main:${targetId}` : "") : derived.activeThreadKey;
    const pagState = isOverride
      ? threadKey
        ? threadPaginationById[threadKey]
        : undefined
      : activePaginationState;
    const laneThreadId = isThread ? centerMode.threadId : null;
    const laneKeyStr = targetId ? getThreadLaneKey(targetId, laneThreadId) : "";
    const queueSnap = laneKeyStr ? queueByLane[laneKeyStr] ?? null : null;
    const editingEntry = laneKeyStr ? editingQueueByLane[laneKeyStr] ?? null : null;

    const sendToTarget = async (
      conteudo: string,
      anexos: AnexoChat[],
      pageContext?: string | null
    ) => {
      if (!isOverride) setPrefilledChatPrompt(null);
      await handleSendChatMessage(
        conteudo,
        anexos,
        pageContext,
        isOverride ? targetAgent : undefined
      );
    };

    return {
      canal: isOverride ? null : activeChannel,
      allAgentes: agentes,
      arquivos,
      mensagens: messages,
      sending,
      liveRun,
      workingAgentIds,
      inspectorOpen: isOverride ? false : inspectorOpen,
      onToggleInspector: isOverride ? () => {} : () => setInspectorOpen((o) => !o),
      onOpenChannelSettings: () => {
        setInspectorOpen(true);
        setRoutineInspectorSignal({ subView: "channel_config", nonce: Date.now() });
      },
      onSendMessage: sendToTarget,
      onUploadFile: (file) => handleUploadFile(file, undefined, isOverride ? targetId : undefined),
      onSubmitUiBlock: handleSubmitUiBlock,
      onSaveSkillSuggestion: handleSaveSkillSuggestion,
      onDismissSkillSuggestion: handleDismissSkillSuggestion,
      onOpenSharedTables: () => setSharedTablesOpen(true),
      onOpenFilePreview: (anexo) => setPreviewFile(anexo),
      onOpenImageLightbox: (url, alt) => setLightboxImage({ url, alt }),
      pendingMcpSignIn,
      prefilledDraft: isOverride ? null : prefilledChatPrompt,
      onAuthenticateMcp: async (mcpId) => {
        setPendingMcpSignIn((prev) =>
          prev ? { ...prev, status: "signing_in", errorMessage: null } : prev
        );
        try {
          const res = await daemonApi.startMcpOAuth(mcpId);
          if (typeof window !== "undefined") {
            window.open(res.authorizeUrl, "_blank", "noopener,noreferrer");
          }
        } catch (err) {
          setPendingMcpSignIn((prev) =>
            prev
              ? {
                  ...prev,
                  status: "error",
                  errorMessage: err instanceof Error ? err.message : "Falha ao iniciar OAuth.",
                }
              : prev
          );
        }
      },
      onOpenStoreApp: (slug) => {
        setLojaInitialAppSlug(slug);
        setActiveSection("loja");
      },
      onRetryMcpContinue: async () => {
        setPendingMcpSignIn(null);
        await sendToTarget("Pode continuar utilizando as ferramentas conectadas.", []);
      },
      onUpdateModelAndEffort: async (modelo: string, effort: NivelEsforco) => {
        if (!targetId) return;
        setAgentes((prev) =>
          prev.map((a) =>
            a.agente_id === targetId
              ? { ...a, modelo_padrao: modelo, config: { ...(a.config ?? {}), effort } }
              : a
          )
        );
        const updated = await daemonApi.updateAgentSettings(targetId, {
          modelo_padrao: modelo,
          effort,
        });
        setAgentes((prev) => prev.map((a) => (a.agente_id === updated.agente_id ? updated : a)));
      },
      threads: targetId ? threadsByAgent[targetId]?.threads ?? [] : [],
      activeThread: isOverride ? null : activeThread,
      onSelectThread: (threadId) => {
        if (!targetId || isOverride) return;
        handleSelectThreadInAgent(targetId, threadId);
      },
      onCreateQuickThread: isOverride ? undefined : () => void handleCreateNewTopic(),
      hideInlineThreadTabs: true,
      onDismissThreadTab: (threadId) => {
        if (!targetId || isOverride) return;
        void handleDismissThreadTab(targetId, threadId);
      },
      pagination: pagState
        ? {
            has_older: pagState.has_older,
            older_count: pagState.older_count,
            has_newer: pagState.has_newer,
            loading_older: pagState.loading_older,
          }
        : undefined,
      highlightedMessageId,
      onLoadOlderMessages: () => handleLoadOlderMessages(overrideAgentId),
      onJumpToLatest: () => handleJumpToLatest(overrideAgentId),
      onJumpToMessage: (thId, msgId) => handleJumpToMessage(thId, msgId, overrideAgentId),
      onNavigateBranchOrigin: isOverride ? undefined : handleNavigateBranchOrigin,
      esperas: targetId ? waitsByAgent[targetId] ?? [] : [],
      filaSnapshot: queueSnap,
      editingQueueItem: editingEntry?.entrega ?? null,
      onCloseWait: (esperaId) => handleCloseWait(esperaId, overrideAgentId),
      onBeginEditQueueItem: (entrega) => handleBeginEditQueueItem(entrega, overrideAgentId),
      onSaveEditQueueItem: (id, txt, anx) => handleSaveEditQueueItem(id, txt, anx, overrideAgentId),
      onDiscardEditQueueItem: (id) => handleDiscardEditQueueItem(id, overrideAgentId),
      onCancelOrDeleteQueueItem: (id, del) =>
        handleCancelOrDeleteQueueItem(id, del, overrideAgentId),
      onReorderQueue: (ids) => handleReorderQueue(ids, overrideAgentId),
      onSteerQueueItem: (id) => handleSteerQueueItem(id, overrideAgentId),
      onMoveQueueItemToTask: (id) => handleMoveQueueItemToTask(id, overrideAgentId),
      onInterruptTurn: () => handleInterruptTurn(overrideAgentId),
      pins: targetId ? pinsByAgent[targetId] ?? [] : [],
      onBranchFromMessage: isOverride ? undefined : handleBranchFromMessage,
      onTogglePinMessage: (msg, pinned) => handleTogglePinMessage(msg, pinned, overrideAgentId),
      onAskSideQuestion: (p, h) => handleAskSideQuestion(p, h, overrideAgentId),
      onStartNewChat: () => handleStartNewChat(overrideAgentId),
      onCompactContext: () => handleCompactContext(overrideAgentId),
      takeoverSession: targetId ? takeoverByAgent[targetId] ?? null : null,
      secretRequest: targetId ? secretRequestByAgent[targetId] ?? null : null,
      captureRequest:
        targetId && captureByAgent[targetId]
          ? {
              captureId: captureByAgent[targetId].captureId,
              purpose: captureByAgent[targetId].purpose,
              targetHint: captureByAgent[targetId].targetHint ?? undefined,
            }
          : null,
      usageLimitAsk: targetId ? usageLimitAskByAgent[targetId] ?? null : null,
      sendShortcut: userSettings.geral.atalho_envio,
      compactActions: userSettings.geral.acoes_compactas,
      showAgentSteps: userSettings.geral.exibir_passos_agente,
      userBubbleColor: userSettings.aparencia.cor_balao_usuario,
      solidBubbles: userSettings.aparencia.baloes_solidos !== false,
      onSelectAgent: handleSelectAgent,
      interAgentUpdatesByMsg,
      onStopRoutine: async (rotinaId: string, execucaoId: string) => {
        await daemonApi.stopRoutineRun(rotinaId, execucaoId);
        setLiveRunByChat((prev) => {
          const next = { ...prev };
          for (const [key, run] of Object.entries(next)) {
            if (run.routineExecutionId === execucaoId) {
              delete next[key];
            }
          }
          return next;
        });
      },
      onClearHistory: async () => {
        if (isChannel && activeChannel) {
          await daemonApi.clearChannelHistory(activeChannel.canal_id);
          setChatByKey((prev) => ({ ...prev, [activeChannel.canal_id]: [] }));
          setCanais((prev) =>
            prev.map((c) =>
              c.canal_id === activeChannel.canal_id ? { ...c, ultima_mensagem: null } : c
            )
          );
          return;
        }
        if (!targetId) return;
        await daemonApi.clearAgentHistory(targetId);
        setChatByKey((prev) => ({ ...prev, [`agente:${targetId}`]: [] }));
        setAgentes((prev) =>
          prev.map((a) =>
            a.agente_id === targetId ? { ...a, nao_lidas: 0, ultima_mensagem: null } : a
          )
        );
        await refreshAgentThreadsState(targetId, null).catch(() => {});
      },
      liveVoiceEnabled: userSettings.voz.live_voice_habilitada,
      liveVoiceActive,
      onOpenTakeover: (tabId) => {
        setActiveBrowserTabId(tabId);
        setBrowserPanelMode("expanded");
        void daemonApi
          .startBrowserTakeover(tabId, { agenteId: targetId, reason: "manual" })
          .catch(() => {});
      },
      onCancelTakeover: async (tabId) => {
        await daemonApi.respondBrowserTakeover(tabId, "cancel");
        setTakeoverByAgent((prev) => {
          const next: Record<string, BrowserTakeoverSession> = {};
          for (const [k, s] of Object.entries(prev)) {
            if (s.tabId !== tabId) next[k] = s;
          }
          return next;
        });
      },
      onSubmitSecret: async (tabId, payload) => {
        const req = targetId ? secretRequestByAgent[targetId] : undefined;
        await daemonApi.submitBrowserSecret(tabId, {
          method: req?.method ?? "password",
          targets: req?.targets ?? [],
          loginId: req?.loginId ?? null,
          username: payload.username ?? req?.username ?? null,
          secret: payload.secret,
          saveToVault: payload.saveToVault,
          loginLabel: payload.loginLabel,
          submission: req?.submission ?? "enter",
          submitTarget: req?.submitTarget ?? null,
        });
        if (targetId) {
          setSecretRequestByAgent((prev) => {
            const copy = { ...prev };
            delete copy[targetId];
            return copy;
          });
        }
      },
      onAuthorizeScreenCapture: async (captureId, payload) => {
        await daemonApi.respondScreenCapture(captureId, {
          decision: "granted",
          dataUrl: payload.dataUrl,
          width: payload.width,
          height: payload.height,
        });
        setCaptureByAgent((prev) => {
          const next: Record<string, CaptureScreenConsentRequest> = {};
          for (const [k, c] of Object.entries(prev)) {
            if (c.captureId !== captureId) next[k] = c;
          }
          return next;
        });
      },
      onDeclineScreenCapture: async (captureId, reason) => {
        await daemonApi.respondScreenCapture(captureId, { decision: "declined", reason });
        setCaptureByAgent((prev) => {
          const next: Record<string, CaptureScreenConsentRequest> = {};
          for (const [k, c] of Object.entries(prev)) {
            if (c.captureId !== captureId) next[k] = c;
          }
          return next;
        });
      },
      onResolveUsageLimit: async (payload) => {
        if (!targetId) return;
        if (payload.action === "switch" && payload.choice) {
          const res = await daemonApi.respondUsageLimit(targetId, {
            askId: payload.askId,
            choice: payload.choice,
            remember: payload.remember,
          });
          if (res.mensagem) {
            const k = `agente:${targetId}`;
            setChatByKey((prev) => ({
              ...prev,
              [k]: mergeUniqueMessages(prev[k] ?? [], [res.mensagem as MensagemChat]),
            }));
          }
        }
        setUsageLimitAskByAgent((prev) => {
          const copy = { ...prev };
          delete copy[targetId];
          return copy;
        });
      },
      onToggleLiveVoice: () => setLiveVoiceActive((v) => !v),
      chatFooterExtra:
        targetId === "assistente_setup" && setupReadyToFinish && !isOverride ? (
          <SetupCompletionCard
            summary={setupCompletionSummary}
            onFinishAndHide={async () => {
              await daemonApi.setSetupAssistantState("dismiss");
              setSetupReadyToFinish(false);
              setShowSetupConfetti(false);
              const nextAgents = await daemonApi.listAgents().catch(() => null);
              if (nextAgents) setAgentes(nextAgents);
              handleSelectAgent("estrategista");
            }}
            onContinueConfiguring={() => {
              setSetupReadyToFinish(false);
              setShowSetupConfetti(false);
            }}
          />
        ) : undefined,
    };
  };

  if (centerMode.type === "new_agent") {
    const creatorAgent = agentes.find((a) => a.agente_id === "arquiteto_criativos") ?? null;
    const ensureCreatorHistory = () => {
      if (!creatorAgent) return;
      const targetId = creatorAgent.agente_id;
      const key = `agente:${targetId}`;
      const mainKey = `main:${targetId}`;
      void daemonApi
        .readAgentMessagesPage(targetId)
        .then((pagina) => {
          setChatByKey((prev) => ({ ...prev, [key]: pagina.mensagens }));
          setThreadPaginationById((prev) => ({ ...prev, [mainKey]: pagina }));
        })
        .catch(() => {
          void daemonApi.listAgentMessages(targetId).then((msgs) => {
            setChatByKey((prev) => ({ ...prev, [key]: msgs }));
          });
        });
      void daemonApi
        .markAgentRead(targetId)
        .then(() => {
          setAgentes((prev) =>
            prev.map((a) => (a.agente_id === targetId ? { ...a, nao_lidas: 0 } : a))
          );
        })
        .catch(() => {});
      void refreshAgentThreadsState(targetId, null);
    };

    return (
      <NewAgentModeContainer
        provedores={provedores}
        agentes={agentes.filter((a) => !isHiddenSystemAssistant(a.agente_id))}
        onCreateAgent={handleCreateCustomAgent}
        onOpenConnectors={() => setActiveSection("conexoes")}
        onRefreshStudio={hydrateAll}
        creatorAgent={creatorAgent}
        conversationProps={
          creatorAgent ? buildConversationViewProps(creatorAgent, creatorAgent.agente_id) : null
        }
        onEnsureCreatorHistory={ensureCreatorHistory}
        onRetryLoadAgents={() => {
          void daemonApi.listAgents().then(setAgentes).catch(() => {});
        }}
      />
    );
  }

  return (
    <>
                  <SetupCompletionConfetti
                    active={showSetupConfetti}
                    agentKey="assistente_setup"
                    avatarConfig={resolveAgentAvatarConfig(
                      agentes.find((a) => a.agente_id === "assistente_setup") ?? activeAgent,
                      "assistente_setup",
                    )}
                    onComplete={() => setShowSetupConfetti(false)}
                  />
                  {sidebarViewMode === "routines" ? (
                    <RoutineFlowsCanvas
                      agente={activeAgent ?? agentes[0] ?? null}
                      allAgentes={agentes}
                      refreshSignal={flowRefreshNonce}
                      onOpenRoutineSettings={(rotinaId) => {
                        setInspectorOpen(true);
                        setRoutineInspectorSignal({
                          subView: "routines",
                          rotinaId: rotinaId ?? null,
                          nonce: Date.now(),
                        });
                      }}
                      onOpenAgentChat={(agenteId) => {
                        setSidebarViewMode("agents");
                        handleSelectAgent(agenteId);
                      }}
                    />
                  ) : (
                    <div className="flex-1 min-w-[360px] flex flex-col overflow-hidden">
                      {activeSideThreadId ? (
                        <div className="shrink-0 px-4 py-2 bg-studio-surface border-b border-studio flex items-center justify-between gap-2 text-[12px]">
                          <span className="text-studio-info font-semibold">
                            Visualizando conversa isolada da rotina ({activeSideThreadId})
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveSideThreadId(null)}
                            className="rounded-lg bg-studio-control-active hover:bg-studio-control-hover px-3 py-1 font-semibold text-studio-primary"
                          >
                            Voltar ao chat principal
                          </button>
                        </div>
                      ) : (() => {
                        const liveSideRoutine = Object.entries(liveRunByChat).find(
                          ([canalKey, run]) =>
                            canalKey.startsWith("rotina:") &&
                            run.isRoutine &&
                            activeAgent &&
                            run.agenteId === activeAgent.agente_id
                        );
                        if (!liveSideRoutine) return null;
                        const [sideCanalKey, run] = liveSideRoutine;
                        return (
                          <div className="shrink-0 px-4 py-2 bg-studio-surface border-b border-studio flex items-center justify-between gap-2 text-[12px]">
                            <span className="text-studio-info font-semibold truncate">
                              Rotina &ldquo;{run.routineName || "em execução"}&rdquo; trabalhando ao vivo em segundo plano
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveSideThreadId(sideCanalKey)}
                              className="shrink-0 rounded-lg bg-studio-control-active hover:bg-studio-control-hover px-3 py-1 font-semibold text-studio-primary"
                            >
                              Assistir rotina ao vivo
                            </button>
                          </div>
                        );
                      })()}
                      <AgentConversationView
                        mode={centerMode.type === "channel" ? "channel" : "agent"}
                        agente={activeAgent}
                        provedores={provedores}
                        onOpenConnectors={() => setActiveSection("conexoes")}
                        {...buildConversationViewProps(activeAgent)}
                        hideInlineThreadTabs={true}
                        onCreateQuickThread={() => void handleCreateNewTopic()}
                      />

                      <LiveVoiceBar
                        active={liveVoiceActive}
                        agentName={activeAgent?.nome ?? activeChannel?.nome ?? "Criativo"}
                        processing={isActiveChatSending || Boolean(activeLiveRun)}
                        lastAssistantReply={
                          activeMessages
                            .slice()
                            .reverse()
                            .find((m) => m.autor === "agente")?.conteudo_markdown ?? null
                        }
                        speechRate={userSettings.voz.velocidade}
                        autoRead={userSettings.voz.leitura_automatica}
                        onSendTranscript={async (texto) => {
                          await handleSendChatMessage(texto, []);
                        }}
                        onClose={() => setLiveVoiceActive(false)}
                      />
                    </div>
                  )}
    </>
  );
}
