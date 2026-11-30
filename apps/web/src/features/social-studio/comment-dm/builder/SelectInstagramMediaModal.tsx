import React, { useMemo, useState } from "react";
import type { MetaMediaCatalogItem } from "@criativo/contracts";
import {
  Check,
  Film,
  Hash,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { resolveActiveServerUrl } from "../../../../services/http-client";

export interface SelectInstagramMediaModalProps {
  open: boolean;
  items: MetaMediaCatalogItem[];
  selectedIds: string[];
  loading: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onConfirm: (mediaIds: string[]) => void;
}

type MediaTab = "posts" | "reels" | "manual";

export const SelectInstagramMediaModal: React.FC<SelectInstagramMediaModalProps> = ({
  open,
  items,
  selectedIds,
  loading,
  errorMessage,
  onClose,
  onRefresh,
  onConfirm,
}) => {
  const [tab, setTab] = useState<MediaTab>("posts");
  const [search, setSearch] = useState("");
  const [draftIds, setDraftIds] = useState<string[]>(selectedIds);
  const [manualInput, setManualInput] = useState("");

  React.useEffect(() => {
    if (open) setDraftIds(selectedIds);
  }, [open, selectedIds]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (tab === "reels" && item.formato !== "reels") return false;
      if (tab === "posts" && item.formato === "reels") return false;
      if (q) {
        const hay = `${item.caption} ${item.media_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, tab, search]);

  if (!open) return null;

  const toggleId = (id: string) => {
    setDraftIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addManualId = () => {
    const cleaned = manualInput.trim();
    if (!cleaned) return;
    if (!draftIds.includes(cleaned)) {
      setDraftIds((prev) => [...prev, cleaned]);
    }
    setManualInput("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Selecionar publicação ou Reel do Instagram"
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-studio-strong bg-studio-frame shadow-2xl">
        <div className="flex items-center justify-between border-b border-studio px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-studio-primary">
              Selecionar publicação ou Reel
            </h2>
            <p className="text-[11px] text-studio-muted">
              Escolha 1 ou mais conteúdos reais da sua conta Instagram conectada.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
            aria-label="Fechar modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio bg-studio-native-canvas px-5 py-2.5">
          <div className="inline-flex rounded-xl border border-studio bg-studio-inset p-0.5 text-xs">
            {(
              [
                { id: "posts", label: "Publicações", Icon: ImageIcon },
                { id: "reels", label: "Reels", Icon: Film },
                { id: "manual", label: "ID do Post", Icon: Hash },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  tab === id
                    ? "bg-studio-surface text-studio-primary shadow-xs"
                    : "text-studio-muted hover:text-studio-primary"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {tab !== "manual" && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-studio-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por legenda..."
                  className="w-48 rounded-lg border border-studio-strong bg-studio-inset py-1.5 pl-8 pr-2.5 text-xs text-studio-primary"
                />
              </div>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void onRefresh()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Atualizar da Meta
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {errorMessage && (
            <div className="mb-4 rounded-xl border border-studio-warning/40 bg-studio-warning/10 px-3.5 py-2.5 text-xs text-studio-warning">
              {errorMessage}
            </div>
          )}

          {tab === "manual" ? (
            <div className="space-y-4">
              <p className="text-xs text-studio-secondary">
                Cole o ID numérico de uma publicação ou Reel específico (útil para posts antigos ou testes).
              </p>
              <div className="flex gap-2">
                <input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addManualId();
                    }
                  }}
                  placeholder="Ex.: 17987654321012345"
                  className="flex-1 rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
                />
                <button
                  type="button"
                  onClick={addManualId}
                  className="inline-flex items-center gap-1 rounded-xl bg-studio-info px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" /> Adicionar ID
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {draftIds.length === 0 ? (
                  <span className="text-xs text-studio-muted">Nenhum ID selecionado.</span>
                ) : (
                  draftIds.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-studio-info/40 bg-studio-info/10 px-3 py-1 text-xs font-mono text-studio-info"
                    >
                      {id}
                      <button
                        type="button"
                        onClick={() => toggleId(id)}
                        className="hover:opacity-70"
                        aria-label={`Remover ${id}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-studio-strong py-12 text-center">
              <ImageIcon className="mb-2 h-7 w-7 text-studio-muted" />
              <p className="text-xs font-medium text-studio-primary">
                {loading
                  ? "Buscando publicações na Meta API..."
                  : "Nenhuma publicação encontrada nesta aba."}
              </p>
              <p className="mt-1 max-w-sm text-[11px] text-studio-muted">
                Clique em &quot;Atualizar da Meta&quot; ou utilize a aba &quot;ID do Post&quot; para informar manualmente.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {filteredItems.map((item) => {
                const isSelected = draftIds.includes(item.media_id);
                const thumbSrc = item.proxy_thumbnail_url
                  ? resolveActiveServerUrl(item.proxy_thumbnail_url)
                  : null;
                return (
                  <button
                    key={item.media_id}
                    type="button"
                    onClick={() => toggleId(item.media_id)}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition-all ${
                      isSelected
                        ? "border-studio-info ring-2 ring-studio-info/40 bg-studio-info/5"
                        : "border-studio bg-studio-native-canvas hover:border-studio-strong"
                    }`}
                  >
                    <div className="relative aspect-[4/5] w-full overflow-hidden bg-studio-inset">
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt={item.caption || "Publicação do Instagram"}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-studio-muted">
                          <ImageIcon className="h-6 w-6" />
                        </div>
                      )}
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {item.formato === "reels" ? (
                          <Film className="h-2.5 w-2.5" />
                        ) : item.formato === "carousel" ? (
                          <Layers className="h-2.5 w-2.5" />
                        ) : (
                          <ImageIcon className="h-2.5 w-2.5" />
                        )}
                        {item.formato === "reels"
                          ? "Reel"
                          : item.formato === "carousel"
                            ? "Carrossel"
                            : "Foto"}
                      </span>
                      {isSelected && (
                        <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-studio-info text-white shadow">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </div>
                    <div className="p-2">
                      <p className="line-clamp-2 text-[11px] font-medium text-studio-primary">
                        {item.caption || "(Sem legenda)"}
                      </p>
                      <p className="mt-1 text-[10px] text-studio-muted">
                        {item.timestamp
                          ? new Date(item.timestamp).toLocaleDateString("pt-BR")
                          : item.media_id.slice(0, 12)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-studio bg-studio-native-canvas px-5 py-3">
          <span className="text-xs text-studio-secondary">
            {draftIds.length} selecionado(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-studio-strong bg-studio-surface px-4 py-2 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                onConfirm(draftIds);
                onClose();
              }}
              className="rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              Confirmar seleção
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
