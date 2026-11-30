import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgenteRegistro,
  AvatarShape,
  GithubImportPreview,
  MarketplaceAgentPackage,
  NivelEsforco,
  ProviderName,
} from "@criativo/contracts";
import { AlertTriangle, Check, Copy, Download, GitBranch, Search, ShieldCheck, Sparkles, Wrench } from "lucide-react";
import { MascoteAvatar, resolveAgentAvatarConfig } from "../../components/MascoteAvatar";
import { SlidingTabs } from "../../components/ui/CarbonControls";
import { daemonApi } from "../../services/websocket-client";
import { isGithubUrlCandidate } from "../marketplace/marketplace-helpers";

export interface AgentQuickIdea {
  nome: string;
  descricao: string;
  prompt: string;
  shape: AvatarShape;
  color: string;
  preferredProvider?: ProviderName;
  effort: NivelEsforco;
}

export interface NewAgentTemplatesSectionProps {
  quickIdeas: readonly AgentQuickIdea[];
  agentes?: readonly AgenteRegistro[];
  initialCatalogAgents?: MarketplaceAgentPackage[];
  onApplyIdea: (idea: AgentQuickIdea) => void;
  onApplyCatalogTemplate: (pkg: MarketplaceAgentPackage) => void;
  onRefreshStudio?: () => Promise<void> | void;
}

type TemplateSourceView = "all" | "verified" | "public" | "quick";

/**
 * Catálogo unificado de Modelos Prontos (29 especialistas + importação GitHub + clonar/exportar),
 * incorporado diretamente dentro de '+ Novo Criativo → Formulário Manual' em largura full.
 */
export const NewAgentTemplatesSection: React.FC<NewAgentTemplatesSectionProps> = ({
  quickIdeas,
  agentes = [],
  initialCatalogAgents,
  onApplyIdea,
  onApplyCatalogTemplate,
  onRefreshStudio,
}) => {
  const [templates, setTemplates] = useState<MarketplaceAgentPackage[]>(initialCatalogAgents ?? []);
  const [loadingTemplates, setLoadingTemplates] = useState(initialCatalogAgents === undefined);
  const [query, setQuery] = useState("");
  const [sourceView, setSourceView] = useState<TemplateSourceView>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [githubPreview, setGithubPreview] = useState<GithubImportPreview | null>(null);
  const [githubLoading, setGithubLoading] = useState(false);
  const [showCloneList, setShowCloneList] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialCatalogAgents !== undefined) return;
    let cancelled = false;
    setLoadingTemplates(true);
    daemonApi
      .getLojaCatalogo({ tab: "agents" })
      .then((snap) => {
        if (!cancelled) setTemplates(snap.agents ?? []);
      })
      .catch(() => {
        if (!cancelled) setTemplates([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingTemplates(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialCatalogAgents]);

  useEffect(() => {
    if (!isGithubUrlCandidate(query)) {
      setGithubPreview(null);
      return;
    }
    let cancelled = false;
    setGithubLoading(true);
    const timer = window.setTimeout(() => {
      daemonApi
        .inspectGithubRepo(query.trim(), "agents")
        .then((res) => {
          if (!cancelled) setGithubPreview(res);
        })
        .catch(() => {
          if (!cancelled) setGithubPreview(null);
        })
        .finally(() => {
          if (!cancelled) setGithubLoading(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of templates) counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b, "pt-BR"))
      .map(([name, count]) => ({ name, count }));
  }, [templates]);

  const normalized = query.trim().toLowerCase();
  const filteredTemplates = useMemo(() => {
    return templates.filter((pkg) => {
      if (sourceView === "verified" && !pkg.verified) return false;
      if (sourceView === "public" && pkg.verified) return false;
      if (selectedCategory !== "all" && pkg.category !== selectedCategory) return false;
      if (!normalized || isGithubUrlCandidate(query)) return true;
      return `${pkg.name}\n${pkg.role}\n${pkg.category}\n${pkg.description}`.toLowerCase().includes(normalized);
    });
  }, [templates, sourceView, selectedCategory, normalized, query]);

  const handleInstallTemplate = async (pkg: MarketplaceAgentPackage) => {
    if (installingSlug) return;
    setInstallingSlug(pkg.slug);
    setFeedback(null);
    try {
      const res = await daemonApi.installLojaAgent(pkg.slug);
      setFeedback(`Criativo "${res.agente.nome}" instalado no estúdio com suas habilidades.`);
      await onRefreshStudio?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Falha ao instalar modelo.");
    } finally {
      setInstallingSlug(null);
    }
  };

  const handleInstallGithub = async (repoUrl: string, kind: "skills" | "agents", itemPath: string) => {
    try {
      const res = await daemonApi.installFromGithub({ url: repoUrl, kind, itemPaths: [itemPath] });
      setFeedback(`${res.installedCount} Criativo(s) importados do GitHub.`);
      await onRefreshStudio?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Falha ao importar repositório.");
    }
  };

  const showingQuickOnly = sourceView === "quick" || templates.length === 0;

  return (
    <section aria-label="Modelos Prontos de Criativos" className="w-full space-y-4 border-t border-studio pt-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-semibold text-studio-primary">Modelos Prontos &amp; Especialistas</h2>
          <p className="mt-0.5 text-[12.5px] text-studio-muted">
            Escolha um especialista para preencher o formulário manual ou instale em 1 clique com habilidades incluídas.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SlidingTabs<TemplateSourceView>
            ariaLabel="Filtro de origem dos modelos"
            value={sourceView}
            onChange={setSourceView}
            variant="subtle"
            tabs={[
              { id: "all", label: `Todos (${templates.length || quickIdeas.length})` },
              { id: "verified", label: "Verificados" },
              { id: "public", label: "Públicos" },
              { id: "quick", label: `Sugestões (${quickIdeas.length})` },
            ]}
          />
          <button
            type="button"
            onClick={() => searchRef.current?.focus()}
            className="inline-flex items-center gap-1.5 rounded-full border border-studio bg-studio-control px-3.5 py-1.5 text-[12.5px] font-medium text-studio-primary hover:bg-studio-control-hover transition-colors"
          >
            <GitBranch size={14} className="text-studio-info" />
            <span>Importar repositório</span>
          </button>
        </div>
      </header>

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-studio-success/35 bg-studio-success/12 px-3.5 py-2 text-[12.5px] text-studio-success">
          <Check size={15} />
          <span>{feedback}</span>
        </div>
      )}

      {!showingQuickOnly && (
        <div className="space-y-2.5">
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-3 text-studio-muted" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Buscar modelos de Criativos"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar especialistas por função ou colar link do GitHub (owner/repo)..."
              className="w-full rounded-[12px] border border-studio bg-studio-control py-2.5 pl-10 pr-4 text-[13.5px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
            />
          </div>

          {categories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                  selectedCategory === "all"
                    ? "border-transparent bg-studio-light font-semibold text-studio-on-light"
                    : "border-studio bg-studio-control/70 text-studio-muted hover:text-studio-primary"
                }`}
              >
                Todas {templates.length}
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedCategory(selectedCategory === cat.name ? "all" : cat.name)}
                  className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                    selectedCategory === cat.name
                      ? "border-transparent bg-studio-light font-semibold text-studio-on-light"
                      : "border-studio bg-studio-control/70 text-studio-muted hover:text-studio-primary"
                  }`}
                >
                  {cat.name} {cat.count}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {isGithubUrlCandidate(query) && (
        <div className="space-y-2.5 rounded-2xl border border-studio-warning/45 bg-studio-surface p-4">
          <div className="flex items-center gap-2 text-[12px] text-studio-warning">
            <AlertTriangle size={15} />
            <span>Origem externa do GitHub: revise as instruções antes de instalar o especialista.</span>
          </div>
          {githubLoading ? (
            <p className="text-[12.5px] text-studio-muted">Inspecionando repositório GitHub...</p>
          ) : githubPreview && githubPreview.items.length > 0 ? (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {githubPreview.items.map((item) => (
                <div key={item.path} className="flex items-center justify-between gap-3 rounded-xl border border-studio bg-studio-canvas p-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-studio-primary">{item.name}</p>
                    <p className="truncate text-[12px] text-studio-muted">{item.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleInstallGithub(githubPreview.repositoryUrl, githubPreview.kind, item.path)}
                    className="studio-btn-primary shrink-0 px-3 py-1.5 text-[12px]"
                  >
                    Instalar Criativo
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-studio-muted">Nenhum manifesto de Criativo compatível localizado neste repositório.</p>
          )}
        </div>
      )}

      {showingQuickOnly ? (
        <div className="space-y-2.5">
          {loadingTemplates && templates.length === 0 && sourceView !== "quick" && (
            <p className="text-[12px] text-studio-muted">Carregando catálogo completo de especialistas...</p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {quickIdeas.map((sug) => (
            <button
              key={sug.nome}
              type="button"
              onClick={() => onApplyIdea(sug)}
              className="rounded-xl bg-studio-surface hover:bg-studio-control-hover border border-studio p-3 text-left flex items-start gap-2.5 transition-colors"
            >
              <MascoteAvatar shape={sug.shape} color={sug.color} size={32} />
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-studio-primary truncate">{sug.nome}</div>
                <p className="text-[11px] text-studio-muted line-clamp-2 mt-0.5 leading-snug">{sug.descricao}</p>
              </div>
            </button>
          ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filteredTemplates.map((pkg) => (
            <article key={pkg.slug} className="flex flex-col justify-between gap-3 rounded-[16px] border border-studio bg-studio-surface p-4 transition-colors hover:border-studio-strong">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MascoteAvatar shape={pkg.avatarShape} color={pkg.avatarColor} size={30} label={pkg.name} />
                    <div className="min-w-0">
                      <h3 className="truncate text-[14.5px] font-semibold text-studio-primary">{pkg.name}</h3>
                      <p className="truncate text-[11.5px] text-studio-dim">{pkg.category}</p>
                    </div>
                  </div>
                  {pkg.verified && (
                    <span title="Verificado" className="shrink-0 text-studio-success">
                      <ShieldCheck size={15} />
                    </span>
                  )}
                </div>
                <p className="line-clamp-2 text-[12.5px] leading-relaxed text-studio-muted">{pkg.description || pkg.role}</p>
                {((pkg.skills?.length ?? 0) > 0 || (pkg.mcpSlugs?.length ?? 0) > 0) && (
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-studio-secondary">
                    {(pkg.skills?.length ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-studio-control px-2 py-0.5">
                        <Sparkles size={11} className="text-studio-info" /> {pkg.skills?.length ?? 0} skill(s)
                      </span>
                    )}
                    {(pkg.mcpSlugs?.length ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-studio-control px-2 py-0.5">
                        <Wrench size={11} className="text-studio-muted" /> {pkg.mcpSlugs?.length ?? 0} app(s)
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-studio/60 pt-2.5">
                <button
                  type="button"
                  onClick={() => onApplyCatalogTemplate(pkg)}
                  className="rounded-full border border-studio bg-studio-control/70 px-3 py-1 text-[12px] font-medium text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
                >
                  Personalizar
                </button>
                <button
                  type="button"
                  disabled={installingSlug === pkg.slug}
                  onClick={() => void handleInstallTemplate(pkg)}
                  className="studio-btn-primary px-3.5 py-1 text-[12px] disabled:opacity-50"
                >
                  {installingSlug === pkg.slug ? "Instalando..." : "Instalar Criativo"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {agentes.length > 0 && (
        <div className="border-t border-studio pt-4">
          <button
            type="button"
            onClick={() => setShowCloneList((v) => !v)}
            className="text-[12.5px] font-medium text-studio-info hover:underline"
          >
            {showCloneList ? "Ocultar Criativos existentes" : `Duplicar ou exportar Criativo existente (${agentes.length})`}
          </button>
          {showCloneList && (
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {agentes.map((ag) => (
                <div key={ag.agente_id} className="flex items-center justify-between gap-2 rounded-xl border border-studio bg-studio-surface p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MascoteAvatar size={26} avatar={resolveAgentAvatarConfig(ag)} agentKey={ag.agente_id} label={ag.nome} />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-studio-primary">{ag.nome}</p>
                      <p className="truncate text-[11px] text-studio-muted">{ag.papel}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void daemonApi
                          .duplicateLojaAgent(ag.agente_id)
                          .then(() => {
                            setFeedback(`"${ag.nome}" duplicado.`);
                            return onRefreshStudio?.();
                          })
                          .catch((err) => {
                            setFeedback(err instanceof Error ? err.message : "Falha ao duplicar Criativo.");
                          })
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-studio bg-studio-control px-2.5 py-1 text-[11.5px] font-medium text-studio-primary hover:bg-studio-control-hover"
                    >
                      <Copy size={11} /> Duplicar Criativo
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void daemonApi
                          .exportLojaAgent(ag.agente_id)
                          .then((exp) => {
                            const safeSlug = String(ag.agente_id || exp.name || "criativo")
                              .toLowerCase()
                              .replace(/[^a-z0-9_-]+/g, "-");
                            const fileName = `${safeSlug}.criativo.json`;
                            const serialized = JSON.stringify(exp, null, 2);
                            if (typeof window !== "undefined" && typeof URL.createObjectURL === "function") {
                              const blob = new Blob([serialized], { type: "application/json;charset=utf-8" });
                              const objectUrl = URL.createObjectURL(blob);
                              const link = document.createElement("a");
                              link.href = objectUrl;
                              link.download = fileName;
                              document.body.appendChild(link);
                              link.click();
                              document.body.removeChild(link);
                              window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
                            }
                            setFeedback(`Template "${exp.name}" exportado (${fileName}).`);
                          })
                          .catch((err) => {
                            setFeedback(err instanceof Error ? err.message : "Falha ao exportar template.");
                          })
                      }
                      title="Exportar Criativo"
                      aria-label={`Exportar ${ag.nome}`}
                      className="rounded-full border border-studio bg-studio-control p-1.5 text-studio-muted hover:text-studio-primary"
                    >
                      <Download size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
