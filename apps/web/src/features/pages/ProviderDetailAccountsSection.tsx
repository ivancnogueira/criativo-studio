import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  UserPlus,
} from "lucide-react";
import {
  ProviderLogo,
} from "../../components/ProviderLogo";
import { SwitchPill, browserConnectLabel } from "./providers-catalog-helpers";
import { ProviderPoolStrategyCard } from "./ProviderPoolStrategyCard";
import type { ProvidersCatalogController } from "./useProvidersCatalogController";

export function ProviderDetailAccountsSection({ ctrl }: { ctrl: ProvidersCatalogController }) {
  const {
    authError,
    onStartBrowserSignIn,
    onCancelBrowserSignIn,
    onConnectApiKey,
    onRefreshProviders,
    onTogglePool,
    onSetAccountActive,
    onToggleAccountExcluded,
    onRemoveAccount,
    onAddManualAccount,
    onSubmitManualOAuthCallback,
    onShowToast,
    selectDetailProvider,
    setModelQuery,
    setEditingKey,
    openAccountMenuId,
    setOpenAccountMenuId,
    manualOpen,
    setManualOpen,
    manualEmail,
    setManualEmail,
    manualLabel,
    setManualLabel,
    manualToken,
    setManualToken,
    installingOpenCode,
    setInstallingOpenCode,
    manualCallbackDraft,
    setManualCallbackDraft,
    sendingManualCallback,
    setSendingManualCallback,
    isRemoteServer,
    detailProvider,
    isBrowserProvider,
    isAuthorizing,
    authLink,
    contas,
    agentCount,
    isDefault,
    statusBadge,
  } = ctrl;
  const [busyAccountAction, setBusyAccountAction] = useState<{
    accountId: string;
    kind: "switch" | "exclude" | "remove";
  } | null>(null);
  const [activatedAccountId, setActivatedAccountId] = useState<string | null>(null);
  if (!detailProvider) return null;

  const excludedIds = new Set(detailProvider.pool?.contas_excluidas ?? []);
  const isAccountUsable = (acc: (typeof contas)[number]) =>
    acc.removendo !== true &&
    acc.token_valido !== false &&
    acc.estado !== "erro" &&
    !excludedIds.has(acc.id);
  const poolCurrentId = detailProvider.pool?.conta_em_uso ?? null;
  const activeAccountId =
    (poolCurrentId && contas.some((c) => c.id === poolCurrentId && isAccountUsable(c))
      ? poolCurrentId
      : null) ??
    contas.find((c) => c.padrao && isAccountUsable(c))?.id ??
    contas.find((c) => isAccountUsable(c))?.id ??
    null;
  return (
    <>
        <button
          type="button"
          onClick={() => {
            selectDetailProvider(null);
            setEditingKey(false);
            setManualOpen(false);
            setOpenAccountMenuId(null);
            setModelQuery("");
          }}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-studio-muted hover:text-studio-primary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Provedores</span>
        </button>

        {/* Cabeçalho do provedor */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="h-11 w-11 rounded-2xl bg-studio-surface border border-studio-strong flex items-center justify-center shrink-0">
              <ProviderLogo provider={detailProvider.provedor} size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h3 className="text-[18px] font-semibold text-studio-primary">
                  {detailProvider.rotulo}
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${statusBadge.cls}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusBadge.dot}`} />
                  {statusBadge.label}
                </span>
              </div>
              <p className="text-[12px] text-studio-muted mt-0.5">
                {isDefault ? "Padrão para novos Criativos · " : ""}
                {agentCount === 0
                  ? "Nenhum Criativo usa"
                  : agentCount === 1
                    ? "1 Criativo usa"
                    : `${agentCount} Criativos usam`}
              </p>
            </div>
          </div>
        </div>

        {/* Seção Contas / Sign-in */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h4 className="text-[13px] font-medium text-studio-primary">
                {isBrowserProvider ? "Contas" : "Sign-in"}
              </h4>
              {isBrowserProvider && contas.length > 0 && (
                <p className="text-[11.5px] text-studio-muted mt-0.5">
                  {contas.length} de 10. Os Criativos compartilham estas contas.
                </p>
              )}
            </div>
            {isBrowserProvider && !isAuthorizing && (
              <button
                type="button"
                onClick={() =>
                  void onStartBrowserSignIn(
                    detailProvider.provedor as "gemini" | "claude" | "openai"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3 py-1.5 text-[12px] font-medium text-studio-primary transition-colors"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Adicionar conta</span>
              </button>
            )}
          </div>

          {authError && (
            <div className="rounded-xl bg-studio-danger/15 border border-studio-danger/30 px-3.5 py-2.5 text-[12px] text-studio-danger">
              {authError}
            </div>
          )}

          <div className="rounded-2xl bg-studio-surface border border-studio divide-y divide-studio">
            {isAuthorizing ? (
              <div className="px-4 py-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="text-[13px] font-medium text-studio-primary">Conectando</div>
                    <p className="text-[11.5px] text-studio-muted">
                      {isRemoteServer
                        ? "Conclua o login no navegador do seu computador; a ponte local enviará a sessão automaticamente para este servidor."
                        : "Conclua o login se uma página do navegador abrir."}
                    </p>
                    {authLink && (
                      <a
                        href={authLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-studio-info hover:text-studio-primary underline pt-0.5"
                      >
                        <span>Abrir login aqui</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {onCancelBrowserSignIn && (
                      <button
                        type="button"
                        onClick={() =>
                          void onCancelBrowserSignIn(
                            detailProvider.provedor as "gemini" | "claude" | "openai"
                          )
                        }
                        className="rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3 py-1.5 text-[12px] font-medium text-studio-secondary"
                      >
                        Cancelar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const targetProv = detailProvider.provedor as
                          | "gemini"
                          | "claude"
                          | "openai";
                        await onCancelBrowserSignIn?.(targetProv);
                        void onStartBrowserSignIn(targetProv);
                      }}
                      className="rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3 py-1.5 text-[12px] font-medium text-studio-primary"
                    >
                      Reiniciar
                    </button>
                  </div>
                </div>

                {isRemoteServer &&
                  (detailProvider.provedor === "openai" || detailProvider.provedor === "claude") &&
                  onSubmitManualOAuthCallback && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const clean = manualCallbackDraft.trim();
                        if (!clean) return;
                        setSendingManualCallback(true);
                        try {
                          await onSubmitManualOAuthCallback(
                            detailProvider.provedor as "claude" | "openai",
                            clean
                          );
                          setManualCallbackDraft("");
                          onShowToast("Retorno OAuth encaminhado ao servidor remoto.");
                        } catch (err) {
                          onShowToast(
                            err instanceof Error ? err.message : "Erro ao encaminhar URL de retorno."
                          );
                        } finally {
                          setSendingManualCallback(false);
                        }
                      }}
                      className="pt-2.5 border-t border-studio flex flex-col sm:flex-row gap-2 items-stretch sm:items-center"
                    >
                      <input
                        type="text"
                        value={manualCallbackDraft}
                        onChange={(e) => setManualCallbackDraft(e.target.value)}
                        placeholder="Plano B: se o navegador parar em http://127.0.0.1:..., cole a URL aqui"
                        className="flex-1 rounded-xl bg-studio-frame border border-studio-strong px-3 py-1.5 text-[11.5px] text-studio-primary placeholder:text-studio-dim"
                      />
                      <button
                        type="submit"
                        disabled={sendingManualCallback || !manualCallbackDraft.trim()}
                        className="rounded-xl bg-studio-control hover:bg-studio-control-hover disabled:opacity-50 border border-studio-strong px-3 py-1.5 text-[11.5px] font-medium text-studio-primary shrink-0"
                      >
                        {sendingManualCallback ? "Enviando..." : "Enviar retorno"}
                      </button>
                    </form>
                  )}
              </div>
            ) : isBrowserProvider ? (
              contas.length > 0 ? (
                <>
                  {detailProvider.pool && onTogglePool && (
                    <>
                      <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-studio-primary">
                            Agrupar contas
                          </div>
                          <p className="text-[11.5px] text-studio-muted mt-0.5 leading-relaxed">
                            {(detailProvider.pool.estrategia ?? "fill_first") === "spread"
                              ? "Os Criativos distribuem o trabalho entre as contas com maior folga de cota."
                              : "Os Criativos usam uma conta até ela chegar perto de um limite de uso e depois a conta cujo limite reinicia primeiro."}
                          </p>
                        </div>
                        <SwitchPill
                          checked={detailProvider.pool.habilitado}
                          onChange={() =>
                            void onTogglePool(
                              detailProvider.provedor,
                              !detailProvider.pool?.habilitado
                            )
                          }
                          ariaLabel="Agrupar contas"
                        />
                      </div>
                      {detailProvider.pool.habilitado && contas.length > 1 && (
                        <ProviderPoolStrategyCard
                          strategy={detailProvider.pool.estrategia ?? "fill_first"}
                          onChangeStrategy={async (nextStrategy) => {
                            await onTogglePool(detailProvider.provedor, true, nextStrategy);
                          }}
                        />
                      )}
                    </>
                  )}

                  {contas.map((acc) => {
                    const isDraining = acc.removendo === true;
                    const isExpired = acc.token_valido === false || acc.estado === "erro";
                    const isExcluded = excludedIds.has(acc.id);
                    const isSwitching =
                      busyAccountAction?.accountId === acc.id &&
                      busyAccountAction.kind === "switch";
                    const isExcluding =
                      busyAccountAction?.accountId === acc.id &&
                      busyAccountAction.kind === "exclude";
                    const isRemoving =
                      busyAccountAction?.accountId === acc.id &&
                      busyAccountAction.kind === "remove";
                    const isRowBusy = busyAccountAction?.accountId === acc.id;
                    const isInUse =
                      !isDraining &&
                      !isExpired &&
                      !isExcluded &&
                      activeAccountId === acc.id;
                    const justActivated = activatedAccountId === acc.id && isInUse;
                    const statusLabel = isSwitching
                      ? "Ativando..."
                      : isRemoving
                        ? "Removendo..."
                        : isExcluding
                          ? "Atualizando grupo..."
                          : isDraining
                            ? acc.turnos_ativos && acc.turnos_ativos > 0
                              ? `Encerrando turno (${acc.turnos_ativos})...`
                              : "Encerrando turno..."
                            : isExpired
                              ? "Sessão expirada"
                              : isExcluded
                                ? "Fora do grupo"
                                : isInUse
                                  ? "Padrão"
                                  : "Disponível";
                    const menuOpen = openAccountMenuId === acc.id;

                    return (
                      <div
                        key={acc.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-studio-primary truncate">
                              {acc.email ?? acc.rotulo ?? acc.id}
                            </span>
                            {acc.plano && (
                              <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-studio-control text-studio-muted shrink-0">
                                {acc.plano}
                              </span>
                            )}
                          </div>
                          {acc.grupos_cota.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-studio-muted">
                              {acc.grupos_cota.map((grp) => {
                                const w5h = grp.janela_5h;
                                const wSem = grp.janela_semanal;
                                const pct5h =
                                  typeof w5h?.restante_percentual === "number"
                                    ? Math.max(0, Math.min(100, Math.round(w5h.restante_percentual)))
                                    : null;
                                const pctSem =
                                  typeof wSem?.restante_percentual === "number"
                                    ? Math.max(0, Math.min(100, Math.round(wSem.restante_percentual)))
                                    : null;
                                const availablePcts = [pct5h, pctSem].filter(
                                  (v): v is number => v !== null,
                                );
                                const minPct =
                                  availablePcts.length > 0 ? Math.min(...availablePcts) : 100;
                                const quotaColorCls =
                                  minPct <= 10
                                    ? "text-studio-danger"
                                    : minPct <= 25
                                      ? "text-studio-warning"
                                      : "text-studio-secondary";
                                const quotaSummary =
                                  pct5h !== null && pctSem !== null
                                    ? `5h ${pct5h}% · Sem ${pctSem}%`
                                    : pctSem !== null
                                      ? `${pctSem}% (semanal)`
                                      : pct5h !== null
                                        ? `${pct5h}% (5h)`
                                        : "100%";
                                const resetTitle = [
                                  w5h?.reseta_em_texto ? `5h: ${w5h.reseta_em_texto}` : "",
                                  wSem?.reseta_em_texto ? `Semanal: ${wSem.reseta_em_texto}` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" | ");
                                return (
                                  <span key={grp.nome} title={resetTitle || undefined}>
                                    {grp.nome}:{" "}
                                    <strong className={quotaColorCls}>{quotaSummary}</strong>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 relative">
                          <span
                            className={`inline-flex items-center gap-1 text-[12px] ${
                              isRowBusy
                                ? "rounded-full bg-studio-info/15 px-2.5 py-0.5 font-medium text-studio-info"
                                : isDraining || isExpired
                                  ? "rounded-full bg-studio-warning/15 px-2 py-0.5 font-medium text-studio-warning"
                                  : isInUse
                                    ? "rounded-full bg-studio-accent/15 px-2.5 py-0.5 font-medium text-studio-accent"
                                    : "text-studio-muted"
                            }`}
                          >
                            {isRowBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : justActivated ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : null}
                            <span>{statusLabel}</span>
                          </span>
                          <button
                            type="button"
                            aria-label={`Ações para ${acc.email ?? acc.id}`}
                            onClick={() =>
                              setOpenAccountMenuId(menuOpen ? null : acc.id)
                            }
                            className="h-7 w-7 rounded-lg hover:bg-studio-control-hover flex items-center justify-center text-studio-muted hover:text-studio-primary"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>

                          {menuOpen && (
                            <div className="absolute right-0 top-8 w-48 rounded-xl bg-studio-surface border border-studio-strong shadow-studio-popover p-1 z-30">
                              {onSetAccountActive && !isInUse && !isExcluded && !isExpired && !isDraining && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyAccountAction)}
                                  onClick={async () => {
                                    setOpenAccountMenuId(null);
                                    setBusyAccountAction({ accountId: acc.id, kind: "switch" });
                                    try {
                                      await onSetAccountActive(detailProvider.provedor, acc.id);
                                      setActivatedAccountId(acc.id);
                                      onShowToast("Conta padrão atualizada.");
                                    } catch (err) {
                                      onShowToast(
                                        err instanceof Error ? err.message : "Falha ao trocar conta padrão.",
                                      );
                                    } finally {
                                      setBusyAccountAction(null);
                                    }
                                  }}
                                  className="w-full text-left px-3 py-1.5 rounded-lg text-[12px] text-studio-primary hover:bg-studio-control-hover disabled:opacity-60"
                                >
                                  Usar esta conta agora
                                </button>
                              )}
                              {detailProvider.pool && onToggleAccountExcluded && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyAccountAction)}
                                  onClick={async () => {
                                    setOpenAccountMenuId(null);
                                    setBusyAccountAction({ accountId: acc.id, kind: "exclude" });
                                    try {
                                      await onToggleAccountExcluded(
                                        detailProvider.provedor,
                                        acc.id,
                                        !isExcluded
                                      );
                                      onShowToast(
                                        isExcluded
                                          ? "Conta incluída novamente no grupo."
                                          : "Conta retirada do grupo de alternância.",
                                      );
                                    } catch (err) {
                                      onShowToast(
                                        err instanceof Error ? err.message : "Falha ao atualizar participação da conta no grupo.",
                                      );
                                    } finally {
                                      setBusyAccountAction(null);
                                    }
                                  }}
                                  className="w-full text-left px-3 py-1.5 rounded-lg text-[12px] text-studio-primary hover:bg-studio-control-hover disabled:opacity-60"
                                >
                                  {isExcluding
                                    ? "Atualizando..."
                                    : isExcluded
                                      ? "Incluir no grupo"
                                      : "Tirar do grupo"}
                                </button>
                              )}
                              {onRemoveAccount && (
                                <button
                                  type="button"
                                  disabled={isDraining || Boolean(busyAccountAction)}
                                  onClick={async () => {
                                    setOpenAccountMenuId(null);
                                    setBusyAccountAction({ accountId: acc.id, kind: "remove" });
                                    try {
                                      await onRemoveAccount(detailProvider.provedor, acc.id);
                                      onShowToast("Conta desconectada e removida do CriativoOS.");
                                    } catch (err) {
                                      onShowToast(
                                        err instanceof Error ? err.message : "Falha ao remover a conta.",
                                      );
                                    } finally {
                                      setBusyAccountAction(null);
                                    }
                                  }}
                                  className="w-full text-left px-3 py-1.5 rounded-lg text-[12px] text-studio-danger hover:bg-studio-danger/15 disabled:opacity-45 disabled:cursor-not-allowed"
                                >
                                  {isRemoving
                                    ? "Removendo..."
                                    : isDraining
                                      ? "Encerrando turno..."
                                      : "Remover conta"}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </>
              ) : (
                <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-medium text-studio-primary">Não conectado</div>
                    <p className="text-[11.5px] text-studio-muted mt-0.5">
                      {detailProvider.provedor === "gemini"
                        ? isRemoteServer
                          ? "Autentique sua conta Google pelo navegador do Desktop (salva isoladamente neste servidor) ou cole uma Gemini API Key abaixo."
                          : "Autentique sua conta Google no navegador (o motor Antigravity CLI é preparado automaticamente) ou cole uma Gemini API Key abaixo sem instalar nada."
                        : "Autentique sua conta diretamente no navegador em pasta isolada do Studio."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onStartBrowserSignIn(
                        detailProvider.provedor as "gemini" | "claude" | "openai"
                      )
                    }
                    className="rounded-xl bg-studio-light hover:bg-studio-light-hover text-studio-on-light px-3.5 py-1.5 text-[12px] font-semibold transition-colors shrink-0"
                  >
                    {browserConnectLabel(detailProvider.provedor)}
                  </button>
                </div>
              )
            ) : (
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-studio-primary">
                    {detailProvider.conectado ? "Conectado" : "Não conectado"}
                  </div>
                  <p className="text-[11.5px] text-studio-muted mt-0.5">
                    {detailProvider.provedor === "opencode" && !detailProvider.conectado
                      ? "Instalação automática gratuita (sem conta e sem precisar de Node.js)."
                      : detailProvider.subtitulo}
                  </p>
                </div>
                {detailProvider.provedor === "opencode" && !detailProvider.conectado ? (
                  <button
                    type="button"
                    disabled={installingOpenCode}
                    onClick={async () => {
                      setInstallingOpenCode(true);
                      try {
                        await onConnectApiKey("opencode", "");
                        await onRefreshProviders?.();
                        onShowToast("OpenCode instalado e modelos gratuitos prontos!");
                      } catch (err) {
                        onShowToast(
                          err instanceof Error
                            ? err.message
                            : "Não foi possível instalar o OpenCode automaticamente."
                        );
                      } finally {
                        setInstallingOpenCode(false);
                      }
                    }}
                    className="rounded-xl bg-studio-light hover:bg-studio-light-hover disabled:opacity-60 text-studio-on-light px-3.5 py-1.5 text-[12px] font-semibold transition-colors shrink-0"
                  >
                    {installingOpenCode ? "Instalando..." : "Instalar OpenCode (Grátis)"}
                  </button>
                ) : (
                  onRefreshProviders && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onRefreshProviders();
                        onShowToast(`Status de ${detailProvider.rotulo} atualizado.`);
                      }}
                      className="rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3.5 py-1.5 text-[12px] font-medium text-studio-primary"
                    >
                      Reconectar
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {isBrowserProvider && detailProvider.provedor === "gemini" && onAddManualAccount && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setManualOpen((v) => !v)}
                className="text-[11.5px] text-studio-muted hover:text-studio-primary underline"
              >
                {manualOpen
                  ? "Ocultar importação manual"
                  : "Ambiente sem navegador? Importar token OAuth manualmente"}
              </button>
              {manualOpen && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!manualEmail.trim() || !manualToken.trim()) return;
                    await onAddManualAccount(detailProvider.provedor, {
                      email: manualEmail.trim(),
                      label: manualLabel.trim() || undefined,
                      access_token: manualToken.trim(),
                    });
                    setManualEmail("");
                    setManualLabel("");
                    setManualToken("");
                    setManualOpen(false);
                    onShowToast("Conta OAuth importada para o Studio!");
                  }}
                  className="mt-2 rounded-2xl bg-studio-surface border border-studio p-3.5 grid grid-cols-1 md:grid-cols-4 gap-2"
                >
                  <input
                    id="manual-acc-email"
                    name="manual_acc_email"
                    type="email"
                    required
                    value={manualEmail}
                    onChange={(e) => setManualEmail(e.target.value)}
                    placeholder="E-mail da conta"
                    className="rounded-lg bg-studio-frame border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary"
                  />
                  <input
                    id="manual-acc-label"
                    name="manual_acc_label"
                    type="text"
                    value={manualLabel}
                    onChange={(e) => setManualLabel(e.target.value)}
                    placeholder="Rótulo opcional"
                    className="rounded-lg bg-studio-frame border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary"
                  />
                  <input
                    id="manual-acc-token"
                    name="manual_acc_token"
                    type="password"
                    required
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    placeholder="Access Token OAuth"
                    className="rounded-lg bg-studio-frame border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-studio-success text-white dark:text-[#0D0D0D] px-3 py-1.5 text-[12px] font-semibold"
                  >
                    Salvar conta
                  </button>
                </form>
              )}
            </div>
          )}
        </section>

    </>
  );
}
