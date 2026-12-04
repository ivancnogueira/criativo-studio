import { SettingsModal, applyUserSettingsToDocument } from "../../features/settings/SettingsModal";
import { daemonApi } from "../../services/websocket-client";
import type { StudioUiCtx } from "./studio-ui-ctx";

export function StudioSettingsSwitchSection({ ctx }: { ctx: StudioUiCtx }) {
  const { state, serverActions, nav } = ctx;
  const {
    setOnboarding,
    setActiveSection,
    agentes,
    setAgentes,
    canais,
    setArquivos,
    deletedNativeAgents,
    userSettings,
    setUserSettings,
    sidebarLayout,
    browserStatus,
    browserProfiles,
    setBrowserProfiles,
    browserProxies,
    setBrowserProxies,
    storageUsage,
    setStorageUsage,
    whatsNew,
    setWhatsNew,
    licenseStatus,
    setLicenseStatus,
    servers,
    activeServerId,
    updateStatus,
    setUpdateStatus,
    settingsInitialTab,
    closeSettings,
  } = state;
  const {
    handleApplyUpdate,
    handleForceRestartUpdate,
    handleInstallUpdateWhenIdle,
    handleResetLayoutWidths,
    handleSyncLicenseNow,
  } = serverActions;
  const { handleSelectAgent, handleRestoreDeletedAgent, handleRestoreAllDeletedAgents } = nav;

  return (
    <SettingsModal
      variant="page"
      open={true}
      initialTab={settingsInitialTab}
      settings={userSettings}
      storageUsage={storageUsage}
      whatsNew={whatsNew}
      browserProfiles={browserProfiles}
      browserProxies={browserProxies}
      browserStatus={browserStatus}
      agentes={agentes}
      canais={canais}
      onClose={closeSettings}
      onSaveSettings={async (nextSettings) => {
        const saved = await daemonApi.updateUserSettings(nextSettings);
        setUserSettings(saved);
        applyUserSettingsToDocument(saved);
      }}
      onRefreshStorage={async () => {
        setStorageUsage(await daemonApi.getStorageUsage());
      }}
      onClearStorage={async (category) => {
        const res = await daemonApi.clearStorageCategory(category);
        setStorageUsage(res.snapshot);
      }}
      onDeleteStorageFile={async (arquivoId) => {
        const res = await daemonApi.deleteStorageFile(arquivoId);
        setStorageUsage(res.snapshot);
        setArquivos(await daemonApi.listFiles());
      }}
      onCheckUpdates={async () => {
        const [wn, up] = await Promise.all([
          daemonApi.getWhatsNew().catch(() => null),
          daemonApi.verificarAtualizacoes().catch(() => null),
        ]);
        if (wn) setWhatsNew(wn);
        if (up) setUpdateStatus(up);
      }}
      updateStatus={updateStatus}
      activeServerName={servers.find((s) => s.server_id === activeServerId)?.nome ?? "Servidor Principal"}
      onApplyUpdate={handleApplyUpdate}
      onRestartForUpdate={handleForceRestartUpdate}
      onInstallWhenIdle={handleInstallUpdateWhenIdle}
      onResetLayoutWidths={handleResetLayoutWidths}
      pinnedAgentIds={sidebarLayout?.pins ?? []}
      onReopenSetupAssistant={async () => {
        const res = await daemonApi.setSetupAssistantState("reopen");
        setOnboarding(res.onboarding);
        setAgentes(await daemonApi.listAgents({ includeSetup: true }));
        setActiveSection("agentes");
        handleSelectAgent("assistente_setup");
      }}
      deletedNativeAgents={deletedNativeAgents}
      onRestoreDeletedAgent={handleRestoreDeletedAgent}
      onRestoreAllDeletedAgents={handleRestoreAllDeletedAgents}
      licenseStatus={licenseStatus}
      onRefreshLicense={async () => {
        await handleSyncLicenseNow(false);
      }}
      onDeactivateLicenseDevice={async (payload) => {
        const res = await daemonApi.desvincularDispositivoLicenca(payload);
        if (res.status) setLicenseStatus(res.status);
        return res;
      }}
      onCreateBrowserProfile={async (input) => {
        await daemonApi.createBrowserProfile(input);
        setBrowserProfiles(await daemonApi.listBrowserProfiles());
      }}
      onUpdateBrowserProfile={async (perfilId, patch) => {
        await daemonApi.updateBrowserProfile(perfilId, patch);
        setBrowserProfiles(await daemonApi.listBrowserProfiles());
      }}
      onOpenBrowserProfile={async (perfilId) => {
        await daemonApi.openBrowserProfileWindow(perfilId);
        setBrowserProfiles(await daemonApi.listBrowserProfiles());
      }}
      onClearBrowserProfile={async (perfilId) => {
        await daemonApi.clearBrowserProfile(perfilId);
        setBrowserProfiles(await daemonApi.listBrowserProfiles());
      }}
      onDeleteBrowserProfile={async (perfilId) => {
        await daemonApi.deleteBrowserProfile(perfilId);
        const [nextProfiles, nextAgents] = await Promise.all([
          daemonApi.listBrowserProfiles(),
          daemonApi.listAgents(),
        ]);
        setBrowserProfiles(nextProfiles);
        setAgentes(nextAgents);
      }}
      onSaveBrowserProxy={async (input) => {
        const saved = await daemonApi.saveBrowserProxy(input);
        setBrowserProxies(await daemonApi.listBrowserProxies());
        return saved;
      }}
      onDeleteBrowserProxy={async (proxyId) => {
        await daemonApi.deleteBrowserProxy(proxyId);
        setBrowserProxies(await daemonApi.listBrowserProxies());
      }}
    />
  );
}
