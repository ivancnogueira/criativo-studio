import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface TooltipCoords {
  left: number;
  top: number;
  placement: "right" | "bottom" | "top";
  text: string;
}

function resolveAnchorTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest("[title], [data-studio-tooltip]");
  return el instanceof HTMLElement ? el : null;
}

function claimTooltipText(el: HTMLElement): string {
  const nativeTitle = el.getAttribute("title");
  if (nativeTitle && nativeTitle.trim().length > 0) {
    const clean = nativeTitle.trim();
    if (!el.hasAttribute("aria-label")) {
      el.setAttribute("aria-label", clean);
    }
    el.setAttribute("data-studio-tooltip", clean);
    el.removeAttribute("title");
    return clean;
  }
  return el.getAttribute("data-studio-tooltip")?.trim() ?? "";
}

function computeCoords(el: HTMLElement, text: string): TooltipCoords {
  const rect = el.getBoundingClientRect();
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;

  // Itens da barra lateral esquerda abrem naturalmente para a direita como o card de Uso/Cotas
  if (rect.left < 96 && rect.right + 220 < vw) {
    const midY = Math.max(24, Math.min(vh - 24, rect.top + rect.height / 2));
    return { left: Math.round(rect.right + 10), top: Math.round(midY), placement: "right", text };
  }

  const estHalfW = Math.min(145, Math.max(48, text.length * 3.6 + 16));
  const centerX = Math.max(12 + estHalfW, Math.min(vw - 12 - estHalfW, rect.left + rect.width / 2));

  if (rect.top < 72) {
    return { left: Math.round(centerX), top: Math.round(rect.bottom + 8), placement: "bottom", text };
  }
  return { left: Math.round(centerX), top: Math.round(rect.top - 8), placement: "top", text };
}

/**
 * Camada global de tooltips arredondados e temáticos no padrão visual do card de Uso/Cotas.
 * Converte automaticamente `title` nativos no hover/foco em `data-studio-tooltip` sem quebrar SSR nem acessibilidade.
 */
export const StudioTooltipLayer: React.FC = () => {
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const activeElRef = useRef<HTMLElement | null>(null);
  const showTimerRef = useRef<number | null>(null);
  const lastHiddenAtRef = useRef<number>(0);

  useEffect(() => {
    if (typeof document === "undefined") return;

    const clearTimer = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
    };

    const hideNow = () => {
      clearTimer();
      activeElRef.current = null;
      visibleRef.current = false;
      setVisible(false);
      lastHiddenAtRef.current = Date.now();
    };

    const showFor = (el: HTMLElement) => {
      const text = claimTooltipText(el);
      if (!text) {
        hideNow();
        return;
      }
      if (activeElRef.current === el && visibleRef.current) return;
      clearTimer();
      activeElRef.current = el;
      const delayMs = Date.now() - lastHiddenAtRef.current < 260 ? 25 : 140;
      const next = computeCoords(el, text);
      showTimerRef.current = window.setTimeout(() => {
        if (activeElRef.current !== el || !document.contains(el)) return;
        setCoords(next);
        visibleRef.current = true;
        setVisible(true);
      }, delayMs);
    };

    const onPointerOver = (e: PointerEvent) => {
      const anchor = resolveAnchorTarget(e.target);
      if (!anchor) {
        if (activeElRef.current) hideNow();
        return;
      }
      showFor(anchor);
    };

    const onPointerOut = (e: PointerEvent) => {
      if (!activeElRef.current) return;
      const related = resolveAnchorTarget(e.relatedTarget);
      if (related && related === activeElRef.current) return;
      if (!related) hideNow();
    };

    const onFocusIn = (e: FocusEvent) => {
      const anchor = resolveAnchorTarget(e.target);
      if (anchor) showFor(anchor);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hideNow();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", hideNow, true);
    document.addEventListener("pointerdown", hideNow, true);
    document.addEventListener("scroll", hideNow, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", hideNow);

    return () => {
      clearTimer();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", hideNow, true);
      document.removeEventListener("pointerdown", hideNow, true);
      document.removeEventListener("scroll", hideNow, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", hideNow);
    };
  }, []);

  if (typeof document === "undefined" || !coords) return null;

  const transformStyle =
    coords.placement === "right"
      ? `translateY(-50%) ${visible ? "translateX(0) scale(1)" : "translateX(-4px) scale(0.96)"}`
      : coords.placement === "bottom"
        ? `translateX(-50%) ${visible ? "translateY(0) scale(1)" : "translateY(-4px) scale(0.96)"}`
        : `translate(-50%, -100%) ${visible ? "translateY(0) scale(1)" : "translateY(4px) scale(0.96)"}`;

  return createPortal(
    <div
      role="tooltip"
      aria-hidden={!visible}
      style={{
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        transform: transformStyle,
      }}
      className={`pointer-events-none fixed z-[140] max-w-[280px] rounded-2xl border border-studio-strong bg-studio-surface/95 px-3 py-1.5 text-[12px] font-medium leading-snug text-studio-primary shadow-studio-popover backdrop-blur-xl transition-[opacity,transform] duration-150 ease-out ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    >
      {coords.text}
    </div>,
    document.body
  );
};
