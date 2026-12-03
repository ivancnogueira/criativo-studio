import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { executeFilesystemTool } from "../src/engine/tools/filesystem-tools.ts";
import {
  buildPdfAttachmentsContextBlock,
  collectContextualPdfAttachments,
  extractPdfTextFromFile,
} from "../src/engine/tools/pdf-text-extractor.ts";
import { selectBalancedVisualAssets } from "../src/server/tools/studio-media-scanner.ts";
import type { UiBlockRegistry } from "../src/engine/runner/ui-block-registry.ts";
import {
  buildClaudeCliArgs,
  computeClaudeFingerprint,
} from "../src/providers/cli-oauth/claude-session-settings.ts";
import { createDaemonServer } from "../src/server/daemon-server.ts";
import { executeRequestFolderAccessTool } from "../src/server/tools/phase14-folder-access-exec.ts";
import { isAgentAuthorizedForStudioTool } from "../src/server/tools/studio-tool-auth.ts";

function buildMinimalTextPdf(sampleText: string): Buffer {
  return buildMultiPageTextPdf([sampleText]);
}

function buildMultiPageTextPdf(pageTexts: string[]): Buffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font, depois pares (PageObj, ContentObj)
  const pageCount = pageTexts.length;
  const kidsRefs: string[] = [];
  for (let i = 0; i < pageCount; i += 1) {
    const pageObjId = 4 + i * 2;
    kidsRefs.push(`${pageObjId} 0 R`);
  }
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(" ")}] /Count ${pageCount} >>\nendobj\n`);
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");

  for (let i = 0; i < pageCount; i += 1) {
    const pageObjId = 4 + i * 2;
    const contentObjId = pageObjId + 1;
    const escaped = pageTexts[i]!.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
    const streamContent = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET`;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObjId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(streamContent, "utf8")} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    );
  }

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, "utf8");
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, "utf8");
}

test("Fase 60.1: extrai texto de PDF anexado e lê PDFs via fs_read sem bloqueio binário", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ph60-pdf-ws-"));
  const extDir = mkdtempSync(join(tmpdir(), "crv-ph60-pdf-ext-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const uploadsDir = join(ws, "recursos", "uploads");
  mkdirSync(uploadsDir, { recursive: true });
  const pdfRel = "recursos/uploads/ficha-teste.pdf";
  const pdfAbs = join(ws, pdfRel);
  writeFileSync(pdfAbs, buildMinimalTextPdf("Marca Exemplo Oferta Mentoria Premium"));

  const extPdfPath = join(extDir, "briefing-cliente.pdf");
  writeFileSync(extPdfPath, buildMinimalTextPdf("Conteudo Externo Pasta Autorizada"));

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "ph60-1.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    const direct = await extractPdfTextFromFile(pdfAbs);
    assert.equal(direct.ok, true);
    assert.equal(direct.totalPages, 1);
    assert.match(direct.text, /Marca Exemplo Oferta Mentoria Premium/);

    const blockRes = await buildPdfAttachmentsContextBlock(
      [
        {
          nome: "ficha-teste.pdf",
          caminho_relativo: pdfRel,
          url: "/api/arquivos/raw?path=recursos/uploads/ficha-teste.pdf",
          mime_type: "application/pdf",
        },
      ],
      ws,
    );
    assert.equal(blockRes.extractedCount, 1);
    assert.match(blockRes.block, /Conteúdo extraído automaticamente do PDF anexado/);
    assert.match(blockRes.block, /Marca Exemplo Oferta Mentoria Premium/);

    // Habilita Pasta Autorizada externa e verifica fs_read em .pdf
    const now = new Date().toISOString();
    rt.db.connection
      .prepare(`UPDATE projecao_agentes SET config_json = ?, atualizado_em = ? WHERE agente_id = ?;`)
      .run(
        JSON.stringify({ allowed_folders: [{ path: extDir, mode: "read", added_at: now }] }),
        now,
        "estrategista",
      );

    const fsOut = (await executeFilesystemTool(
      "fs_read",
      { path: extPdfPath },
      { db: rt.db, agenteId: "estrategista", workspaceRoot: ws },
    )) as { ok: boolean; content: string; totalPages: number };

    assert.equal(fsOut.ok, true);
    assert.equal(fsOut.totalPages, 1);
    assert.match(fsOut.content, /Conteudo Externo Pasta Autorizada/);
  } finally {
    await rt.close().catch(() => {});
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(ws, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
});

test("Fase 60.2: buildClaudeCliArgs preserva --tools '' sem anexos e habilita Read + recursos com anexos", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ph60-claude-"));
  try {
    const govNone = {
      permissionLevel: "workspace" as const,
      allowedFolders: [],
      workspaceRoot: ws,
    };

    const argsSemAnexo = buildClaudeCliArgs({
      targetModel: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govNone,
    });
    assert.equal(argsSemAnexo[argsSemAnexo.indexOf("--tools") + 1], "");
    assert.equal(argsSemAnexo.includes("--add-dir"), false);

    const argsComAnexo = buildClaudeCliArgs({
      targetModel: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govNone,
      allowWorkspaceReadForAttachments: true,
    });
    assert.equal(argsComAnexo[argsComAnexo.indexOf("--tools") + 1], "Read");
    assert.equal(argsComAnexo.includes("--add-dir"), true);
    assert.equal(argsComAnexo.includes(resolve(ws, "recursos")), true);

    const fpSem = computeClaudeFingerprint({
      modelId: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govNone,
    });
    const fpCom = computeClaudeFingerprint({
      modelId: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govNone,
      allowWorkspaceReadForAttachments: true,
    });
    assert.notEqual(fpSem, fpCom);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("Fase 60.3: request_folder_access valida segurança, grava Pasta Autorizada e libera fs_list no mesmo turno", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ph60-folder-ws-"));
  const targetDir = mkdtempSync(join(tmpdir(), "crv-ph60-folder-target-"));
  writeFileSync(join(targetDir, "foto-ensaio-01.png"), "fake-png");
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "ph60-3.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    assert.equal(isAgentAuthorizedForStudioTool("fs_list", "assistente_setup", { db: rt.db }), false);

    const mockRegistry = {
      openBlockingBlock: async () => ({ status: "answered" as const, actionId: "confirm" }),
    } as unknown as UiBlockRegistry;

    const toolCtx = {
      agenteId: "assistente_setup",
      canalId: "agente:assistente_setup",
      turnId: "turno-test-1",
      origemTurno: "web" as const,
      isOneToOneUserChat: true,
    };
    const toolServices = {
      db: rt.db,
      wsHub: rt.wsHub,
      uiBlockRegistry: mockRegistry,
      workspaceRoot: ws,
    };

    // Bloqueio obrigatório em diretório crítico de sistema (Windows, Linux ou macOS)
    const forbiddenSystemPath = process.platform === "win32" ? "C:\\Windows" : "/etc";
    await assert.rejects(
      () => executeRequestFolderAccessTool({ path: forbiddenSystemPath, mode: "read" }, toolCtx, toolServices),
      /segurança|críticos|sistema/i,
    );

    // Aprovação de pasta real
    const res = (await executeRequestFolderAccessTool(
      { path: targetDir, mode: "read", reason: "Importar fotos da pasta" },
      toolCtx,
      toolServices,
    )) as { ok: boolean; approved: boolean; path: string };

    assert.equal(res.ok, true);
    assert.equal(res.approved, true);
    assert.equal(res.path, resolve(targetDir));

    // Imediatamente após aprovação, fs_list deve estar autorizado e funcionar no mesmo turno
    assert.equal(isAgentAuthorizedForStudioTool("fs_list", "assistente_setup", { db: rt.db }), true);
    const listed = (await executeFilesystemTool(
      "fs_list",
      { path: targetDir },
      { db: rt.db, agenteId: "assistente_setup", workspaceRoot: ws },
    )) as { ok: boolean; entries: Array<{ name: string }> };

    assert.equal(listed.ok, true);
    assert.equal(listed.entries.some((e) => e.name === "foto-ensaio-01.png"), true);
  } finally {
    await rt.close().catch(() => {});
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(ws, { recursive: true, force: true });
    rmSync(targetDir, { recursive: true, force: true });
  }
});

test("Fase 60.4: selectBalancedVisualAssets ignora PDF e collectContextualPdfAttachments recupera PDF do histórico", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ph60-ctx-ws-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const uploadsDir = join(ws, "recursos", "uploads");
  mkdirSync(uploadsDir, { recursive: true });
  const pdfRel = "recursos/uploads/ganchos-contexto.pdf";
  const pdfAbs = join(ws, pdfRel);
  writeFileSync(pdfAbs, buildMinimalTextPdf("20 Super Ganchos Contexto Persistencia"));

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "ph60-4.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    const pdfAnexo = {
      nome: "ganchos-contexto.pdf",
      caminho_relativo: pdfRel,
      url: `/api/arquivos/raw?path=${encodeURIComponent(pdfRel)}`,
      mime_type: "application/pdf",
    };

    const visualPicked = selectBalancedVisualAssets(rt.db, ws, {
      explicitAttachments: [pdfAnexo],
      usarFotosReais: false,
    });
    assert.equal(visualPicked.length, 0);

    const history = [
      {
        mensagem_id: "msg-prev-user",
        canal_id: "agente:copywriter",
        agente_id: "copywriter",
        autor: "usuario" as const,
        conteudo_markdown: "consegue extrair os ganchos?",
        anexos: [pdfAnexo],
        steps: [],
        lida: true,
        criado_em: new Date().toISOString(),
      },
      {
        mensagem_id: "msg-prev-agent",
        canal_id: "agente:copywriter",
        agente_id: "copywriter",
        autor: "agente" as const,
        conteudo_markdown: "erro anterior",
        anexos: [],
        steps: [],
        lida: true,
        criado_em: new Date().toISOString(),
      },
    ];

    const recovered = collectContextualPdfAttachments([], history);
    assert.equal(recovered.fromHistory, true);
    assert.equal(recovered.pdfs.length, 1);

    const ctxBlock = await buildPdfAttachmentsContextBlock(recovered.pdfs, ws, {
      fromHistory: recovered.fromHistory,
    });
    assert.equal(ctxBlock.extractedCount, 1);
    assert.match(ctxBlock.block, /contexto recente da conversa/);
    assert.match(ctxBlock.block, /20 Super Ganchos Contexto Persistencia/);
  } finally {
    await rt.close().catch(() => {});
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(ws, { recursive: true, force: true });
  }
});

test("Fase 60.5: fs_read lê PDFs grandes (>25 páginas) integralmente e com paginação startPage/endPage + offsetBytes em texto", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-ph60-bigpdf-ws-"));
  const extDir = mkdtempSync(join(tmpdir(), "crv-ph60-bigpdf-ext-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const pages60 = Array.from({ length: 60 }, (_, idx) => {
    const n = idx + 1;
    return `Capitulo ${n}: Conteudo integral da pagina ${n} sobre recursos e processo.`;
  });
  const bigPdfPath = join(extDir, "apostila-60-paginas.pdf");
  writeFileSync(bigPdfPath, buildMultiPageTextPdf(pages60));

  const bigTxtPath = join(extDir, "relatorio-grande.txt");
  const bigTxt = Array.from({ length: 120 }, (_, i) => `BLOCO_${String(i + 1).padStart(3, "0")}_${"x".repeat(40)}`).join("\n");
  writeFileSync(bigTxtPath, bigTxt, "utf8");

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "ph60-5.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    const now = new Date().toISOString();
    rt.db.connection
      .prepare(`UPDATE projecao_agentes SET config_json = ?, atualizado_em = ? WHERE agente_id = ?;`)
      .run(
        JSON.stringify({ allowed_folders: [{ path: extDir, mode: "read", added_at: now }] }),
        now,
        "estrategista",
      );

    // 1. Sem teto artificial de 25 páginas: lê todas as 60 páginas numa chamada quando cabem em maxBytes
    const fullRead = (await executeFilesystemTool(
      "fs_read",
      { path: bigPdfPath },
      { db: rt.db, agenteId: "estrategista", workspaceRoot: ws },
    )) as {
      ok: boolean;
      startPage: number;
      endPage: number;
      totalPages: number;
      hasMorePages: boolean;
      nextStartPage: number | null;
      truncated: boolean;
      content: string;
    };
    assert.equal(fullRead.ok, true);
    assert.equal(fullRead.totalPages, 60);
    assert.equal(fullRead.startPage, 1);
    assert.equal(fullRead.endPage, 60);
    assert.equal(fullRead.hasMorePages, false);
    assert.equal(fullRead.nextStartPage, null);
    assert.equal(fullRead.truncated, false);
    assert.match(fullRead.content, /Capitulo 1:/);
    assert.match(fullRead.content, /Capitulo 60:/);

    // 2. Paginação explícita startPage=26..60
    const secondHalf = (await executeFilesystemTool(
      "fs_read",
      { path: bigPdfPath, startPage: 26, endPage: 60 },
      { db: rt.db, agenteId: "estrategista", workspaceRoot: ws },
    )) as {
      ok: boolean;
      startPage: number;
      endPage: number;
      totalPages: number;
      hasMorePages: boolean;
      content: string;
    };
    assert.equal(secondHalf.ok, true);
    assert.equal(secondHalf.startPage, 26);
    assert.equal(secondHalf.endPage, 60);
    assert.equal(secondHalf.hasMorePages, false);
    assert.equal(secondHalf.content.includes("Capitulo 25:"), false);
    assert.match(secondHalf.content, /Capitulo 26:/);
    assert.match(secondHalf.content, /Capitulo 60:/);

    // 3. Paginação automática por orçamento pequeno (maxBytes=1400) cobrindo de 1 a 60 sem perder páginas
    let cursor: number | null = 1;
    let combined = "";
    let loops = 0;
    while (cursor !== null && loops < 30) {
      loops += 1;
      const chunk = (await executeFilesystemTool(
        "fs_read",
        { path: bigPdfPath, startPage: cursor, maxBytes: 1400 },
        { db: rt.db, agenteId: "estrategista", workspaceRoot: ws },
      )) as {
        ok: boolean;
        startPage: number;
        endPage: number;
        hasMorePages: boolean;
        nextStartPage: number | null;
        content: string;
      };
      assert.equal(chunk.ok, true);
      assert.ok(chunk.endPage >= chunk.startPage);
      combined += "\n" + chunk.content;
      cursor = chunk.nextStartPage;
    }
    assert.equal(cursor, null);
    assert.match(combined, /Capitulo 1:/);
    assert.match(combined, /Capitulo 30:/);
    assert.match(combined, /Capitulo 60:/);

    // 4. Paginação em texto grande via offsetBytes
    let offset: number | null = 0;
    let rebuiltTxt = "";
    let txtLoops = 0;
    while (offset !== null && txtLoops < 20) {
      txtLoops += 1;
      const part = (await executeFilesystemTool(
        "fs_read",
        { path: bigTxtPath, offsetBytes: offset, maxBytes: 1200 },
        { db: rt.db, agenteId: "estrategista", workspaceRoot: ws },
      )) as { ok: boolean; nextOffsetBytes: number | null; content: string };
      assert.equal(part.ok, true);
      rebuiltTxt += part.content;
      offset = part.nextOffsetBytes;
    }
    assert.equal(offset, null);
    assert.equal(rebuiltTxt, bigTxt);
  } finally {
    await rt.close().catch(() => {});
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(ws, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
});
