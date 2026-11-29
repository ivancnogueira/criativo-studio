import React from "react";
import { Easing, Img, Video, interpolate, useCurrentFrame } from "remotion";

export interface SceneProps {
  mediaUrl: string;
  isVideo?: boolean;
  zoomDirection?: "in" | "out";
  panDirection?: "left" | "right" | "up" | "none";
  durationInFrames: number;
}

export const KenBurnsScene: React.FC<SceneProps> = ({
  mediaUrl,
  isVideo = false,
  zoomDirection = "in",
  panDirection = "none",
  durationInFrames,
}) => {
  const frame = useCurrentFrame();
  const total = Math.max(2, durationInFrames);
  const progress = interpolate(frame, [0, total], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const startScale = zoomDirection === "in" ? 1.03 : 1.18;
  const endScale = zoomDirection === "in" ? 1.18 : 1.03;
  const scale = startScale + (endScale - startScale) * progress;

  const panX =
    panDirection === "left"
      ? 18 - 36 * progress
      : panDirection === "right"
        ? -18 + 36 * progress
        : 0;
  const panY = panDirection === "up" ? 16 - 32 * progress : 0;

  const entryOpacity = interpolate(frame, [0, Math.min(6, Math.max(2, Math.floor(total / 4)))], [0.72, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: "100%",
        height: "100%",
        overflow: "hidden",
        backgroundColor: "#05070D",
        opacity: entryOpacity,
      }}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          transform: `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`,
          transformOrigin: "center center",
        }}
      >
        {isVideo ? (
          <Video
            src={mediaUrl}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
            muted
          />
        ) : (
          <Img
            src={mediaUrl}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        )}
      </div>

      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          background:
            "radial-gradient(circle at center, transparent 40%, rgba(0,0,0,0.55) 100%), linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.2) 35%, transparent 60%)",
          pointerEvents: "none",
        }}
      />
    </div>
  );
};
