import type { ProviderName } from "@criativo/contracts";
import { ConnectorsPage } from "../../features/pages/ConnectorsPage";
import { daemonApi } from "../../services/websocket-client";
import type { StudioUiCtx } from "./studio-ui-ctx";

export function StudioConnectorsSwitchSection({ ctx }: { ctx: StudioUiCtx }) {
  const { state, threadActions } = ctx;
  const {
    onboarding,
    setOnboarding,
    agentes,
    provedores,
    setProvedores,
    setUso,
    setHabilidades,
    conectores,
    setConectores,
    vaultKeys,
    setVaultKeys,
    whatsappStatus,
    setWhatsappModalOpen,
    pendingAuthLink,
    showcaseSites,
    setShowcaseSites,
    servers,
    activeServerId,
  } = state;
  const { handleConnectViaBrowser, handleCancelBrowserSignIn } = threadActions;

  return (
    <ConnectorsPage
      provedores={provedores}
      vaultKeys={vaultKeys}
      whatsappStatus={whatsappStatus}
      agentes={agentes}
      conectores={conectores}
      showcaseSites={showcaseSites}
      onPublishShowcase={async (payload) => {
        const res = await daemonApi.publishShowcaseSite(payload);
        if (res.ok) setShowcaseSites(await daemonApi.listShowcaseSites());
        return res;
      }}
      onReplaceShowcase={async (siteId, payload) => {
        const res = await daemonApi.replaceShowcaseSite(siteId, payload);
        if (res.ok) setShowcaseSites(await daemonApi.listShowcaseSites());
        return res;
      }}
      onDeleteShowcase={async (siteId) => {
        await daemonApi.deleteShowcaseSite(siteId, true);
        setShowcaseSites(await daemonApi.listShowcaseSites());
      }}
      defaultProvider={onboarding?.provedor_selecionado ?? "gemini"}
      onSelectDefaultProvider={async (prov) => {
        setOnboarding(await daemonApi.updateOnboarding({ provedor_selecionado: prov }));
      }}
      onRefreshProviders={async () => {
        const [provList, usageSnap, connList, skillsList] = await Promise.all([
          daemonApi.listProvidersStatus(true),
          daemonApi.getProvidersUsage(true),
          daemonApi.listConnectors(),
          daemonApi.listSkills(),
        ]);
        setProvedores(provList);
        setUso(usageSnap);
        setConectores(connList);
        setHabilidades(skillsList);
      }}
      onTogglePool={async (prov, habilitado, estrategia) => {
        const nextProvs = await daemonApi.setProviderPool(prov, {
          habilitado,
          ...(estrategia ? { estrategia } : {}),
        });
        setProvedores(nextProvs);
        setUso(await daemonApi.getProvidersUsage(true));
      }}
      onSetAccountActive={async (prov, contaId) => {
        setProvedores(await daemonApi.setProviderPool(prov, { conta_em_uso: contaId }));
        void daemonApi.getProvidersUsage(true).then(setUso).catch(() => {});
      }}
      onToggleAccountExcluded={async (prov, contaId, exclude) => {
        const currentExcl = provedores.find((p) => p.provedor === prov)?.pool?.contas_excluidas ?? [];
        const nextExcl = exclude
          ? Array.from(new Set([...currentExcl, contaId]))
          : currentExcl.filter((id) => id !== contaId);
        setProvedores(await daemonApi.setProviderPool(prov, { contas_excluidas: nextExcl }));
        void daemonApi.getProvidersUsage(true).then(setUso).catch(() => {});
      }}
      onSetModelsVisibility={async (prov, hiddenIds) => {
        setProvedores(await daemonApi.setProviderModelsVisibility(prov, hiddenIds));
      }}
      onConnectProviderViaBrowser={handleConnectViaBrowser}
      onCancelProviderBrowserSignIn={handleCancelBrowserSignIn}
      pendingAuthUrl={pendingAuthLink}
      activeServerName={servers.find((s) => s.server_id === activeServerId)?.nome ?? "Servidor Principal"}
      activeServerKind={servers.find((s) => s.server_id === activeServerId)?.kind ?? "primary"}
      onSubmitManualOAuthCallback={async (prov, callbackUrl) => {
        const relay = await daemonApi.enviarCallbackOAuthManual(prov, callbackUrl);
        if (!relay.ok) throw new Error(relay.erro ?? "Não foi possível entregar o callback OAuth.");
      }}
      onAddProviderAccount={async (prov, payload) => {
        const res = await daemonApi.addProviderAccount(prov, payload);
        setProvedores(res.provedores);
        setUso(await daemonApi.getProvidersUsage(true));
      }}
      onRemoveProviderAccount={async (prov, contaId) => {
        setProvedores(await daemonApi.removeProviderAccount(prov, contaId));
        void daemonApi.getProvidersUsage(true).then(setUso).catch(() => {});
      }}
      onConfigureConnector={async (conectorId, payload) => {
        const res = await daemonApi.configureConnector(conectorId, payload);
        setConectores(res.conectores);
        setVaultKeys(await daemonApi.getVaultStatus());
      }}
      onTestConnector={(conectorId) => daemonApi.testConnector(conectorId)}
      onConnectProvider={async (prov: ProviderName, key?: string) => {
        await daemonApi.connectProvider(prov, key);
        setProvedores(await daemonApi.listProvidersStatus(false));
        setUso(await daemonApi.getProvidersUsage(true));
      }}
      onDisconnectProvider={async (prov: ProviderName) => {
        await daemonApi.disconnectProvider(prov);
        setProvedores(await daemonApi.listProvidersStatus(false));
        setUso(await daemonApi.getProvidersUsage(true));
      }}
      onSaveVaultSecret={async (chave, valor) => {
        await daemonApi.saveVaultSecret(chave, valor);
        setVaultKeys(await daemonApi.getVaultStatus());
        setConectores(await daemonApi.listConnectors());
        void daemonApi.listProvidersStatus(false).then(setProvedores).catch(() => {});
      }}
      onUpdateVaultSecret={async (payload) => {
        await daemonApi.updateVaultSecret(payload);
        setVaultKeys(await daemonApi.getVaultStatus());
        setConectores(await daemonApi.listConnectors());
        void daemonApi.listProvidersStatus(false).then(setProvedores).catch(() => {});
      }}
      onDeleteVaultSecret={async (chave) => {
        await daemonApi.deleteVaultSecret(chave);
        setVaultKeys(await daemonApi.getVaultStatus());
        setConectores(await daemonApi.listConnectors());
        void daemonApi.listProvidersStatus(false).then(setProvedores).catch(() => {});
      }}
      onOpenWhatsAppModal={() => setWhatsappModalOpen(true)}
      onReopenOnboarding={async () => {
        setOnboarding(await daemonApi.updateOnboarding({ onboarding_concluido: false }));
      }}
    />
  );
}
