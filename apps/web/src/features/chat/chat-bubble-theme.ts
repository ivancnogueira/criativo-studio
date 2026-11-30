/**
 * Utilitários puros de cor, contraste e agrupamento em blocos para balões do Chat (CHAT23-01).
 */

export interface BubbleColorPalette {
  backgroundColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  codeBgClass: string;
  isLightBg: boolean;
  isAdaptive?: boolean;
}

export const AGENT_CHAT_COLOR_SWATCHES = [
  { hex: "#166534", label: "Verde Floresta" },
  { hex: "#0BFF5C", label: "Verde Neon" },
  { hex: "#1D4ED8", label: "Azul Cobalto" },
  { hex: "#6D28D9", label: "Violeta Estúdio" },
  { hex: "#BE123C", label: "Carmim" },
  { hex: "#B45309", label: "Âmbar" },
  { hex: "#0F766E", label: "Petróleo" },
] as const;

export const OPERATOR_BUBBLE_SWATCHES = [
  { hex: "#2A2A2A", label: "Grafite Neutro" },
  { hex: "#D9483B", label: "Coral Operador" },
  { hex: "#007CF7", label: "Azul Estúdio" },
  { hex: "#15803D", label: "Esmeralda" },
  { hex: "#7C3AED", label: "Roxo" },
  { hex: "#C2410C", label: "Terracota" },
] as const;

const HEX6_RE = /^#([0-9A-Fa-f]{6})$/;

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.trim().match(HEX6_RE);
  if (!m) return null;
  const full = m[1]!;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

/**
 * Calcula contraste perceptivo YIQ garantindo legibilidade em qualquer cor de balão.
 * Quando a cor é o neutro padrão não customizado (#2A2A2A operador ou #212121 agente),
 * usa variáveis semânticas `--studio-*` que se adaptam ao Modo Claro (#E4E4E8 / #FFFFFF) e Escuro.
 */
export function computeBubbleColors(
  customHex: string | null | undefined,
  defaultHex: string,
): BubbleColorPalette {
  const normalizedDefault = defaultHex.trim().toUpperCase();
  const normalizedCustom =
    typeof customHex === "string" && HEX6_RE.test(customHex.trim())
      ? customHex.trim().toUpperCase()
      : null;

  const isDefaultNeutral =
    (normalizedDefault === "#2A2A2A" || normalizedDefault === "#212121") &&
    (!normalizedCustom || normalizedCustom === normalizedDefault);

  if (isDefaultNeutral) {
    const isOperatorDefault = normalizedDefault === "#2A2A2A";
    return {
      backgroundColor: isOperatorDefault
        ? "var(--studio-bg-control-active)"
        : "var(--studio-bg-surface)",
      textColor: "var(--studio-text-primary)",
      mutedTextColor: "var(--studio-text-muted)",
      borderColor: isOperatorDefault
        ? "var(--studio-border-strong)"
        : "var(--studio-border)",
      codeBgClass: "bg-studio-inset text-studio-info border-studio-strong",
      isLightBg: false,
      isAdaptive: true,
    };
  }

  const safeHex = normalizedCustom ?? defaultHex;
  const rgb = parseHexRgb(safeHex) ?? { r: 33, g: 33, b: 33 };
  const yiq = (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000;
  const isLightBg = yiq >= 158;

  if (isLightBg) {
    return {
      backgroundColor: safeHex,
      textColor: "#0D1117",
      mutedTextColor: "rgba(13,17,23,0.72)",
      borderColor: "rgba(13,17,23,0.18)",
      codeBgClass: "bg-black/10 text-[#0D1117] border-black/15",
      isLightBg: true,
      isAdaptive: false,
    };
  }

  return {
    backgroundColor: safeHex,
    textColor: "#FFFFFF",
    mutedTextColor: "rgba(255,255,255,0.75)",
    borderColor: "rgba(255,255,255,0.12)",
    codeBgClass: "bg-black/30 text-white border-white/15",
    isLightBg: false,
    isAdaptive: false,
  };
}

/**
 * Divide blocos de texto Markdown do assistente em balões visuais concisos,
 * isolando separadores horizontais internos fora de bolhas e descartando separadores soltos nas pontas.
 */
const STANDALONE_HR_RE = /^(?:-{3,}|\*{3,}|_{3,})$/;

export function isStandaloneHrChunk(chunk: string): boolean {
  return STANDALONE_HR_RE.test((chunk || "").trim());
}

export function splitMarkdownIntoBubbleChunks(markdownText: string): string[] {
  const raw = (markdownText || "").replace(/\r\n/g, "\n").trim();
  if (!raw) return [];

  // Divide em parágrafos respeitando cercas ``` e preservando apenas --- internos como marcadores
  const paragraphs: string[] = [];
  const currentLines: string[] = [];
  let inFence = false;

  const flushParagraph = () => {
    if (currentLines.length === 0) return;
    const block = currentLines.join("\n").trim();
    if (block) paragraphs.push(block);
    currentLines.length = 0;
  };

  for (const line of raw.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      currentLines.push(line);
      continue;
    }
    const isBlank = line.trim() === "";
    const isStandaloneHr = !inFence && STANDALONE_HR_RE.test(line.trim());
    if (!inFence && (isBlank || isStandaloneHr)) {
      flushParagraph();
      if (isStandaloneHr && paragraphs.length > 0 && !isStandaloneHrChunk(paragraphs[paragraphs.length - 1]!)) {
        paragraphs.push("---");
      }
      continue;
    }
    currentLines.push(line);
  }
  flushParagraph();

  while (paragraphs.length > 0 && isStandaloneHrChunk(paragraphs[paragraphs.length - 1]!)) {
    paragraphs.pop();
  }

  if (paragraphs.length <= 1) {
    return paragraphs;
  }

  const grouped: string[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    const current = paragraphs[i]!;
    if (isStandaloneHrChunk(current)) {
      grouped.push(current);
      continue;
    }
    const prev = grouped[grouped.length - 1];
    if (prev && isStandaloneHrChunk(prev)) {
      grouped.push(current);
      continue;
    }
    const isListBlock = /^([ \t]*[-*•]|[ \t]*\d+\.)\s+/m.test(current);
    const prevIntroducesNext =
      Boolean(prev) &&
      (prev!.endsWith(":") ||
        /^#{1,4}\s+/.test(prev!.split("\n").pop() ?? ""));
    const isShortClosingAfterList =
      Boolean(prev) &&
      /^([ \t]*[-*•]|[ \t]*\d+\.)\s+/m.test(prev!) &&
      current.length <= 110 &&
      !current.startsWith("#");

    if (prev && ((prevIntroducesNext && isListBlock) || isShortClosingAfterList)) {
      grouped[grouped.length - 1] = `${prev}\n\n${current}`;
    } else {
      grouped.push(current);
    }
  }

  return grouped;
}
