import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { assertSafeResolvedNavigationUrl } from "../engine/tools/browser-snapshot.ts";
import { detectChromiumExecutable } from "../engine/tools/browser-cdp-session.ts";

export interface RenderHtmlToPdfInput {
  workspaceRoot: string;
  slug: string;
  titulo: string;
  htmlContent: string;
  orientation?: "portrait" | "landscape";
}

export interface RenderHtmlToPdfResult {
  absPath: string;
  relativePath: string;
  fileName: string;
  bytes: number;
  engine: "chromium" | "node_fallback";
}

function wrapHtmlDocumentIfNeeded(htmlContent: string, titulo: string): string {
  const trimmed = htmlContent.trim();
  if (/<!doctype\s+html/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return trimmed;
  }
  const safeTitle = titulo.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return [
    "<!doctype html>",
    '<html lang="pt-BR">',
    "<head>",
    '<meta charset="utf-8" />',
    `<title>${safeTitle}</title>`,
    "<style>",
    "@page { size: A4; margin: 18mm 16mm; }",
    "body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #18181b; line-height: 1.55; font-size: 13px; margin: 0; }",
    "h1, h2, h3 { color: #09090b; margin-top: 0; }",
    ".page-break { page-break-after: always; break-after: page; }",
    "</style>",
    "</head>",
    `<body>${trimmed}</body>`,
    "</html>",
  ].join("\n");
}

function stripHtmlToPages(html: string, titulo: string): string[][] {
  const withoutStyle = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "");

  const rawPages = withoutStyle.split(
    /(?:<div[^>]*page-break[^>]*>[\s\S]*?<\/div>|<hr[^>]*page-break[^>]*\/?>|page-break-after\s*:\s*always|break-after\s*:\s*page)/i,
  );

  const pages: string[][] = [];
  for (const chunk of rawPages) {
    const text = chunk
      .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|section|article|header|footer)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

    const lines: string[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const clean = rawLine.replace(/\s+/g, " ").trim();
      if (!clean) continue;
      // Quebra linhas longas em até 86 caracteres
      let rest = clean;
      while (rest.length > 86) {
        const cut = rest.lastIndexOf(" ", 86);
        const idx = cut > 30 ? cut : 86;
        lines.push(rest.slice(0, idx).trim());
        rest = rest.slice(idx).trim();
      }
      if (rest) lines.push(rest);
    }
    if (lines.length > 0) {
      pages.push(lines);
    }
  }

  if (pages.length === 0) {
    pages.push([titulo || "Entregável", "Documento gerado pelo CriativoOS."]);
  }
  return pages;
}

function toPdfAsciiLiteral(line: string): string {
  const normalized = line
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ");
  return normalized.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

function buildMinimalValidPdfBuffer(pages: string[][], landscape: boolean): Buffer {
  const width = landscape ? 842 : 595;
  const height = landscape ? 595 : 842;
  const objects: string[] = [];

  // 1: Catalog, 2: Pages, 3: Font
  const pageObjIds: number[] = [];
  const startObjId = 4;

  const pageEntries: Array<{ pageId: number; contentId: number; stream: string }> = [];
  let nextId = startObjId;
  for (const lines of pages) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjIds.push(pageId);

    const cmds: string[] = ["BT", "/F1 11 Tf", `48 ${height - 56} Td`, "15 TL"];
    let first = true;
    for (const ln of lines.slice(0, 44)) {
      const lit = toPdfAsciiLiteral(ln);
      if (first) {
        cmds.push(`(${lit}) Tj`);
        first = false;
      } else {
        cmds.push(`T* (${lit}) Tj`);
      }
    }
    cmds.push("ET");
    pageEntries.push({ pageId, contentId, stream: cmds.join("\n") });
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj\n`,
  );
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  for (const entry of pageEntries) {
    const streamBytes = Buffer.byteLength(entry.stream, "utf8");
    objects.push(
      `${entry.pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${entry.contentId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${entry.contentId} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${entry.stream}\nendstream\nendobj\n`,
    );
  }

  const header = "%PDF-1.4\n";
  const offsets: number[] = [0];
  let body = header;
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, "utf8");
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, "utf8");
}

/**
 * Renderiza HTML diagramado em arquivo PDF real dentro de `saidas/entregaveis/<slug>/<slug>.pdf`.
 * Usa Chromium via `playwright-core` quando disponível no host e possui fallback determinístico PDF 1.4 em Node puro.
 */
export async function renderHtmlToPdfFile(input: RenderHtmlToPdfInput): Promise<RenderHtmlToPdfResult> {
  const safeSlug = input.slug.replace(/[^a-z0-9-]+/gi, "-").replace(/^-+|-+$/g, "") || "entregavel";
  const fileName = `${safeSlug}.pdf`;
  const outDir = resolve(input.workspaceRoot, "saidas", "entregaveis", safeSlug);
  mkdirSync(outDir, { recursive: true });
  const absPath = join(outDir, fileName);
  const fullHtml = wrapHtmlDocumentIfNeeded(input.htmlContent, input.titulo);
  const landscape = input.orientation === "landscape";

  const chrome = detectChromiumExecutable(input.workspaceRoot);
  if (chrome.available && chrome.executablePath) {
    try {
      const { chromium } = await import("playwright-core");
      const browser = await chromium.launch({
        executablePath: chrome.executablePath,
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
      });
      try {
        const context = await browser.newContext({
          javaScriptEnabled: false,
          bypassCSP: false,
        });
        try {
          const page = await context.newPage();
          await page.route("**/*", async (route) => {
            const reqUrl = route.request().url();
            if (reqUrl === "about:blank" || reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) {
              await route.continue();
              return;
            }
            try {
              await assertSafeResolvedNavigationUrl(reqUrl);
              await route.continue();
            } catch {
              await route.abort("blockedbyclient");
            }
          });
          await page.setContent(fullHtml, { waitUntil: "load", timeout: 25_000 });
          await page.pdf({
            path: absPath,
            format: "A4",
            landscape,
            printBackground: true,
            preferCSSPageSize: true,
            margin: { top: "14mm", right: "14mm", bottom: "14mm", left: "14mm" },
          });
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
      const stat = statSync(absPath);
      return {
        absPath,
        relativePath: relative(input.workspaceRoot, absPath).split(sep).join("/"),
        fileName,
        bytes: stat.size,
        engine: "chromium",
      };
    } catch {
      // Fallback seguro para gerador PDF 1.4 em Node caso o Chromium falhe no ambiente atual
    }
  }

  const pages = stripHtmlToPages(fullHtml, input.titulo);
  const pdfBuf = buildMinimalValidPdfBuffer(pages, landscape);
  writeFileSync(absPath, pdfBuf);
  return {
    absPath,
    relativePath: relative(input.workspaceRoot, absPath).split(sep).join("/"),
    fileName,
    bytes: pdfBuf.length,
    engine: "node_fallback",
  };
}
