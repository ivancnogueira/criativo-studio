import { useEffect, useState, type TouchEvent } from "react";
import type { EditorialSlideItem, TarefaRegistro } from "@criativo/contracts";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Film,
  Heart,
  Image as ImageIcon,
  Layers,
  MessageCircle,
  Send,
} from "lucide-react";
import { resolveActiveServerUrl } from "../../services/http-client";
import { CarouselStoriesStudioEditor } from "../social-studio/CarouselStoriesStudioEditor";
import {
  isStoryTask,
  isVisualMediaRef,
  resolveValidatedPreviewCaption,
  taskHasPublishableMedia,
} from "./caption-validation";

interface InstagramMobilePreviewProps {
  tarefa: TarefaRegistro | null;
  brandHandle?: string | null;
  brandName?: string | null;
  brandAvatarUrl?: string | null;
}

function normalizePreviewMediaUrl(raw: string): string {
  const clean = raw.trim();
  if (!clean) return clean;
  if (
    /^(https?:|data:|blob:)/i.test(clean) ||
    clean.startsWith("/api/") ||
    clean.startsWith("/public-media/")
  ) {
    return clean.startsWith("/") ? resolveActiveServerUrl(clean) : clean;
  }
  return resolveActiveServerUrl(`/api/arquivos/raw?path=${encodeURIComponent(clean)}`);
}

function extractPreviewMediaList(tarefa: TarefaRegistro): string[] {
  const resultado = (tarefa.resultado ?? {}) as Record<string, unknown>;
  const payload = (tarefa.payload ?? {}) as Record<string, unknown>;
  const rawList: string[] = [];
  const pushUnique = (val: unknown) => {
    if (!isVisualMediaRef(val)) return;
    const norm = normalizePreviewMediaUrl(String(val));
    if (norm && !rawList.includes(norm)) {
      rawList.push(norm);
    }
  };

  if (Array.isArray(resultado.previews)) {
    for (const item of resultado.previews) pushUnique(item);
  }
  for (const key of ["arte_url", "preview_url", "imagem_caminho", "caminho_relativo", "url"]) {
    pushUnique(resultado[key]);
  }
  if (Array.isArray(resultado.media_urls)) {
    for (const item of resultado.media_urls) pushUnique(item);
  }
  if (Array.isArray(payload.media_urls)) {
    for (const item of payload.media_urls) pushUnique(item);
  }
  for (const key of ["arte_url", "preview_url", "imagem_caminho", "caminho_relativo"]) {
    pushUnique(payload[key]);
  }
  if (Array.isArray(resultado.anexos)) {
    for (const item of resultado.anexos) {
      if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        const mime = typeof obj.mime_type === "string" ? obj.mime_type.toLowerCase() : "";
        const ref = obj.url ?? obj.caminho_relativo;
        if (
          typeof ref === "string" &&
          (mime.startsWith("image/") || mime.startsWith("video/") || isVisualMediaRef(ref))
        ) {
          pushUnique(ref);
        }
      }
    }
  }
  return rawList.slice(0, 10);
}

export function InstagramMobilePreview({
  tarefa,
  brandHandle,
  brandName,
  brandAvatarUrl,
}: InstagramMobilePreviewProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [visualEditorOpen, setVisualEditorOpen] = useState(false);
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSlideIndex(0);
    setBrokenUrls({});
  }, [tarefa?.tarefa_id]);

  if (!tarefa) {
    return (
      <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-studio-strong bg-studio-native-canvas p-6 text-center">
        <ImageIcon className="mb-2 h-8 w-8 text-studio-dim" />
        <p className="text-[12.5px] text-studio-muted">
          Nenhum criativo aguardando aprovação no momento.
        </p>
      </div>
    );
  }

  const rawPreviews = extractPreviewMediaList(tarefa);
  const resultado = (tarefa.resultado ?? {}) as Record<string, unknown>;
  const { caption: validatedCaption } = resolveValidatedPreviewCaption(tarefa);
  const requiresCaption = taskHasPublishableMedia(tarefa) && !isStoryTask(tarefa);
  const hasValidCaption = Boolean(validatedCaption);
  const copyText =
    validatedCaption ??
    (requiresCaption
      ? "Sem legenda pronta para publicação — gere com o Copywriter ou escreva abaixo antes de publicar."
      : "Visualização pronta para revisão.");

  const rawHandleCandidate =
    brandHandle?.trim() ||
    (typeof resultado.brand_handle === "string" ? resultado.brand_handle.trim() : "") ||
    "@SEU_PERFIL";
  const resolvedHandle = rawHandleCandidate.startsWith("@")
    ? rawHandleCandidate
    : `@${rawHandleCandidate}`;
  const resolvedBrandName =
    brandName?.trim() ||
    (typeof resultado.brand_name === "string" ? resultado.brand_name.trim() : "") ||
    "[NOME_DA_MARCA]";
  const resolvedAvatarUrl =
    brandAvatarUrl?.trim() ||
    (typeof resultado.brand_avatar_url === "string" ? resultado.brand_avatar_url.trim() : "") ||
    null;
  const brandInitials = resolvedBrandName.startsWith("[")
    ? "IG"
    : resolvedBrandName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("") || "IG";

  const totalSlides = Math.max(1, rawPreviews.length);
  const activeSlide = Math.min(slideIndex, totalSlides - 1);
  const activeMedia = rawPreviews[activeSlide] ?? null;
  const isReels =
    tarefa.tipo === "reels" ||
    tarefa.tipo === "faceless" ||
    tarefa.tipo === "talking_head" ||
    Boolean(activeMedia?.toLowerCase().endsWith(".mp4"));

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    setTouchStartX(e.touches[0]?.clientX ?? null);
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartX === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX;
    const delta = endX - touchStartX;
    if (delta < -40 && activeSlide < rawPreviews.length - 1) {
      setSlideIndex(activeSlide + 1);
    } else if (delta > 40 && activeSlide > 0) {
      setSlideIndex(activeSlide - 1);
    }
    setTouchStartX(null);
  };

  return (
    <div className="mx-auto w-full max-w-[340px] overflow-hidden rounded-2xl border border-studio-strong bg-studio-native-canvas shadow-studio-dialog">
      {/* Cabeçalho estilo Instagram */}
      <div className="flex items-center justify-between border-b border-studio px-3 py-2.5">
        <div className="flex items-center gap-2">
          {resolvedAvatarUrl ? (
            <img
              src={resolvedAvatarUrl}
              alt={resolvedBrandName}
              className="h-8 w-8 rounded-full object-cover bg-studio-surface border border-studio-strong shrink-0"
            />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-tr from-[#31CF76] via-[#42A0FF] to-[#D97757] text-[10px] font-bold text-white shrink-0">
              {brandInitials}
            </div>
          )}
          <div>
            <p className="text-xs font-semibold text-studio-primary">{resolvedHandle}</p>
            <p className="text-[10px] text-studio-muted">{resolvedBrandName} • Prévia</p>
          </div>
        </div>
        <span className="rounded-md bg-studio-surface border border-studio-strong px-1.5 py-0.5 font-mono text-[10px] text-studio-secondary">
          {isReels ? "9:16 Reels" : "4:5 Feed"}
        </span>
      </div>

      {/* Área da Mídia (4:5 ou 9:16) */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className={`relative flex w-full items-center justify-center bg-studio-surface ${
          isReels ? "aspect-[9/16] max-h-[420px]" : "aspect-[4/5]"
        }`}
      >
        {activeMedia && !brokenUrls[activeMedia] ? (
          isReels ? (
            <video
              src={activeMedia}
              controls
              playsInline
              className="h-full w-full object-cover"
            />
          ) : (
            <img
              src={activeMedia}
              alt={`Lâmina ${activeSlide + 1}`}
              onError={() =>
                setBrokenUrls((prev) => ({ ...prev, [activeMedia]: true }))
              }
              className="h-full w-full object-cover"
            />
          )
        ) : (
          <div className="flex flex-col items-center gap-2 px-4 text-center text-studio-muted">
            {isReels ? (
              <Film className="h-8 w-8 text-studio-info" />
            ) : (
              <ImageIcon className="h-8 w-8 text-studio-info" />
            )}
            <p className="text-xs font-medium text-studio-primary">{tarefa.titulo}</p>
            <p className="text-[11px]">
              {activeMedia && brokenUrls[activeMedia]
                ? "Prévia indisponível (arquivo movido ou não encontrado)"
                : `Prévia estruturada (${tarefa.tipo}) • ${tarefa.status}`}
            </p>
          </div>
        )}

        {rawPreviews.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Lâmina anterior"
              disabled={activeSlide === 0}
              onClick={() => setSlideIndex(Math.max(0, activeSlide - 1))}
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-1 text-white disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Próxima lâmina"
              disabled={activeSlide >= rawPreviews.length - 1}
              onClick={() =>
                setSlideIndex(Math.min(rawPreviews.length - 1, activeSlide + 1))
              }
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-1 text-white disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
              {activeSlide + 1}/{rawPreviews.length}
            </span>
          </>
        )}
      </div>

      {/* Barra de ações simulada */}
      <div className="flex items-center justify-between px-3 py-2 text-studio-primary">
        <div className="flex items-center gap-3">
          <Heart className="h-4 w-4" />
          <MessageCircle className="h-4 w-4" />
          <Send className="h-4 w-4" />
        </div>
        {rawPreviews.length > 1 && (
          <div className="flex gap-1">
            {rawPreviews.map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 w-1.5 rounded-full ${
                  idx === activeSlide ? "bg-studio-info" : "bg-studio-control-active"
                }`}
              />
            ))}
          </div>
        )}
        <Bookmark className="h-4 w-4" />
      </div>

      {/* Legenda expansível + botão para Editor Visual 4:5 / Safe Zones */}
      <div className="px-3 pb-3 text-xs text-studio-secondary">
        {hasValidCaption || !requiresCaption ? (
          <p className={captionExpanded ? "whitespace-pre-wrap" : "line-clamp-3"}>
            <span className="mr-1 font-semibold text-studio-primary">{resolvedHandle}</span>
            {copyText}
          </p>
        ) : (
          <p className="rounded-lg border border-studio-warning/35 bg-studio-warning/10 px-2.5 py-2 text-[11.5px] leading-snug text-studio-warning">
            <span className="mr-1 font-semibold">{resolvedHandle}</span>
            {copyText}
          </p>
        )}
        {hasValidCaption && copyText.length > 110 && (
          <button
            type="button"
            onClick={() => setCaptionExpanded((prev) => !prev)}
            className="mt-1 text-[11px] font-medium text-studio-muted hover:text-studio-primary"
          >
            {captionExpanded ? "Ver menos" : "Ver legenda completa"}
          </button>
        )}

        <button
          type="button"
          onClick={() => setVisualEditorOpen(true)}
          className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-[11px] font-medium text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
        >
          <Layers className="h-3.5 w-3.5 text-studio-success" />
          <span>Abrir no Editor Visual (4:5 / Safe Zones)</span>
        </button>
      </div>

      {visualEditorOpen && (
        <CarouselStoriesStudioEditor
          open={true}
          onClose={() => setVisualEditorOpen(false)}
          title={`Editor Visual · ${tarefa.titulo}`}
          initialMode={isReels || tarefa.tipo === "story" ? "stories_9_16" : "carousel_4_5"}
          initialSlides={rawPreviews.map(
            (url, idx): EditorialSlideItem => ({
              id: `${tarefa.tarefa_id}-slide-${idx + 1}`,
              url,
              ordem: idx,
            })
          )}
          initialCaption={validatedCaption ?? ""}
        />
      )}
    </div>
  );
}
