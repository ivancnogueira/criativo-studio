import React, { useCallback, useEffect, useMemo, useState } from "react";
import type {
  MetaGalleryPeriod,
  MetaGalleryPostItem,
  MetaGalleryResponse,
} from "@criativo/contracts";
import {
  BarChart3, Bookmark, ExternalLink, Eye, Film, Heart, History, Image as ImageIcon, Layers,
  Loader2, MessageCircle, Plug, RefreshCw, Share2, Sparkles, Trash2, TrendingUp,
} from "lucide-react";
import { CarbonSelect } from "../../components/ui/CarbonControls";
import { daemonApi } from "../../services/websocket-client";
import { MetaAuditLogDrawer } from "./MetaAuditLogDrawer";
import { MetaMediaDeleteModal } from "./MetaMediaDeleteModal";
import { MetaRetentionInsightsPanel } from "./MetaRetentionInsightsPanel";

export interface PublishedGalleryMetricsPageProps {
  onOpenInstagramConfig: () => void;
  onAnalyzeWithAgent: (prompt: string) => void;
}

type SortKey = "recent" | "reach" | "saved" | "save_rate";
type FormatFilter = "todos" | "carrossel" | "reels" | "imagem";

function skipRateColorClass(val: number | null | undefined): string {
  if (typeof val !== "number") return "text-studio-muted";
  return val <= 35 ? "text-studio-success" : val <= 50 ? "text-studio-warning" : "text-studio-danger";
}

function formatNumberPt(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return val.toLocaleString("pt-BR");
}

function formatDatePt(iso: string | null): string {
  if (!iso) return "Data indisponível";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}

function formatBadgeMeta(fmt: MetaGalleryPostItem["formato_normalizado"]) {
  switch (fmt) {
    case "carrossel":
      return { label: "Carrossel", className: "bg-studio-success/15 text-studio-success", Icon: Layers };
    case "reels":
      return { label: "Reels", className: "bg-[#D97757]/15 text-[#B85738] dark:text-[#F4A286]", Icon: Film };
    case "story":
      return { label: "Story", className: "bg-studio-warning/15 text-studio-warning", Icon: ImageIcon };
    default:
      return { label: "Imagem", className: "bg-studio-info/15 text-studio-info", Icon: ImageIcon };
  }
}

export const PublishedGalleryMetricsPage: React.FC<PublishedGalleryMetricsPageProps> = ({
  onOpenInstagramConfig,
  onAnalyzeWithAgent,
}) => {
  const [periodo, setPeriodo] = useState<MetaGalleryPeriod>("30d");
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("todos");
  const [sortKey, setSortKey] = useState<SortKey>("recent");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MetaGalleryResponse | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MetaGalleryPostItem | null>(null);
  const [intelligenceNonce, setIntelligenceNonce] = useState(0);

  const loadGallery = useCallback(async (targetPeriod: MetaGalleryPeriod, refresh: boolean) => {
    if (refresh) {
      setSyncing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await daemonApi.getInstagramMetricsGallery({
        periodo: targetPeriod,
        refresh,
      });
      setData(res);
      if (refresh) setIntelligenceNonce((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao consultar galeria de métricas.");
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void loadGallery(periodo, false);
  }, [periodo, loadGallery]);

  const visiblePosts = useMemo(() => {
    const raw = data?.posts ?? [];
    const filtered =
      formatFilter === "todos" ? raw : raw.filter((p) => p.formato_normalizado === formatFilter);

    return [...filtered].sort((a, b) => {
      if (sortKey === "reach") return (b.reach ?? -1) - (a.reach ?? -1);
      if (sortKey === "saved") return (b.saved ?? -1) - (a.saved ?? -1);
      if (sortKey === "save_rate") {
        return (b.taxa_salvamento_pct ?? -1) - (a.taxa_salvamento_pct ?? -1);
      }
      const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
      const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
      return tb - ta;
    });
  }, [data?.posts, formatFilter, sortKey]);

  const handleAnalyzePost = (post: MetaGalleryPostItem) => {
    const summaryPrompt = [
      `Analise este post publicado no Instagram (${post.formato_normalizado.toUpperCase()}) e crie 3 variações de gancho e estrutura para superar os resultados atuais:`,
      `- Resumo da legenda: "${post.caption_resumo || "Sem legenda"}"`,
      `- Alcance: ${post.reach ?? "N/D"} · Visualizações: ${post.views ?? "N/D"}`,
      `- Curtidas: ${post.likes ?? "N/D"} · Comentários: ${post.comments ?? "N/D"}`,
      `- Salvamentos: ${post.saved ?? "N/D"} · Taxa de salvamento: ${post.taxa_salvamento_pct ?? "N/D"}%`,
      `- Compartilhamentos: ${post.shares ?? "N/D"} · Reposts: ${post.reposts ?? "N/D"} · Skip Rate 3s: ${post.skip_rate_3s_pct ?? "N/D"}%`,
    ].join("\n");
    onAnalyzeWithAgent(summaryPrompt);
  };

  const summary = data?.summary;
  const missingCredentials = data?.error_code === "CRV-META-001" && (data?.posts.length ?? 0) === 0;

  return (
    <section
      aria-label="Galeria de Posts Publicados com Métricas Meta"
      className="flex-1 h-full overflow-y-auto bg-studio-frame p-6 text-studio-primary"
    >
      <div className="w-full space-y-6">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-studio pb-5">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-studio-success" />
              <h1 className="text-2xl font-semibold text-studio-primary">
                Galeria & Métricas Instagram
              </h1>
            </div>
            <p className="mt-1 text-xs text-studio-muted">
              Performance real por post via Meta Graph API{" "}
              {data?.api_version ? `(${data.api_version})` : ""}
              {data?.conta?.username ? ` · @${data.conta.username}` : ""}
              {data?.from_cache ? " · Cache local SQLite" : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-studio bg-studio-native-canvas p-1">
              {(["7d", "28d", "30d", "90d"] as MetaGalleryPeriod[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriodo(p)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    periodo === p ? "bg-studio-control text-studio-primary" : "text-studio-muted hover:text-studio-primary"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-native-canvas px-3 py-2 text-xs font-medium text-studio-secondary hover:bg-studio-surface hover:text-studio-primary"
            >
              <History className="h-3.5 w-3.5 text-studio-info" />
              <span>Auditoria Meta</span>
            </button>

            <button
              type="button"
              disabled={syncing}
              onClick={() => void loadGallery(periodo, true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-success px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0D0D0D] hover:opacity-90 disabled:opacity-60"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Sincronizar Meta API</span>
            </button>
          </div>
        </header>

        {/* Barra de 4 KPIs do Período */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4">
            <p className="text-[11.5px] text-studio-muted">Alcance Total ({periodo})</p>
            <p className="mt-1 text-2xl font-semibold text-studio-primary tabular-nums">
              {formatNumberPt(summary?.alcance_total ?? 0)}
            </p>
            <p className="mt-1 text-[11px] text-studio-dim">
              Média por post: {formatNumberPt(summary?.alcance_medio ?? 0)}
            </p>
          </div>

          <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4">
            <p className="text-[11.5px] text-studio-muted">Salvamentos Totais</p>
            <p className="mt-1 text-2xl font-semibold text-studio-success tabular-nums">
              {formatNumberPt(summary?.salvamentos_total ?? 0)}
            </p>
            <p className="mt-1 text-[11px] text-studio-dim">
              Interações totais: {formatNumberPt(summary?.interacoes_total ?? 0)}
            </p>
          </div>

          <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4">
            <p className="text-[11.5px] text-studio-muted">Taxa Média de Salvamento</p>
            <p className="mt-1 text-2xl font-semibold text-studio-info tabular-nums">
              {summary?.taxa_salvamento_media_pct !== null && summary?.taxa_salvamento_media_pct !== undefined
                ? `${summary.taxa_salvamento_media_pct}%`
                : "—"}
            </p>
            <p className="mt-1 text-[11px] text-studio-dim">
              Melhor taxa:{" "}
              {summary?.melhor_taxa_salvamento_pct !== null && summary?.melhor_taxa_salvamento_pct !== undefined
                ? `${summary.melhor_taxa_salvamento_pct}%`
                : "—"}
            </p>
          </div>

          <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4">
            <p className="text-[11.5px] text-studio-muted">Formato Vencedor</p>
            <p className="mt-1 flex items-center gap-2 text-2xl font-semibold capitalize text-studio-primary">
              <TrendingUp className="h-5 w-5 text-studio-warning" />
              <span>{summary?.melhor_formato ?? "—"}</span>
            </p>
            <p className="mt-1 text-[11px] text-studio-dim">
              Posts analisados: {summary?.total_posts ?? 0}
            </p>
          </div>
        </div>

        {/* Avisos / Erro */}
        {error && (
          <div className="rounded-xl border border-studio-danger/30 bg-studio-danger/10 px-4 py-3 text-xs text-studio-danger">
            {error}
          </div>
        )}
        {data?.avisos && data.avisos.length > 0 && !missingCredentials && (
          <div className="rounded-xl border border-studio-warning/30 bg-studio-warning/10 px-4 py-2.5 text-xs text-studio-warning">
            {data.avisos[0]}
          </div>
        )}

        {/* Estado Vazio Orientativo quando Conta Meta não configurada */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-studio bg-studio-native-canvas py-16 text-xs text-studio-muted">
            <Loader2 className="h-4 w-4 animate-spin text-studio-info" />
            <span>Carregando galeria de métricas do Instagram...</span>
          </div>
        ) : missingCredentials ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-studio-strong bg-studio-native-canvas px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-studio-surface text-studio-info">
              <Plug className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold text-studio-primary">
              Conecte sua conta Instagram / Meta para ver métricas reais
            </h2>
            <p className="max-w-lg text-xs leading-relaxed text-studio-muted">
              Configure seu Access Token e Business Account ID com segurança no Cofre AES-256-GCM para sincronizar alcance, salvamentos, retenção de Reels e gerar variações vencedoras com seus Criativos.
            </p>
            <button
              type="button"
              onClick={onOpenInstagramConfig}
              className="mt-1 inline-flex items-center gap-2 rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              <Plug className="h-3.5 w-3.5" />
              <span>Abrir Integrações → Instagram / Meta</span>
            </button>
          </div>
        ) : (
          <>
            <MetaRetentionInsightsPanel
              periodo={periodo}
              formatFilter={formatFilter}
              refreshNonce={intelligenceNonce}
              onAnalyzeWithAgent={onAnalyzeWithAgent}
            />

            {/* Barra de filtros e ordenação da grade */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {(["todos", "carrossel", "reels", "imagem"] as FormatFilter[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setFormatFilter(fmt)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                      formatFilter === fmt
                        ? "bg-studio-control text-studio-primary"
                        : "bg-studio-native-canvas text-studio-muted hover:text-studio-primary"
                    }`}
                  >
                    {fmt === "todos" ? "Todos" : fmt}
                  </button>
                ))}
              </div>

              <div className="w-56">
                <CarbonSelect<SortKey>
                  ariaLabel="Ordenar posts da galeria"
                  value={sortKey}
                  onChange={setSortKey}
                  options={[
                    { value: "recent", label: "Mais recentes" },
                    { value: "reach", label: "Maior alcance" },
                    { value: "saved", label: "Mais salvos" },
                    { value: "save_rate", label: "Maior taxa de salvamento" },
                  ]}
                />
              </div>
            </div>

            {visiblePosts.length === 0 ? (
              <div className="rounded-2xl border border-studio bg-studio-native-canvas py-12 text-center text-xs text-studio-muted">
                Nenhum post encontrado para o período e filtro selecionados.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {visiblePosts.map((post) => {
                  const badge = formatBadgeMeta(post.formato_normalizado);
                  const BadgeIcon = badge.Icon;
                  return (
                    <article
                      key={post.id}
                      className="flex flex-col justify-between overflow-hidden rounded-2xl border border-studio bg-studio-native-canvas transition-colors hover:border-studio-strong"
                    >
                      <div>
                        {/* Cabeçalho visual estilo card Instagram */}
                        <div className="flex items-center justify-between border-b border-studio bg-studio-canvas px-3.5 py-2.5">
                          <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${badge.className}`}>
                            <BadgeIcon className="h-3 w-3" />
                            {badge.label}
                          </span>
                          <span className="text-[10.5px] text-studio-muted">
                            {formatDatePt(post.timestamp)}
                          </span>
                        </div>

                        <div className="p-3.5 space-y-3">
                          <p className="line-clamp-3 min-h-[48px] text-xs leading-relaxed text-studio-secondary">
                            {post.caption_resumo || "Post publicado sem legenda resumida."}
                          </p>

                          {/* Grade compacta com as 5 métricas Meta */}
                          <div className="grid grid-cols-3 gap-2 rounded-xl border border-studio bg-studio-inset p-2.5 text-center">
                            <div>
                              <p className="flex items-center justify-center gap-1 text-[10px] text-studio-muted">
                                <Eye className="h-3 w-3 text-studio-info" />
                                Alcance
                              </p>
                              <p className="mt-0.5 text-xs font-semibold text-studio-primary tabular-nums">
                                {formatNumberPt(post.reach)}
                              </p>
                            </div>
                            <div>
                              <p className="flex items-center justify-center gap-1 text-[10px] text-studio-muted">
                                <Bookmark className="h-3 w-3 text-studio-success" />
                                Salvos
                              </p>
                              <p className="mt-0.5 text-xs font-semibold text-studio-success tabular-nums">
                                {formatNumberPt(post.saved)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-studio-muted">Taxa Salv.</p>
                              <p className="mt-0.5 text-xs font-semibold text-studio-warning tabular-nums">
                                {post.taxa_salvamento_pct !== null ? `${post.taxa_salvamento_pct}%` : "—"}
                              </p>
                            </div>
                            <div>
                              <p className="flex items-center justify-center gap-1 text-[10px] text-studio-muted">
                                <Heart className="h-3 w-3 text-studio-danger" />
                                Curtidas
                              </p>
                              <p className="mt-0.5 text-xs font-medium text-studio-secondary tabular-nums">
                                {formatNumberPt(post.likes)}
                              </p>
                            </div>
                            <div>
                              <p className="flex items-center justify-center gap-1 text-[10px] text-studio-muted">
                                <MessageCircle className="h-3 w-3" />
                                Coment.
                              </p>
                              <p className="mt-0.5 text-xs font-medium text-studio-secondary tabular-nums">
                                {formatNumberPt(post.comments)}
                              </p>
                            </div>
                            <div>
                              <p className="flex items-center justify-center gap-1 text-[10px] text-studio-muted">
                                <Share2 className="h-3 w-3" />
                                Compart.
                              </p>
                              <p className="mt-0.5 text-xs font-medium text-studio-secondary tabular-nums">
                                {formatNumberPt(post.shares)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-studio-muted">Reposts</p>
                              <p className="mt-0.5 text-xs font-medium text-studio-secondary tabular-nums">
                                {formatNumberPt(post.reposts)}
                              </p>
                            </div>
                            {(post.formato_normalizado === "reels" || typeof post.skip_rate_3s_pct === "number") && (
                              <div className="col-span-2">
                                <p className="text-[10px] text-studio-muted">Skip 3s</p>
                                <p className={`mt-0.5 text-xs font-semibold tabular-nums ${skipRateColorClass(post.skip_rate_3s_pct)}`}>
                                  {typeof post.skip_rate_3s_pct === "number" ? `${post.skip_rate_3s_pct}%` : "—"}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Ações do Card */}
                      <div className="flex items-center gap-2 border-t border-studio bg-studio-inset px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => handleAnalyzePost(post)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-studio-surface px-3 py-1.5 text-xs font-semibold text-studio-primary hover:bg-studio-control-hover"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-studio-success" />
                          <span>Analisar com Criativo</span>
                        </button>
                        {post.permalink && (
                          <a
                            href={post.permalink}
                            target="_blank"
                            rel="noreferrer"
                            title="Abrir publicação"
                            className="rounded-xl border border-studio-strong p-1.5 text-studio-muted hover:bg-studio-surface hover:text-studio-primary"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          aria-label={`Excluir mídia ${post.id}`}
                          title="Excluir publicação"
                          onClick={() => setDeleteTarget(post)}
                          className="rounded-xl border border-studio-strong p-1.5 text-studio-muted hover:border-studio-danger/40 hover:bg-studio-danger/15 hover:text-studio-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <MetaMediaDeleteModal
        post={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onCompleted={({ mediaId }) => {
          setData((prev) =>
            prev ? { ...prev, posts: prev.posts.filter((item) => item.id !== mediaId) } : prev
          );
          void loadGallery(periodo, false);
        }}
      />
      <MetaAuditLogDrawer open={auditOpen} onClose={() => setAuditOpen(false)} />
    </section>
  );
};
