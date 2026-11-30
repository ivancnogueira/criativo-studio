import { Download, Eye, FileText } from "lucide-react";
import type { AnexoChat } from "@criativo/contracts";
import { resolveActiveServerUrl } from "../../services/http-client";
import { OptimizedChatThumbnail } from "./OptimizedChatThumbnail";

export function ChatMessageAttachments({
  anexos,
  onOpenImageLightbox,
  onOpenFilePreview,
}: {
  anexos: AnexoChat[];
  onOpenImageLightbox?: (imageUrl: string, alt?: string) => void;
  onOpenFilePreview?: (anexo: AnexoChat) => void;
}) {
  if (!anexos || anexos.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2.5 pt-1">
      {anexos.map((anexo, aIdx) => {
        const isImage = anexo.mime_type.startsWith("image/");
        const isVideo = anexo.mime_type.startsWith("video/");
        const resolvedUrl = resolveActiveServerUrl(anexo.url);
        return (
          <div
            key={`${anexo.caminho_relativo}-${aIdx}`}
            className="rounded-xl bg-studio-surface border border-studio-strong overflow-hidden max-w-[260px]"
          >
            {isImage && (
              <button
                type="button"
                onClick={() => {
                  if (onOpenImageLightbox) {
                    onOpenImageLightbox(resolvedUrl, anexo.nome);
                  } else {
                    onOpenFilePreview?.(anexo);
                  }
                }}
                aria-label={`Ampliar imagem ${anexo.nome}`}
                className="block w-full text-left"
              >
                <OptimizedChatThumbnail
                  url={anexo.url}
                  alt={anexo.nome}
                  className="max-h-[240px] w-full object-cover cursor-zoom-in"
                />
              </button>
            )}
            {isVideo && (
              <video src={resolvedUrl} controls preload="metadata" playsInline className="max-h-[240px] w-full" />
            )}
            <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11.5px] text-studio-secondary">
              <div className="flex items-center gap-1.5 min-w-0">
                {!isImage && !isVideo && (
                  <FileText className="h-3.5 w-3.5 text-studio-info shrink-0" />
                )}
                <span className="truncate">{anexo.nome}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenFilePreview && (
                  <button
                    type="button"
                    onClick={() => onOpenFilePreview(anexo)}
                    title="Abrir prévia"
                    aria-label={`Abrir prévia de ${anexo.nome}`}
                    className="text-studio-muted hover:text-studio-primary"
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                )}
                <a
                  href={resolvedUrl}
                  download={anexo.nome}
                  title="Baixar arquivo"
                  className="text-studio-muted hover:text-studio-primary shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
