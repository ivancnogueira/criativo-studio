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
    dotClass: "bg-[#B9FC01] shadow-[0_0_10px_rgba(185,252,1,0.65)]",
    badgeClass: "border-[#B9FC01]/30 bg-[#B9FC01]/10 text-[#B9FC01]",
  },
  changed: {
    heading: "Melhorias",
    dotClass: "bg-[#38BDF8] shadow-[0_0_10px_rgba(56,189,248,0.55)]",
    badgeClass: "border-sky-400/30 bg-sky-400/10 text-sky-300",
  },
  fixed: {
    heading: "Correções",
    dotClass: "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.5)]",
    badgeClass: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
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
            <strong key={index} className="font-semibold text-white">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            <code
              key={index}
              className="rounded-md border border-white/10 bg-[#131622] px-1.5 py-0.5 font-mono text-[0.82em] text-[#B9FC01]"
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
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F17] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#B9FC01]" />
              <span className="text-[14px] font-semibold text-white">Versão instalada</span>
              <span className="rounded-lg border border-[#B9FC01]/35 bg-[#B9FC01]/10 px-2 py-0.5 font-mono text-[12px] font-bold text-[#B9FC01]">
                v{currentVersion}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[12px] text-slate-400">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#31CF76]" />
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#F0F0F0] px-3 py-1.5 text-[12px] font-semibold text-[#0D0F17] hover:bg-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                <span>Verificar atualizações</span>
              </button>
            )}
            {notes.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllHistory((v) => !v)}
                className="rounded-xl border border-white/10 bg-[#131622] px-3 py-1.5 text-[12px] font-semibold text-slate-200 hover:border-white/25"
              >
                {showAllHistory ? "Recolher histórico" : "Abrir histórico de versões"}
              </button>
            )}
          </div>
        </div>
      )}

      {upcomingUpdate && (
        <article className="relative overflow-hidden rounded-2xl border border-[#B9FC01]/40 bg-gradient-to-br from-[#131622] via-[#0D0F17] to-[#0A0C12] p-5 space-y-3 shadow-[0_0_24px_rgba(185,252,1,0.08)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9FC01]/45 bg-[#B9FC01]/15 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wide text-[#B9FC01]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#B9FC01] animate-pulse" />
                {upcomingUpdate.readyToRestart ? "Pronta para reiniciar" : "Nova release disponível"}
              </span>
              <span className="font-mono text-[15px] font-extrabold text-white">
                CriativoOS <span className="text-[#B9FC01]">v{upcomingUpdate.version.replace(/^v/i, "")}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => openExternalChangelogUrl(buildChangelogAnchorUrl(upcomingUpdate.version))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0D0F17] px-2.5 py-1 font-mono text-[11px] text-slate-300 transition hover:border-[#B9FC01]/40 hover:text-[#B9FC01]"
            >
              <span>Ver no site</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
          {upcomingLines.length > 0 && (
            <ul className="space-y-2 rounded-xl border border-white/[0.06] bg-[#0D0F17]/80 p-4">
              {upcomingLines.map((line, idx) => (
                <li key={idx} className="relative pl-4 text-[13px] leading-relaxed text-slate-300">
                  <span className="absolute left-0 top-[0.58em] h-1.5 w-1.5 rounded-full bg-[#B9FC01]" />
                  <ChangelogInlineText text={line} />
                </li>
              ))}
            </ul>
          )}
        </article>
      )}

      {notes.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F17] p-3.5 space-y-3">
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
                        ? "bg-[#B9FC01] text-[#07080C] shadow-[0_0_16px_rgba(185,252,1,0.22)]"
                        : "bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative min-w-[210px] flex-1 sm:max-w-[260px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar recurso ou versão..."
                aria-label="Buscar nas notas de versão"
                className="w-full rounded-xl border border-white/10 bg-[#07080C] py-1.5 pl-8 pr-8 text-[12px] text-white placeholder-slate-500 focus:border-[#B9FC01]/60 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Limpar busca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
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
                        ? "border-[#B9FC01]/55 bg-[#B9FC01]/15 text-[#B9FC01]"
                        : "border-white/10 bg-[#131622] text-slate-400 hover:border-white/25 hover:text-white"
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
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F17] p-8 text-center space-y-2">
          <p className="text-[14px] font-semibold text-white">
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
              className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-[#B9FC01]/40 bg-[#B9FC01]/10 px-3.5 py-1.5 text-[12px] font-semibold text-[#B9FC01] hover:bg-[#B9FC01]/20"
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
                className={`rounded-2xl border bg-[#0D0F17] p-5 space-y-4 transition ${
                  isCurrent ? "border-[#B9FC01]/35" : "border-white/[0.08]"
                }`}
              >
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] pb-3.5">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <time
                        dateTime={rel.data}
                        className="font-mono text-[11px] font-medium uppercase tracking-wider text-slate-400"
                      >
                        {formatReleaseDateLong(rel.data)}
                      </time>
                      {isCurrent && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9FC01]/40 bg-[#B9FC01]/12 px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wide text-[#B9FC01]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#B9FC01] animate-pulse" />
                          <span>Em uso agora</span>
                        </span>
                      )}
                      {!isCurrent && isLatestCatalog && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wide text-emerald-300">
                          Mais recente
                        </span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-2">
                      <span className="text-[17px] font-extrabold tracking-tight text-white">
                        CriativoOS
                      </span>
                      <span className="font-mono text-[16px] font-bold text-[#B9FC01]">
                        v{cleanVer}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openExternalChangelogUrl(buildChangelogAnchorUrl(cleanVer))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#131622] px-2.5 py-1 font-mono text-[11px] text-slate-300 transition hover:border-[#B9FC01]/40 hover:text-[#B9FC01]"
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
                        className="rounded-xl border border-white/[0.06] bg-[#131622]/75 p-4"
                      >
                        <h4 className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-wider text-white">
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
                              className="relative pl-4 text-[13px] leading-relaxed text-slate-300"
                            >
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-[0.6em] h-1.5 w-1.5 rounded-full bg-slate-500"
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
            className="rounded-xl border border-white/10 bg-[#0D0F17] px-3.5 py-2 text-[12px] font-semibold text-slate-200 hover:border-[#B9FC01]/40 hover:text-[#B9FC01]"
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
