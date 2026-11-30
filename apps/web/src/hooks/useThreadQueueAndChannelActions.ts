import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { NewAgentScreen, type NewAgentPayload } from "../features/agents/NewAgentScreen";
import {
  daemonApi,
  getActiveServerId,
  setActiveServerId,
  setOnLicenseRequiredHandler,
  WebSocketClient,
} from "../services/websocket-client";
import { getThreadLaneKey, mergeUniqueMessages, type AgenteEnriquecido } from "../utils/studio-storage";
import type { StudioAppState } from "./useStudioState";
import type { StudioBootstrapActions } from "./useStudioBootstrap";
import type { StudioDerivedData } from "./useStudioDerivedData";
import type { StudioTabsAndNavActions } from "./useStudioTabsAndNavigation";

export function useThreadQueueAndChannelActions(
  state: StudioAppState,
  boot: StudioBootstrapActions,
  derived: StudioDerivedData,
  nav: StudioTabsAndNavActions
) {
  const {
    centerMode,
    agentes,
    setAgentes,
    setCanais,
    provedores,
    setProvedores,
    uso,
    setUso,
    setChannelModalOpen,
    newChannelName,
    setNewChannelName,
    newChannelDesc,
    setNewChannelDesc,
    newChannelInst,
    setNewChannelInst,
    newChannelMembers,
    newChannelLeader,
    setChatByKey,
    setLiveRunByChat,
    setSendingChatByKey,
    chatAbortControllersRef,
    setPendingAuthLink,
    setOpenTabs,
    setThreadChatById,
    setLiveRunByThread,
    threadPaginationById,
    setThreadPaginationById,
    setQueueByLane,
    setPinsByAgent,
    editingQueueByLane,
    setEditingQueueByLane,
    setHighlightedMessageId,
    servers,
    desktopAssistedProviderRef,
  } = state;
  const { refreshAgentThreadsState } = boot;
  const { activeAgent, activeChannel, activeThreadKey, activeLaneThreadId, activeLaneKeyStr } = derived;
  const { handleSelectAgent, handleSelectChannel, handleSelectThreadInAgent } = nav;

  const resolveTargetAgent = (overrideAgentId?: string) =>
    overrideAgentId ? agentes.find((a) => a.agente_id === overrideAgentId) ?? null : activeAgent;

  const resolveLaneFor = (targetAgent: AgenteRegistro | null, overrideAgentId?: string) => {
    const useThread = !overrideAgentId && centerMode.type === "thread";
    const laneThreadId = useThread ? centerMode.threadId : null;
    const threadKey = useThread
      ? centerMode.threadId
      : targetAgent
        ? `main:${targetAgent.agente_id}`
        : "";
    const laneKeyStr = targetAgent ? getThreadLaneKey(targetAgent.agente_id, laneThreadId) : "";
    return { laneThreadId, threadKey, laneKeyStr };
  };

  const handleLoadOlderMessages = async (overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { threadKey } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent || !threadKey) return;
    const currentPag = threadPaginationById[threadKey];
    if (!currentPag?.has_older || !currentPag.older_cursor) return;

    setThreadPaginationById((prev) => ({
      ...prev,
      [threadKey]: { ...currentPag, loading_older: true },
    }));
    try {
      const isThread = !overrideAgentId && centerMode.type === "thread";
      const older = isThread
        ? await daemonApi.readThreadMessages(centerMode.threadId, {
            limit: 50,
            beforeCursor: currentPag.older_cursor,
          })
        : await daemonApi.readAgentMessagesPage(targetAgent.agente_id, {
            limit: 50,
            beforeCursor: currentPag.older_cursor,
          });
      if (isThread) {
        setThreadChatById((prev) => ({
          ...prev,
          [centerMode.threadId]: mergeUniqueMessages(older.mensagens, prev[centerMode.threadId] ?? []),
        }));
      } else {
        const key = `agente:${targetAgent.agente_id}`;
        setChatByKey((prev) => ({
          ...prev,
          [key]: mergeUniqueMessages(older.mensagens, prev[key] ?? []),
        }));
      }
      setThreadPaginationById((prev) => ({
        ...prev,
        [threadKey]: { ...older, loading_older: false },
      }));
    } catch {
      setThreadPaginationById((prev) => ({
        ...prev,
        [threadKey]: { ...currentPag, loading_older: false },
      }));
    }
  };

  const handleJumpToLatest = async (overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { threadKey } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent || !threadKey) return;
    if (!overrideAgentId && centerMode.type === "thread") {
      const pagina = await daemonApi.readThreadMessages(centerMode.threadId, { limit: 50 });
      setThreadChatById((prev) => ({ ...prev, [centerMode.threadId]: pagina.mensagens }));
      setThreadPaginationById((prev) => ({ ...prev, [centerMode.threadId]: pagina }));
    } else {
      const pagina = await daemonApi.readAgentMessagesPage(targetAgent.agente_id, { limit: 50 });
      const key = `agente:${targetAgent.agente_id}`;
      setChatByKey((prev) => ({ ...prev, [key]: pagina.mensagens }));
      setThreadPaginationById((prev) => ({ ...prev, [threadKey]: pagina }));
    }
    setHighlightedMessageId(null);
  };

  const handleJumpToMessage = async (
    targetThreadId: string,
    mensagemId: string,
    overrideAgentId?: string
  ) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    if (!targetAgent) return;
    const isMain = targetThreadId.startsWith("main:");
    if (isMain) {
      const pagina = await daemonApi.readAgentMessagesPage(targetAgent.agente_id, {
        limit: 50,
        aroundMessageId: mensagemId,
      });
      setChatByKey((prev) => ({ ...prev, [`agente:${targetAgent.agente_id}`]: pagina.mensagens }));
      setThreadPaginationById((prev) => ({ ...prev, [targetThreadId]: pagina }));
      if (!overrideAgentId) {
        handleSelectAgent(targetAgent.agente_id);
      }
    } else {
      const pagina = await daemonApi.readThreadMessages(targetThreadId, {
        limit: 50,
        aroundMessageId: mensagemId,
      });
      setThreadChatById((prev) => ({ ...prev, [targetThreadId]: pagina.mensagens }));
      setThreadPaginationById((prev) => ({ ...prev, [targetThreadId]: pagina }));
      if (!overrideAgentId) {
        handleSelectThreadInAgent(targetAgent.agente_id, targetThreadId);
      }
    }
    setHighlightedMessageId(mensagemId);
  };

  const handleNavigateBranchOrigin = async (branch: AgenteThreadBranch) => {
    if (branch.origem_excluida) return;
    await handleJumpToMessage(branch.origem_thread_id, branch.origem_mensagem_id);
  };

  const handleBranchFromMessage = async (mensagemId: string) => {
    if (!activeAgent) return;
    const created = await daemonApi.branchConversation(activeAgent.agente_id, {
      thread_id: centerMode.type === "thread" ? centerMode.threadId : null,
      mensagem_id: mensagemId,
      request_id: `branch-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    });
    await refreshAgentThreadsState(activeAgent.agente_id, created.thread_id);
    handleSelectThreadInAgent(activeAgent.agente_id, created.thread_id);
  };

  const handleTogglePinMessage = async (
    mensagem: MensagemChat,
    pinned: boolean,
    overrideAgentId?: string
  ) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { threadKey } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const threadId = mensagem.thread_id ?? (threadKey || `main:${targetAgent.agente_id}`);
    const updatedPins = await daemonApi.setMessagePinned(targetAgent.agente_id, {
      thread_id: threadId,
      mensagem_id: mensagem.mensagem_id,
      pinned,
    });
    setPinsByAgent((prev) => ({ ...prev, [targetAgent.agente_id]: updatedPins }));
  };

  const handleAskSideQuestion = async (
    pergunta: string,
    historico: Array<{ pergunta: string; resposta: string }>,
    overrideAgentId?: string
  ): Promise<string> => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    if (!targetAgent) return "Nenhum agente selecionado.";
    const res = await daemonApi.askSideQuestion(targetAgent.agente_id, {
      pergunta,
      historico_lateral: historico,
      thread_id: !overrideAgentId && centerMode.type === "thread" ? centerMode.threadId : null,
    });
    return res.resposta;
  };

  const applyChannelResetUpdate = (
    canalId: string,
    res: { canal?: CanalEquipe | null; mensagem_divisor?: MensagemChat | null }
  ) => {
    if (res.canal) {
      setCanais((prev) => prev.map((c) => (c.canal_id === res.canal!.canal_id ? res.canal! : c)));
    }
    if (res.mensagem_divisor) {
      setChatByKey((prev) => ({
        ...prev,
        [canalId]: mergeUniqueMessages(prev[canalId] ?? [], [res.mensagem_divisor!]),
      }));
    }
  };

  const handleStartNewChat = async (overrideAgentId?: string) => {
    if (!overrideAgentId && centerMode.type === "channel") {
      const canalId = centerMode.canalId;
      const res = await daemonApi.startNewChannelConversation(canalId);
      applyChannelResetUpdate(canalId, res);
      return;
    }
    const targetAgent = resolveTargetAgent(overrideAgentId);
    if (!targetAgent) return;
    const res = await daemonApi.startNewChat(targetAgent.agente_id);
    const key = `agente:${targetAgent.agente_id}`;
    setChatByKey((prev) => ({
      ...prev,
      [key]: mergeUniqueMessages(prev[key] ?? [], [res.mensagem_divisor]),
    }));
  };

  const handleCompactContext = async (overrideAgentId?: string) => {
    if (!overrideAgentId && centerMode.type === "channel") {
      const canalId = centerMode.canalId;
      const res = await daemonApi.compactChannelContext(canalId);
      applyChannelResetUpdate(canalId, res);
      return;
    }
    await handleStartNewChat(overrideAgentId);
  };

  const handleCloseWait = async (esperaId: string, overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    await daemonApi.cancelWait(targetAgent.agente_id, esperaId);
    await refreshAgentThreadsState(targetAgent.agente_id, laneThreadId);
  };

  const handleBeginEditQueueItem = async (entrega: FilaChatEntrega, overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const editId = `edit-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const snapshot = await daemonApi.editChatQueue(targetAgent.agente_id, {
      thread_id: laneThreadId,
      entrega_id: entrega.entrega_id,
      acao: "begin",
      edit_id: editId,
    });
    setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: snapshot }));
    setEditingQueueByLane((prev) => ({ ...prev, [laneKeyStr]: { entrega, editId } }));
  };

  const handleSaveEditQueueItem = async (
    entregaId: string,
    conteudo: string,
    anexos: AnexoChat[],
    overrideAgentId?: string
  ) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const editId = editingQueueByLane[laneKeyStr]?.editId ?? "";
    const snapshot = await daemonApi.editChatQueue(targetAgent.agente_id, {
      thread_id: laneThreadId,
      entrega_id: entregaId,
      acao: "save",
      edit_id: editId,
      conteudo,
      anexos,
    });
    setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: snapshot }));
    setEditingQueueByLane((prev) => ({ ...prev, [laneKeyStr]: null }));
  };

  const handleDiscardEditQueueItem = async (entregaId: string, overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const editId = editingQueueByLane[laneKeyStr]?.editId ?? "";
    try {
      const snapshot = await daemonApi.editChatQueue(targetAgent.agente_id, {
        thread_id: laneThreadId,
        entrega_id: entregaId,
        acao: "cancel",
        edit_id: editId,
      });
      setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: snapshot }));
    } finally {
      setEditingQueueByLane((prev) => ({ ...prev, [laneKeyStr]: null }));
    }
  };

  const handleCancelOrDeleteQueueItem = async (
    entregaId: string,
    deleteAfter = false,
    overrideAgentId?: string
  ) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const snapshot = await daemonApi.cancelChatQueue(targetAgent.agente_id, {
      thread_id: laneThreadId,
      entrega_id: entregaId,
      delete_after: deleteAfter,
    });
    setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: snapshot }));
  };

  const handleReorderQueue = async (ids: string[], overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const snapshot = await daemonApi.reorderChatQueue(targetAgent.agente_id, {
      thread_id: laneThreadId,
      entrega_ids: ids,
    });
    setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: snapshot }));
  };

  const handleSteerQueueItem = async (entregaId: string, overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const res = await daemonApi.steerChatQueue(targetAgent.agente_id, {
      thread_id: laneThreadId,
      entrega_id: entregaId,
    });
    setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: res.snapshot }));
  };

  const handleMoveQueueItemToTask = async (entregaId: string, overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const { laneThreadId, laneKeyStr } = resolveLaneFor(targetAgent, overrideAgentId);
    if (!targetAgent) return;
    const res = await daemonApi.runQueuedAsTask(targetAgent.agente_id, {
      thread_id: laneThreadId,
      entrega_id: entregaId,
    });
    setQueueByLane((prev) => ({ ...prev, [laneKeyStr]: res.snapshot }));
    await refreshAgentThreadsState(targetAgent.agente_id, laneThreadId);
  };

  const handleInterruptTurn = async (overrideAgentId?: string) => {
    const targetAgent = resolveTargetAgent(overrideAgentId);
    const isThread = !overrideAgentId && centerMode.type === "thread";
    const isChannel = !overrideAgentId && centerMode.type === "channel" && Boolean(activeChannel);
    const targetKey = isThread
      ? `thread:${centerMode.threadId}`
      : isChannel && activeChannel
        ? activeChannel.canal_id
        : targetAgent
          ? `agente:${targetAgent.agente_id}`
          : "";

    if (targetKey) {
      const controller = chatAbortControllersRef.current[targetKey];
      if (controller) {
        controller.abort();
        delete chatAbortControllersRef.current[targetKey];
      }
      setSendingChatByKey((prev) => {
        if (!prev[targetKey]) return prev;
        const copy = { ...prev };
        delete copy[targetKey];
        return copy;
      });
    }

    if (isThread) {
      const thId = centerMode.threadId;
      setLiveRunByThread((prev) => {
        if (!prev[thId]) return prev;
        const copy = { ...prev };
        delete copy[thId];
        return copy;
      });
      await daemonApi.stopThread(thId).catch(() => {});
      if (activeAgent) {
        await refreshAgentThreadsState(activeAgent.agente_id, thId).catch(() => {});
      }
      return;
    }

    if (targetKey) {
      setLiveRunByChat((prev) => {
        if (!prev[targetKey]) return prev;
        const copy = { ...prev };
        delete copy[targetKey];
        return copy;
      });
    }

    if (targetAgent) {
      await daemonApi.interruptTurn(targetAgent.agente_id, null).catch(() => {});
      await refreshAgentThreadsState(targetAgent.agente_id, null).catch(() => {});
    }
  };

  const handleCreateCustomAgent = async (payload: NewAgentPayload) => {
    const created = await daemonApi.createAgent(payload);
    setAgentes((prev) => [...prev, created]);
    handleSelectAgent(created.agente_id);
  };

  const handleCreateChannelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    const membros =
      newChannelMembers.length > 0 ? newChannelMembers : ["estrategista", "copywriter"];
    const lider = membros.includes(newChannelLeader) ? newChannelLeader : membros[0];
    const canal = await daemonApi.createChannel({
      nome: newChannelName.trim(),
      descricao: newChannelDesc.trim(),
      instrucoes: newChannelInst.trim(),
      membros_agentes: membros,
      lider_agente_id: lider,
    });
    setCanais((prev) => [canal, ...prev]);
    setNewChannelName("");
    setNewChannelDesc("");
    setNewChannelInst("");
    setChannelModalOpen(false);
    handleSelectChannel(canal.canal_id);
  };

  const handleDeleteChannel = async (canalId: string) => {
    await daemonApi.deleteChannel(canalId);
    setCanais((prev) => prev.filter((c) => c.canal_id !== canalId));
    setOpenTabs((prev) => prev.filter((t) => t.id !== `channel:${canalId}`));
    if (centerMode.type === "channel" && centerMode.canalId === canalId) {
      const fallbackId = agentes[0]?.agente_id ?? "estrategista";
      handleSelectAgent(fallbackId);
    }
  };

  const handleConnectViaBrowser = useCallback(
    async (prov: "gemini" | "claude" | "openai", label?: string) => {
      setPendingAuthLink(null);
      try {
        const currentServerId = getActiveServerId();
        const activeSrv = servers.find((s) => s.server_id === currentServerId);
        const isRemoteTarget = activeSrv?.kind === "remote_vps" || activeSrv?.kind === "joined";
        if (prov === "gemini" && isRemoteTarget) {
          desktopAssistedProviderRef.current = "gemini";
          const remoteRes = await daemonApi.conectarGeminiRemotoViaDesktop(currentServerId, label);
          if (remoteRes.ok && remoteRes.provedores) {
            setProvedores(remoteRes.provedores);
            setUso(remoteRes.uso ?? (await daemonApi.getProvidersUsage(true).catch(() => uso)));
          }
          return {
            ok: Boolean(remoteRes.ok),
            canceled: Boolean(remoteRes.canceled),
            erro: remoteRes.erro,
          };
        }
        if (prov === "openai" && isRemoteTarget) {
          desktopAssistedProviderRef.current = "openai";
          try {
            const remoteRes = await daemonApi.conectarOpenAiRemotoViaDesktop(currentServerId, label);
            if (remoteRes.ok && remoteRes.provedores) {
              setProvedores(remoteRes.provedores);
              setUso(remoteRes.uso ?? (await daemonApi.getProvidersUsage(true).catch(() => uso)));
              return { ok: true, canceled: false };
            }
            if (remoteRes.canceled) {
              return { ok: false, canceled: true, erro: remoteRes.erro };
            }
            if (
              remoteRes.erro &&
              !/Runtime Codex CLI|não encontrado|não pôde ser instalado|404|503/i.test(remoteRes.erro)
            ) {
              return { ok: false, canceled: false, erro: remoteRes.erro };
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            if (msg && !/Runtime Codex CLI|não encontrado|não pôde ser instalado|404|503/i.test(msg)) {
              return { ok: false, canceled: false, erro: msg };
            }
          } finally {
            desktopAssistedProviderRef.current = null;
          }
        }
        const res = await daemonApi.connectProviderViaBrowser(prov, label);
        if (res.ok && res.provedores) {
          setProvedores(res.provedores);
          if (res.uso) setUso(res.uso);
        }
        return { ok: Boolean(res.ok), canceled: Boolean(res.canceled), erro: res.erro };
      } finally {
        desktopAssistedProviderRef.current = null;
        setPendingAuthLink((cur) => (cur?.provedor === prov ? null : cur));
      }
    },
    [servers, uso]
  );

  const handleCancelBrowserSignIn = useCallback(
    async (prov: "gemini" | "claude" | "openai") => {
      await daemonApi.cancelProviderBrowserSignIn(prov);
      setPendingAuthLink((cur) => (cur?.provedor === prov ? null : cur));
    },
    []
  );

  return {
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
    handleCreateChannelSubmit,
    handleDeleteChannel,
    handleConnectViaBrowser,
    handleCancelBrowserSignIn
  };
}

export type StudioThreadQueueAndChannelActions = ReturnType<typeof useThreadQueueAndChannelActions>;
