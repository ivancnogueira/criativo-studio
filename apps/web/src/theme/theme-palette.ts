import type { ExternalThemePalette, StudioBackdropId } from "@criativo/contracts";

const ALLOWED_TOKEN_KEYS = new Set([
  "--studio-bg-frame",
  "--studio-bg-native-canvas",
  "--studio-bg-canvas",
  "--studio-bg-surface",
  "--studio-bg-surface-raised",
  "--studio-bg-control",
  "--studio-bg-control-hover",
  "--studio-bg-control-active",
  "--studio-bg-sheet-inset",
  "--studio-bg-notch",
  "--studio-bg-overlay",
  "--studio-border",
  "--studio-border-strong",
  "--studio-border-grouped",
  "--studio-text-primary",
  "--studio-text-secondary",
  "--studio-text-muted",
  "--studio-text-dim",
  "--studio-surface-light",
  "--studio-surface-light-hover",
  "--studio-text-on-light",
  "--studio-accent",
  "--studio-accent-text",
  "--studio-text-on-accent",
  "--studio-unread-surface",
  "--studio-info",
  "--studio-info-text",
  "--studio-success",
  "--studio-success-text",
  "--studio-warning",
  "--studio-warning-text",
  "--studio-danger",
  "--studio-danger-text",
  "--studio-dot-grid",
  "--studio-scrollbar-thumb",
  "--studio-scrollbar-thumb-hover",
]);

const appliedCustomKeys = new Set<string>();

export function clearExternalThemeTokens(): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  const root = document.documentElement;
  for (const key of appliedCustomKeys) {
    root.style.removeProperty(key);
  }
  appliedCustomKeys.clear();
  root.removeAttribute("data-studio-external-theme");
}

export function applyExternalThemePalette(palette: ExternalThemePalette | null): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  clearExternalThemeTokens();
  if (!palette) return;

  const root = document.documentElement;
  const isLight = palette.base === "light";
  root.setAttribute("data-studio-external-theme", palette.id);
  root.setAttribute("data-studio-theme", isLight ? "light" : "carbon_dark");
  root.style.colorScheme = isLight ? "light" : "dark";
  root.classList.toggle("dark", !isLight);
  root.classList.toggle("light", isLight);

  for (const [key, val] of Object.entries(palette.tokens)) {
    if (!ALLOWED_TOKEN_KEYS.has(key) || typeof val !== "string") continue;
    root.style.setProperty(key, val);
    appliedCustomKeys.add(key);
  }
}

export function applyStudioBackdrop(backdropId?: string | null): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  const val: StudioBackdropId =
    backdropId === "nebula" || backdropId === "grid_soft" || backdropId === "warm_amber"
      ? backdropId
      : "none";
  document.documentElement.setAttribute("data-studio-backdrop", val);
}
