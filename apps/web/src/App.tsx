import { useEffect, useState } from "react";
import { PanelLeft, Settings } from "lucide-react";
import { AnimatedThemeToggler } from "./components/ui/AnimatedThemeToggler";
import { StudioTooltipLayer } from "./components/ui/StudioTooltipLayer";
import { DynamicIsland, type StudioTabItem } from "./components/DynamicIsland";
import {
  resolveInitialSplashStageFromSearch,
  StudioSplashPreloader,
  type SplashInitialStage,
} from "./components/StudioSplashPreloader";
import { WorkspaceRail, type StudioNavSection } from "./components/WorkspaceRail";
import {
  daemonApi,
  getActiveServerId,
  setActiveServerId,
  setOnLicenseRequiredHandler,
  WebSocketClient,
} from "./services/websocket-client";
import { useStudioState } from "./hooks/useStudioState";
import { useStudioBootstrap } from "./hooks/useStudioBootstrap";
import { useStudioWebSocketSync } from "./hooks/useStudioWebSocketSync";
import { useStudioServerActions } from "./hooks/useStudioServerActions";
import { useStudioTabsAndNavigation } from "./hooks/useStudioTabsAndNavigation";
import { useStudioDerivedData } from "./hooks/useStudioDerivedData";
import { useChatSendActions } from "./hooks/useChatSendActions";
import { useThreadQueueAndChannelActions } from "./hooks/useThreadQueueAndChannelActions";
import { useStudioNotificationCenter } from "./hooks/useStudioNotificationCenter";
import { usePhase37Ecosystem } from "./hooks/usePhase37Ecosystem";
import type { StudioUiCtx } from "./components/studio/studio-ui-ctx";
import { StudioAuthAndOnboardingGate } from "./components/studio/StudioAuthAndOnboardingGate";
import { StudioAgentSidebarPane } from "./components/studio/StudioAgentSidebarPane";
import { StudioAgentCenterPane } from "./components/studio/StudioAgentCenterPane";
import { StudioAgentInspectorPane } from "./components/studio/StudioAgentInspectorPane";
import { StudioSecondaryPagesSwitch } from "./components/studio/StudioSecondaryPagesSwitch";
import { StudioModalsHost } from "./components/studio/StudioModalsHost";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { StudioTopBanners } from "./features/servers/ServerQuotaExceededBanner";
import { getCriativoDesktopBridge } from "./types/desktop-bridge";
import { DetachedBrowserWindowView } from "./features/browser/DetachedBrowserWindowView";
import { I18nProvider } from "./i18n/I18nContext";

function isDetachedBrowserRoute(): boolean {
  if (typeof window === "undefined") return false;
  const sp = new URLSearchParams(window.location.search);
  return sp.get("detachedBrowser") === "1" || sp.get("browserPip") === "1";
}

export function App() {
  if (isDetachedBrowserRoute()) {
    return <DetachedBrowserWindowView />;
  }
  return <StudioApp />;
}

function StudioApp() {
  const state = useStudioState();
  const boot = useStudioBootstrap(state);
  useStudioWebSocketSync(state, boot);
  const serverActions = useStudioServerActions(state, boot);
  const nav = useStudioTabsAndNavigation(state, boot);
  const derived = useStudioDerivedData(state);
  const chatSend = useChatSendActions(state, boot, derived);
  const threadActions = useThreadQueueAndChannelActions(state, boot, derived, nav);
  const { abortCuaNow } = usePhase37Ecosystem(state, boot, nav);
  const notificationCenter = useStudioNotificationCenter({
    nativeLevel: state.userSettings.notificacoes.notificacao_nativa_nivel ?? "all",
    onSelectAgent: (agId) => {
      state.setActiveSection("agentes");
      nav.handleSelectAgent(agId);
    },
  });

  const ctx: StudioUiCtx = {
    state,
    boot,
    serverActions,
    nav,
    derived,
    chatSend,
    threadActions,
  };

  const {
    activeSection,
    setActiveSection,
    uso,
    setProvedores,
    setUso,
    whatsappStatus,
    setWhatsappModalOpen,
    openSettings,
    setHelpModalOpen,
    servers,
    activeServerId,
    serverQuota,
    setNewLocalModalOpen,
    setNewRemoteModalOpen,
    setJoinServerModalOpen,
    setServerSettingsTarget,
    userSettings,
    wsConnected,
    sidebarOpen,
    setSidebarOpen,
    focusMode,
    setFocusMode,
    isAppBooting,
    licenseStatus,
    onboarding,
    splashDismissed,
    splashStage,
    setSplashDismissed,
  } = state;

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const unsubDesktop = getCriativoDesktopBridge()?.onOpenCommandPalette?.(() => {
      setCommandPaletteOpen(true);
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unsubDesktop?.();
    };
  }, []);

  const splashNode = !splashDismissed ? (
    <StudioSplashPreloader
      loading={isAppBooting}
      initialStage={splashStage}
      onRevealComplete={() => setSplashDismissed(true)}
    />
  ) : null;

  const isGated =
    isAppBooting ||
    (licenseStatus && !licenseStatus.valid) ||
    (onboarding && !onboarding.onboarding_concluido);

  return (
    <I18nProvider locale={userSettings.aparencia.idioma}>
      {isGated ? (
        <StudioAuthAndOnboardingGate ctx={ctx} />
      ) : (
        <div className="h-screen w-screen overflow-hidden bg-studio-frame text-studio-primary flex">
        <WorkspaceRail
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          quotaPercent={uso?.provedores?.[0]?.janelas?.[0]?.restante_percentual ?? 100}
          uso={uso}
          onRefreshUsage={async () => {
            const [provList, usageSnap] = await Promise.all([
              daemonApi.listProvidersStatus(true),
              daemonApi.getProvidersUsage(true),
            ]);
            setProvedores(provList);
            setUso(usageSnap);
          }}
          whatsappStatus={whatsappStatus}
          pendingCount={derived.pendingCount + derived.runningCount}
          onOpenWhatsAppModal={() => setWhatsappModalOpen(true)}
          onOpenSettings={() => openSettings()}
          onOpenHelp={() => setHelpModalOpen(true)}
          servers={servers}
          activeServerId={activeServerId}
          serverQuota={serverQuota}
          onSelectServer={(sid) => void serverActions.handleSwitchServer(sid)}
          onPauseServer={(sid) => serverActions.handlePauseServer(sid)}
          onResumeServer={(sid) => serverActions.handleResumeServer(sid)}
          onOpenNewLocalServer={() => setNewLocalModalOpen(true)}
          onOpenNewRemoteServer={() => setNewRemoteModalOpen(true)}
          onOpenJoinServer={() => setJoinServerModalOpen(true)}
          onOpenServerSettings={(srv) => setServerSettingsTarget(srv)}
          onOpenDisplaySettings={() => openSettings("aparencia")}
        />

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {userSettings.comportamento.exibir_dynamic_island !== false ? (
            <DynamicIsland
              wsConnected={wsConnected}
              runningCount={derived.runningCount}
              pendingCount={derived.pendingCount}
              awaitingApprovalCount={derived.awaitingApprovalCount}
              whatsappStatus={whatsappStatus}
              onOpenWhatsAppModal={() => setWhatsappModalOpen(true)}
              onOpenVaultModal={() => setActiveSection("conexoes")}
              tabs={derived.dynamicIslandTabs}
              activeTabId={derived.headerActiveTabId}
              onSelectTab={nav.handleSelectTab}
              onCloseTab={nav.handleCloseTab}
              onNewTopic={() => void nav.handleCreateNewTopic()}
              onNewTab={() => void nav.handleCreateNewTopic()}
              sidebarCollapsed={!sidebarOpen}
              onToggleSidebar={() => {
                setSidebarOpen((s) => {
                  const next = !s;
                  serverActions.persistLayoutWidths({ sidebar_open: next, focus_mode: false });
                  if (next) setFocusMode(false);
                  return next;
                });
              }}
              focusMode={focusMode}
              onToggleFocusMode={serverActions.handleToggleFocusMode}
              onNavigateBack={() => nav.stepHistoryTab(-1)}
              onNavigateForward={() => nav.stepHistoryTab(1)}
              notifications={notificationCenter.notifications}
              onMarkAllNotificationsRead={notificationCenter.markAllRead}
              onClearNotifications={notificationCenter.clearAll}
              onSelectNotification={(item) => {
                if (item.agentId) {
                  setActiveSection("agentes");
                  nav.handleSelectAgent(item.agentId);
                }
              }}
              cuaStatus={state.cuaStatus}
              onAbortCua={abortCuaNow}
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
              studioTheme={userSettings.aparencia.tema}
              onToggleTheme={serverActions.handleToggleTheme}
            />
          ) : (
            <div className="h-[36px] shrink-0 border-b border-studio bg-studio-frame px-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSidebarOpen((s) => !s)}
                aria-label="Alternar barra lateral"
                className="inline-flex items-center gap-1.5 rounded-lg bg-studio-surface px-2.5 py-1 text-[11.5px] font-medium text-studio-secondary hover:bg-studio-control-active"
              >
                <PanelLeft className="h-3.5 w-3.5 text-studio-info" />
                <span>{sidebarOpen ? "Recolher barra" : "Mostrar barra"}</span>
              </button>
              <div className="flex items-center gap-1.5">
                <AnimatedThemeToggler
                  theme={userSettings.aparencia.tema}
                  onToggle={serverActions.handleToggleTheme}
                />
                <button
                  type="button"
                  onClick={() => openSettings()}
                  aria-label="Abrir configurações"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-studio-surface px-2.5 py-1 text-[11.5px] font-medium text-studio-secondary hover:bg-studio-control-active"
                >
                  <Settings className="h-3.5 w-3.5 text-studio-muted" />
                  <span>Configurações</span>
                </button>
              </div>
            </div>
          )}

          <StudioTopBanners
            quota={serverQuota}
            whatsNew={state.whatsNew}
            updateStatus={state.updateStatus}
            onProvidersUpdated={(list) => setProvedores(list)}
            onOpenUpdatesSettings={() => openSettings("atualizacoes")}
            onSyncLicense={() => serverActions.handleSyncLicenseNow(false)}
            onManageServers={() => window.dispatchEvent(new CustomEvent("criativo:open-server-switcher"))}
          />

          <main className="flex-1 min-h-0 flex overflow-hidden">
            {activeSection === "agentes" && (
              <>
                <StudioAgentSidebarPane ctx={ctx} />
                <StudioAgentCenterPane ctx={ctx} />
                <StudioAgentInspectorPane ctx={ctx} />
              </>
            )}

            <StudioSecondaryPagesSwitch ctx={ctx} />
          </main>
        </div>

        <StudioModalsHost ctx={ctx} />
        <CommandPaletteModal
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          onSelectSection={setActiveSection}
          onSelectAgent={(agenteId) => {
            setActiveSection("agentes");
            nav.handleSelectAgent(agenteId);
          }}
          onOpenSettings={() => openSettings()}
          onToggleFocusMode={serverActions.handleToggleFocusMode}
        />
        </div>
      )}
      {splashNode}
      <StudioTooltipLayer />
    </I18nProvider>
  );
}
