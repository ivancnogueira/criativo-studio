import React, { useMemo, useState } from "react";
import type { WhatsNewReleaseInfo } from "@criativo/contracts";
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { buildChangelogAnchorUrl, openExternalChangelogUrl } from "../updates/VersionWhatsNewBanner";

export type ChangelogCategoryFilter = "all" | "added" | "changed" | "fixed";

const LONG_DATE_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const TOKEN_REGEX = /(\*\*[^*]+\*\*|`[^`]+`)/g;

const FILTER_TABS: readonly { id: ChangelogCategoryFilter; label: string }[] = [
  { id: "all", label: "Tudo" },
  { id: "added", label: "Novidades" },
  { id: "changed", label: "Melhorias" },
  { id: "fixed", label: "Correções" },
];

const GROUP_META: Record<
  "added" | "changed" | "fixed",
  { heading: string; dotClass: string; badgeClass: string }
> = {
  added: {
    heading: "Novidades",
    dotClass: "bg-studio-accent shadow-studio-island",
    badgeClass: "border-studio-accent/35 bg-studio-accent/10 text-studio-accent",
  },
  changed: {
    heading: "Melhorias",
    dotClass: "bg-studio-info",
    badgeClass: "border-studio-info/35 bg-studio-info/10 text-studio-info",
  },
  fixed: {
    heading: "Correções",
    dotClass: "bg-studio-success",
    badgeClass: "border-studio-success/35 bg-studio-success/10 text-studio-success",
  },
};

function formatReleaseDateLong(rawDate: string): string {
  const parsed = new Date(`${rawDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return rawDate;
  return LONG_DATE_FORMATTER.format(parsed);
}

function buildReleaseAnchor(versao: string): string {
  const clean = String(versao ?? "").trim().replace(/^v/i, "");
  return clean ? `v${clean.replace(/[^0-9a-z]+/gi, "-").toLowerCase()}` : "topo";
}

function parseSemverParts(v: string): [number, number, number] {
  const clean = String(v ?? "").trim().replace(/^v/i, "").split("-")[0] ?? "";
  const nums = clean.split(".").map((n) => Number.parseInt(n, 10) || 0);
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
}

function compareSemverDesc(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pb[i]! - pa[i]!;
  }
  return 0;
}

const ChangelogInlineText: React.FC<{ text: string }> = ({ text }) => {
  const parts = text.split(TOKEN_REGEX);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return (
            <strong key={index} className="font-semibold text-studio-primary">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            <code
              key={index}
              className="rounded-md border border-studio-strong bg-studio-inset px-1.5 py-0.5 font-mono text-[0.82em] text-studio-accent"
            >
              {part.slice(1, -1)}
            </code>
          );
        }
        return <React.Fragment key={index}>{part}</React.Fragment>;
      })}
    </>
  );
};

export interface ChangelogFeedPanelProps {
  whatsNew: WhatsNewReleaseInfo | null;
  checking?: boolean;
  hideSummaryHeader?: boolean;
  onCheckUpdates?: () => Promise<void>;
  currentVersionOverride?: string;
  upcomingUpdate?: {
    version: string;
    markdown?: string | null;
    readyToRestart?: boolean;
  } | null;
}

export const ChangelogFeedPanel: React.FC<ChangelogFeedPanelProps> = ({
  whatsNew,
  checking = false,
  hideSummaryHeader = false,
  onCheckUpdates,
  currentVersionOverride,
  upcomingUpdate = null,
}) => {
  const [filter, setFilter] = useState<ChangelogCategoryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllHistory, setShowAllHistory] = useState(false);

  const currentVersion = String(currentVersionOverride ?? whatsNew?.versao_atual ?? "1.0.0")
    .trim()
    .replace(/^v/i, "");

  const notes = useMemo(() => {
    const raw = Array.isArray(whatsNew?.notas) ? whatsNew.notas : [];
    // Ordena sempre da versão mais recente para a mais antiga e coloca a instalada em evidência
    return [...raw].sort((a, b) => compareSemverDesc(a.versao, b.versao));
  }, [whatsNew?.notas]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredNotes = useMemo(() => {
    return notes.filter((rel) => {
      const groups: Array<{ type: "added" | "changed" | "fixed"; items: string[] }> = [
        { type: "added", items: rel.added ?? [] },
        { type: "changed", items: rel.changed ?? [] },
        { type: "fixed", items: rel.fixed ?? [] },
      ];
      const hasGroupMatch = groups.some((g) => {
        if (filter !== "all" && g.type !== filter) return false;
        if (!normalizedQuery) return g.items.length > 0;
        return g.items.some((item) => item.toLowerCase().includes(normalizedQuery));
      });
      if (hasGroupMatch) return true;
      if (!normalizedQuery) return false;
      return filter === "all" && rel.versao.toLowerCase().includes(normalizedQuery);
    });
  }, [notes, filter, normalizedQuery]);

  const isFiltering = filter !== "all" || normalizedQuery.length > 0;
  const visibleNotes =
    showAllHistory || isFiltering ? filteredNotes : filteredNotes.slice(0, 3);

  const upcomingLines = useMemo(() => {
    if (!upcomingUpdate?.markdown) return [];
    return upcomingUpdate.markdown
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
      .filter(Boolean);
  }, [upcomingUpdate?.markdown]);

  return (
    <div className="space-y-4">
      {!hideSummaryHeader && (
        <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-studio-accent" />
              <span className="text-[14px] font-semibold text-studio-primary">Versão instalada</span>
              <span className="rounded-lg border border-studio-accent/35 bg-studio-accent/10 px-2 py-0.5 font-mono text-[12px] font-bold text-studio-accent">
                v{currentVersion}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[12px] text-studio-muted">
              <CheckCircle2 className="h-3.5 w-3.5 text-studio-success" />
              <span>
                {whatsNew?.atualizacao_disponivel
                  ? "Nova versão local detectada nas notas de lançamento."
                  : "Ambiente local atualizado conforme catálogo oficial."}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onCheckUpdates && (
              <button
                type="button"
                disabled={checking}
                onClick={() => void onCheckUpdates()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-light px-3 py-1.5 text-[12px] font-semibold text-studio-on-light hover:bg-studio-light-hover disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                <span>Verificar atualizações</span>
              </button>
            )}
            {notes.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllHistory((v) => !v)}
                className="rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-[12px] font-semibold text-studio-secondary hover:border-studio-accent/40"
              >
                {showAllHistory ? "Recolher histórico" : "Abrir histórico de versões"}
              </button>
            )}
          </div>
        </div>
      )}

      {upcomingUpdate && (
        <article className="relative overflow-hidden rounded-2xl border border-studio-accent/40 bg-studio-native-canvas p-5 space-y-3 shadow-studio-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-studio-accent/45 bg-studio-accent/15 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wide text-studio-accent">
                <span className="h-1.5 w-1.5 rounded-full bg-studio-accent animate-pulse" />
                {upcomingUpdate.readyToRestart ? "Pronta para reiniciar" : "Nova release disponível"}
              </span>
              <span className="font-mono text-[15px] font-extrabold text-studio-primary">
                CriativoOS <span className="text-studio-accent">v{upcomingUpdate.version.replace(/^v/i, "")}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => openExternalChangelogUrl(buildChangelogAnchorUrl(upcomingUpdate.version))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1 font-mono text-[11px] text-studio-secondary transition hover:border-studio-accent/40 hover:text-studio-accent"
            >
              <span>Ver no site</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
          {upcomingLines.length > 0 && (
            <ul className="space-y-2 rounded-xl border border-studio bg-studio-surface p-4">
              {upcomingLines.map((line, idx) => (
                <li key={idx} className="relative pl-4 text-[13px] leading-relaxed text-studio-secondary">
                  <span className="absolute left-0 top-[0.58em] h-1.5 w-1.5 rounded-full bg-studio-accent" />
                  <ChangelogInlineText text={line} />
                </li>
              ))}
            </ul>
          )}
        </article>
      )}

      {notes.length > 0 && (
        <div className="rounded-2xl border border-studio bg-studio-native-canvas p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_TABS.map((tab) => {
                const selected = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`rounded-xl px-3 py-1.5 text-[12px] font-semibold transition ${
                      selected
                        ? "bg-studio-accent text-studio-on-accent shadow-studio-card"
                        : "bg-studio-control text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative min-w-[210px] flex-1 sm:max-w-[260px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-studio-dim" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar recurso ou versão..."
                aria-label="Buscar nas notas de versão"
                className="w-full rounded-xl border border-studio-strong bg-studio-inset py-1.5 pl-8 pr-8 text-[12px] text-studio-primary placeholder:text-studio-dim focus:border-studio-accent/60 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Limpar busca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-studio-muted hover:text-studio-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {filteredNotes.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {filteredNotes.slice(0, 8).map((rel) => {
                const cleanVer = rel.versao.replace(/^v/i, "");
                const isActiveVer = cleanVer === currentVersion;
                return (
                  <button
                    key={rel.versao}
                    type="button"
                    onClick={() => {
                      if (typeof document !== "undefined") {
                        document
                          .getElementById(`studio-changelog-${buildReleaseAnchor(rel.versao)}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }
                    }}
                    className={`shrink-0 rounded-full border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                      isActiveVer
                        ? "border-studio-accent/55 bg-studio-accent/15 text-studio-accent"
                        : "border-studio-strong bg-studio-surface text-studio-muted hover:border-studio-accent/40 hover:text-studio-primary"
                    }`}
                  >
                    v{cleanVer}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {visibleNotes.length === 0 ? (
        <div className="rounded-2xl border border-studio bg-studio-native-canvas p-8 text-center space-y-2">
          <p className="text-[14px] font-semibold text-studio-primary">
            {notes.length === 0
              ? "Nenhuma nota de lançamento carregada nesta visualização."
              : "Nenhuma nota encontrada para este filtro."}
          </p>
          {isFiltering && (
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setSearchQuery("");
              }}
              className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-studio-accent/40 bg-studio-accent/10 px-3.5 py-1.5 text-[12px] font-semibold text-studio-accent hover:bg-studio-accent/20"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Limpar filtros</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {visibleNotes.map((rel, idx) => {
            const cleanVer = rel.versao.replace(/^v/i, "");
            const anchor = buildReleaseAnchor(cleanVer);
            const isCurrent = cleanVer === currentVersion;
            const isLatestCatalog = idx === 0 && !isFiltering;
            const groups = (
              [
                { type: "added" as const, items: rel.added ?? [] },
                { type: "changed" as const, items: rel.changed ?? [] },
                { type: "fixed" as const, items: rel.fixed ?? [] },
              ] satisfies Array<{ type: "added" | "changed" | "fixed"; items: string[] }>
            )
              .filter((g) => filter === "all" || g.type === filter)
              .map((g) => ({
                ...g,
                items: normalizedQuery
                  ? g.items.filter((it) => it.toLowerCase().includes(normalizedQuery))
                  : g.items,
              }))
              .filter((g) => g.items.length > 0);

            return (
              <article
                key={rel.versao}
                id={`studio-changelog-${anchor}`}
                className={`rounded-2xl border bg-studio-native-canvas p-5 space-y-4 transition ${
                  isCurrent ? "border-studio-accent/35" : "border-studio"
                }`}
              >
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-studio pb-3.5">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <time
                        dateTime={rel.data}
                        className="font-mono text-[11px] font-medium uppercase tracking-wider text-studio-muted"
                      >
                        {formatReleaseDateLong(rel.data)}
                      </time>
                      {isCurrent && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-studio-accent/40 bg-studio-accent/15 px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wide text-studio-accent">
                          <span className="h-1.5 w-1.5 rounded-full bg-studio-accent animate-pulse" />
                          <span>Em uso agora</span>
                        </span>
                      )}
                      {!isCurrent && isLatestCatalog && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-studio-success/35 bg-studio-success/10 px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wide text-studio-success">
                          Mais recente
                        </span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-2">
                      <span className="text-[17px] font-extrabold tracking-tight text-studio-primary">
                        CriativoOS
                      </span>
                      <span className="font-mono text-[16px] font-bold text-studio-accent">
                        v{cleanVer}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openExternalChangelogUrl(buildChangelogAnchorUrl(cleanVer))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1 font-mono text-[11px] text-studio-secondary transition hover:border-studio-accent/40 hover:text-studio-accent"
                  >
                    <Link2 className="h-3 w-3" />
                    <span>#{anchor}</span>
                  </button>
                </header>

                <div className="space-y-3">
                  {groups.map((group) => {
                    const meta = GROUP_META[group.type];
                    return (
                      <section
                        key={group.type}
                        className="rounded-xl border border-studio bg-studio-surface p-4"
                      >
                        <h4 className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-wider text-studio-primary">
                          <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                          <span>{meta.heading}</span>
                          <span
                            className={`ml-auto rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${meta.badgeClass}`}
                          >
                            {group.items.length}
                          </span>
                        </h4>

                        <ul className="mt-3 space-y-2">
                          {group.items.map((line, i) => (
                            <li
                              key={i}
                              className="relative pl-4 text-[13px] leading-relaxed text-studio-secondary"
                            >
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-[0.6em] h-1.5 w-1.5 rounded-full bg-studio-dim"
                              />
                              <ChangelogInlineText text={line} />
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {hideSummaryHeader && !isFiltering && filteredNotes.length > 3 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowAllHistory((v) => !v)}
            className="rounded-xl border border-studio-strong bg-studio-native-canvas px-3.5 py-2 text-[12px] font-semibold text-studio-secondary hover:border-studio-accent/40 hover:text-studio-accent"
          >
            {showAllHistory
              ? "Recolher histórico"
              : `Abrir histórico completo (${filteredNotes.length} versões)`}
          </button>
        </div>
      )}
    </div>
  );
};
