import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { ToolDefinition } from "@criativo/contracts";
import {
  DEFAULT_CORE_EXPOSED_TOOLS,
  LAZY_META_TOOLS_SCHEMA,
  LazyToolRouter,
} from "../src/engine/tools/lazy-tool-router.ts";
import { getToolGuidanceForNames } from "../src/engine/tools/tool-guidance-registry.ts";
import {
  expandQueryTokensWithSynonyms,
  rankToolsBm25,
} from "../src/engine/tools/tool-search-synonyms.ts";
import { readVideoTool, resolveLocalVideoSource } from "../src/engine/tools/video-reader.ts";
import {
  buildLazyMcpToolCatalog,
  buildMcpToolAnnotations,
} from "../src/mcp/mcp-lazy-catalog.ts";

function createFakeSpawn(
  handler: (cmd: string, args: string[]) => { code: number | null; stdout?: string; stderr?: string; enoent?: boolean; onRun?: () => void }
): typeof import("node:child_process").spawn {
  return ((cmd: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: () => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};

    const res = handler(cmd, args);
    queueMicrotask(() => {
      if (res.enoent) {
        const err = Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" });
        child.emit("error", err);
        return;
      }
      res.onRun?.();
      if (res.stdout) child.stdout.emit("data", Buffer.from(res.stdout, "utf8"));
      if (res.stderr) child.stderr.emit("data", Buffer.from(res.stderr, "utf8"));
      child.emit("close", res.code);
    });
    return child;
  }) as unknown as typeof import("node:child_process").spawn;
}

test("RT50-04: read_video resolve /api/arquivos/raw, loopback /api/arquivos/raw, file:// e caminho local sem yt-dlp e preserva anti-SSRF", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-rt50-video-"));
  try {
    mkdirSync(join(ws, "saidas", "videos"), { recursive: true });
    const mp4Path = join(ws, "saidas", "videos", "clip-demo.mp4");
    writeFileSync(mp4Path, Buffer.from("FAKE_MP4_CONTENT", "utf8"));

    // 1. Resolução segura de /api/arquivos/raw?path= e loopback estrito nessa rota
    const r1 = resolveLocalVideoSource("/api/arquivos/raw?path=saidas%2Fvideos%2Fclip-demo.mp4", {
      workspaceRoot: ws,
    });
    assert.equal(r1.kind, "local");
    assert.ok(r1.filePath.endsWith("clip-demo.mp4"));

    const r2 = resolveLocalVideoSource("http://127.0.0.1:3000/api/arquivos/raw?path=saidas/videos/clip-demo.mp4", {
      workspaceRoot: ws,
    });
    assert.equal(r2.kind, "local");

    const r3 = resolveLocalVideoSource(pathToFileURL(mp4Path).href, { workspaceRoot: ws });
    assert.equal(r3.kind, "local");

    const r4 = resolveLocalVideoSource("saidas/videos/clip-demo.mp4", { workspaceRoot: ws });
    assert.equal(r4.kind, "local");

    // 2. Anti-SSRF e anti-traversal preservados
    assert.throws(() => resolveLocalVideoSource("http://127.0.0.1:3000/api/cofre", { workspaceRoot: ws }));
    assert.throws(() => resolveLocalVideoSource("http://169.254.169.254/latest/meta-data/", { workspaceRoot: ws }));
    assert.throws(() => resolveLocalVideoSource("/api/arquivos/raw?path=../../.env", { workspaceRoot: ws }));
    assert.throws(() => resolveLocalVideoSource("/api/arquivos/raw?path=apps/daemon/dados/criativo.db", { workspaceRoot: ws }));
    assert.throws(() => resolveLocalVideoSource("file:///etc/passwd"));
    assert.throws(() => resolveLocalVideoSource("file:///etc/passwd", { workspaceRoot: ws }));

    // 3. Leitura local pula yt-dlp e extrai duração via fallback `ffmpeg -i` (código 1 + Duration no stderr)
    const calledCmds: string[] = [];
    const spawnImpl = createFakeSpawn((cmd, args) => {
      calledCmds.push(cmd);
      if (cmd === "ffmpeg" && args[0] === "-version") {
        return { code: 0, stdout: "ffmpeg version 7.0" };
      }
      if (cmd === "ffprobe") {
        return { code: null, enoent: true };
      }
      if (cmd === "ffmpeg" && args[0] === "-i") {
        return { code: 1, stderr: "  Duration: 00:00:14.50, start: 0.000000, bitrate: 1200 kb/s\nAt least one output file must be specified" };
      }
      if (cmd === "ffmpeg" && args.includes("-frames:v")) {
        const outPath = args[args.length - 1]!;
        return {
          code: 0,
          onRun: () => writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
        };
      }
      return { code: 1, stderr: "unexpected" };
    });

    const result = await readVideoTool(
      { url: "/api/arquivos/raw?path=saidas%2Fvideos%2Fclip-demo.mp4", frames: 2 },
      { workspaceRoot: ws, spawnImpl },
    );

    assert.equal(calledCmds.includes("yt-dlp"), false, "Fonte local nunca deve chamar yt-dlp");
    assert.equal(result.durationSeconds, 14.5);
    assert.equal(result.frames.length, 2);
    assert.equal(result.url, "/api/arquivos/raw?path=saidas%2Fvideos%2Fclip-demo.mp4");
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("RT50-05: LazyToolRouter + BM25/sinonimos PT-BR/EN + Catalogo completo no MCP sem truncar tool_search", async () => {
  // 1. Nomes mortos removidos do core
  assert.equal(DEFAULT_CORE_EXPOSED_TOOLS.has("ler_arquivo"), false);
  assert.equal(DEFAULT_CORE_EXPOSED_TOOLS.has("listar_arquivos"), false);

  // 2. Expansão de sinônimos PT-BR <-> EN
  const expanded = expandQueryTokensWithSynonyms(["listar", "pastas"]);
  assert.ok(expanded.some((e) => e.token === "list" && e.weight === 0.7));
  assert.ok(expanded.some((e) => e.token === "fs" && e.weight === 0.7));

  const tools: ToolDefinition[] = [
    { name: "load_skill", description: "Carrega skill", parameters: { type: "object", properties: {} } },
    {
      name: "fs_list",
      description: "Lista arquivos e pastas dentro de uma Pasta Autorizada.",
      parameters: { type: "object", properties: { path: { type: "string" } } },
    },
    {
      name: "fs_read",
      description: "Lê arquivo de texto em uma Pasta Autorizada.",
      parameters: { type: "object", properties: { path: { type: "string" } } },
    },
    {
      name: "fs_delete",
      description: "Apaga arquivo ou pasta com confirmação humana.",
      parameters: { type: "object", properties: { path: { type: "string" }, confirmed_by_human: { type: "boolean" } } },
    },
    {
      name: "read_video",
      description: "Lê vídeo público ou local autorizado.",
      parameters: { type: "object", properties: { url: { type: "string" }, frames: { type: "number" } } },
    },
    {
      name: "criativo_browser",
      description: "A".repeat(120),
      parameters: {
        type: "object",
        properties: Object.fromEntries(
          Array.from({ length: 40 }, (_, i) => [
            `campo_${i}`,
            { type: "string", description: `Descrição longa do campo ${i} para testar compactação de mega-ferramenta` },
          ])
        ),
      },
    },
  ];
  for (let i = 1; i <= 10; i += 1) {
    tools.push({
      name: `workflow_step_${i}`,
      description: `Passo ${i} de automação de fluxo`,
      parameters: { type: "object", properties: { id: { type: "string" } } },
    });
  }

  const router = new LazyToolRouter(tools, { threshold: 10 });
  assert.equal(router.isLazyActive(), true);

  // formatCatalogIndex inclui categoria `arquivos` e respeita maxChars
  const fullIdx = router.formatCatalogIndex(2400);
  assert.ok(fullIdx.includes("arquivos{fs_list,fs_read,fs_delete}"), `Esperado arquivos{...}, veio: ${fullIdx}`);
  const shortIdx = router.formatCatalogIndex(60);
  assert.ok(shortIdx.length <= 65 && shortIdx.includes("...(+"), `Esperado resumo compacto, veio: ${shortIdx}`);

  // selectExposedTools injeta Catalogo: por padrão sem mutar LAZY_META_TOOLS_SCHEMA
  const exposedDefault = router.selectExposedTools();
  const searchToolDefault = exposedDefault.find((t) => t.name === "tool_search");
  assert.ok(searchToolDefault?.description.includes("Catalogo: "));
  assert.equal(
    LAZY_META_TOOLS_SCHEMA.find((t) => t.name === "tool_search")?.description.includes("Catalogo:"),
    false,
    "LAZY_META_TOOLS_SCHEMA global não pode ser mutado"
  );

  // Busca BM25 + sinônimos PT/EN
  const resArquivos = router.search({ query: "listar arquivos downloads" });
  assert.equal(resArquivos[0]?.name, "fs_list");

  const resApagar = router.search({ query: "apagar diretorio" });
  assert.equal(resApagar[0]?.name, "fs_delete");

  const bm25Direct = rankToolsBm25(
    [
      { name: "fs_list", category: "arquivos", summary: "Lista arquivos", paramKeys: ["path"] },
      { name: "read_video", category: "midia", summary: "Lê vídeo", paramKeys: ["url"] },
    ],
    ["clipe reel"]
  );
  assert.equal(bm25Direct[0]?.doc.name, "read_video");

  // Busca sem resultados sugere categorias
  const emptyRes = (await router.executeMetaTool(
    "tool_search",
    { query: "xyz_inexistente_999" },
    async () => ({})
  )) as { resultados: unknown[]; sugestao_categorias?: Record<string, number> };
  assert.equal(emptyRes.resultados.length, 0);
  assert.ok((emptyRes.sugestao_categorias?.arquivos ?? 0) === 3);

  // Guidance filesystem + media_video
  const fsGuide = getToolGuidanceForNames(["fs_delete"]);
  assert.ok(fsGuide.some((g) => g.includes("[Guia Sistema de Arquivos]")));
  const vidGuide = getToolGuidanceForNames(["read_video"]);
  assert.ok(vidGuide.some((g) => g.includes("/api/arquivos/raw?path=")));

  // buildLazyMcpToolCatalog compacta mega-ferramenta (>2500B) e mantém Catalogo: em tool_search
  const mcpDefault = buildLazyMcpToolCatalog(tools, { threshold: 10 });
  const mcpSearch = mcpDefault.exposedTools.find((t) => t.name === "tool_search");
  assert.ok(mcpSearch && mcpSearch.description.length > 75 && mcpSearch.description.includes("Catalogo: "));
  const mcpBrowser = mcpDefault.exposedTools.find((t) => t.name === "criativo_browser");
  const rawBrowserSize = Buffer.byteLength(JSON.stringify(tools.find((t) => t.name === "criativo_browser")), "utf8");
  const compactBrowserSize = Buffer.byteLength(JSON.stringify(mcpBrowser), "utf8");
  assert.ok(compactBrowserSize < rawBrowserSize - 1000, "Mega-ferramenta >2500B deve ser compactada");

  // Annotations fs_*
  assert.equal(buildMcpToolAnnotations("fs_list").readOnlyHint, true);
  assert.equal(buildMcpToolAnnotations("fs_read").readOnlyHint, true);
  assert.equal(buildMcpToolAnnotations("fs_delete").destructiveHint, true);
});
