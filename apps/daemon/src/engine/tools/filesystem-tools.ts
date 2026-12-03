import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  closeSync,
} from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import type { ToolDefinition } from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import {
  isProtectedGovernanceRoot,
  readAgentGovernance,
  resolveRealContainedPath,
} from "../../server/tools/phase15-governance.ts";
import { extractPdfTextFromFile } from "./pdf-text-extractor.ts";

export const FILESYSTEM_TOOL_NAMES = new Set([
  "fs_list",
  "fs_read",
  "fs_mkdir",
  "fs_move",
  "fs_delete",
]);

export function isFilesystemToolName(name: string): boolean {
  return FILESYSTEM_TOOL_NAMES.has(name);
}

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".mp3",
  ".wav",
  ".exe",
  ".zip",
]);

export const FILESYSTEM_TOOLS_SCHEMA: ToolDefinition[] = [
  {
    name: "fs_list",
    description:
      "Lista arquivos e subpastas dentro de uma Pasta Autorizada ou diretório permitido do workspace (somente leitura).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho absoluto ou relativo autorizado do diretório." },
        pattern: { type: "string", description: "Filtro opcional (glob com * ou substring)." },
        maxEntries: { type: "number", description: "Limite de itens retornados (padrão 200, máximo 500)." },
        recursive: { type: "boolean", description: "Se true, lista subpastas até profundidade 4." },
      },
      required: ["path"],
    },
  },
  {
    name: "fs_read",
    description:
      "Lê conteúdo textual de arquivos ou PDFs dentro de uma Pasta Autorizada (não lê binários/mídias — use read_image ou read_video). Para PDFs grandes, informe startPage/endPage para ler todas as páginas em blocos até totalPages; para arquivos de texto grandes, use startLine/endLine ou offsetBytes.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho absoluto ou relativo autorizado do arquivo." },
        startPage: { type: "number", description: "Somente para PDFs: página inicial (base 1). Padrão: 1." },
        endPage: {
          type: "number",
          description: "Somente para PDFs: página final opcional (base 1). Se omitido, lê quantas páginas couberem em maxBytes.",
        },
        startLine: { type: "number", description: "Somente para texto: linha inicial opcional (base 1)." },
        endLine: { type: "number", description: "Somente para texto: linha final opcional (base 1)." },
        offsetBytes: {
          type: "number",
          description: "Somente para arquivos de texto grandes: deslocamento inicial em bytes (base 0) para leitura paginada.",
        },
        maxBytes: { type: "number", description: "Máximo de bytes/caracteres retornados (padrão 48000, máximo 131072)." },
      },
      required: ["path"],
    },
  },
  {
    name: "fs_mkdir",
    description:
      "Cria uma pasta (recursivamente) dentro de uma Pasta Autorizada em modo leitura e escrita.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho completo da pasta a criar." },
      },
      required: ["path"],
    },
  },
  {
    name: "fs_move",
    description:
      "Move ou renomeia arquivo/pasta dentro de Pastas Autorizadas em modo leitura e escrita (com suporte cross-volume EXDEV).",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "Caminho de origem autorizado." },
        to: { type: "string", description: "Caminho de destino ou diretório destino autorizado." },
        overwrite: { type: "boolean", description: "Se true, permite sobrescrever destino existente." },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "fs_delete",
    description:
      "Remove arquivo ou pasta dentro de uma Pasta Autorizada em modo leitura e escrita. Exige confirmação humana explícita (confirmed_by_human: true).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho autorizado a excluir." },
        recursive: { type: "boolean", description: "Obrigatório ser true para excluir diretórios não vazios." },
        confirmed_by_human: {
          type: "boolean",
          description: "Deve ser true somente após confirmação explícita do usuário via ask_ui.",
        },
      },
      required: ["path", "confirmed_by_human"],
    },
  },
];

function matchWildcardLinear(text: string, pattern: string): boolean {
  let ti = 0;
  let pi = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (ti < text.length) {
    if (pi < pattern.length && pattern[pi] === text[ti]) {
      ti += 1;
      pi += 1;
    } else if (pi < pattern.length && pattern[pi] === "*") {
      starIdx = pi;
      matchIdx = ti;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      ti = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === "*") {
    pi += 1;
  }
  return pi === pattern.length;
}

function buildPatternMatcher(pattern?: string): ((name: string) => boolean) | null {
  const clean = String(pattern ?? "").trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (lower.includes("*")) {
    return (name: string) => matchWildcardLinear(name.toLowerCase(), lower);
  }
  return (name: string) => name.toLowerCase().includes(lower);
}

const MAX_LINE_SLICE_FILE_BYTES = 25 * 1024 * 1024;

function readSliceBytes(
  filePath: string,
  offsetBytes: number,
  maxBytes: number,
): { buf: Buffer; truncated: boolean; totalBytes: number; offsetBytes: number; bytesRead: number; nextOffsetBytes: number | null } {
  const st = statSync(filePath);
  const safeOffset = Math.max(0, Math.min(st.size, Math.floor(offsetBytes)));
  const toRead = Math.max(0, Math.min(st.size - safeOffset, maxBytes));
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(toRead);
    let readTotal = 0;
    while (readTotal < toRead) {
      const n = readSync(fd, buf, readTotal, toRead - readTotal, safeOffset + readTotal);
      if (n <= 0) break;
      readTotal += n;
    }
    const finalBuf = readTotal === toRead ? buf : buf.subarray(0, readTotal);
    const nextPos = safeOffset + readTotal;
    const truncated = nextPos < st.size;
    return {
      buf: finalBuf,
      truncated,
      totalBytes: st.size,
      offsetBytes: safeOffset,
      bytesRead: readTotal,
      nextOffsetBytes: truncated ? nextPos : null,
    };
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignora erro ao fechar descritor
      }
    }
  }
}

function hasNullByteInPrefix(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const buf = Buffer.alloc(8192);
    const bytesRead = readSync(fd, buf, 0, buf.length, 0);
    for (let i = 0; i < bytesRead; i += 1) {
      if (buf[i] === 0) return true;
    }
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignora erro ao fechar descritor
      }
    }
  }
}

export async function executeFilesystemTool(
  toolName: string,
  args: Record<string, unknown>,
  deps: { db: CriativoDatabase; agenteId?: string; workspaceRoot?: string },
): Promise<unknown> {
  const agenteId = String(deps.agenteId ?? "").trim();
  if (!agenteId) {
    throw new Error("Acesso bloqueado: agente não identificado para operação em Pasta Autorizada.");
  }
  const workspaceRoot = resolve(deps.workspaceRoot ?? process.cwd());
  const gov = readAgentGovernance(deps.db, agenteId);

  if (gov.allowedFolders.length === 0 && gov.permissionLevel === "workspace") {
    throw new Error(
      "Acesso bloqueado: este agente não possui Pasta Autorizada configurada e está no nível 'workspace'. Adicione uma Pasta Autorizada em Controle do Agente.",
    );
  }

  const baseParams = {
    workspaceRoot,
    permissionLevel: gov.permissionLevel,
    agenteId,
    allowedFolders: gov.allowedFolders,
  };

  if (toolName === "fs_list") {
    const rawPath = String(args.path ?? "").trim();
    const { realPath } = resolveRealContainedPath({
      ...baseParams,
      rawPath,
      operation: "read",
    });
    if (!existsSync(realPath) || !statSync(realPath).isDirectory()) {
      throw new Error(`Diretório não encontrado ou inválido: '${rawPath}'.`);
    }
    const recursive = args.recursive === true;
    const maxEntries = Math.min(500, Math.max(1, Math.floor(Number(args.maxEntries ?? 200) || 200)));
    const matcher = buildPatternMatcher(typeof args.pattern === "string" ? args.pattern : undefined);
    const entries: Array<{ name: string; path: string; type: "file" | "dir"; size: number; modifiedAt: string }> = [];
    let truncated = false;

    const walk = (dirPath: string, depth: number): void => {
      if (truncated) return;
      const items = readdirSync(dirPath, { withFileTypes: true });
      for (const item of items) {
        if (entries.length >= maxEntries) {
          truncated = true;
          return;
        }
        const entryFull = join(dirPath, item.name);
        let containedReal: string;
        try {
          containedReal = resolveRealContainedPath({
            ...baseParams,
            rawPath: entryFull,
            operation: "read",
          }).realPath;
        } catch {
          // Ignora symlinks ou entradas que escapam da raiz autorizada
          continue;
        }
        let st: ReturnType<typeof statSync>;
        try {
          st = statSync(containedReal);
        } catch {
          continue;
        }
        const isDir = st.isDirectory();
        if (!matcher || matcher(item.name)) {
          entries.push({
            name: item.name,
            path: containedReal,
            type: isDir ? "dir" : "file",
            size: isDir ? 0 : st.size,
            modifiedAt: st.mtime.toISOString(),
          });
        }
        if (recursive && isDir && depth < 4 && !item.isSymbolicLink()) {
          walk(containedReal, depth + 1);
        }
      }
    };

    walk(realPath, 0);
    return {
      ok: true,
      path: realPath,
      total: entries.length,
      truncated,
      entries,
    };
  }

  if (toolName === "fs_read") {
    const rawPath = String(args.path ?? "").trim();
    const { realPath } = resolveRealContainedPath({
      ...baseParams,
      rawPath,
      operation: "read",
    });
    if (!existsSync(realPath) || !statSync(realPath).isFile()) {
      throw new Error(`Arquivo não encontrado ou inválido: '${rawPath}'.`);
    }
    const ext = extname(realPath).toLowerCase();
    const maxBytes = Math.min(131_072, Math.max(256, Math.floor(Number(args.maxBytes ?? 48_000) || 48_000)));
    if (ext === ".pdf") {
      const parsedStartPage =
        args.startPage !== undefined && Number.isFinite(Number(args.startPage))
          ? Math.max(1, Math.floor(Number(args.startPage)))
          : undefined;
      const parsedEndPage =
        args.endPage !== undefined && Number.isFinite(Number(args.endPage))
          ? Math.max(1, Math.floor(Number(args.endPage)))
          : undefined;
      const extracted = await extractPdfTextFromFile(realPath, {
        maxChars: maxBytes,
        startPage: parsedStartPage,
        endPage: parsedEndPage,
      });
      if (!extracted.ok) {
        throw new Error(`Falha ao ler PDF '${basename(realPath)}': ${extracted.error ?? "erro desconhecido"}`);
      }
      return {
        ok: true,
        path: realPath,
        startPage: extracted.startPage,
        endPage: extracted.endPage,
        totalPages: extracted.totalPages,
        hasMorePages: extracted.hasMorePages,
        nextStartPage: extracted.nextStartPage,
        truncated: extracted.truncated,
        ...(extracted.hasMorePages && extracted.nextStartPage
          ? {
              guidance: `Páginas ${extracted.startPage}–${extracted.endPage} de ${extracted.totalPages} retornadas. Chame fs_read novamente com startPage=${extracted.nextStartPage} para continuar até o fim do PDF.`,
            }
          : {}),
        content: extracted.text || "(PDF sem camada de texto extraível — possivelmente escaneado como imagem.)",
      };
    }
    if (BINARY_EXTENSIONS.has(ext) || hasNullByteInPrefix(realPath)) {
      throw new Error(
        `Arquivo binário ou mídia não suportado em fs_read ('${basename(realPath)}'). Use 'read_image' para imagens ou 'read_video' para vídeos.`,
      );
    }
    const fileStat = statSync(realPath);
    const hasLineSlice = args.startLine !== undefined || args.endLine !== undefined;
    if (hasLineSlice) {
      if (fileStat.size > MAX_LINE_SLICE_FILE_BYTES) {
        throw new Error(
          `Arquivo excede o limite de 25 MB para leitura por intervalo de linhas (${Math.round(fileStat.size / (1024 * 1024))} MB). Use offsetBytes para leitura paginada em blocos.`,
        );
      }
      const rawContent = readFileSync(realPath, "utf8");
      const allLines = rawContent.split(/\r?\n/);
      const start = Math.max(1, Math.floor(Number(args.startLine ?? 1) || 1));
      const end = Math.min(
        allLines.length,
        Math.max(start, Math.floor(Number(args.endLine ?? allLines.length) || allLines.length)),
      );
      const sliced = allLines.slice(start - 1, end).join("\n");
      const buf = Buffer.from(sliced, "utf8");
      const truncated = buf.byteLength > maxBytes;
      const text = truncated ? buf.subarray(0, maxBytes).toString("utf8") : sliced;
      const linesDelivered = truncated ? Math.max(1, text.split("\n").length - 1) : end - start + 1;
      const effectiveEnd = Math.min(end, start + linesDelivered - 1);
      const nextStartLine = effectiveEnd < allLines.length ? effectiveEnd + 1 : null;
      return {
        ok: true,
        path: realPath,
        startLine: start,
        endLine: effectiveEnd,
        totalLines: allLines.length,
        nextStartLine,
        truncated: truncated || effectiveEnd < allLines.length,
        content: text,
      };
    }
    const requestedOffset =
      args.offsetBytes !== undefined && Number.isFinite(Number(args.offsetBytes))
        ? Math.max(0, Math.floor(Number(args.offsetBytes)))
        : 0;
    const { buf, truncated, totalBytes, offsetBytes, bytesRead, nextOffsetBytes } = readSliceBytes(
      realPath,
      requestedOffset,
      maxBytes,
    );
    const content = buf.toString("utf8");
    return {
      ok: true,
      path: realPath,
      bytes: totalBytes,
      offsetBytes,
      bytesRead,
      nextOffsetBytes,
      truncated,
      ...(nextOffsetBytes !== null
        ? {
            guidance: `Conteúdo parcial (${offsetBytes}–${offsetBytes + bytesRead} de ${totalBytes} bytes). Chame fs_read novamente com offsetBytes=${nextOffsetBytes} (ou startLine/endLine) para ler o restante.`,
          }
        : {}),
      content,
    };
  }

  if (toolName === "fs_mkdir") {
    const rawPath = String(args.path ?? "").trim();
    const { realPath } = resolveRealContainedPath({
      ...baseParams,
      rawPath,
      operation: "write",
    });
    mkdirSync(realPath, { recursive: true });
    return { ok: true, path: realPath, created: true };
  }

  if (toolName === "fs_move") {
    const rawFrom = String(args.from ?? "").trim();
    const rawTo = String(args.to ?? "").trim();
    const overwrite = args.overwrite === true;

    const src = resolveRealContainedPath({
      ...baseParams,
      rawPath: rawFrom,
      operation: "write",
    });
    if (!existsSync(src.realPath)) {
      throw new Error(`Origem não encontrada: '${rawFrom}'.`);
    }
    if (isProtectedGovernanceRoot(src.realPath, workspaceRoot, gov.allowedFolders)) {
      throw new Error("Operação bloqueada: não é permitido mover ou renomear a própria raiz autorizada.");
    }

    const dst = resolveRealContainedPath({
      ...baseParams,
      rawPath: rawTo,
      operation: "write",
    });

    let finalDest = dst.realPath;
    if (existsSync(dst.realPath) && statSync(dst.realPath).isDirectory()) {
      finalDest = resolveRealContainedPath({
        ...baseParams,
        rawPath: join(dst.realPath, basename(src.realPath)),
        operation: "write",
      }).realPath;
    }

    if (existsSync(finalDest)) {
      if (!overwrite) {
        throw new Error(
          `Destino já existe ('${finalDest}'). Informe 'overwrite: true' se desejar substituir.`,
        );
      }
      if (isProtectedGovernanceRoot(finalDest, workspaceRoot, gov.allowedFolders)) {
        throw new Error("Operação bloqueada: não é permitido sobrescrever uma raiz protegida.");
      }
    }

    try {
      renameSync(src.realPath, finalDest);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EXDEV") {
        throw err;
      }
      if (statSync(src.realPath).isDirectory()) {
        cpSync(src.realPath, finalDest, { recursive: true, force: overwrite });
      } else {
        copyFileSync(src.realPath, finalDest);
      }
      rmSync(src.realPath, { recursive: true, force: false });
    }

    return { ok: true, from: src.realPath, to: finalDest, moved: true };
  }

  if (toolName === "fs_delete") {
    if (args.confirmed_by_human !== true) {
      throw new Error(
        "Exclusão bloqueada: informe 'confirmed_by_human: true' somente após solicitar e receber confirmação explícita do usuário via 'ask_ui'.",
      );
    }
    const rawPath = String(args.path ?? "").trim();
    const recursive = args.recursive === true;
    const { realPath } = resolveRealContainedPath({
      ...baseParams,
      rawPath,
      operation: "write",
    });
    if (!existsSync(realPath)) {
      throw new Error(`Caminho não encontrado para exclusão: '${rawPath}'.`);
    }
    if (isProtectedGovernanceRoot(realPath, workspaceRoot, gov.allowedFolders)) {
      throw new Error("Operação bloqueada: não é permitido excluir a própria pasta autorizada raiz.");
    }
    const st = statSync(realPath);
    if (st.isDirectory()) {
      const children = readdirSync(realPath);
      if (children.length > 0 && !recursive) {
        throw new Error(
          `Diretório não está vazio ('${rawPath}'). Informe 'recursive: true' para excluir recursivamente após confirmação humana.`,
        );
      }
    }
    rmSync(realPath, { recursive, force: false });
    return { ok: true, path: realPath, deleted: true };
  }

  throw new Error(`Ferramenta de sistema de arquivos desconhecida: '${toolName}'.`);
}
