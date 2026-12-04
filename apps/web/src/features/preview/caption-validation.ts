import type { TarefaRegistro } from "@criativo/contracts";

const INTERNAL_PLACEHOLDER_PATTERNS = [
  "legenda gerada pelos criativos especialistas para publicacao",
  "publicacao aprovada no criativoos",
];

const TECHNICAL_REPORT_MARKERS = [
  "file:///",
  "saidas/artes/",
  "recursos/fotos/",
  "recursos/logos/",
  "appdata/roaming",
  "arquivo gerado:",
  "foto utilizada:",
  "logo aplicado:",
  "direcao visual:",
  "arte gerada a partir da pauta",
  "gerei uma nova versao da arte",
  "se quiser testar outra variacao",
  "etapa do plano",
  "nenhum provedor conectado",
  "erro tecnico ao executar",
  "diagnostico oficial da integracao meta",
];

function normalizeForMatch(raw: string): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stripTechnicalArtifactLines(raw: string): string {
  const lines = String(raw ?? "")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z0-9_-]*\n?|```/gi, ""))
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*>\s?/, ""))
    .filter((line) => {
      const lower = normalizeForMatch(line);
      if (!lower) return true;
      if (lower.includes("file:///")) return false;
      if (
        lower.startsWith("- **arquivo gerado") ||
        lower.startsWith("* **arquivo gerado") ||
        lower.startsWith("- **foto utilizada") ||
        lower.startsWith("* **foto utilizada") ||
        lower.startsWith("- **logo aplicado") ||
        lower.startsWith("* **logo aplicado") ||
        lower.startsWith("- **direcao visual") ||
        lower.startsWith("* **direcao visual")
      ) {
        return false;
      }
      return true;
    });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function isLikelyNonCaptionText(
  raw: string,
  ctx?: { titulo?: string | null; tema?: string | null },
): boolean {
  const trimmed = String(raw ?? "").trim();
  if (trimmed.length < 8) return true;

  const norm = normalizeForMatch(trimmed);
  if (!norm || norm.length < 8) return true;

  for (const placeholder of INTERNAL_PLACEHOLDER_PATTERNS) {
    if (norm === placeholder || norm.includes(placeholder)) return true;
  }

  for (const marker of TECHNICAL_REPORT_MARKERS) {
    if (norm.includes(marker)) return true;
  }

  for (const refCandidate of [ctx?.titulo, ctx?.tema]) {
    if (typeof refCandidate !== "string") continue;
    const normRef = normalizeForMatch(refCandidate);
    if (normRef.length >= 8) {
      if (norm === normRef || norm.startsWith(normRef) || normRef.startsWith(norm)) {
        return true;
      }
    }
  }

  if (trimmed.length < 160 && !trimmed.includes("\n") && !trimmed.includes("#")) {
    const startsWithCommand =
      /^(gere|crie|faca|faz|monte|produza|escreva|elabore|ajuste|refaca|me de|quero um|preciso de)\b/.test(
        norm,
      );
    const hasInstructionCue =
      /\b(pra mim|para mim|nas pautas|so pra teste|arte de|mesmo conteudo|usando as referencias|conmteudo|conteudo de teste|se ja tem alguma ideia)\b/.test(
        norm,
      );
    if (startsWithCommand && hasInstructionCue) {
      return true;
    }
  }

  return false;
}

export function extractExplicitCaptionFromMarkdown(
  markdown?: string | null,
  ctx?: { titulo?: string | null; tema?: string | null },
): string | null {
  if (typeof markdown !== "string" || !markdown.trim()) return null;

  const headingRegex =
    /(?:^|\n)\s*(?:#{1,4}\s*legenda(?:\s+(?:sugerida|do\s+post|para\s+o?\s*instagram))?\s*:?|\*\*legenda(?:\s+(?:sugerida|do\s+post|para\s+o?\s*instagram))?\s*:\*\*|legenda(?:\s+(?:sugerida|do\s+post|para\s+o?\s*instagram))?\s*:)\s*\n?/i;

  const match = headingRegex.exec(markdown);
  if (!match) return null;

  const startIdx = match.index + match[0].length;
  const tail = markdown.slice(startIdx);
  const stopRegex =
    /\n\s*(?:#{1,4}\s+|---\s*$|\*\*(?:arquivo gerado|foto utilizada|logo aplicado|dire[cç][aã]o visual|pr[oó]ximo passo|observa[cç][aã]o|prompt|nota)\b)/im;
  const stopMatch = stopRegex.exec(tail);
  const section = stopMatch ? tail.slice(0, stopMatch.index) : tail;
  const cleaned = stripTechnicalArtifactLines(section).slice(0, 2200).trim();
  if (!cleaned) return null;
  return isLikelyNonCaptionText(cleaned, ctx) ? null : cleaned;
}

export function resolveValidatedPreviewCaption(tarefa: TarefaRegistro): {
  caption: string | null;
  isMissingOrTechnical: boolean;
} {
  const resultado = (tarefa.resultado ?? {}) as Record<string, unknown>;
  const payload = (tarefa.payload ?? {}) as Record<string, unknown>;
  const ctx = {
    titulo: tarefa.titulo,
    tema:
      typeof payload.tema === "string"
        ? payload.tema
        : typeof payload.prompt === "string"
          ? payload.prompt
          : null,
  };

  for (const direct of [
    resultado.legenda,
    resultado.caption,
    payload.legenda,
    payload.caption,
  ]) {
    if (typeof direct !== "string" || !direct.trim()) continue;
    const cleaned = stripTechnicalArtifactLines(direct).slice(0, 2200);
    if (!isLikelyNonCaptionText(cleaned, ctx)) {
      return { caption: cleaned, isMissingOrTechnical: false };
    }
  }

  for (const mdSource of [resultado.copy, resultado.texto]) {
    const extracted = extractExplicitCaptionFromMarkdown(
      typeof mdSource === "string" ? mdSource : null,
      ctx,
    );
    if (extracted) {
      return { caption: extracted, isMissingOrTechnical: false };
    }
  }

  return { caption: null, isMissingOrTechnical: true };
}

export function isStoryTask(tarefa: TarefaRegistro): boolean {
  return String(tarefa.tipo ?? "").toLowerCase().includes("stor");
}

export function isVisualMediaRef(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const clean = raw.trim();
  if (!clean) return false;
  if (/^(data:(?:image|video)\/|blob:)/i.test(clean)) return true;

  let target = clean;
  if (/^(https?:\/\/[^/]+)?\/api\/arquivos\/raw/i.test(clean)) {
    try {
      const parsed = new URL(clean, "http://127.0.0.1");
      const qPath = parsed.searchParams.get("path");
      if (qPath) target = qPath;
    } catch {
      // mantém target original
    }
  }

  if (/\.(md|markdown|txt|json|csv|pdf|yml|yaml|html|htm|xml|docx?|xlsx?|pptx?)(\?|#|$)/i.test(target)) {
    return false;
  }
  return /\.(png|jpe?g|webp|gif|avif|mp4|mov|m4v|webm)(\?|#|$)/i.test(target);
}

export function taskHasPublishableMedia(tarefa: TarefaRegistro): boolean {
  const resultado = (tarefa.resultado ?? {}) as Record<string, unknown>;
  const payload = (tarefa.payload ?? {}) as Record<string, unknown>;

  for (const key of ["arte_url", "preview_url", "imagem_caminho", "caminho_relativo", "url"]) {
    if (isVisualMediaRef(resultado[key]) || isVisualMediaRef(payload[key])) return true;
  }
  for (const arr of [resultado.previews, resultado.media_urls, payload.media_urls]) {
    if (Array.isArray(arr) && arr.some(isVisualMediaRef)) return true;
  }
  if (Array.isArray(resultado.anexos)) {
    for (const item of resultado.anexos) {
      if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        const mime = typeof obj.mime_type === "string" ? obj.mime_type.toLowerCase() : "";
        const ref = obj.url ?? obj.caminho_relativo;
        if (
          typeof ref === "string" &&
          ref.trim().length > 0 &&
          (mime.startsWith("image/") || mime.startsWith("video/") || isVisualMediaRef(ref)) &&
          !/\.(md|markdown|txt|json|csv|pdf|yml|yaml|html|htm|xml)(\?|#|$)/i.test(ref)
        ) {
          return true;
        }
      }
    }
  }
  return false;
}
