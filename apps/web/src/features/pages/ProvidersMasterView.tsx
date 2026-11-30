import {
  Check,
  ChevronRight,
  ChevronsUpDown,
  Search,
} from "lucide-react";
import {
  ProviderLogo,
} from "../../components/ProviderLogo";
import { formatAccountSummary } from "./providers-catalog-helpers";
import type { ProvidersCatalogController } from "./useProvidersCatalogController";
import { CustomAndLocalProvidersSection } from "./CustomAndLocalProvidersSection";

export function ProvidersMasterView({ ctrl }: { ctrl: ProvidersCatalogController }) {
  const {
    provedores,
    defaultProvider,
    authorizingProvider,
    onSelectDefaultProvider,
    activeServerName,
    activeServerKind,
    onShowToast,
    selectDetailProvider,
    providerQuery,
    setProviderQuery,
    defaultMenuOpen,
    setDefaultMenuOpen,
    activeDefaultInfo,
    connectedProviders,
    otherProviders,
  } = ctrl;
  return (
    <div className="w-full space-y-6 pb-6">
      {/* Card Provedor padrão */}
      <div className="rounded-2xl bg-studio-surface border border-studio px-4 py-3.5 flex items-center justify-between gap-4">
        <div>
          <div className="text-[13px] font-medium text-studio-primary">Provedor padrão</div>
          <p className="text-[11.5px] text-studio-muted mt-0.5">
            Novos Criativos começam com este provedor.
          </p>
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="Selecionar provedor padrão"
            onClick={() => setDefaultMenuOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3 py-1.5 text-[12.5px] font-medium text-studio-primary transition-colors"
          >
            {activeDefaultInfo && <ProviderLogo provider={activeDefaultInfo.provedor} size={15} />}
            <span>{activeDefaultInfo?.rotulo ?? defaultProvider}</span>
            <ChevronsUpDown className="h-3.5 w-3.5 text-studio-muted" />
          </button>

          {defaultMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-studio-surface border border-studio-strong shadow-studio-popover p-1 z-30">
              {provedores.map((prov) => {
                const selected = prov.provedor === defaultProvider;
                return (
                  <button
                    key={prov.provedor}
                    type="button"
                    onClick={async () => {
                      setDefaultMenuOpen(false);
                      await onSelectDefaultProvider?.(prov.provedor);
                      onShowToast(`${prov.rotulo} definido como provedor padrão.`);
                    }}
                    className={`w-full text-left px-3 py-1.5 rounded-lg text-[12.5px] flex items-center justify-between gap-2 transition-colors ${
                      selected
                        ? "bg-studio-control-active text-studio-primary font-medium"
                        : "text-studio-secondary hover:bg-studio-control-hover"
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <ProviderLogo provider={prov.provedor} size={14} />
                      <span className="truncate">{prov.rotulo}</span>
                    </span>
                    {selected && <Check className="h-3.5 w-3.5 text-studio-success shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Conectados + Buscar provedores */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[13px] font-medium text-studio-primary">Conectados</h3>
          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-studio-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="studio-search-providers"
              name="studio_search_providers"
              aria-label="Buscar provedores"
              type="text"
              value={providerQuery}
              onChange={(e) => setProviderQuery(e.target.value)}
              placeholder="Buscar provedores"
              className="w-full rounded-xl bg-studio-surface border border-studio-strong pl-8 pr-3 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info"
            />
          </div>
        </div>

        <div className="rounded-2xl bg-studio-surface border border-studio divide-y divide-studio">
          {connectedProviders.map((prov) => {
            const isConn = authorizingProvider === prov.provedor;
            return (
              <button
                key={prov.provedor}
                type="button"
                onClick={() => selectDetailProvider(prov.provedor)}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-studio-raised transition-colors first:rounded-t-2xl last:rounded-b-2xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-8 w-8 rounded-xl bg-studio-control flex items-center justify-center shrink-0">
                    <ProviderLogo provider={prov.provedor} size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-studio-primary truncate">
                      {prov.rotulo}
                    </div>
                    <div className="text-[11.5px] text-studio-muted truncate">
                      {formatAccountSummary(
                        prov,
                        authorizingProvider,
                        activeServerName,
                        activeServerKind
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isConn && (
                    <span className="h-3.5 w-3.5 rounded-full border-2 border-studio-info border-t-transparent animate-spin" />
                  )}
                  <ChevronRight className="h-4 w-4 text-studio-dim" />
                </div>
              </button>
            );
          })}
          {connectedProviders.length === 0 && (
            <div className="px-4 py-4 text-[12px] text-studio-dim">
              Nenhum provedor conectado no momento. Selecione um abaixo para conectar.
            </div>
          )}
        </div>
      </section>

      {/* Outros provedores */}
      {otherProviders.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-[13px] font-medium text-studio-primary">Outros provedores</h3>
          <div className="rounded-2xl bg-studio-surface border border-studio divide-y divide-studio">
            {otherProviders.map((prov) => (
              <button
                key={prov.provedor}
                type="button"
                onClick={() => selectDetailProvider(prov.provedor)}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-studio-raised transition-colors first:rounded-t-2xl last:rounded-b-2xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-8 w-8 rounded-xl bg-studio-control flex items-center justify-center shrink-0">
                    <ProviderLogo provider={prov.provedor} size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-studio-primary truncate">
                      {prov.rotulo}
                    </div>
                    <div className="text-[11.5px] text-studio-muted truncate">
                      {formatAccountSummary(
                        prov,
                        authorizingProvider,
                        activeServerName,
                        activeServerKind
                      )}
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-studio-dim shrink-0" />
              </button>
            ))}
          </div>
        </section>
      )}

      <CustomAndLocalProvidersSection onShowToast={onShowToast} />
    </div>
  );
}
