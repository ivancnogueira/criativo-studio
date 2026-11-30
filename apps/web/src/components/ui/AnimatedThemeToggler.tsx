import React, { useCallback, useEffect, useRef } from "react";
import { Moon, Sun } from "lucide-react";
import { flushSync } from "react-dom";

export type StudioThemeMode = "carbon_dark" | "midnight_contrast" | "light";

export interface AnimatedThemeTogglerProps
  extends Omit<React.ComponentPropsWithoutRef<"button">, "onToggle"> {
  theme: StudioThemeMode;
  onToggle: (nextTheme: "carbon_dark" | "light") => void;
  duration?: number;
  fromCenter?: boolean;
}

type ViewTransitionLike = { ready?: Promise<void>; finished?: Promise<void> };

function clearVtDataset(root: HTMLElement): void {
  if (root.dataset.studioThemeVt !== "active") return;
  delete root.dataset.studioThemeVt;
  root.style.removeProperty("--studio-theme-toggle-vt-duration");
  root.style.removeProperty("--studio-theme-vt-clip-from");
}

function startDocumentViewTransition(doc: Document, cb: () => void): ViewTransitionLike | null {
  const fn = (doc as { startViewTransition?: (callback: () => void) => ViewTransitionLike }).startViewTransition;
  return typeof fn === "function" ? fn.call(doc, cb) : null;
}

/**
 * Alternador circular animado entre modo claro e escuro via View Transitions API.
 */
export const AnimatedThemeToggler: React.FC<AnimatedThemeTogglerProps> = ({
  theme,
  onToggle,
  duration = 400,
  fromCenter = false,
  className = "",
  ...props
}) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isTransitioningRef = useRef(false);
  const activeAnimRef = useRef<Animation | null>(null);

  const isLight = theme === "light";
  const nextTheme: "carbon_dark" | "light" = isLight ? "carbon_dark" : "light";

  const cancelAnim = useCallback(() => {
    activeAnimRef.current?.cancel();
    activeAnimRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelAnim();
      if (typeof document !== "undefined") clearVtDataset(document.documentElement);
    };
  }, [cancelAnim]);

  const handleToggle = useCallback(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      onToggle(nextTheme);
      return;
    }

    const button = buttonRef.current;
    const root = document.documentElement;
    if (!button || isTransitioningRef.current || root.dataset.studioThemeVt === "active") return;

    const prefersReduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hasVT = typeof (document as { startViewTransition?: unknown }).startViewTransition === "function";
    if (prefersReduced || !hasVT) {
      onToggle(nextTheme);
      return;
    }

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const rect = fromCenter ? null : button.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : vw / 2;
    const y = rect ? rect.top + rect.height / 2 : vh / 2;
    const maxRadius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));
    const clipStart = `circle(0px at ${x}px ${y}px)`;
    const clipEnd = `circle(${maxRadius}px at ${x}px ${y}px)`;

    root.dataset.studioThemeVt = "active";
    root.style.setProperty("--studio-theme-toggle-vt-duration", `${duration}ms`);
    root.style.setProperty("--studio-theme-vt-clip-from", clipStart);

    const cleanup = () => {
      isTransitioningRef.current = false;
      clearVtDataset(root);
      cancelAnim();
    };

    isTransitioningRef.current = true;
    const transition = startDocumentViewTransition(document, () => {
      flushSync(() => onToggle(nextTheme));
    });

    if (typeof transition?.finished?.finally === "function") {
      transition.finished.finally(cleanup).catch(() => {});
    } else {
      cleanup();
    }

    if (transition?.ready && typeof transition.ready.then === "function") {
      transition.ready
        .then(() => {
          if (typeof root.animate !== "function") return;
          activeAnimRef.current = root.animate(
            { clipPath: [clipStart, clipEnd] },
            { duration, easing: "ease-in-out", fill: "forwards", pseudoElement: "::view-transition-new(root)" }
          );
        })
        .catch(() => {});
    }
  }, [cancelAnim, duration, fromCenter, nextTheme, onToggle]);

  return (
    <button
      type="button"
      ref={buttonRef}
      onClick={handleToggle}
      data-testid="animated-theme-toggler"
      aria-label={isLight ? "Mudar para modo escuro" : "Mudar para modo claro"}
      title={isLight ? "Mudar para modo escuro" : "Mudar para modo claro"}
      className={`relative inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full border border-studio-strong bg-studio-surface text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info ${className}`.trim()}
      {...props}
    >
      <Sun
        className={`h-3.5 w-3.5 text-studio-warning transition-all duration-300 ${
          !isLight ? "rotate-0 scale-100 opacity-100" : "absolute -rotate-90 scale-0 opacity-0 pointer-events-none"
        }`}
      />
      <Moon
        className={`h-3.5 w-3.5 text-studio-info transition-all duration-300 ${
          isLight ? "rotate-0 scale-100 opacity-100" : "absolute rotate-90 scale-0 opacity-0 pointer-events-none"
        }`}
      />
      <span className="sr-only">{isLight ? "Modo Escuro" : "Modo Claro"}</span>
    </button>
  );
};
