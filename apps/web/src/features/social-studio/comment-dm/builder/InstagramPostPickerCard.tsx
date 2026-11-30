import React, { useState } from "react";
import type { CommentRuleScope, MetaMediaCatalogItem } from "@criativo/contracts";
import { AlertTriangle, Check, Film, Grid, Image as ImageIcon, RefreshCw } from "lucide-react";
import { resolveActiveServerUrl } from "../../../../services/http-client";
import { SelectInstagramMediaModal } from "./SelectInstagramMediaModal";

export interface InstagramPostPickerCardProps {
  postScope: CommentRuleScope;
  targetMediaIds: string[];
  mediaItems: MetaMediaCatalogItem[];
  loadingMedia: boolean;
  mediaError?: string | null;
  onChangeScope: (scope: CommentRuleScope) => void;
  onChangeMediaIds: (ids: string[], coverThumbUrl: string | null) => void;
  onRefreshMedia: () => Promise<void>;
  onOpenInstagramConfig?: () => void;
  onFocusPreviewTab?: (tab: "post" | "comments" | "dm") => void;
}

export const InstagramPostPickerCard: React.FC<InstagramPostPickerCardProps> = ({
  postScope,
  targetMediaIds,
  mediaItems,
  loadingMedia,
  mediaError,
  onChangeScope,
  onChangeMediaIds,
  onRefreshMedia,
  onOpenInstagramConfig,
  onFocusPreviewTab,
}) => {
  const [modalOpen, setModalOpen] = useState(false);

  const quickItems = mediaItems.slice(0, 3);

  const toggleSinglePost = (item: MetaMediaCatalogItem) => {
    onFocusPreviewTab?.("post");
    onChangeScope("specific_posts");
    const already = targetMediaIds.includes(item.media_id);
    const nextIds = already
      ? targetMediaIds.filter((x) => x !== item.media_id)
      : [item.media_id, ...targetMediaIds.filter((x) => x !== item.media_id)];
    const primary = mediaItems.find((m) => m.media_id === nextIds[0]) ?? null;
    onChangeMediaIds(nextIds, primary?.proxy_thumbnail_url ?? null);
  };

  const handleModalConfirm = (ids: string[]) => {
    const primary = mediaItems.find((m) => m.media_id === ids[0]) ?? null;
    onChangeScope("specific_posts");
    onChangeMediaIds(ids, primary?.proxy_thumbnail_url ?? null);
    onFocusPreviewTab?.("post");
  };

  const radioDot = (active: boolean) => (
    <span
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
        active ? "border-studio-info bg-studio-info" : "border-studio-strong bg-studio-surface"
      }`}
    >
      {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
    </span>
  );

  return (
    <section
      className="space-y-3"
      onClick={() => onFocusPreviewTab?.("post")}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold tracking-tight text-studio-primary">
          Quando alguém faz um comentário
        </h2>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void onRefreshMedia();
          }}
          disabled={loadingMedia}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary disabled:opacity-50"
          title="Recarregar publicações reais do Instagram"
        >
          <RefreshCw className={`h-3 w-3 ${loadingMedia ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      {/* Opção 1: Publicação ou Reel específico */}
      <div
        className={`rounded-2xl border p-3.5 transition-colors ${
          postScope === "specific_posts"
            ? "border-studio-info/60 bg-studio-surface shadow-xs"
            : "border-studio bg-studio-frame hover:border-studio-strong"
        }`}
      >
        <button
          type="button"
          onClick={() => onChangeScope("specific_posts")}
          className="flex w-full items-center gap-2.5 text-left"
        >
          {radioDot(postScope === "specific_posts")}
          <span className="text-xs font-semibold text-studio-primary">
            uma publicação ou Reels específico
          </span>
          {targetMediaIds.length > 0 && (
            <span className="ml-auto rounded-full bg-studio-info/15 px-2 py-0.5 text-[10px] font-semibold text-studio-info">
              {targetMediaIds.length} ativo(s)
            </span>
          )}
        </button>

        {postScope === "specific_posts" && (
          <div className="mt-3 space-y-2.5">
            {mediaError && mediaItems.length === 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-studio-warning/35 bg-studio-warning/10 p-2.5 text-[11px] text-studio-warning">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="space-y-1">
                  <p>{mediaError}</p>
                  <div className="flex flex-wrap gap-2">
                    {onOpenInstagramConfig && (
                      <button
                        type="button"
                        onClick={onOpenInstagramConfig}
                        className="underline font-semibold"
                      >
                        Abrir Credenciais Meta
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setModalOpen(true)}
                      className="underline font-semibold"
                    >
                      Informar ID manual
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-4 gap-2">
              {quickItems.map((item) => {
                const selected = targetMediaIds.includes(item.media_id);
                const thumbSrc = item.proxy_thumbnail_url
                  ? resolveActiveServerUrl(item.proxy_thumbnail_url)
                  : null;
                return (
                  <button
                    key={item.media_id}
                    type="button"
                    onClick={() => toggleSinglePost(item)}
                    className={`group relative aspect-[3/4] overflow-hidden rounded-xl border transition-all ${
                      selected
                        ? "border-studio-info ring-2 ring-studio-info/60"
                        : "border-studio hover:border-studio-strong"
                    }`}
                    title={item.caption || item.media_id}
                  >
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={item.caption || "Miniatura da publicação"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-studio-inset text-studio-muted">
                        {item.formato === "reels" ? (
                          <Film className="h-4 w-4" />
                        ) : (
                          <ImageIcon className="h-4 w-4" />
                        )}
                      </div>
                    )}
                    {selected && (
                      <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-studio-info text-white shadow">
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-studio-strong bg-studio-inset px-1 text-center text-[11px] font-medium text-studio-secondary hover:border-studio-info hover:text-studio-info transition-colors"
              >
                <Grid className="h-4 w-4" />
                <span>Ver todos</span>
                {mediaItems.length > 0 && (
                  <span className="text-[10px] text-studio-muted">({mediaItems.length})</span>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Opção 2: Qualquer publicação ou Reel */}
      <button
        type="button"
        onClick={() => {
          onChangeScope("all_posts");
          onFocusPreviewTab?.("post");
        }}
        className={`flex w-full items-center gap-2.5 rounded-2xl border p-3.5 text-left transition-colors ${
          postScope === "all_posts"
            ? "border-studio-info/60 bg-studio-surface shadow-xs"
            : "border-studio bg-studio-frame hover:border-studio-strong"
        }`}
      >
        {radioDot(postScope === "all_posts")}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-studio-primary">
              qualquer publicação ou Reel
            </span>
            <span className="rounded bg-studio-info/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-studio-info">
              Global
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-studio-muted">
            Monitora automaticamente todos os posts e Reels da conta.
          </p>
        </div>
      </button>

      {/* Opção 3: Próxima publicação ou Reel */}
      <button
        type="button"
        onClick={() => {
          onChangeScope("future_posts_only");
          onFocusPreviewTab?.("post");
        }}
        className={`flex w-full items-center gap-2.5 rounded-2xl border p-3.5 text-left transition-colors ${
          postScope === "future_posts_only"
            ? "border-studio-info/60 bg-studio-surface shadow-xs"
            : "border-studio bg-studio-frame hover:border-studio-strong"
        }`}
      >
        {radioDot(postScope === "future_posts_only")}
        <div className="min-w-0 flex-1">
          <span className="text-xs font-semibold text-studio-primary">
            próxima publicação ou Reel
          </span>
          <p className="mt-0.5 text-[11px] text-studio-muted">
            Dispara automaticamente apenas em posts publicados a partir de agora.
          </p>
        </div>
      </button>

      <SelectInstagramMediaModal
        open={modalOpen}
        items={mediaItems}
        selectedIds={targetMediaIds}
        loading={loadingMedia}
        errorMessage={mediaError}
        onClose={() => setModalOpen(false)}
        onRefresh={onRefreshMedia}
        onConfirm={handleModalConfirm}
      />
    </section>
  );
};
