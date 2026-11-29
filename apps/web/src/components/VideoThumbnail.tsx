import { useState } from "react";
import { Film, Play } from "lucide-react";

export interface VideoThumbnailProps {
  src: string;
  title?: string;
  size?: "sm" | "lg";
  className?: string;
}

/**
 * Exibe o primeiro frame do vídeo como miniatura usando fragmento temporal (`#t=0.1`)
 * e `preload="metadata"` (aproveitando HTTP 206 Range sem baixar o arquivo inteiro),
 * com fallback automático para ícone de película caso a decodificação falhe.
 */
export function VideoThumbnail({
  src,
  title,
  size = "lg",
  className = "",
}: VideoThumbnailProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className={`flex items-center justify-center bg-[#101010] ${className}`.trim()}>
        <Film className={size === "sm" ? "h-4 w-4 text-[#FD2F3B]" : "h-8 w-8 text-[#FD2F3B]"} />
      </div>
    );
  }

  const previewSrc = src.includes("#") ? src : `${src}#t=0.1`;
  const badgeClass =
    size === "sm"
      ? "h-5 w-5 rounded-full bg-black/55 border border-white/20 flex items-center justify-center"
      : "h-10 w-10 rounded-full bg-black/55 border border-white/20 flex items-center justify-center";
  const playClass =
    size === "sm" ? "h-2.5 w-2.5 fill-white text-white ml-0.5" : "h-4 w-4 fill-white text-white ml-0.5";

  return (
    <div className={`relative overflow-hidden bg-[#101010] ${className}`.trim()}>
      <video
        src={previewSrc}
        title={title}
        muted
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover pointer-events-none"
      />
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className={badgeClass}>
          <Play className={playClass} />
        </span>
      </span>
    </div>
  );
}
