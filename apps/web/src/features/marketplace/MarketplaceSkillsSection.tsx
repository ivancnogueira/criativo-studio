import { useMemo, useState } from "react";
import type { AgenteRegistro, MarketplaceSourceFilter } from "@criativo/contracts";
import { AlertTriangle, FileCode2, Package, Plus, Search, ShieldCheck, Trash2 } from "lucide-react";
import { isHiddenSystemAssistant } from "../../components/sidebar/sidebar-types-helpers";
import { MascoteAvatar, resolveAgentAvatarConfig } from "../../components/MascoteAvatar";
import { SlidingTabs } from "../../components/ui/CarbonControls";
import { daemonApi } from "../../services/websocket-client";
import {
  buildSkillInspectTarget,
  isGithubUrlCandidate,
  mergeDiskSkillsWithInstalled,
  type SkillInspectTarget,
  type UnifiedDiskSkillItem,
} from "./marketplace-helpers";
import { SkillCategoryIcon } from "./SkillCategoryIcon";
import { SkillInspectModal } from "./SkillInspectModal";
import type { MarketplacePageController, MarketplacePageProps } from "./useMarketplacePageController";

function renderAgentAvatars(resolved: readonly AgenteRegistro[]) {
  if (resolved.length === 0) return null;
  const shown = resolved.slice(0, 4);
  const extra = resolved.length - shown.length;
  return (
    <div tabIndex={0} aria-label={`${resolved.length} Criativos vinculados`} className="group/avatars relative flex shrink-0 items-center outline-none">
      <span className="flex items-center -space-x-1.5 transition-transform duration-200 group-hover/avatars:scale-[1.03]">
        {shown.map((ag) => (
          <span key={ag.agente_id} className="inline-flex rounded-full bg-studio-control ring-2 ring-studio-surface">
            <MascoteAvatar size={20} avatar={resolveAgentAvatarConfig(ag)} agentKey={ag.agente_id} label={ag.nome} />
          </span>
        ))}
        {extra > 0 && (
          <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full border border-studio bg-studio-control px-1 text-[10px] font-semibold tabular-nums text-studio-secondary ring-2 ring-studio-surface">
            +{extra}
          </span>
        )}
      </span>
      <div
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full left-0 z-30 mb-2 w-max min-w-[200px] max-w-[270px] origin-bottom-left translate-y-1.5 scale-95 rounded-2xl border border-studio-strong bg-studio-surface/95 p-2.5 opacity-0 shadow-studio-popover backdrop-blur-xl transition-all duration-200 ease-out group-hover/avatars:visible group-hover/avatars:pointer-events-auto group-hover/avatars:translate-y-0 group-hover/avatars:scale-100 group-hover/avatars:opacity-100 group-focus-within/avatars:visible group-focus-within/avatars:translate-y-0 group-focus-within/avatars:scale-100 group-focus-within/avatars:opacity-100"
      >
        <p className="mb-1.5 border-b border-studio pb-1 text-[11px] font-semibold text-studio-primary">
          Criativos vinculados ({resolved.length})
        </p>
        <div className="max-h-[180px] space-y-1 overflow-y-auto pr-0.5">
          {resolved.map((ag) => (
            <div key={ag.agente_id} className="flex items-center gap-2 rounded-lg px-1 py-0.5">
              <MascoteAvatar size={18} avatar={resolveAgentAvatarConfig(ag)} agentKey={ag.agente_id} label={ag.nome} />
              <span className="truncate text-[11.5px] font-medium text-studio-secondary">{ag.nome}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Aba editorial unificada de Habilidades (`Catálogo → Habilidades`) em grade full-width de 3 colunas (2XL: 4).
 */
export function MarketplaceSkillsSection({ ctrl, props }: { ctrl: MarketplacePageController; props: MarketplacePageProps }) {
  const { agentes, upgrades = [], habilidades, onInstallUpgrade } = props;
  const {
    query, setQuery, normalizedQuery, sourceFilter, setSourceFilter, skills, installedSkills,
    catalogSkillGroups, totalAgentsCount, githubPreview, githubLoading, setCreateSkillModalOpen,
    setBatchSkillTarget, setSkillPendingDelete, setFeedbackBanner, loadCatalogAndApps, handleInstallGithubItem,
  } = ctrl;

  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [expandedCatGroups, setExpandedCatGroups] = useState<Record<string, boolean>>({});
  const [installingUpgradeId, setInstallingUpgradeId] = useState<string | null>(null);
  const [inspectedTarget, setInspectedTarget] = useState<SkillInspectTarget | null>(null);

  const { agentById, agentByName } = useMemo(() => {
    const visible = agentes.filter(
      (ag) =>
        !isHiddenSystemAssistant(ag.agente_id) &&
        (ag.config as Record<string, unknown> | undefined)?.upgrade_desbloqueado !== false
    );
    return {
      agentById: new Map(visible.map((ag) => [ag.agente_id, ag])),
      agentByName: new Map(visible.map((ag) => [ag.nome.trim().toLowerCase(), ag])),
    };
  }, [agentes]);

  const unifiedInstalled = useMemo(
    () => mergeDiskSkillsWithInstalled(installedSkills, skills, habilidades, sourceFilter, isGithubUrlCandidate(query) ? "" : normalizedQuery),
    [installedSkills, skills, habilidades, sourceFilter, query, normalizedQuery]
  );

  const categoryChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const sk of unifiedInstalled) counts.set(sk.category, (counts.get(sk.category) ?? 0) + 1);
    for (const grp of catalogSkillGroups) counts.set(grp.category, (counts.get(grp.category) ?? 0) + grp.items.length);
    return Array.from(counts.entries())
      .sort(([a], [b]) => (a === "Engenharia & GSD" ? 1 : b === "Engenharia & GSD" ? -1 : a.localeCompare(b, "pt-BR")))
      .map(([name, count]) => ({ name, count }));
  }, [unifiedInstalled, catalogSkillGroups]);

  const totalSkillsCount = useMemo(
    () => unifiedInstalled.length + catalogSkillGroups.reduce((acc, g) => acc + g.items.length, 0),
    [unifiedInstalled, catalogSkillGroups]
  );

  const visibleInstalled = useMemo(
    () => (selectedCategory === "all" ? unifiedInstalled : unifiedInstalled.filter((sk) => sk.category === selectedCategory)),
    [unifiedInstalled, selectedCategory]
  );

  const visibleCatalogGroups = useMemo(
    () => (selectedCategory === "all" ? catalogSkillGroups : catalogSkillGroups.filter((grp) => grp.category === selectedCategory)),
    [catalogSkillGroups, selectedCategory]
  );

  const openSkillInspector = (sk: UnifiedDiskSkillItem) => {
    setInspectedTarget(buildSkillInspectTarget(sk));
    if (sk.diskOnly) return;
    void daemonApi
      .readLojaSkill(sk.skillId)
      .then((res) =>
        setInspectedTarget((curr) =>
          curr && curr.skillId === sk.skillId
            ? { ...curr, pathOnDisk: res.skill.pathOnDisk ?? curr.pathOnDisk, markdown: res.markdown || curr.markdown, loading: false }
            : curr
        )
      )
      .catch(() => setInspectedTarget((curr) => (curr && curr.skillId === sk.skillId ? { ...curr, loading: false } : curr)));
  };

  const handleActivateUpgrade = async (upId: "bonus" | "video", nome: string) => {
    if (!onInstallUpgrade || installingUpgradeId) return;
    setInstallingUpgradeId(upId);
    try {
      await onInstallUpgrade(upId);
      setFeedbackBanner(`${nome} desbloqueado nos seus Criativos!`);
      await loadCatalogAndApps();
    } finally {
      setInstallingUpgradeId(null);
    }
  };

  const chipClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition-colors ${
      active
        ? "border-transparent bg-studio-light font-semibold text-studio-on-light shadow-sm"
        : "border-studio bg-studio-control/70 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
    }`;

  const renderSkillCard = (sk: UnifiedDiskSkillItem, isInstalledSection: boolean) => {
    const resolvedMap = new Map<string, AgenteRegistro>();
    for (const idOrName of sk.agentIds) {
      const ag =
        agentById.get(idOrName) ?? agentByName.get(String(idOrName).trim().toLowerCase());
      if (ag) resolvedMap.set(ag.agente_id, ag);
    }
    const resolvedAgents = Array.from(resolvedMap.values());
    const countLabel = `Ativada em ${resolvedAgents.length} de ${totalAgentsCount}`;
    return (
      <article
        key={sk.skillId}
        className="group flex min-h-[168px] flex-col rounded-[16px] border border-studio bg-studio-surface p-5 shadow-sm transition-all hover:border-studio-strong hover:bg-studio-raised/60"
      >
        <div className="flex items-start gap-3">
          <SkillCategoryIcon category={sk.category} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-studio-primary">{sk.name}</h3>
              {sk.verified && (
                <span title="Verificada" aria-label="Verificada" className="inline-flex shrink-0 text-studio-success">
                  <ShieldCheck size={14} />
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11.5px] text-studio-dim">{sk.category}</p>
          </div>
          {isInstalledSection && sk.source !== "nativa" && !sk.diskOnly && (
            <button
              type="button"
              aria-label={`Excluir habilidade ${sk.name}`}
              onClick={() => setSkillPendingDelete(sk)}
              className="shrink-0 rounded-full p-1.5 text-studio-danger opacity-0 transition-opacity hover:bg-studio-danger/10 focus:opacity-100 group-hover:opacity-100"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>

        <p className="mt-3 mb-4 line-clamp-2 text-[13px] leading-[1.55] text-studio-muted">{sk.description}</p>

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-studio/60 pt-3">
          {isInstalledSection ? (
            <div className="flex min-w-0 items-center gap-2">
              {renderAgentAvatars(resolvedAgents)}
              <span title={countLabel} aria-label={countLabel} className="text-[12px] tabular-nums text-studio-muted">
                {resolvedAgents.length}/{totalAgentsCount}
              </span>
            </div>
          ) : (
            <span className="truncate text-[11.5px] text-studio-dim">
              {sk.source === "github" ? "GitHub" : sk.verified ? "Catálogo oficial" : "Pública"}
            </span>
          )}

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => openSkillInspector(sk)}
              className="inline-flex items-center gap-1 rounded-full border border-studio bg-studio-control/60 px-2.5 py-1 text-[11.5px] font-medium text-studio-secondary transition-colors hover:bg-studio-control-hover hover:text-studio-primary"
            >
              <FileCode2 size={12} /> SKILL.md
            </button>
            {isInstalledSection ? (
              !sk.diskOnly && (
                <button
                  type="button"
                  aria-label="Adicionar aos Criativos"
                  title="Adicionar aos Criativos"
                  onClick={() => setBatchSkillTarget(sk)}
                  className="rounded-full border border-studio bg-studio-control px-3 py-1 text-[12px] font-medium text-studio-primary transition-colors hover:bg-studio-control-hover"
                >
                  Vincular
                </button>
              )
            ) : (
              <button
                type="button"
                aria-label={`Instalar habilidade ${sk.name}`}
                title="Instalar habilidade"
                onClick={() =>
                  void daemonApi
                    .installCatalogSkill(sk.slug, [agentes[0]?.agente_id ?? "estrategista"])
                    .then(() => loadCatalogAndApps())
                }
                className="rounded-full border border-studio bg-studio-control px-3 py-1 text-[12px] font-medium text-studio-primary transition-colors hover:bg-studio-control-hover"
              >
                + Instalar
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.02em] text-studio-primary">Habilidades</h1>
          <p className="mt-1 text-[14px] text-studio-muted">
            Gerencie instruções reutilizáveis (SKILL.md), upgrades modulares e vincule aos seus Criativos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <SlidingTabs<MarketplaceSourceFilter>
            ariaLabel="Filtro de origem das habilidades"
            value={sourceFilter}
            onChange={setSourceFilter}
            variant="subtle"
            tabs={[
              { id: "all", label: "Todas" },
              { id: "verified", label: "Verificadas" },
              { id: "public", label: "Públicas" },
            ]}
          />
          <button type="button" onClick={() => setCreateSkillModalOpen(true)} className="studio-btn-primary inline-flex items-center gap-2 px-4 py-2 text-[14px]">
            <Plus size={16} /> Criar habilidade
          </button>
        </div>
      </header>

      <div className="space-y-3">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-studio-muted" />
          <input
            type="search"
            aria-label="Buscar na Loja"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar habilidades por nome, descrição ou colar link do GitHub..."
            className="w-full rounded-[12px] border border-studio bg-studio-control py-2.5 pl-10 pr-4 text-[14px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
          />
        </div>
        {categoryChips.length > 0 && (
          <div role="region" aria-label="Filtrar habilidades por categoria" className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setSelectedCategory("all")} className={chipClass(selectedCategory === "all")}>
              <span>Todas</span>
              <span className="tabular-nums opacity-75">{totalSkillsCount}</span>
            </button>
            {categoryChips.map((chip) => {
              const active = selectedCategory === chip.name;
              return (
                <button key={chip.name} type="button" onClick={() => setSelectedCategory(active ? "all" : chip.name)} className={chipClass(active)}>
                  <span>{chip.name}</span>
                  <span className="tabular-nums opacity-75">{chip.count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {isGithubUrlCandidate(query) && (
        <section className="space-y-3 rounded-[16px] border border-studio-warning/45 bg-studio-surface p-4">
          <div className="flex items-start gap-2 rounded-[10px] border border-studio-warning/35 bg-studio-warning/10 p-3 text-[12px] text-studio-warning">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              Origem externa do GitHub: este pacote não foi auditado pela equipe do estúdio. Revise as instruções antes de vincular aos seus Criativos.
            </span>
          </div>
          {githubLoading ? (
            <p className="text-[14px] text-studio-muted">Inspecionando repositório GitHub...</p>
          ) : githubPreview && githubPreview.items.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {githubPreview.items.map((item) => (
                <div key={item.path} className="flex items-center justify-between gap-3 rounded-[12px] border border-studio bg-studio-canvas p-3">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold text-studio-primary">{item.name}</p>
                    <p className="truncate text-[12px] text-studio-muted">{item.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleInstallGithubItem(githubPreview.repositoryUrl, githubPreview.kind, item.path)}
                    className="studio-btn-primary shrink-0 px-3 py-1.5 text-[12px]"
                  >
                    Instalar habilidade
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-studio-muted">Nenhum arquivo SKILL.md ou manifesto compatível localizado neste repositório.</p>
          )}
        </section>
      )}

      {upgrades.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Package size={16} className="text-studio-info" />
            <h2 className="text-[16px] font-semibold text-studio-primary">Pacotes &amp; Upgrades Modulares</h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {upgrades.map((up) => (
              <div key={up.id} className="flex flex-col justify-between gap-3 rounded-[16px] border border-studio bg-studio-surface p-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-studio-primary">{up.nome}</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        up.instalado ? "bg-studio-success/15 text-studio-success" : "border border-studio bg-studio-control text-studio-secondary"
                      }`}
                    >
                      {up.instalado ? "Instalado" : "Upgrade modular"}
                    </span>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-studio-muted">{up.descricao}</p>
                  <p className="text-[11.5px] text-studio-dim">Criativos: {up.agentes.join(", ")}</p>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-studio/60 pt-2.5">
                  <code className="truncate font-mono text-[11px] text-studio-dim">{up.comando_cli}</code>
                  {!up.instalado && onInstallUpgrade && (
                    <button
                      type="button"
                      disabled={installingUpgradeId === up.id}
                      onClick={() => void handleActivateUpgrade(up.id, up.nome)}
                      className="studio-btn-primary shrink-0 px-3.5 py-1.5 text-[12px] disabled:opacity-50"
                    >
                      {installingUpgradeId === up.id ? "Ativando..." : "Ativar pacote"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {visibleInstalled.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[20px] font-semibold text-studio-primary">Suas habilidades</h2>
            <span className="text-[12px] tabular-nums text-studio-muted">{visibleInstalled.length}</span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {visibleInstalled.map((sk) => renderSkillCard(sk, true))}
          </div>
        </section>
      )}

      {visibleCatalogGroups.map((grp) => {
        const isExpanded = selectedCategory !== "all" || Boolean(expandedCatGroups[grp.category]);
        const items = isExpanded ? grp.items : grp.items.slice(0, 6);
        return (
          <section key={grp.category} className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[20px] font-semibold text-studio-primary">{grp.category}</h2>
                <span className="text-[12px] tabular-nums text-studio-muted">{grp.items.length}</span>
              </div>
              {selectedCategory === "all" && grp.items.length > 6 && (
                <button
                  type="button"
                  onClick={() => setExpandedCatGroups((prev) => ({ ...prev, [grp.category]: !prev[grp.category] }))}
                  className="text-[13px] font-semibold text-studio-info hover:underline"
                >
                  {isExpanded ? "Mostrar menos" : `Ver todas (${grp.items.length})`}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {items.map((sk) => renderSkillCard(sk, false))}
            </div>
          </section>
        );
      })}

      {visibleInstalled.length === 0 && visibleCatalogGroups.length === 0 && !isGithubUrlCandidate(query) && (
        <div className="flex flex-col items-center justify-center space-y-3 rounded-[16px] border border-studio bg-studio-surface py-12 px-4 text-center">
          <h2 className="text-[18px] font-semibold text-studio-primary">Nenhuma habilidade encontrada</h2>
          <p className="text-[13.5px] text-studio-muted">
            Ajuste os filtros de origem ou categoria, ou crie uma habilidade personalizada em SKILL.md.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSourceFilter("all");
                setSelectedCategory("all");
              }}
              className="studio-btn-secondary px-4 py-2 text-[13px]"
            >
              Limpar filtros
            </button>
            <button type="button" onClick={() => setCreateSkillModalOpen(true)} className="studio-btn-primary px-4 py-2 text-[13px]">
              + Criar habilidade
            </button>
          </div>
        </div>
      )}

      <SkillInspectModal target={inspectedTarget} onClose={() => setInspectedTarget(null)} />
    </div>
  );
}
