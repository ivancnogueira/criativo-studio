import type { ManagedTabEntry } from "../browser-cdp-session.ts";

export interface ExtractedDesignTokens {
  url: string;
  title: string;
  colorScheme: string;
  cssVariables: Record<string, string>;
  palette: {
    background: string | null;
    surface: string | null;
    textPrimary: string | null;
    primaryButtonBg: string | null;
    primaryButtonText: string | null;
    accentColors: string[];
    topColors: string[];
  };
  typography: {
    bodyFont: string | null;
    bodySize: string | null;
    headingFont: string | null;
    headingSize: string | null;
    fontFamilies: string[];
  };
  radii: string[];
  logos: string[];
}

/** Normaliza origin + pathname (sem barra final) + search, ignorando hash, para evitar abas duplicadas. */
export function normalizeTabComparisonUrl(rawUrl: string): string {
  const clean = String(rawUrl ?? "").trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.origin.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return clean.split("#")[0]?.replace(/\/+$/, "") ?? clean;
  }
}

interface CssRuleStyleLike {
  length: number;
  [idx: number]: string;
}

interface CssRuleLike {
  style?: CssRuleStyleLike | null;
}

interface StyleSheetLike {
  cssRules?: ArrayLike<CssRuleLike> | null;
}

interface DomElementLike {
  textContent?: string | null;
  href?: string;
  src?: string;
  getAttribute?: (name: string) => string | null;
  querySelector?: (sel: string) => DomElementLike | null;
  querySelectorAll?: (sel: string) => ArrayLike<DomElementLike>;
}

interface DomContextLike {
  location?: { href?: string };
  document?: {
    title?: string;
    documentElement?: DomElementLike | null;
    body?: DomElementLike | null;
    styleSheets?: ArrayLike<StyleSheetLike>;
    querySelector?: (sel: string) => DomElementLike | null;
    querySelectorAll?: (sel: string) => ArrayLike<DomElementLike>;
  };
  getComputedStyle?: (el: DomElementLike) => {
    backgroundColor?: string;
    color?: string;
    borderColor?: string;
    fontFamily?: string;
    fontSize?: string;
    borderRadius?: string;
    colorScheme?: string;
    getPropertyValue?: (name: string) => string;
  };
}

/** Extrai tokens reais de design system (cores HEX, variáveis CSS, tipografia, raios e logos) sem modificar a página. */
export async function extractDesignTokensFromPage(
  page: NonNullable<ManagedTabEntry["page"]>,
): Promise<ExtractedDesignTokens> {
  return await page.evaluate(() => {
    const g = globalThis as unknown as DomContextLike;
    const doc = g.document;
    const getStyle = g.getComputedStyle;
    const hex2 = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
    const toHex = (raw: string | undefined | null): string | null => {
      const val = String(raw ?? "").trim().toLowerCase();
      if (!val || val === "transparent" || val === "none") return null;
      const m = val.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
      if (m) {
        const alphaRaw = m[4];
        const alpha = alphaRaw
          ? alphaRaw.endsWith("%") ? Number.parseFloat(alphaRaw) / 100 : Number.parseFloat(alphaRaw)
          : 1;
        if (Number.isFinite(alpha) && alpha <= 0.05) return null;
        return `#${hex2(Number(m[1]))}${hex2(Number(m[2]))}${hex2(Number(m[3]))}`.toUpperCase();
      }
      const hm = val.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
      if (!hm) return null;
      const body = hm[1]!;
      if (body.length === 3) {
        return `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`.toUpperCase();
      }
      return `#${body.slice(0, 6)}`.toUpperCase();
    };

    const cssVariables: Record<string, string> = {};
    const root = doc?.documentElement ?? null;
    const rootStyle = root && getStyle ? getStyle(root) : null;
    const bodyEl = doc?.body ?? null;
    const bodyStyle = bodyEl && getStyle ? getStyle(bodyEl) : null;

    if (doc?.styleSheets && rootStyle?.getPropertyValue) {
      for (let i = 0; i < doc.styleSheets.length; i += 1) {
        try {
          const sheet: StyleSheetLike | undefined = doc.styleSheets[i];
          const rules: ArrayLike<CssRuleLike> | null | undefined = sheet?.cssRules;
          if (!rules) continue;
          for (let r = 0; r < rules.length; r += 1) {
            const rule: CssRuleLike | undefined = rules[r];
            const st: CssRuleStyleLike | null | undefined = rule?.style;
            if (!st) continue;
            for (let k = 0; k < st.length; k += 1) {
              const prop = st[k];
              if (!prop || !prop.startsWith("--") || cssVariables[prop]) continue;
              if (Object.keys(cssVariables).length >= 40) break;
              const rawVal = rootStyle.getPropertyValue(prop).trim();
              if (rawVal) cssVariables[prop] = toHex(rawVal) ?? rawVal.slice(0, 80);
            }
            if (Object.keys(cssVariables).length >= 40) break;
          }
        } catch {
          // ignora stylesheet cross-origin protegida por CORS
        }
        if (Object.keys(cssVariables).length >= 40) break;
      }
    }

    const colorCounts = new Map<string, number>();
    const fontSet = new Set<string>();
    const radiiSet = new Set<string>();
    const addColor = (raw: string | undefined | null, weight = 1) => {
      const hx = toHex(raw);
      if (hx) colorCounts.set(hx, (colorCounts.get(hx) ?? 0) + weight);
    };

    if (doc?.querySelectorAll && getStyle) {
      const nodes = doc.querySelectorAll("body, main, header, section, h1, h2, p, a, button, [class*='card']");
      const limit = Math.min(nodes.length, 90);
      for (let i = 0; i < limit; i += 1) {
        const el = nodes[i];
        if (!el) continue;
        const st = getStyle(el);
        addColor(st.backgroundColor, 2);
        addColor(st.color, 1);
        addColor(st.borderColor, 1);
        if (st.fontFamily) fontSet.add(st.fontFamily.split(",")[0]!.replace(/['"]/g, "").trim());
        if (st.borderRadius && st.borderRadius !== "0px" && radiiSet.size < 6) radiiSet.add(st.borderRadius);
      }
    }

    const headingEl = doc?.querySelector?.("h1, h2") ?? null;
    const headingStyle = headingEl && getStyle ? getStyle(headingEl) : null;
    const btnEl = doc?.querySelector?.("a[class*='btn'], button, [role='button'], a[href]") ?? null;
    const btnStyle = btnEl && getStyle ? getStyle(btnEl) : null;
    const cardEl = doc?.querySelector?.("[class*='card'], section, main") ?? null;
    const cardStyle = cardEl && getStyle ? getStyle(cardEl) : null;

    const sortedColors = [...colorCounts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    const accentColors = sortedColors
      .filter((c) => c !== "#FFFFFF" && c !== "#000000" && c !== toHex(bodyStyle?.backgroundColor))
      .slice(0, 6);

    const logoSet = new Set<string>();
    const ogImg = doc?.querySelector?.('meta[property="og:image"]')?.getAttribute?.("content");
    if (ogImg) logoSet.add(ogImg);
    if (doc?.querySelectorAll) {
      const logoNodes = doc.querySelectorAll('header img, nav img, link[rel*="icon"]');
      for (let i = 0; i < Math.min(logoNodes.length, 8); i += 1) {
        const src = logoNodes[i]?.src || logoNodes[i]?.href || logoNodes[i]?.getAttribute?.("href");
        if (src && logoSet.size < 4) logoSet.add(src);
      }
    }

    return {
      url: String(g.location?.href ?? ""),
      title: String(doc?.title ?? ""),
      colorScheme: String(rootStyle?.colorScheme || bodyStyle?.colorScheme || "normal"),
      cssVariables,
      palette: {
        background: toHex(bodyStyle?.backgroundColor) ?? toHex(rootStyle?.backgroundColor),
        surface: toHex(cardStyle?.backgroundColor),
        textPrimary: toHex(bodyStyle?.color),
        primaryButtonBg: toHex(btnStyle?.backgroundColor),
        primaryButtonText: toHex(btnStyle?.color),
        accentColors,
        topColors: sortedColors.slice(0, 10),
      },
      typography: {
        bodyFont: bodyStyle?.fontFamily?.split(",")[0]?.replace(/['"]/g, "").trim() ?? null,
        bodySize: bodyStyle?.fontSize ?? null,
        headingFont: headingStyle?.fontFamily?.split(",")[0]?.replace(/['"]/g, "").trim() ?? null,
        headingSize: headingStyle?.fontSize ?? null,
        fontFamilies: Array.from(fontSet).filter(Boolean).slice(0, 6),
      },
      radii: Array.from(radiiSet),
      logos: Array.from(logoSet).slice(0, 4),
    };
  });
}
