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
import { getCriativoDesktopBridge } from "../types/desktop-bridge";
import {
  DEFAULT_FRONTEND_USER_SETTINGS,
  SettingsModal,
  type SettingsModalTabId,
  applyUserSettingsToDocument,
} from "../features/settings/SettingsModal";
import {
  daemonApi,
  getActiveServerId,
  setActiveServerId,
  setOnLicenseRequiredHandler,
  WebSocketClient,
} from "../services/websocket-client";
import { getThreadLaneKey, LAST_TAB_STORAGE_KEY, readStoredWidth, SIDEBAR_WIDTH_KEY, INSPECTOR_WIDTH_KEY, DEFAULT_SIDEBAR_WIDTH, DEFAULT_INSPECTOR_WIDTH, type AgenteEnriquecido, type AgentCenterMode , clampWidth, writeStoredWidth, getAgentAvatar, readCachedUserSettings } from "../utils/studio-storage";
import {
  applyNonNullHydration,
  computeHydrationRetryDelayMs,
  readLastKnownAgentsCache,
  readLastKnownProvidersCache,
  saveLastKnownAgentsCache,
  saveLastKnownProvidersCache,
} from "./studio-hydration-guard";
import type { StudioAppState } from "./useStudioState";

export function useStudioBootstrap(state: StudioAppState) {
  const {
    setBootLoading,
    setOnboarding,
    setSetupReadyToFinish,
    centerMode,
    setCenterMode,
    setSidebarOpen,
    setInspectorOpen,
    setSidebarWidth,
    setInspectorWidth,
    setFocusMode,
    setAgentes,
    setCanais,
    setLiveRunByChat,
    setTarefas,
    setWorkflows,
    setArquivos,
    setProvedores,
    setUso,
    setAnalyticsUso,
    setHabilidades,
    setUpgrades,
    setConectores,
    setVaultKeys,
    setSelectedTaskId,
    setWhatsappStatus,
    setWhatsappQr,
    setWhatsappAccounts,
    setChatByKey,
    setOpenTabs,
    setActiveTabId,
    setRoutineCountsByAgent,
    setDeletedNativeAgents,
    activeSideThreadId,
    setThreadsByAgent,
    setAllThreads,
    setThreadChatById,
    setThreadPaginationById,
    setWaitsByAgent,
    setQueueByLane,
    setPinsByAgent,
    setFoldersSnapshot,
    setUserSettings,
    setSidebarLayout,
    setBrowserStatus,
    setBrowserTabs,
    setActiveBrowserTabId,
    setBrowserProfiles,
    setBrowserProxies,
    setStorageUsage,
    setWhatsNew,
    setShowcaseSites,
    setLicenseStatus,
    servers,
    setServers,
    setActiveServerIdState,
    setServerQuota,
    setUpdateStatus,
    wsRef,
    restoredLastTabRef,
    rehydratingServerRef,
  } = state;

  const refreshLibraryFolders = useCallback(async () => {
    try {
      const [snap, fileList] = await Promise.all([
        daemonApi.listLibraryFolders(),
        daemonApi.listFiles(),
      ]);
      setFoldersSnapshot(snap);
      setArquivos(fileList);
    } catch {
      // silencioso
    }
  }, []);

  const refreshRoutineCounts = useCallback(async () => {
    try {
      const all = await daemonApi.listAllRoutines();
      const counts: Record<string, number> = {};
      for (const item of all) {
        if (item.owner_kind === "agente") {
          counts[item.owner_id] = (counts[item.owner_id] ?? 0) + 1;
        }
      }
      setRoutineCountsByAgent(counts);
    } catch {
      // Silencioso caso endpoint ainda não responda
    }
  }, []);

  const refreshAgentThreadsState = useCallback(async (agenteId: string, threadId: string | null = null) => {
    try {
      const [threadsSnap, waits, pins, queueSnap] = await Promise.all([
        daemonApi.listAgentThreads(agenteId).catch(() => null),
        daemonApi.listWaits(agenteId).catch(() => null),
        daemonApi.listPins(agenteId).catch(() => null),
        daemonApi.listChatQueue(agenteId, threadId).catch(() => null),
      ]);
      if (threadsSnap) {
        setThreadsByAgent((prev) => ({ ...prev, [agenteId]: threadsSnap }));
        setAllThreads((prev) => {
          const others = prev.filter((t) => t.agente_id !== agenteId);
          return [...others, ...threadsSnap.threads].sort((a, b) =>
            b.atualizado_em.localeCompare(a.atualizado_em)
          );
        });
      }
      if (waits) {
        setWaitsByAgent((prev) => ({ ...prev, [agenteId]: waits }));
      }
      if (pins) {
        setPinsByAgent((prev) => ({ ...prev, [agenteId]: pins }));
      }
      if (queueSnap) {
        setQueueByLane((prev) => ({
          ...prev,
          [getThreadLaneKey(agenteId, threadId)]: queueSnap,
        }));
      }
    } catch {
      // silencioso
    }
  }, []);

  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);

  const hydrateAll = useCallback(async () => {
    let splashSafetyTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const cachedAgents = readLastKnownAgentsCache();
      if (cachedAgents) {
        setAgentes((prev) => (prev.length === 0 ? cachedAgents : prev));
      }
      const cachedProviders = readLastKnownProvidersCache();
      if (cachedProviders) {
        setProvedores((prev) => (prev.length === 0 ? cachedProviders : prev));
      }

      splashSafetyTimer = setTimeout(() => {
        setBootLoading(false);
      }, 12_000);

      const serverIdAtStart = getActiveServerId();
      const licStatus = await daemonApi.obterStatusLicenca().catch(() => null);
      if (licStatus) {
        setLicenseStatus(licStatus);
        if (!licStatus.valid) {
          return;
        }
      }

      const [
        onb,
        agList,
        chList,
        tList,
        wa,
        skillsList,
        upgradeList,
        connList,
        wfList,
        fileList,
        keys,
        waAccountsList,
        threadsList,
        foldersSnap,
        remoteUserSettings,
        remoteSidebarLayout,
        remoteBrowserProfiles,
        remoteBrowserProxies,
        remoteBrowserStatus,
        remoteWhatsNew,
        remoteServersSnap,
        remoteUpdateStatus,
        remoteDeletedAgents,
        remoteActiveRoutines,
      ] = await Promise.all([
        daemonApi.getOnboardingSnapshot().catch(() => null),
        daemonApi.listAgents().catch(() => null),
        daemonApi.listChannels().catch(() => null),
        daemonApi.listTasks().catch(() => null),
        daemonApi.getWhatsAppStatus().catch(() => null),
        daemonApi.listSkills().catch(() => null),
        daemonApi.listUpgrades().catch(() => null),
        daemonApi.listConnectors().catch(() => null),
        daemonApi.listWorkflows().catch(() => null),
        daemonApi.listFiles().catch(() => null),
        daemonApi.getVaultStatus().catch(() => null),
        daemonApi.listWhatsAppAccounts().catch(() => null),
        daemonApi.listAllThreads().catch(() => null),
        daemonApi.listLibraryFolders().catch(() => null),
        daemonApi.getUserSettings().catch(() => null),
        daemonApi.getSidebarLayout().catch(() => null),
        daemonApi.listBrowserProfiles().catch(() => null),
        daemonApi.listBrowserProxies().catch(() => null),
        daemonApi.getBrowserStatus().catch(() => null),
        daemonApi.getWhatsNew().catch(() => null),
        daemonApi.listarServidores().catch(() => null),
        daemonApi.obterStatusAtualizacao().catch(() => null),
        daemonApi.listDeletedNativeAgents().catch(() => null),
        daemonApi.listActiveRoutines().catch(() => null),
      ]);

      // Sondagens de CLIs/cotas e armazenamento rodam em background para nao prender o splash inicial
      let providersFailed = false;
      void Promise.all([
        daemonApi
          .listProvidersStatus(false)
          .then((list) => {
            if (Array.isArray(list)) {
              setProvedores(list);
              saveLastKnownProvidersCache(list);
            }
          })
          .catch(() => {
            providersFailed = true;
          }),
        daemonApi
          .getProvidersUsage(false)
          .then((usageSnap) => {
            if (usageSnap) setUso(usageSnap);
          })
          .catch(() => {}),
        daemonApi
          .getUsageAnalytics({ dias: 30, agente_id: null })
          .then((analyticsData) => {
            if (analyticsData) setAnalyticsUso(analyticsData);
          })
          .catch(() => {}),
        daemonApi
          .listShowcaseSites()
          .then((sites) => {
            if (Array.isArray(sites)) setShowcaseSites(sites);
          })
          .catch(() => {}),
        daemonApi
          .getStorageUsage()
          .then((remoteStorageUsage) => {
            if (remoteStorageUsage) setStorageUsage(remoteStorageUsage);
          })
          .catch(() => {}),
      ]).then(() => {
        if (providersFailed || agList === null) {
          const delayMs = computeHydrationRetryDelayMs(retryAttemptRef.current);
          if (delayMs !== null) {
            retryAttemptRef.current += 1;
            if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              void hydrateAll();
            }, delayMs);
          }
        } else {
          retryAttemptRef.current = 0;
        }
      });

      applyNonNullHydration(remoteDeletedAgents, setDeletedNativeAgents);
      applyNonNullHydration(remoteUpdateStatus, setUpdateStatus);

      if (remoteServersSnap) {
        setServers(remoteServersSnap.servers);
        setServerQuota(remoteServersSnap.quota);
        const resolvedServerId = remoteServersSnap.active_server_id || "primary";
        void getCriativoDesktopBridge()?.dockSyncActiveServer?.(resolvedServerId);
        if (resolvedServerId !== serverIdAtStart && rehydratingServerRef.current !== resolvedServerId) {
          rehydratingServerRef.current = resolvedServerId;
          setActiveServerId(resolvedServerId);
          setActiveServerIdState(resolvedServerId);
          wsRef.current?.reconnectForServer(resolvedServerId);
          await hydrateAll();
          return;
        }
        rehydratingServerRef.current = null;
      }

      if (onb) {
        setOnboarding(onb.onboarding);
        setSetupReadyToFinish(Boolean(onb.setup_ready_to_finish));
      }
      if (applyNonNullHydration(agList, setAgentes) && agList) {
        saveLastKnownAgentsCache(agList);
      }
      applyNonNullHydration(chList, setCanais);
      applyNonNullHydration(tList, setTarefas);
      if (wa) {
        setWhatsappStatus(wa.status);
        setWhatsappQr(wa.qrcode_base64);
      }
      applyNonNullHydration(skillsList, setHabilidades);
      applyNonNullHydration(upgradeList, setUpgrades);
      applyNonNullHydration(connList, setConectores);
      applyNonNullHydration(wfList, setWorkflows);
      applyNonNullHydration(fileList, setArquivos);
      applyNonNullHydration(keys, setVaultKeys);
      applyNonNullHydration(waAccountsList, setWhatsappAccounts);
      applyNonNullHydration(threadsList, setAllThreads);
      if (foldersSnap) setFoldersSnapshot(foldersSnap);
      if (remoteUserSettings) {
        setUserSettings(remoteUserSettings);
        applyUserSettingsToDocument(remoteUserSettings);
        const ap = remoteUserSettings.aparencia;
        if (typeof ap.sidebar_width === "number") {
          const sw = clampWidth(ap.sidebar_width, 220, 460, DEFAULT_SIDEBAR_WIDTH);
          setSidebarWidth(sw);
          writeStoredWidth(SIDEBAR_WIDTH_KEY, sw);
        }
        if (typeof ap.inspector_width === "number") {
          const iw = clampWidth(ap.inspector_width, 280, 560, DEFAULT_INSPECTOR_WIDTH);
          setInspectorWidth(iw);
          writeStoredWidth(INSPECTOR_WIDTH_KEY, iw);
        }
        const cp = remoteUserSettings.comportamento;
        if (typeof cp.sidebar_open === "boolean") setSidebarOpen(cp.sidebar_open);
        if (typeof cp.inspector_open === "boolean") setInspectorOpen(cp.inspector_open);
        if (typeof cp.focus_mode === "boolean") setFocusMode(cp.focus_mode);
      }
      if (remoteSidebarLayout) setSidebarLayout(remoteSidebarLayout);
      applyNonNullHydration(remoteBrowserProfiles, setBrowserProfiles);
      applyNonNullHydration(remoteBrowserProxies, setBrowserProxies);
      if (remoteBrowserStatus) {
        setBrowserStatus(remoteBrowserStatus);
        const initialTabs = remoteBrowserStatus.tabs ?? [];
        setBrowserTabs(initialTabs);
        if (initialTabs.length > 0) {
          setActiveBrowserTabId((prev) => prev ?? initialTabs[0]!.tabId);
        }
      }
      if (remoteWhatsNew) setWhatsNew(remoteWhatsNew);
      if (Array.isArray(remoteActiveRoutines)) {
        const currentAgents = agList ?? [];
        setLiveRunByChat((prev) => {
          const next = { ...prev };
          const activeByChannel = new Set<string>();
          for (const rt of remoteActiveRoutines) {
            if (rt.status !== "running" && rt.status !== "queued") continue;
            activeByChannel.add(rt.target_canal_id);
            if (!next[rt.target_canal_id]) {
              const agId = rt.owner_kind === "agente" ? rt.owner_id : null;
              const agNome =
                (agId && currentAgents.find((a) => a.agente_id === agId)?.nome) || "Agente";
              next[rt.target_canal_id] = {
                agenteId: agId,
                agenteNome: agNome,
                startedAt: Date.parse(rt.criado_em) || Date.now(),
                statusText: `Executando rotina: ${rt.rotina_nome}`,
                steps: [],
                streamingText: "",
                isRoutine: true,
                routineId: rt.rotina_id,
                routineExecutionId: rt.execucao_id,
                routineName: rt.rotina_nome,
                targetCanalId: rt.target_canal_id,
              };
            }
          }
          for (const [k, v] of Object.entries(next)) {
            if (v.isRoutine && !activeByChannel.has(k)) {
              delete next[k];
            }
          }
          return next;
        });
      }
      void refreshRoutineCounts();

      const safeTasks = tList ?? [];
      if (safeTasks.length > 0) {
        const pending =
          safeTasks.find((t) => t.status === "aguardando_aprovacao") ??
          safeTasks.find((t) => t.status === "executando") ??
          safeTasks[0]!;
        setSelectedTaskId((prev) => prev ?? pending.tarefa_id);
      }

      const safeAgents = agList ?? [];
      const safeChannels = chList ?? [];
      if (!restoredLastTabRef.current && safeAgents.length > 0 && typeof window !== "undefined") {
        restoredLastTabRef.current = true;
        const urlAgentId = new URLSearchParams(window.location.search).get("agent");
        const urlMatch = urlAgentId ? safeAgents.find((a) => a.agente_id === urlAgentId) : undefined;
        if (urlMatch) {
          const vis = getAgentAvatar(urlMatch);
          const tabId = `agent:${urlMatch.agente_id}`;
          setOpenTabs((prev) =>
            prev.some((t) => t.id === tabId)
              ? prev
              : [
                  ...prev,
                  {
                    id: tabId,
                    titulo: urlMatch.nome,
                    shape: vis.shape,
                    color: vis.color,
                  },
                ]
          );
          setActiveTabId(tabId);
          setCenterMode({ type: "agent", agenteId: urlMatch.agente_id });
        } else {
          const shouldRestore =
            (remoteUserSettings ?? readCachedUserSettings()).comportamento.restaurar_ultima_aba;
          const savedTabId = shouldRestore ? window.localStorage.getItem(LAST_TAB_STORAGE_KEY) : null;
          if (savedTabId && savedTabId.startsWith("agent:")) {
            const agId = savedTabId.slice("agent:".length);
            const agMatch = safeAgents.find((a) => a.agente_id === agId);
            if (agMatch) {
              const vis = getAgentAvatar(agMatch);
              setOpenTabs((prev) =>
                prev.some((t) => t.id === savedTabId)
                  ? prev
                  : [
                      ...prev,
                      {
                        id: savedTabId,
                        titulo: agMatch.nome,
                        shape: vis.shape,
                        color: vis.color,
                      },
                    ]
              );
              setActiveTabId(savedTabId);
              setCenterMode({ type: "agent", agenteId: agId });
            } else if (!safeAgents.some((a) => a.agente_id === "estrategista")) {
              const firstAg = safeAgents[0]!;
              const vis = getAgentAvatar(firstAg);
              const fallbackTab = `agent:${firstAg.agente_id}`;
              setOpenTabs([{ id: fallbackTab, titulo: firstAg.nome, shape: vis.shape, color: vis.color }]);
              setActiveTabId(fallbackTab);
              setCenterMode({ type: "agent", agenteId: firstAg.agente_id });
            }
          } else if (savedTabId && savedTabId.startsWith("channel:")) {
            const cId = savedTabId.slice("channel:".length);
            const chMatch = safeChannels.find((c) => c.canal_id === cId);
            if (chMatch) {
              setOpenTabs((prev) =>
                prev.some((t) => t.id === savedTabId)
                  ? prev
                  : [
                      ...prev,
                      {
                        id: savedTabId,
                        titulo: chMatch.nome,
                        shape: "hex",
                        color: "#42A0FF",
                      },
                    ]
              );
              setActiveTabId(savedTabId);
              setCenterMode({ type: "channel", canalId: cId });
            }
          } else if (!safeAgents.some((a) => a.agente_id === "estrategista")) {
            const firstAg = safeAgents[0]!;
            const vis = getAgentAvatar(firstAg);
            const fallbackTab = `agent:${firstAg.agente_id}`;
            setOpenTabs([{ id: fallbackTab, titulo: firstAg.nome, shape: vis.shape, color: vis.color }]);
            setActiveTabId(fallbackTab);
            setCenterMode({ type: "agent", agenteId: firstAg.agente_id });
          }
        }
      }
    } finally {
      if (splashSafetyTimer !== null) {
        clearTimeout(splashSafetyTimer);
      }
      setBootLoading(false);
    }
  }, [refreshRoutineCounts]);

  useEffect(() => {
    void hydrateAll();
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [hydrateAll]);

  // Re-checa atualizações silenciosamente ao retornar para a janela (throttle de 5 min)
  const lastAutoUpdateCheckRef = useRef<number>(0);
  useEffect(() => {
    const CHECK_THROTTLE_MS = 5 * 60_000;
    const triggerCheckIfDue = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      const now = Date.now();
      if (now - lastAutoUpdateCheckRef.current < CHECK_THROTTLE_MS) {
        return;
      }
      lastAutoUpdateCheckRef.current = now;
      void daemonApi
        .verificarAtualizacoes()
        .then((nextStatus) => {
          setUpdateStatus(nextStatus);
        })
        .catch(() => {});
    };

    const initialTimer = window.setTimeout(triggerCheckIfDue, 10_000);
    window.addEventListener("focus", triggerCheckIfDue);
    document.addEventListener("visibilitychange", triggerCheckIfDue);
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener("focus", triggerCheckIfDue);
      document.removeEventListener("visibilitychange", triggerCheckIfDue);
    };
  }, [setUpdateStatus]);

  // Carrega mensagens e metadados Fase 13 da conversa ativa
  useEffect(() => {
    if (
      activeSideThreadId &&
      activeSideThreadId.startsWith("rotina:") &&
      (centerMode.type === "agent" || centerMode.type === "thread")
    ) {
      const rotinaId = activeSideThreadId.slice("rotina:".length);
      void daemonApi.listRoutineThreadMessages(centerMode.agenteId, rotinaId).then((msgs) => {
        setChatByKey((prev) => ({ ...prev, [activeSideThreadId]: msgs }));
      });
      return;
    }

    if (centerMode.type === "thread") {
      const { agenteId, threadId } = centerMode;
      void daemonApi
        .readThreadMessages(threadId)
        .then((pagina) => {
          setThreadChatById((prev) => ({ ...prev, [threadId]: pagina.mensagens }));
          setThreadPaginationById((prev) => ({ ...prev, [threadId]: pagina }));
          const lastId = pagina.mensagens[pagina.mensagens.length - 1]?.mensagem_id;
          void daemonApi.markThreadRead(threadId, lastId).catch(() => null);
        })
        .catch(() => {});
      void refreshAgentThreadsState(agenteId, threadId);
    } else if (centerMode.type === "agent") {
      const key = `agente:${centerMode.agenteId}`;
      const mainKey = `main:${centerMode.agenteId}`;
      void daemonApi
        .readAgentMessagesPage(centerMode.agenteId)
        .then((pagina) => {
          setChatByKey((prev) => ({ ...prev, [key]: pagina.mensagens }));
          setThreadPaginationById((prev) => ({ ...prev, [mainKey]: pagina }));
        })
        .catch(() => {
          void daemonApi.listAgentMessages(centerMode.agenteId).then((msgs) => {
            setChatByKey((prev) => ({ ...prev, [key]: msgs }));
          });
        });
      void daemonApi.markAgentRead(centerMode.agenteId).then(() => {
        setAgentes((prev) =>
          prev.map((a) => (a.agente_id === centerMode.agenteId ? { ...a, nao_lidas: 0 } : a))
        );
      });
      void refreshAgentThreadsState(centerMode.agenteId, null);
    } else if (centerMode.type === "channel") {
      const key = centerMode.canalId;
      void daemonApi.listChannelMessages(centerMode.canalId).then((msgs) => {
        setChatByKey((prev) => ({ ...prev, [key]: msgs }));
      });
    }
  }, [centerMode, activeSideThreadId, refreshAgentThreadsState]);

  return {
    refreshLibraryFolders,
    refreshRoutineCounts,
    refreshAgentThreadsState,
    hydrateAll,
  };
}

export type StudioBootstrapActions = ReturnType<typeof useStudioBootstrap>;
