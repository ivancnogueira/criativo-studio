import { useEffect, useRef } from "react";
import { MascoteAvatar, type AgentAvatarVisual } from "../../components/MascoteAvatar";

export interface SetupCompletionConfettiProps {
  active: boolean;
  durationMs?: number;
  avatarConfig?: Partial<AgentAvatarVisual> | null;
  agentKey?: string | null;
  onComplete?: () => void;
}

interface FireworkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rotation: number;
  vRot: number;
  color: string;
  round: boolean;
}

const DEFAULT_CONFETTI_COLORS = [
  "#31cf76",
  "#42a0ff",
  "#f59e0b",
  "#ec4899",
  "#a855f7",
  "#14b8a6",
  "#fde047",
];

function spawnFireworkBurst(
  centerX: number,
  centerY: number,
  count: number,
  speedScale: number,
): FireworkParticle[] {
  return Array.from({ length: count }, (_, idx) => {
    const angle = (Math.PI * 2 * idx) / count + (Math.random() - 0.5) * 0.25;
    const speed = (3.5 + Math.random() * 9.5) * speedScale;
    return {
      x: centerX,
      y: centerY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1.4,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 5,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.28,
      color: DEFAULT_CONFETTI_COLORS[idx % DEFAULT_CONFETTI_COLORS.length]!,
      round: idx % 3 === 0,
    };
  });
}

export function SetupCompletionConfetti({
  active,
  durationMs = 3400,
  avatarConfig = null,
  agentKey = "assistente_setup",
  onComplete,
}: SetupCompletionConfettiProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active || typeof window === "undefined") return;

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      const quickTimer = window.setTimeout(() => {
        onComplete?.();
      }, 900);
      return () => window.clearTimeout(quickTimer);
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const pieces: FireworkParticle[] = spawnFireworkBurst(cx, cy, 110, 1.05);
    const wave2Timer = window.setTimeout(() => {
      pieces.push(...spawnFireworkBurst(canvas.width / 2, canvas.height / 2, 70, 0.9));
    }, 450);
    const wave3Timer = window.setTimeout(() => {
      pieces.push(...spawnFireworkBurst(canvas.width / 2, canvas.height / 2, 55, 0.8));
    }, 950);

    const startTime = performance.now();
    let rafId = 0;

    const frame = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const alpha = progress > 0.74 ? Math.max(0, 1 - (progress - 0.74) / 0.26) : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.17;
        p.vx *= 0.985;
        p.rotation += p.vRot;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.w * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
        ctx.restore();
      }
      ctx.restore();

      if (elapsed < durationMs) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        onComplete?.();
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.clearTimeout(wave2Timer);
      window.clearTimeout(wave3Timer);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [active, durationMs, onComplete]);

  if (!active) return null;

  return (
    <div
      data-testid="setup-completion-confetti"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center"
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="relative z-10 flex flex-col items-center justify-center">
        <div className="relative flex items-center justify-center rounded-full p-4 bg-studio-success/20 shadow-[0_0_64px_rgba(49,207,118,0.45)] animate-bounce">
          <MascoteAvatar
            avatar={avatarConfig ?? undefined}
            agentKey={agentKey ?? "assistente_setup"}
            color={avatarConfig?.color ?? "#31CF76"}
            size={156}
            mood="completed"
            expressionOverride="love"
            animated={true}
          />
        </div>
        <div className="mt-3 rounded-full border border-studio-success/40 bg-studio-surface/95 px-4 py-1.5 text-[13px] font-semibold text-studio-success shadow-studio-popover backdrop-blur-sm">
          Configuração concluída com sucesso!
        </div>
      </div>
    </div>
  );
}
