import type React from "react";
import { ArrowLeft, Plus, Search } from "lucide-react";
import { AppBrandIcon as RawAppBrandIcon } from "../../components/ui/CarbonControls";
import type { AppBrandIconCompatProps } from "./marketplace-helpers";
import { MarketplaceSkillsSection } from "./MarketplaceSkillsSection";
import type { MarketplacePageController, MarketplacePageProps } from "./useMarketplacePageController";

const AppBrandIcon: React.ComponentType<AppBrandIconCompatProps> = RawAppBrandIcon;

export function MarketplaceCatalogContent({
  ctrl,
  props,
}: {
  ctrl: MarketplacePageController;
  props: MarketplacePageProps;
}) {
  const {
    tab,
    query,
    setQuery,
    expandedCategory,
    setExpandedCategory,
    yourApps,
    setSelectedAppSlug,
    allNativeAccounts,
    connectedNativeSlugs,
    setCustomMcpModalOpen,
    setEditingServer,
    appGroups,
  } = ctrl;

  if (tab === "skills") {
    return <MarketplaceSkillsSection ctrl={ctrl} props={props} />;
  }

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.02em] text-studio-primary">
            Apps
          </h1>
          <p className="mt-1 text-[14px] text-studio-muted">
            Conecte serviços criativos, ferramentas MCP e integrações nativas do estúdio.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingServer(null);
            setCustomMcpModalOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-full border border-studio bg-studio-control px-4 py-2 text-[14px] font-semibold text-studio-primary transition-colors hover:bg-studio-control-hover"
        >
          <Plus size={16} /> Adicionar personalizado
        </button>
      </header>

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-studio-muted" />
        <input
          type="search"
          aria-label="Buscar na Loja"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar apps por nome, criador ou categoria..."
          className="w-full rounded-[12px] border border-studio bg-studio-control py-2.5 pl-10 pr-4 text-[14px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
        />
      </div>

      {expandedCategory && (
        <div className="flex items-center gap-2 text-[12px] text-studio-muted">
          <button
            type="button"
            onClick={() => setExpandedCategory(null)}
            className="inline-flex items-center gap-1 text-studio-info hover:underline"
          >
            <ArrowLeft size={14} /> Apps &gt; {expandedCategory}
          </button>
        </div>
      )}

      {/* Conteúdo da Aba Apps */}
      {tab === "apps" &&
        (appGroups.length === 0 ? (
          <div className="flex flex-col items-center justify-center space-y-3 rounded-[14px] border border-studio bg-studio-surface py-12 px-4 text-center">
            <h2 className="text-[20px] font-semibold text-studio-primary">
              Nenhum resultado encontrado na Loja
            </h2>
            <p className="text-[14px] text-studio-muted">
              Tente outro termo ou adicione um servidor MCP personalizado.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setExpandedCategory(null);
                }}
                className="rounded-full border border-studio bg-studio-control px-4 py-2 text-[14px] font-semibold text-studio-primary hover:bg-studio-control-hover"
              >
                Limpar filtros
              </button>
              <button
                type="button"
                onClick={() => setCustomMcpModalOpen(true)}
                className="studio-btn-primary px-4 py-2 text-[14px]"
              >
                Adicionar personalizado
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {appGroups.map((group) => {
              const visible = expandedCategory ? group.items : group.items.slice(0, 6);
              return (
                <section key={group.category} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[20px] font-semibold text-studio-primary">
                        {group.category}
                      </h2>
                      <span className="text-[12px] tabular-nums text-studio-muted">
                        {group.items.length}
                      </span>
                    </div>
                    {!expandedCategory && group.items.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setExpandedCategory(group.category)}
                        className="text-[14px] font-semibold text-studio-info hover:underline"
                      >
                        Ver todos
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {visible.map((app) => {
                      const nativeAccountsForApp = allNativeAccounts.filter(
                        (a) => a.app_slug === app.slug && a.configurado
                      );
                      const hasNativeConn =
                        nativeAccountsForApp.length > 0 ||
                        connectedNativeSlugs.includes(app.slug);
                      const connected =
                        hasNativeConn ||
                        yourApps.some((s) => s.origemAppSlug === app.slug && s.ativo);
                      const macOnly =
                        app.platforms?.length === 1 && app.platforms[0] === "darwin";
                      return (
                        <button
                          key={app.slug}
                          type="button"
                          onClick={() => setSelectedAppSlug(app.slug)}
                          className={`flex flex-col justify-between gap-3 rounded-[14px] border bg-studio-surface p-4 text-left transition-colors hover:border-studio-info/50 ${
                            connected ? "border-studio-success/35" : "border-studio"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-3">
                              <AppBrandIcon
                                slug={app.slug}
                                name={app.name}
                                logoPath={app.logoPath}
                                size={36}
                              />
                              <div className="min-w-0">
                                <p className="truncate text-[14px] font-semibold text-studio-primary">
                                  {app.name}
                                </p>
                                <p className="truncate text-[12px] text-studio-muted">
                                  {app.creatorName}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {macOnly && (
                                <span className="rounded-full border border-studio bg-studio-control px-2 py-0.5 text-[10.5px] font-medium text-studio-muted">
                                  macOS
                                </span>
                              )}
                              {connected && (
                                <span className="rounded-full bg-studio-success/15 px-2 py-0.5 text-[12px] font-semibold text-studio-success">
                                  {nativeAccountsForApp.length > 1
                                    ? `${nativeAccountsForApp.length} contas`
                                    : "Conectado"}
                                </span>
                              )}
                            </div>
                          </div>
                          <p className="line-clamp-2 text-[14px] text-studio-secondary">
                            {app.tagline}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ))}
    </>
  );
}
