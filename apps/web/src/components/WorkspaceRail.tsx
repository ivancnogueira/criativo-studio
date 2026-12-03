import React, { useEffect, useState } from "react";
import {
  Briefcase,
  HelpCircle,
  MoreHorizontal,
  Settings,
} from "lucide-react";
import { daemonApi } from "../services/websocket-client";
import { CriativoSymbolLogo } from "./CriativoSymbolLogo";
import {
  ServerSwitcherPopover,
} from "../features/servers/ServerSwitcherPopover";
import { WorkspaceRailProps, RAIL_ITEMS, ConcentricQuotaRings, flattenAccountBars, providerDisplayTitle, MAX_VISIBLE_ACCOUNT_RINGS, summarizeRingPercentages } from "./workspace-rail-quota-rings";
import { useWorkspaceRailController } from "./useWorkspaceRailController";
import { WorkspaceRailUsagePopovers } from "./WorkspaceRailUsagePopovers";
import { useI18n } from "../i18n/I18nContext";

export {
  type StudioNavSection,
  summarizeRingPercentages,
  formatUsageWindowLabel,
  shouldShowGroupHeading,
} from "./workspace-rail-quota-rings";

export const WorkspaceRail: React.FC<WorkspaceRailProps> = (props) => {
  const { t } = useI18n();
  const [crmEnabled, setCrmEnabled] = useState(false);

  useEffect(() => {
    void daemonApi
      .getCrmStatus()
      .then(setCrmEnabled)
      .catch(() => {});
  }, [props.activeServerId]);

  const ctrl = useWorkspaceRailController(props);
  const {
    activeSection,
    onSelectSection,
    pendingCount,
    onOpenSettings,
    onOpenHelp,
    servers,
    activeServerId,
    serverQuota,
    onSelectServer,
    onPauseServer,
    onResumeServer,
    onOpenNewLocalServer,
    onOpenNewRemoteServer,
    onOpenJoinServer,
    onOpenServerSettings,
    onOpenDisplaySettings,
    activeAccountId,
    setActiveAccountId,
    moreRingsMenuOpen,
    setMoreRingsMenuOpen,
    setFallbackPopoverOpen,
    serverPopoverOpen,
    setServerPopoverOpen,
    activeServer,
    allAccounts,
    orderedAccounts,
    visibleAccounts,
    hasOverflowAccounts,
    fallbackPercent,
    hasAnyConnectedAccount,
    triggerFallbackUsageSync,
  } = ctrl;

  return (
    <aside
      aria-label="Navegação principal do estúdio"
      className="relative w-[52px] shrink-0 bg-studio-frame border-r border-studio flex flex-col items-center justify-between py-2.5 select-none z-40"
    >
      {/* Topo: emblema CriativoOS (oO com Easter Egg no hover) + módulos principais */}
      <div className="flex flex-col items-center gap-1.5 w-full px-1.5">
        <button
          type="button"
          onClick={() => onSelectSection("agentes")}
          title="CriativoOS"
          aria-label="Início CriativoOS"
          className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-studio-surface transition-colors mb-1"
        >
          <CriativoSymbolLogo size={26} easterEggOnHover />
        </button>

        {RAIL_ITEMS.map(({ id, labelKey, Icon }) => {
          const label = t(labelKey);
          const isActive = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectSection(id)}
              title={label}
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
              className={`relative h-9 w-9 rounded-xl border flex items-center justify-center transition-colors ${
                isActive
                  ? "border-studio-info/35 bg-studio-info/14 text-studio-info shadow-sm"
                  : "border-transparent text-studio-muted hover:text-studio-primary hover:bg-studio-canvas"
              }`}
            >
              {isActive && (
                <span className="absolute -left-1.5 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-studio-info" />
              )}
              <Icon className="h-[17px] w-[17px]" />
              {id === "tarefas" && pendingCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 h-4 min-w-[16px] px-1 rounded-full bg-studio-accent text-[9.5px] font-bold text-studio-on-accent flex items-center justify-center">
                  {pendingCount}
                </span>
              )}
            </button>
          );
        })}

        {crmEnabled && (
          <button
            type="button"
            onClick={() => onSelectSection("crm")}
            title="CRM"
            aria-label="CRM"
            aria-current={activeSection === "crm" ? "page" : undefined}
            className={`relative h-9 w-9 rounded-xl border flex items-center justify-center transition-colors ${
              activeSection === "crm"
                ? "border-studio-info/35 bg-studio-info/14 text-studio-info shadow-sm"
                : "border-transparent text-studio-muted hover:text-studio-primary hover:bg-studio-canvas"
            }`}
          >
            {activeSection === "crm" && (
              <span className="absolute -left-1.5 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-studio-info" />
            )}
            <Briefcase className="h-[17px] w-[17px]" />
          </button>
        )}
      </div>

      {/* Rodapé: anéis concêntricos de cota (1 por conta, limite 5 + ver mais) + WhatsApp móvel + Ajuda + Configurações */}
      <div
        className="relative flex flex-col items-center gap-1.5 w-full px-1.5"
        onMouseLeave={() => {
          setActiveAccountId(null);
          setMoreRingsMenuOpen(false);
          setFallbackPopoverOpen(false);
        }}
      >
        {/* Anéis concêntricos reais: 1 anel por conta (até 5 no trilho); botão ver mais abre todas as contas */}
        <div className="flex flex-col items-center gap-1.5">
          {visibleAccounts.length > 0 ? (
            <>
              {visibleAccounts.map((acc) => {
                const hasQuota = Boolean(acc.grupos_cota && acc.grupos_cota.length > 0);
                const bars = flattenAccountBars(acc.grupos_cota);
                const percents = bars.map((b) => b.restante);
                const ringPercents = hasQuota
                  ? summarizeRingPercentages(acc.grupos_cota)
                  : [fallbackPercent];
                const minPct = percents.length > 0 ? Math.min(...percents) : 100;
                const isSelectedRing = activeAccountId === acc.id;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onMouseEnter={() => {
                      setMoreRingsMenuOpen(false);
                      setActiveAccountId(acc.id);
                      if (!hasQuota) triggerFallbackUsageSync();
                    }}
                    onClick={() => {
                      setMoreRingsMenuOpen(false);
                      setActiveAccountId((prev) => (prev === acc.id ? null : acc.id));
                      if (!hasQuota) triggerFallbackUsageSync();
                    }}
                    onDoubleClick={() => onSelectSection("uso")}
                    aria-label={
                      hasQuota
                        ? `Uso da conta ${providerDisplayTitle(acc)}: ${minPct}% restante`
                        : acc.token_valido === false || acc.estado === "erro"
                          ? `Conta ${providerDisplayTitle(acc)} com sessão expirada`
                          : `Conta ${providerDisplayTitle(acc)} conectada`
                    }
                    className={`h-9 w-9 rounded-xl flex items-center justify-center transition-colors ${
                      isSelectedRing ? "bg-studio-canvas" : "hover:bg-studio-canvas"
                    }`}
                  >
                    <ConcentricQuotaRings
                      percentages={ringPercents}
                      inactive={!hasQuota}
                      provider={acc.provedor}
                    />
                  </button>
                );
              })}

              {hasOverflowAccounts && (
                <button
                  type="button"
                  data-testid="rail-more-accounts-btn"
                  onMouseEnter={() => {
                    setActiveAccountId(null);
                    setMoreRingsMenuOpen(true);
                  }}
                  onClick={() => {
                    setActiveAccountId(null);
                    setMoreRingsMenuOpen((v) => !v);
                  }}
                  title={`Ver todas as ${orderedAccounts.length} contas conectadas`}
                  aria-label={`Ver mais ${orderedAccounts.length - MAX_VISIBLE_ACCOUNT_RINGS} contas conectadas`}
                  aria-expanded={moreRingsMenuOpen}
                  className={`relative h-8 w-9 rounded-xl flex items-center justify-center transition-colors border ${
                    moreRingsMenuOpen
                      ? "bg-studio-control border-studio-strong text-studio-primary"
                      : "border-studio bg-studio-native-canvas text-studio-muted hover:text-studio-primary hover:bg-studio-surface"
                  }`}
                >
                  <MoreHorizontal className="h-4 w-4" />
                  <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-studio-control-active border border-studio-strong text-[9.5px] font-semibold text-studio-secondary flex items-center justify-center tabular-nums">
                    +{orderedAccounts.length - MAX_VISIBLE_ACCOUNT_RINGS}
                  </span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onMouseEnter={() => {
                setFallbackPopoverOpen(true);
                triggerFallbackUsageSync();
              }}
              onClick={() => {
                setFallbackPopoverOpen((v) => !v);
                triggerFallbackUsageSync();
              }}
              onDoubleClick={() => onSelectSection("uso")}
              aria-label={
                hasAnyConnectedAccount
                  ? `Cota disponível: ${fallbackPercent}%`
                  : "Nenhuma conta conectada"
              }
              className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-studio-canvas transition-colors"
            >
              <ConcentricQuotaRings
                percentages={hasAnyConnectedAccount ? [fallbackPercent, fallbackPercent] : [100]}
                inactive={!hasAnyConnectedAccount}
                provider={allAccounts[0]?.provedor}
              />
            </button>
          )}
        </div>

        <WorkspaceRailUsagePopovers ctrl={ctrl} />

        <button
          type="button"
          onClick={onOpenHelp}
          title={t("nav.help")}
          aria-label={t("nav.help")}
          className="h-9 w-9 rounded-xl flex items-center justify-center text-studio-muted hover:text-studio-primary hover:bg-studio-canvas transition-colors"
        >
          <HelpCircle className="h-[17px] w-[17px]" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={t("nav.settings")}
          aria-label={t("nav.settings")}
          aria-current={activeSection === "configuracoes" ? "page" : undefined}
          className={`relative h-9 w-9 rounded-xl border flex items-center justify-center transition-colors ${
            activeSection === "configuracoes"
              ? "border-studio-info/35 bg-studio-info/14 text-studio-info shadow-sm"
              : "border-transparent text-studio-muted hover:text-studio-primary hover:bg-studio-canvas"
          }`}
        >
          {activeSection === "configuracoes" && (
            <span className="absolute -left-1.5 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-studio-info" />
          )}
          <Settings className="h-[17px] w-[17px]" />
        </button>

        {/* Avatar quadrado do servidor ativo abrindo ServerSwitcherPopover (seletor de servidor) */}
        <div className="relative pt-0.5">
          <button
            type="button"
            onClick={() => setServerPopoverOpen((prev) => !prev)}
            title={
              activeServer
                ? `Servidor ativo: ${activeServer.nome} (${activeServer.status})`
                : "Servidores conectados"
            }
            aria-label="Trocar ou adicionar servidor"
            aria-expanded={serverPopoverOpen}
            className={`relative h-8 w-8 rounded-[10px] flex items-center justify-center text-[12px] font-bold text-[#0D0D0D] shadow-md transition-transform hover:scale-105 ${
              serverPopoverOpen ? "ring-2 ring-studio-accent" : "ring-1 ring-studio-strong"
            }`}
            style={{ backgroundColor: activeServer?.cor_hex || "#E88B2D" }}
          >
            {activeServer?.nome?.trim().slice(0, 1).toUpperCase() || "S"}
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-studio-frame ${
                activeServer?.status === "error"
                  ? "bg-studio-danger"
                  : activeServer?.status === "offline"
                    ? "bg-studio-dim"
                    : "bg-studio-success"
              }`}
            />
          </button>

          <ServerSwitcherPopover
            open={serverPopoverOpen}
            servers={
              servers.length > 0
                ? servers
                : [
                    {
                      server_id: "primary",
                      nome: "Servidor Principal",
                      slug: "primary",
                      kind: "primary",
                      status: "online",
                      cor_hex: "#E88B2D",
                      base_url: "http://127.0.0.1:3000",
                      is_active: true,
                      created_at: new Date().toISOString(),
                    },
                  ]
            }
            activeServerId={activeServerId}
            quota={serverQuota}
            onClose={() => setServerPopoverOpen(false)}
            onSelectServer={(sid) => onSelectServer?.(sid)}
            onPauseServer={onPauseServer}
            onResumeServer={onResumeServer}
            onOpenNewLocalModal={() => onOpenNewLocalServer?.()}
            onOpenNewRemoteModal={() => onOpenNewRemoteServer?.()}
            onOpenJoinModal={() => onOpenJoinServer?.()}
            onOpenServerSettings={(srv) => onOpenServerSettings?.(srv)}
            onOpenDisplaySettings={() => {
              if (onOpenDisplaySettings) {
                onOpenDisplaySettings();
              } else {
                onOpenSettings();
              }
            }}
          />
        </div>
      </div>
    </aside>
  );
};
