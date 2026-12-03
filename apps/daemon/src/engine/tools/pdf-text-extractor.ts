import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import type { AnexoChat, MensagemChat } from "@criativo/contracts";
import { extractText } from "unpdf";

const DEFAULT_MAX_PDF_CHARS = 32_000;
const HISTORY_MAX_PDF_CHARS = 18_000;
const DEFAULT_CONTEXT_MAX_PDF_PAGES = 40;
const MAX_PDF_FILE_BYTES = 60 * 1024 * 1024;
const MAX_HARD_PDF_PAGES_GUARD = 2_000;
const MAX_ATTACHED_PDFS_PER_TURN = 3;
const MAX_HISTORY_PDFS_PER_TURN = 2;

export interface PdfExtractionResult {
  ok: boolean;
  text: string;
  totalPages: number;
  startPage: number;
  endPage: number;
  hasMorePages: boolean;
  nextStartPage: number | null;
  truncated: boolean;
  error?: string;
}

export function isPdfAttachment(
  anexo: Pick<AnexoChat, "caminho_relativo" | "nome" | "mime_type">,
): boolean {
  const mime = String(anexo.mime_type ?? "").trim().toLowerCase();
  if (mime === "application/pdf") return true;
  const nameExt = extname(String(anexo.nome ?? "")).toLowerCase();
  const relExt = extname(String(anexo.caminho_relativo ?? "")).toLowerCase();
  return nameExt === ".pdf" || relExt === ".pdf";
}

function normalizeExtractedPageText(raw: string): string {
  return raw
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\r?\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractPdfTextFromFile(
  absPath: string,
  opts?: { maxChars?: number; maxPages?: number; startPage?: number; endPage?: number },
): Promise<PdfExtractionResult> {
  const maxChars = Math.max(500, Math.floor(opts?.maxChars ?? DEFAULT_MAX_PDF_CHARS));
  const emptyFail = (error: string, totalPages = 0): PdfExtractionResult => ({
    ok: false,
    text: "",
    totalPages,
    startPage: 0,
    endPage: 0,
    hasMorePages: false,
    nextStartPage: null,
    truncated: false,
    error,
  });
  try {
    if (!existsSync(absPath)) {
      return emptyFail(`Arquivo não encontrado: ${absPath}`);
    }
    const st = statSync(absPath);
    if (!st.isFile()) {
      return emptyFail(`Caminho não é arquivo: ${absPath}`);
    }
    if (st.size > MAX_PDF_FILE_BYTES) {
      return emptyFail(
        `PDF excede o limite de 60 MB (${Math.round(st.size / (1024 * 1024))} MB).`,
      );
    }

    const buf = readFileSync(absPath);
    const { totalPages, text: pages } = await extractText(new Uint8Array(buf), { mergePages: false });
    const effectiveTotal = Math.max(totalPages, pages.length);
    if (effectiveTotal > MAX_HARD_PDF_PAGES_GUARD) {
      return emptyFail(
        `PDF excede o limite de segurança de ${MAX_HARD_PDF_PAGES_GUARD} páginas (${effectiveTotal} páginas detectadas).`,
        effectiveTotal,
      );
    }
    if (effectiveTotal === 0) {
      return {
        ok: true,
        text: "",
        totalPages: 0,
        startPage: 0,
        endPage: 0,
        hasMorePages: false,
        nextStartPage: null,
        truncated: false,
      };
    }

    const requestedStart =
      typeof opts?.startPage === "number" && Number.isFinite(opts.startPage)
        ? Math.max(1, Math.floor(opts.startPage))
        : 1;
    if (requestedStart > effectiveTotal) {
      return emptyFail(
        `Página inicial ${requestedStart} excede o total de páginas do PDF (${effectiveTotal}).`,
        effectiveTotal,
      );
    }

    let targetEnd = effectiveTotal;
    if (typeof opts?.endPage === "number" && Number.isFinite(opts.endPage)) {
      targetEnd = Math.min(effectiveTotal, Math.max(requestedStart, Math.floor(opts.endPage)));
    } else if (typeof opts?.maxPages === "number" && Number.isFinite(opts.maxPages)) {
      targetEnd = Math.min(effectiveTotal, requestedStart + Math.max(1, Math.floor(opts.maxPages)) - 1);
    }

    const parts: string[] = [];
    let currentLen = 0;
    let lastIncludedPage = requestedStart - 1;
    let cutByBudget = false;

    for (let pageNum = requestedStart; pageNum <= targetEnd; pageNum += 1) {
      const rawPage = pages[pageNum - 1] ?? "";
      const cleaned = normalizeExtractedPageText(rawPage);
      if (!cleaned) {
        lastIncludedPage = pageNum;
        continue;
      }
      const section = `--- Página ${pageNum} ---\n${cleaned}`;
      const separator = parts.length > 0 ? "\n\n" : "";
      if (currentLen + separator.length + section.length > maxChars) {
        if (parts.length === 0) {
          // Página individual excede o orçamento: inclui fatia máxima e avança para não travar a paginação
          parts.push(section.slice(0, maxChars));
          currentLen = maxChars;
          lastIncludedPage = pageNum;
        }
        cutByBudget = true;
        break;
      }
      parts.push(section);
      currentLen += separator.length + section.length;
      lastIncludedPage = pageNum;
    }

    const finalEndPage = Math.max(requestedStart, lastIncludedPage);
    const hasMorePages = finalEndPage < effectiveTotal;
    const nextStartPage = hasMorePages ? finalEndPage + 1 : null;
    const truncated = cutByBudget || hasMorePages;

    return {
      ok: true,
      text: parts.join("\n\n"),
      totalPages: effectiveTotal,
      startPage: requestedStart,
      endPage: finalEndPage,
      hasMorePages,
      nextStartPage,
      truncated,
    };
  } catch (err) {
    return emptyFail(err instanceof Error ? err.message : String(err));
  }
}

export function collectContextualPdfAttachments(
  currentAnexos: readonly AnexoChat[],
  history: readonly MensagemChat[],
  maxRecentMessages = 8,
): { pdfs: AnexoChat[]; fromHistory: boolean } {
  const directPdfs = currentAnexos.filter((a) => isPdfAttachment(a));
  if (directPdfs.length > 0) {
    return { pdfs: directPdfs, fromHistory: false };
  }

  const recent = history.slice(-Math.max(1, maxRecentMessages));
  const picked: AnexoChat[] = [];
  const seenPaths = new Set<string>();

  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const msgAnexos = Array.isArray(recent[i]?.anexos) ? recent[i]!.anexos : [];
    for (const anexo of msgAnexos) {
      if (!anexo || !isPdfAttachment(anexo)) continue;
      const key = String(anexo.caminho_relativo ?? "").replace(/\\/g, "/").trim().toLowerCase();
      if (!key || seenPaths.has(key)) continue;
      seenPaths.add(key);
      picked.push(anexo);
      if (picked.length >= MAX_HISTORY_PDFS_PER_TURN) {
        return { pdfs: picked, fromHistory: true };
      }
    }
  }

  return { pdfs: picked, fromHistory: picked.length > 0 };
}

export async function buildPdfAttachmentsContextBlock(
  anexos: readonly AnexoChat[],
  workspaceRoot: string,
  options?: { fromHistory?: boolean; maxTotalChars?: number },
): Promise<{ block: string; extractedCount: number }> {
  const fromHistory = Boolean(options?.fromHistory);
  const maxItems = fromHistory ? MAX_HISTORY_PDFS_PER_TURN : MAX_ATTACHED_PDFS_PER_TURN;
  const pdfAnexos = anexos.filter((a) => isPdfAttachment(a)).slice(0, maxItems);
  if (pdfAnexos.length === 0) {
    return { block: "", extractedCount: 0 };
  }

  const totalBudget = Math.max(
    1_000,
    Math.floor(options?.maxTotalChars ?? (fromHistory ? HISTORY_MAX_PDF_CHARS : DEFAULT_MAX_PDF_CHARS)),
  );
  let budgetRemaining = totalBudget;
  const blocks: string[] = [];
  let extractedCount = 0;

  for (const anexo of pdfAnexos) {
    const absPath = resolve(workspaceRoot, anexo.caminho_relativo);
    if (!existsSync(absPath)) continue;
    const perFileMax = Math.max(1_000, Math.min(budgetRemaining, totalBudget));
    const res = await extractPdfTextFromFile(absPath, {
      maxChars: perFileMax,
      maxPages: DEFAULT_CONTEXT_MAX_PDF_PAGES,
    });
    const displayName = anexo.nome?.trim() || basename(absPath);

    if (res.ok && res.text.trim().length > 0) {
      extractedCount += 1;
      const suffix =
        res.truncated || res.hasMorePages
          ? `\n[Conteúdo PDF parcialmente extraído: páginas ${res.startPage}–${res.endPage} de ${res.totalPages}. Para ler as páginas restantes, chame fs_read com path="${absPath}" e startPage=${res.nextStartPage ?? res.endPage + 1}]`
          : "";
      const header = fromHistory
        ? `[Conteúdo extraído do PDF presente no contexto recente da conversa "${displayName}" (${res.totalPages} página(s)) — arquivo: ${absPath}]`
        : `[Conteúdo extraído automaticamente do PDF anexado "${displayName}" (${res.totalPages} página(s)) — arquivo: ${absPath}]`;
      const section = `${header}\n${res.text}${suffix}`;
      blocks.push(section);
      budgetRemaining = Math.max(1_000, budgetRemaining - res.text.length);
    } else if (res.ok) {
      extractedCount += 1;
      const emptyHeader = fromHistory
        ? `[PDF presente no contexto recente "${displayName}" (${res.totalPages} página(s)) sem texto selecionável (possivelmente escaneado) — arquivo: ${absPath}]`
        : `[PDF anexado "${displayName}" (${res.totalPages} página(s)) sem texto selecionável (possivelmente escaneado) — arquivo: ${absPath}]`;
      blocks.push(emptyHeader);
    }
  }

  return {
    block: blocks.join("\n\n"),
    extractedCount,
  };
}
