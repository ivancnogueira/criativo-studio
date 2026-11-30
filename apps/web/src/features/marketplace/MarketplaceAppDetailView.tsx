import type React from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import {
  AppBrandIcon as RawAppBrandIcon,
  CarbonSelect,
  SlidingTabs,
} from "../../components/ui/CarbonControls";
import { daemonApi } from "../../services/websocket-client";
import { GithubPagesPublishCard } from "./GithubPagesPublishCard";
import {
  formatPlatformAvailabilityNotice,
  isAppCompatibleWithCurrentPlatform,
  resolveEffectiveAuthFlows,
  type AppBrandIconCompatProps,
} from "./marketplace-helpers";
import type { MarketplacePageController, MarketplacePageProps } from "./useMarketplacePageController";

const AppBrandIcon: React.ComponentType<AppBrandIconCompatProps> = RawAppBrandIcon;

export function MarketplaceAppDetailView({
  ctrl,
  props,
}: {
  ctrl: MarketplacePageController;
  props: MarketplacePageProps;
}) {
  const { onTryPromptInChat } = props;
  const {
    setExpandedCategory,
    setSelectedAppSlug,
    appDetail,
    appAccounts,
    nativeAccounts,
    selectedNativeContaId,
    nativeCreatingNew,
    testingContaId,
    activeFlowIndex,
    setActiveFlowIndex,
    fieldValues,
    setFieldValues,
    contaRotuloInput,
    setContaRotuloInput,
    clientIdOverride,
    setClientIdOverride,
    connectBusy,
    connectFeedback,
    accessFeedback,
    localInstructions,
    accessServerId,
    accessMode,
    setAccessMode,
    accessAgents,
    agentSelectOptions,
    setAccessAgents,
    tryTargetAgentId,
    setTryTargetAgentId,
    unlockedAgents,
    loadCatalogAndApps,
    selectNativeAccount,
    handleStartNewNativeAccount,
    handleConnectAppFlow,
    handleTestNativeAccount,
    handleDeleteNativeAccount,
    handleApplyAgentAccess,
  } = ctrl;

  if (!appDetail) return null;
  const flows = resolveEffectiveAuthFlows(appDetail);
  const activeFlow = flows[activeFlowIndex] ?? flows[0];
  const platformCompatible = isAppCompatibleWithCurrentPlatform(appDetail.platforms);
  const platformNotice = !platformCompatible
    ? formatPlatformAvailabilityNotice(appDetail.platforms)
    : null;
  const macOnly =
    appDetail.platforms?.length === 1 && appDetail.platforms[0] === "darwin";
  const hasConnected = appAccounts.length > 0 || nativeAccounts.length > 0;
  const selectedNativeAcc =
    (!nativeCreatingNew
      ? nativeAccounts.find((a) => a.conta_id === selectedNativeContaId)
      : undefined) ?? null;

  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb da Loja" className="flex items-center gap-2 text-[12px] text-studio-muted">
        <button
          type="button"
          onClick={() => setSelectedAppSlug(null)}
          className="text-studio-info hover:text-studio-primary"
        >
          Apps
        </button>
        <span>&gt;</span>
        <button
          type="button"
          onClick={() => {
            setExpandedCategory(appDetail.category);
            setSelectedAppSlug(null);
          }}
          className="text-studio-info hover:text-studio-primary"
        >
          {appDetail.category}
        </button>
        <span>&gt;</span>
        <span className="text-studio-primary">{appDetail.name}</span>
      </nav>

      <section className="space-y-4 rounded-[14px] border border-studio bg-studio-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <AppBrandIcon
              slug={appDetail.slug}
              name={appDetail.name}
              logoPath={appDetail.logoPath}
              size={48}
            />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[28px] font-semibold leading-[1.2] text-studio-primary">
                  {appDetail.name}
                </h1>
                {appDetail.verified && (
                  <span className="rounded-full bg-studio-success/15 px-2.5 py-0.5 text-[12px] font-semibold text-studio-success">
                    Verificado
                  </span>
                )}
                {macOnly && (
                  <span className="rounded-full border border-studio bg-studio-control px-2.5 py-0.5 text-[11px] font-medium text-studio-muted">
                    macOS
                  </span>
                )}
              </div>
              <p className="text-[12px] text-studio-muted">
                {appDetail.creatorName} · {appDetail.category}
              </p>
              <p className="text-[14px] text-studio-secondary">{appDetail.description}</p>
            </div>
          </div>

          {activeFlow && (
            <div className="flex items-center gap-2">
              {appDetail.isNative && hasConnected && !nativeCreatingNew && (
                <button
                  type="button"
                  disabled={connectBusy}
                  onClick={handleStartNewNativeAccount}
                  className="rounded-full border border-studio bg-studio-control px-4 py-2 text-[13px] font-semibold text-studio-primary hover:bg-studio-control-hover"
                >
                  + Adicionar outra conta
                </button>
              )}
              <button
                type="button"
                disabled={connectBusy || !platformCompatible}
                title={platformNotice ?? undefined}
                onClick={() => void handleConnectAppFlow(activeFlow)}
                className="studio-btn-primary px-5 py-2 text-[14px] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {appDetail.isNative && selectedNativeAcc
                  ? "Atualizar e validar"
                  : hasConnected
                    ? "Adicionar outra conta"
                    : "Conectar aplicativo"}
              </button>
            </div>
          )}
        </div>

        {platformNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[10px] border border-studio-warning/40 bg-studio-warning/10 px-3.5 py-2.5 text-[13px] font-medium text-studio-warning"
          >
            <AlertTriangle size={16} className="shrink-0" />
            <span>
              {platformNotice}. A conexão automática está desabilitada neste sistema operacional.
            </span>
          </div>
        )}

        {flows.length > 1 && (
          <SlidingTabs<string>
            ariaLabel="Fluxos de autenticação suportados"
            value={activeFlow?.id ?? "0"}
            onChange={(flowId) => {
              const idx = flows.findIndex((f) => f.id === flowId);
              if (idx >= 0) setActiveFlowIndex(idx);
            }}
            tabs={flows.map((f) => ({ id: f.id, label: f.label }))}
          />
        )}

        {activeFlow && (
          <div className="space-y-4 rounded-[12px] border border-studio bg-studio-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <span className="text-[14px] font-semibold text-studio-primary">
                  {activeFlow.label}
                </span>
                {activeFlow.description && (
                  <p className="text-[12px] text-studio-muted">{activeFlow.description}</p>
                )}
              </div>
              {activeFlow.kind === "oauth" && (
                <button
                  type="button"
                  disabled={connectBusy || !platformCompatible}
                  title={platformNotice ?? undefined}
                  onClick={() => void handleConnectAppFlow(activeFlow)}
                  className="studio-btn-primary px-4 py-1.5 text-[14px] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Autenticar no navegador
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[12px] font-semibold text-studio-muted">
                  Rótulo da conta
                </label>
                <input
                  type="text"
                  value={contaRotuloInput}
                  onChange={(e) => setContaRotuloInput(e.target.value)}
                  placeholder={`Conta ${Math.max(appAccounts.length, nativeAccounts.length) + 1}`}
                  className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 text-[14px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                />
              </div>
              {(activeFlow.fields ?? []).map((fld) => {
                const maskedStored = selectedNativeAcc?.campos_mascarados?.[fld.key];
                return (
                  <div key={fld.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[12px] font-semibold text-studio-muted">
                        {fld.label}
                      </label>
                      {maskedStored && (
                        <span className="rounded-full bg-studio-success/15 px-2 py-0.5 text-[10px] font-semibold text-studio-success">
                          Salvo no Cofre ({maskedStored})
                        </span>
                      )}
                    </div>
                    <input
                      type={fld.secret ? "password" : "text"}
                      value={fieldValues[fld.key] ?? ""}
                      onChange={(e) =>
                        setFieldValues((prev) => ({ ...prev, [fld.key]: e.target.value }))
                      }
                      placeholder={
                        maskedStored
                          ? `Salvo (${maskedStored}) — deixe vazio para manter`
                          : fld.placeholder ?? ""
                      }
                      className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 font-mono text-[12px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                    />
                  </div>
                );
              })}
            </div>

            {activeFlow.kind === "oauth" && (
              <details className="rounded-[8px] border border-studio bg-studio-control/60 px-3 py-2">
                <summary className="cursor-pointer select-none text-[12px] font-medium text-studio-muted hover:text-studio-primary">
                  Client ID personalizado (opcional)
                </summary>
                <div className="mt-2 space-y-1">
                  <input
                    type="text"
                    value={clientIdOverride}
                    onChange={(e) => setClientIdOverride(e.target.value)}
                    placeholder="Informe um OAuth Client ID próprio se o provedor não suportar DCR/CIMD"
                    className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 font-mono text-[12px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                  />
                  <p className="text-[11px] text-studio-muted">
                    Útil para provedores sem registro dinâmico automático (ex.: GitHub OAuth ou aplicativos privados).
                  </p>
                </div>
              </details>
            )}

            {activeFlow.kind !== "oauth" && (
              <div className="flex items-center justify-end gap-2">
                {activeFlow.helpUrl && (
                  <a
                    href={activeFlow.helpUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] text-studio-info hover:underline"
                  >
                    {activeFlow.docsLabel || "Abrir documentação"} <ExternalLink size={12} />
                  </a>
                )}
                <button
                  type="button"
                  disabled={connectBusy || !platformCompatible}
                  title={platformNotice ?? undefined}
                  onClick={() => void handleConnectAppFlow(activeFlow)}
                  className="rounded-full border border-studio bg-studio-control px-4 py-1.5 text-[14px] font-semibold text-studio-primary hover:bg-studio-control-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {activeFlow.kind === "none"
                    ? connectBusy
                      ? "Conectando..."
                      : "Conectar e sondar ferramentas"
                    : connectBusy
                      ? "Testando..."
                      : "Testar conexão"}
                </button>
              </div>
            )}

            {localInstructions.length > 0 && (
              <ol className="list-decimal space-y-1 pl-5 text-[12px] text-studio-secondary">
                {localInstructions.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            )}

            {connectFeedback && (
              <p
                className={`text-[12px] font-semibold ${
                  connectFeedback.ok ? "text-studio-success" : "text-studio-danger"
                }`}
              >
                {connectFeedback.text}
              </p>
            )}
          </div>
        )}
      </section>

      {nativeAccounts.length > 0 && (
        <section className="space-y-3 rounded-[14px] border border-studio bg-studio-surface p-6">
          <h2 className="text-[20px] font-semibold text-studio-primary">Contas conectadas</h2>
          {nativeAccounts.map((acc) => {
            const isSelected = !nativeCreatingNew && selectedNativeContaId === acc.conta_id;
            const isTesting = testingContaId === acc.conta_id;
            const handleLabel = acc.perfil_conectado?.username
              ? `@${acc.perfil_conectado.username}`
              : acc.campos_visiveis?.IG_USER_ID || acc.campos_visiveis?.META_WABA_ID || "";
            return (
              <div
                key={acc.conta_id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-[10px] border p-4 ${
                  isSelected
                    ? "border-studio-info/60 bg-studio-info/10"
                    : "border-studio bg-studio-canvas"
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[14px] font-semibold text-studio-primary">
                      {acc.conta_rotulo || "Conta"}
                    </p>
                    {handleLabel && (
                      <span className="font-mono text-[12px] text-studio-info">{handleLabel}</span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        acc.testado_ok
                          ? "bg-studio-success/15 text-studio-success"
                          : acc.ultimo_erro
                            ? "bg-studio-danger/15 text-studio-danger"
                            : "bg-studio-warning/15 text-studio-warning"
                      }`}
                    >
                      {acc.testado_ok
                        ? "Conectada"
                        : acc.ultimo_erro
                          ? "Falha na validação"
                          : "Salva no Cofre"}
                    </span>
                  </div>
                  <p className="text-[12px] text-studio-muted">
                    {acc.perfil_conectado?.followers_count != null
                      ? `${acc.perfil_conectado.followers_count} seguidores · ${acc.perfil_conectado.media_count ?? 0} mídias · `
                      : ""}
                    Acesso:{" "}
                    {acc.acesso?.mode === "agents"
                      ? `${acc.acesso.agentIds.length} Criativo(s) liberado(s)`
                      : "Todos os Criativos"}
                  </p>
                  {acc.ultimo_erro && (
                    <p className="text-[11px] text-studio-danger">{acc.ultimo_erro}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => selectNativeAccount(acc)}
                    className="rounded-full border border-studio bg-studio-control px-3 py-1.5 text-[12px] font-semibold text-studio-primary hover:bg-studio-control-hover"
                  >
                    {isSelected ? "Editando" : "Selecionar"}
                  </button>
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => void handleTestNativeAccount(acc.conta_id)}
                    className="rounded-full border border-studio bg-studio-control px-3 py-1.5 text-[12px] font-semibold text-studio-primary hover:bg-studio-control-hover disabled:opacity-50"
                  >
                    {isTesting ? "Testando..." : "Testar conexão"}
                  </button>
                  <button
                    type="button"
                    disabled={connectBusy}
                    onClick={() => void handleDeleteNativeAccount(acc.conta_id)}
                    className="rounded-full border border-studio-danger/40 bg-studio-danger/10 px-3 py-1.5 text-[12px] font-semibold text-studio-danger hover:bg-studio-danger/20"
                  >
                    Desconectar conta
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {appAccounts.length > 0 && (
        <section className="space-y-3 rounded-[14px] border border-studio bg-studio-surface p-6">
          <h2 className="text-[20px] font-semibold text-studio-primary">Contas conectadas</h2>
          {appAccounts.map((acc, idx) => (
            <div
              key={acc.server.mcp_id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-studio bg-studio-canvas p-4"
            >
              <div>
                <p className="text-[14px] font-semibold text-studio-primary">
                  {acc.contaRotulo || `Conta #${idx + 1}`} (#account-{idx + 1})
                </p>
                <p className="text-[12px] text-studio-muted">
                  {acc.server.qtdFerramentas} ferramentas descobertas ·{" "}
                  {acc.oauthStatus === "lost"
                    ? "Reautenticar"
                    : acc.server.ativo
                      ? "Conectado"
                      : "Inativo"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void daemonApi.testMcpServer(acc.server.mcp_id).then(() => loadCatalogAndApps())
                  }
                  className="rounded-full border border-studio bg-studio-control px-3 py-1.5 text-[12px] font-semibold text-studio-primary hover:bg-studio-control-hover"
                >
                  Testar conexão
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void daemonApi
                      .disconnectMcpOAuth(acc.server.mcp_id)
                      .then(() => daemonApi.deleteMcpServer(acc.server.mcp_id))
                      .then(() => loadCatalogAndApps())
                  }
                  className="rounded-full border border-studio-danger/40 bg-studio-danger/10 px-3 py-1.5 text-[12px] font-semibold text-studio-danger hover:bg-studio-danger/20"
                >
                  Desconectar conta
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {appDetail.slug === "github" && appAccounts.length > 0 && (
        <GithubPagesPublishCard accounts={appAccounts} />
      )}

      <section className="space-y-4 rounded-[14px] border border-studio bg-studio-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold text-studio-primary">Acesso de Criativos</h2>
            <p className="text-[12px] text-studio-muted">
              Defina quais Criativos da sua licença podem usar as ferramentas deste conector no chat e em fluxos.
            </p>
          </div>
          <SlidingTabs<"everyone" | "agents">
            ariaLabel="Controle de acesso por Criativo"
            value={accessMode}
            onChange={setAccessMode}
            tabs={[
              { id: "everyone", label: "Todos os Criativos" },
              { id: "agents", label: "Criativos selecionados" },
            ]}
          />
        </div>
        {accessMode === "agents" && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {unlockedAgents.map((ag) => {
              const checked = accessAgents.includes(ag.agente_id);
              return (
                <label
                  key={ag.agente_id}
                  className="flex cursor-pointer items-center gap-2 rounded-[8px] border border-studio bg-studio-canvas px-3 py-2 text-[14px] text-studio-primary"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setAccessAgents((prev) =>
                        checked
                          ? prev.filter((id) => id !== ag.agente_id)
                          : [...prev, ag.agente_id]
                      )
                    }
                    className="accent-[var(--studio-info)]"
                  />
                  <span className="truncate">{ag.nome}</span>
                </label>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="min-h-[18px]">
            {accessFeedback && (
              <p className="text-[12px] font-semibold text-studio-success">{accessFeedback}</p>
            )}
          </div>
          {(accessServerId || appDetail.isNative) && (
            <button
              type="button"
              onClick={() => void handleApplyAgentAccess()}
              className="studio-btn-primary px-4 py-1.5 text-[14px]"
            >
              Aplicar acesso
            </button>
          )}
        </div>
      </section>

      {appDetail.prompts && appDetail.prompts.length > 0 && (
        <section className="space-y-4 rounded-[14px] border border-studio bg-studio-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[20px] font-semibold text-studio-primary">Experimentar no chat</h2>
            <div className="w-64">
              <CarbonSelect
                ariaLabel="Selecionar Criativo destino para testar prompt"
                value={tryTargetAgentId}
                options={agentSelectOptions}
                onChange={setTryTargetAgentId}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {appDetail.prompts.map((pr, idx) => (
              <div
                key={`${pr.id}-${idx}`}
                className="flex flex-col justify-between gap-3 rounded-[12px] border border-studio bg-studio-canvas p-4"
              >
                <div className="space-y-1">
                  {pr.title && (
                    <p className="text-[14px] font-semibold text-studio-primary">{pr.title}</p>
                  )}
                  <p className="text-[14px] text-studio-muted">{pr.text}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onTryPromptInChat?.(tryTargetAgentId, pr.text)}
                  className="self-start text-[14px] font-semibold text-studio-info hover:underline"
                >
                  Experimentar prompt
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
