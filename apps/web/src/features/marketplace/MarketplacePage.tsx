import type React from "react";
import { Blocks, Sparkles, X } from "lucide-react";
import { AppBrandIcon as RawAppBrandIcon } from "../../components/ui/CarbonControls";
import { countUnifiedSkills, statusDotColor, type AppBrandIconCompatProps } from "./marketplace-helpers";
import { MarketplaceAppDetailView } from "./MarketplaceAppDetailView";
import { MarketplaceCatalogContent } from "./MarketplaceCatalogContent";
import { MarketplaceModalsAndToasts } from "./MarketplaceModalsAndToasts";
import {
  useMarketplacePageController,
  type MarketplacePageProps,
} from "./useMarketplacePageController";

const AppBrandIcon: React.ComponentType<AppBrandIconCompatProps> = RawAppBrandIcon;

export { type MarketplaceYourAppEntry } from "./marketplace-helpers";
export { CustomMcpModal, type CustomMcpModalProps } from "./CustomMcpModal";
export { CreateSkillModal, type CreateSkillModalProps } from "./CreateSkillModal";
export { type MarketplacePageProps } from "./useMarketplacePageController";

export function MarketplacePage(props: MarketplacePageProps) {
  const ctrl = useMarketplacePageController(props);
  const {
    tab,
    setTab,
    apps,
    skills,
    yourApps,
    selectedAppSlug,
    setSelectedAppSlug,
    setExpandedCategory,
    nativeSidebarEntries,
    feedbackBanner,
    setFeedbackBanner,
    setEditingServer,
    setCustomMcpModalOpen,
  } = ctrl;

  return (
    <div className="flex h-full min-h-0 flex-1 bg-studio-canvas text-studio-primary">
      {/* Barra Lateral Interna da Loja (224px) */}
      <aside
        aria-label="Navegação da Loja"
        className="flex w-[224px] shrink-0 flex-col space-y-6 overflow-y-auto border-r border-studio bg-studio-native-canvas p-4"
      >
        <div className="space-y-1">
          <p className="px-2 pb-1 text-[12px] font-semibold uppercase tracking-wide text-studio-muted">
            Loja
          </p>
          {[
            { id: "apps" as const, label: "Apps", count: apps.length, Icon: Blocks },
            { id: "skills" as const, label: "Habilidades", count: countUnifiedSkills(skills, props.habilidades), Icon: Sparkles },
          ].map(({ id, label, count, Icon }) => {
            const active = tab === id && !selectedAppSlug;
            const navSelected = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setSelectedAppSlug(null);
                  setExpandedCategory(null);
                }}
                aria-current={active ? "page" : undefined}
                className={`relative flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-[14px] transition-colors ${
                  navSelected
                    ? "border-studio-info/30 bg-studio-info/12 font-semibold text-studio-info shadow-sm"
                    : "border-transparent text-studio-muted hover:bg-studio-canvas hover:text-studio-primary"
                }`}
              >
                {navSelected && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[3.5px] rounded-r-full bg-studio-info" />
                )}
                <span className="flex items-center gap-2">
                  <Icon size={16} className={navSelected ? "text-studio-info" : ""} />
                  <span>{label}</span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium tabular-nums ${
                    navSelected ? "bg-studio-info/15 text-studio-info font-semibold" : "text-studio-muted"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 border-t border-studio pt-4">
          <p className="px-2 text-[12px] font-semibold text-studio-muted">Seus apps</p>
          {yourApps.length === 0 && nativeSidebarEntries.length === 0 ? (
            <div className="space-y-2 rounded-[10px] border border-studio bg-studio-canvas p-3">
              <p className="text-[12px] font-semibold text-studio-primary">
                Nenhum aplicativo conectado ainda
              </p>
              <p className="text-[12px] text-studio-muted">
                Conecte Canva, Figma ou registre um servidor MCP personalizado.
              </p>
              <button
                type="button"
                onClick={() => {
                  setTab("apps");
                  setSelectedAppSlug(null);
                }}
                className="text-[12px] font-semibold text-studio-info hover:underline"
              >
                Explorar aplicativos
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              {nativeSidebarEntries.map((entry) => {
                const matchedApp = apps.find((a) => a.slug === entry.slug);
                return (
                  <button
                    key={`native:${entry.slug}`}
                    type="button"
                    onClick={() => {
                      setTab("apps");
                      setSelectedAppSlug(entry.slug);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12px] text-studio-secondary transition-colors hover:bg-studio-surface"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <AppBrandIcon
                        slug={entry.slug}
                        name={entry.name}
                        logoPath={matchedApp?.logoPath}
                        size={20}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-studio-primary">
                          {entry.name}
                        </span>
                        <span className="block truncate text-[10.5px] text-studio-muted">
                          {entry.subtitle}
                        </span>
                      </span>
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: entry.allOk
                          ? "var(--studio-success)"
                          : "var(--studio-warning)",
                      }}
                    />
                  </button>
                );
              })}
              {yourApps.map((srv) => {
                const matchedApp = srv.origemAppSlug
                  ? apps.find((a) => a.slug === srv.origemAppSlug)
                  : undefined;
                return (
                  <button
                    key={srv.mcp_id}
                    type="button"
                    onClick={() => {
                      if (srv.origemAppSlug) {
                        setTab("apps");
                        setSelectedAppSlug(srv.origemAppSlug);
                      } else {
                        setEditingServer(srv);
                        setCustomMcpModalOpen(true);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12px] text-studio-secondary transition-colors hover:bg-studio-surface"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <AppBrandIcon
                        slug={srv.origemAppSlug}
                        name={srv.nome}
                        logoPath={matchedApp?.logoPath}
                        size={20}
                        kind="mcp"
                      />
                      <span className="truncate">{srv.nome}</span>
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: statusDotColor(srv) }}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Conteúdo Principal */}
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6 pb-16 md:px-8">
        {feedbackBanner && (
          <div className="flex items-center justify-between rounded-[12px] border border-studio-success/40 bg-studio-success/10 px-4 py-2 text-[14px] text-studio-success">
            <span>{feedbackBanner}</span>
            <button type="button" onClick={() => setFeedbackBanner(null)}>
              <X size={14} />
            </button>
          </div>
        )}

        {selectedAppSlug ? (
          <MarketplaceAppDetailView ctrl={ctrl} props={props} />
        ) : (
          <MarketplaceCatalogContent ctrl={ctrl} props={props} />
        )}
      </div>

      <MarketplaceModalsAndToasts ctrl={ctrl} props={props} />
    </div>
  );
}
