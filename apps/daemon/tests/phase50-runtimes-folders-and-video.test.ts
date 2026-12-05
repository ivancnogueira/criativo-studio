import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { ToolDefinition } from "@criativo/contracts";
import {
  DEFAULT_CORE_EXPOSED_TOOLS,
  LAZY_META_TOOLS_SCHEMA,
  LazyToolRouter,
} from "../src/engine/tools/lazy-tool-router.ts";
import {
  expandQueryTokensWithSynonyms,
  rankToolsBm25,
} from "../src/engine/tools/tool-search-synonyms.ts";
import { readVideoTool } from "../src/engine/tools/video-reader.ts";
import { buildLazyMcpToolCatalog } from "../src/mcp/mcp-lazy-catalog.ts";
import {
  decodeNpmIntegrityToHex,
  installClaudeStandaloneBinary,
  resolveClaudeNpmPlatformPackage,
} from "../src/providers/claude-standalone-installer.ts";
import {
  findManagedRuntimeExecutable,
  resolveManagedRuntimeArchFolder,
} from "../src/providers/provider-local-detection.ts";
import {
  buildCodexConfigOverrideArgs,
  buildCodexThreadStartParams,
} from "../src/providers/cli-oauth/codex-prompt-settings.ts";
import {
  installCodexStandaloneBinary,
  selectCodexCodeModeHostAsset,
  selectCodexReleaseAsset,
} from "../src/providers/codex-standalone-installer.ts";
import { runSequentialRuntimeBootPreinstall } from "../src/providers/provider-boot-preinstaller.ts";
import type { ProviderConnectionService } from "../src/providers/provider-connection-service.ts";
import {
  isCodexStandaloneRuntimeComplete,
  scanProviderRuntimesBase,
} from "../src/providers/provider-runtime-locate.ts";
import { checkAndUpdateManagedRuntimes } from "../src/providers/provider-runtime-updater.ts";
import { createDaemonServer } from "../src/server/daemon-server.ts";

function createFakeSpawn(
  handler: (cmd: string, args: string[]) => { code: number | null; stdout?: string; stderr?: string; enoent?: boolean; onRun?: () => void }
): typeof import("node:child_process").spawn {
  return ((cmd: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: () => void };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    const res = handler(cmd, args);
    queueMicrotask(() => {
      if (res.enoent) {
        child.emit("error", Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" }));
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

async function callMcpHttp(
  bridge: {
    handleHttpRequest: (req: IncomingMessage, res: ServerResponse, path: string, method: string, url: URL, readJsonBody: (r: IncomingMessage) => Promise<Record<string, unknown>>) => Promise<boolean>;
    getAuthToken: () => string;
  },
  body: Record<string, unknown>,
  query = ""
): Promise<Record<string, unknown>> {
  const req = Readable.from([Buffer.from(JSON.stringify(body), "utf8")]) as unknown as IncomingMessage;
  req.headers = { "x-criativo-mcp-token": bridge.getAuthToken() };
  req.method = "POST";
  req.url = `/api/internal/mcp${query}`;
  let statusCode = 0;
  let rawBody = "";
  const res = {
    writeHead(code: number) { statusCode = code; return this; },
    end(chunk?: string | Buffer) { rawBody += chunk ? chunk.toString() : ""; return this; },
  } as unknown as ServerResponse;
  await bridge.handleHttpRequest(req, res, "/api/internal/mcp", "POST", new URL(`http://127.0.0.1/api/internal/mcp${query}`), async () => body);
  assert.equal(statusCode, 200);
  return JSON.parse(rawBody) as Record<string, unknown>;
}

test("RT50-01: Codex package preserva arvore completa, auto-repara incompleto e mantem code_mode em action (desligado em light)", async () => {
  const tmpAppData = mkdtempSync(join(tmpdir(), "crv-rt50-01-"));
  try {
    const winAssets = [
      {
        name: "codex-x86_64-pc-windows-msvc.exe.zip",
        browser_download_url: "https://example.invalid/codex.exe.zip",
      },
      {
        name: "codex-package-x86_64-pc-windows-msvc.tar.gz",
        browser_download_url: "https://example.invalid/codex-package.tar.gz",
      },
      {
        name: "codex-code-mode-host-x86_64-pc-windows-msvc.exe.zip",
        browser_download_url: "https://example.invalid/host.exe.zip",
      },
    ];
    const pickedPkg = selectCodexReleaseAsset(winAssets, "win32", "x64");
    assert.equal(pickedPkg?.asset.name, "codex-package-x86_64-pc-windows-msvc.tar.gz");
    assert.equal(pickedPkg?.preservePackageTree, true);
    assert.equal(pickedPkg?.archiveKind, "tar.gz");

    const fallbackOnlyZip = selectCodexReleaseAsset([winAssets[0]!], "win32", "x64");
    assert.equal(fallbackOnlyZip?.asset.name, "codex-x86_64-pc-windows-msvc.exe.zip");
    assert.equal(fallbackOnlyZip?.preservePackageTree, false);

    const pickedHost = selectCodexCodeModeHostAsset(winAssets, "win32", "x64");
    assert.equal(pickedHost?.name, "codex-code-mode-host-x86_64-pc-windows-msvc.exe.zip");

    // Extração em árvore via installCodexStandaloneBinary com fetchImpl + extractImpl mockados
    const fakeTar = Buffer.from("FAKE_CODEX_PACKAGE_TAR_GZ", "utf8");
    const fakeSha256 = createHash("sha256").update(fakeTar).digest("hex");
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "rust-v0.120.0",
            assets: [
              {
                name: "codex-package-x86_64-pc-windows-msvc.tar.gz",
                browser_download_url: "https://example.invalid/codex-package-x86_64-pc-windows-msvc.tar.gz",
                digest: `sha256:${fakeSha256}`,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(fakeTar, { status: 200 });
    };

    const installed = await installCodexStandaloneBinary({
      appDataDir: tmpAppData,
      platform: "win32",
      arch: "x64",
      forceInstall: true,
      fetchImpl: fetchMock,
      extractImpl: async (_archivePath, destDir) => {
        mkdirSync(join(destDir, "bin"), { recursive: true });
        mkdirSync(join(destDir, "codex-path"), { recursive: true });
        mkdirSync(join(destDir, "codex-resources"), { recursive: true });
        writeFileSync(join(destDir, "bin", "codex.exe"), "BIN_CODEX");
        writeFileSync(join(destDir, "bin", "codex-code-mode-host.exe"), "BIN_HOST");
        writeFileSync(join(destDir, "codex-path", "rg.exe"), "BIN_RG");
        writeFileSync(join(destDir, "codex-resources", "notice.txt"), "NOTICE");
        writeFileSync(join(destDir, "codex-package.json"), JSON.stringify({ version: "0.120.0" }));
      },
    });

    assert.equal(installed.installedNow, true);
    assert.ok(installed.executable);
    const pkgRoot = dirname(dirname(installed.executable));
    assert.equal(existsSync(join(pkgRoot, "bin", "codex.exe")), true);
    assert.equal(existsSync(join(pkgRoot, "bin", "codex-code-mode-host.exe")), true);
    assert.equal(existsSync(join(pkgRoot, "codex-path", "rg.exe")), true);
    assert.equal(existsSync(join(pkgRoot, "codex-resources", "notice.txt")), true);
    assert.equal(existsSync(join(pkgRoot, "codex-package.json")), true);
    assert.equal(isCodexStandaloneRuntimeComplete(installed.executable, "win32"), true);

    // Remove o host para simular instalação parcial e validar isCodexStandaloneRuntimeComplete + auto-reparo dentro de 24h
    rmSync(join(pkgRoot, "bin", "codex-code-mode-host.exe"), { force: true });
    assert.equal(isCodexStandaloneRuntimeComplete(installed.executable, "win32"), false);
    assert.equal(
      isCodexStandaloneRuntimeComplete(join(tmpAppData, "CriativoStudio", "provider-runtimes", "codex", "npm", "node_modules", ".bin", "codex.cmd"), "win32"),
      true,
      "Stub legado npm/ deve continuar considerado completo"
    );

    // Grava timestamp recente (< 24h) para garantir que o auto-reparo fura o TTL de 24h
    const stateFile = join(tmpAppData, "CriativoStudio", "provider-runtimes", ".runtime-updates.json");
    writeFileSync(stateFile, JSON.stringify({ lastCheckByFolder: { codex: Date.now() } }), "utf8");

    const upgradedFolders: string[] = [];
    const updRes = await checkAndUpdateManagedRuntimes({
      appDataDir: tmpAppData,
      folders: ["codex"],
      fetchImpl: async () => new Response(JSON.stringify({ tag_name: "rust-v0.120.0" }), { status: 200 }),
      upgradeImpl: async (folder) => {
        upgradedFolders.push(folder);
        return { executable: installed.executable, version: "0.120.0", installedNow: true };
      },
    });
    assert.deepEqual(upgradedFolders, ["codex"]);
    assert.deepEqual(updRes.updated, ["codex"]);

    // Em action, code_mode e code_mode_host ficam liberados para MCP (desligados apenas em light)
    const threadParams = buildCodexThreadStartParams({ modelId: "gpt-5.4", cwd: tmpAppData, turnMode: "action" });
    const cfg = threadParams.config as Record<string, unknown>;
    assert.equal(cfg["features.code_mode"], undefined);
    assert.equal(cfg["features.code_mode_host"], undefined);
    const cliArgs = buildCodexConfigOverrideArgs({ turnMode: "action" });
    assert.equal(cliArgs.includes("features.code_mode=false"), false);
    assert.equal(cliArgs.includes("features.code_mode_host=false"), false);

    const lightParams = buildCodexThreadStartParams({ modelId: "gpt-5.4", cwd: tmpAppData, turnMode: "light" });
    const lightFeatures = ((lightParams.config as Record<string, unknown>).features ?? {}) as Record<string, unknown>;
    assert.equal(lightFeatures.code_mode, false);
    assert.equal(lightFeatures.code_mode_host, false);
    const lightArgs = buildCodexConfigOverrideArgs({ turnMode: "light" });
    assert.ok(lightArgs.includes("features.code_mode=false"));
    assert.ok(lightArgs.includes("features.code_mode_host=false"));
  } finally {
    rmSync(tmpAppData, { recursive: true, force: true });
  }
});

test("RT50-02: Claude standalone sem npm, integridade SHA-512, fallback node_modules e boot preinstaller", async () => {
  const tmpAppData = mkdtempSync(join(tmpdir(), "crv-rt50-02-"));
  const prevDisable = process.env.CRIATIVO_DISABLE_AUTO_INSTALL;
  try {
    assert.equal(resolveManagedRuntimeArchFolder("darwin", "x64"), "darwin-x64");
    assert.equal(resolveManagedRuntimeArchFolder("darwin", "arm64"), "darwin-arm64");
    assert.equal(resolveManagedRuntimeArchFolder("win32", "x64"), "win32-x64");

    const intelMacBin = join(tmpAppData, "CriativoStudio", "provider-runtimes", "claude", "darwin-x64", "2.1.10", "bin", "claude");
    mkdirSync(dirname(intelMacBin), { recursive: true });
    writeFileSync(intelMacBin, "#!/bin/sh\necho 2.1.10\n", "utf8");
    const foundIntel = findManagedRuntimeExecutable(tmpAppData, "claude", "claude", "darwin", "x64");
    assert.equal(foundIntel?.executable, intelMacBin);
    assert.equal(foundIntel?.version, "2.1.10");

    // Cobertura das plataformas suportadas (win32/darwin/linux x64/arm64 + musl)
    assert.equal(resolveClaudeNpmPlatformPackage("win32", "x64")?.packageName, "@anthropic-ai/claude-code-win32-x64");
    assert.equal(resolveClaudeNpmPlatformPackage("win32", "arm64")?.packageName, "@anthropic-ai/claude-code-win32-arm64");
    assert.equal(resolveClaudeNpmPlatformPackage("darwin", "x64")?.packageName, "@anthropic-ai/claude-code-darwin-x64");
    assert.equal(resolveClaudeNpmPlatformPackage("darwin", "arm64")?.packageName, "@anthropic-ai/claude-code-darwin-arm64");
    assert.ok(resolveClaudeNpmPlatformPackage("linux", "x64")?.packageName.startsWith("@anthropic-ai/claude-code-linux-x64"));
    assert.ok(resolveClaudeNpmPlatformPackage("linux", "arm64")?.packageName.startsWith("@anthropic-ai/claude-code-linux-arm64"));

    const fakeTgz = Buffer.from("FAKE_CLAUDE_STANDALONE_TGZ", "utf8");
    const sha512B64 = createHash("sha512").update(fakeTgz).digest("base64");
    const decoded = decodeNpmIntegrityToHex(`sha512-${sha512B64}`);
    assert.equal(decoded.sha512, createHash("sha512").update(fakeTgz).digest("hex"));

    const makeClaudeFetch = (integrityHeader: string): typeof fetch => async (input) => {
      const url = String(input);
      if (url.endsWith("/latest")) {
        return new Response(
          JSON.stringify({
            version: "2.1.10",
            dist: {
              tarball: "https://registry.npmjs.org/@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.10.tgz",
              integrity: integrityHeader,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(fakeTgz, { status: 200 });
    };

    // 1. Falha quando SHA-512 divergir
    const badIntegrity = `sha512-${Buffer.alloc(64, 0xaa).toString("base64")}`;
    const badRes = await installClaudeStandaloneBinary({
      appDataDir: tmpAppData,
      platform: "win32",
      arch: "x64",
      forceInstall: true,
      fetchImpl: makeClaudeFetch(badIntegrity),
      extractImpl: async (_archive, destDir) => {
        mkdirSync(join(destDir, "package"), { recursive: true });
        writeFileSync(join(destDir, "package", "claude.exe"), "BIN_CLAUDE");
      },
    });
    assert.equal(badRes.executable, null);
    assert.ok(badRes.error && /sha-?512|integridade|hash/i.test(badRes.error));

    // 2. Sucesso com SHA-512 válido sem depender de npm no PATH
    const okRes = await installClaudeStandaloneBinary({
      appDataDir: tmpAppData,
      platform: "win32",
      arch: "x64",
      forceInstall: true,
      fetchImpl: makeClaudeFetch(`sha512-${sha512B64}`),
      extractImpl: async (_archive, destDir) => {
        mkdirSync(join(destDir, "package"), { recursive: true });
        writeFileSync(join(destDir, "package", "claude.exe"), "BIN_CLAUDE");
      },
    });
    assert.equal(okRes.installedNow, true);
    assert.ok(okRes.executable && existsSync(okRes.executable));
    assert.equal(okRes.version, "2.1.10");

    // 3. Fallback scanProviderRuntimesBase para npm/node_modules/@anthropic-ai/claude-code-<plat>/claude(.exe)
    const legacyBase = join(tmpAppData, "legacy-claude-base");
    const isWin = process.platform === "win32";
    const claudeBinName = isWin ? "claude.exe" : "claude";
    const platDir = join(legacyBase, "npm", "node_modules", "@anthropic-ai", isWin ? "claude-code-win32-x64" : "claude-code-linux-x64");
    mkdirSync(platDir, { recursive: true });
    writeFileSync(join(platDir, claudeBinName), "BIN_CLAUDE_LEGACY");
    writeFileSync(join(platDir, "package.json"), JSON.stringify({ version: "2.0.55" }));
    const scanned = scanProviderRuntimesBase(legacyBase, [claudeBinName]);
    assert.ok(scanned?.executable.endsWith(claudeBinName));
    assert.equal(scanned?.version, "2.0.55");

    // 4. Boot preinstaller respeita CRIATIVO_DISABLE_AUTO_INSTALL=1
    process.env.CRIATIVO_DISABLE_AUTO_INSTALL = "1";
    let called = false;
    const fakeConn = {
      ensureOpenCodeRuntimeInBackground: async () => {
        called = true;
        return { installed: true, connected: true };
      },
      ensureAntigravityRuntimeInBackground: async () => {
        called = true;
        return { installed: true, available: true };
      },
      checkAndUpdateManagedRuntimesInBackground: async () => ({ updated: [], checked: [] }),
      invalidateCliProbeCache: () => {},
      getProvidersStatus: async () => [],
    } as unknown as ProviderConnectionService;
    const bootRes = await runSequentialRuntimeBootPreinstall({
      providerConnection: fakeConn,
      appDataDir: tmpAppData,
    });
    assert.equal(called, false);
    assert.deepEqual(bootRes, { prepared: [], repaired: [] });
  } finally {
    if (prevDisable === undefined) delete process.env.CRIATIVO_DISABLE_AUTO_INSTALL;
    else process.env.CRIATIVO_DISABLE_AUTO_INSTALL = prevDisable;
    rmSync(tmpAppData, { recursive: true, force: true });
  }
});

test("RT50-04: read_video suporta /api/arquivos/raw, loopback 3117, file:// e relativo local com trava anti-SSRF", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-rt50-04-"));
  try {
    mkdirSync(join(ws, "saidas", "videos"), { recursive: true });
    const mp4Path = join(ws, "saidas", "videos", "demo.mp4");
    writeFileSync(mp4Path, Buffer.from("FAKE_MP4_STREAM", "utf8"));

    const invoked: string[] = [];
    const spawnImpl = createFakeSpawn((cmd, args) => {
      invoked.push(cmd);
      if (cmd === "ffmpeg" && args[0] === "-version") return { code: 0, stdout: "ffmpeg 7.1" };
      if (cmd === "ffprobe") return { code: 0, stdout: "12.0\n" };
      if (cmd === "ffmpeg" && args.includes("-frames:v")) {
        const out = args[args.length - 1]!;
        return { code: 0, onRun: () => writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, 0xd9])) };
      }
      return { code: 1, stderr: "unexpected" };
    });

    const urls = [
      "/api/arquivos/raw?path=saidas%2Fvideos%2Fdemo.mp4",
      "http://127.0.0.1:3117/api/arquivos/raw?path=saidas/videos/demo.mp4",
      pathToFileURL(mp4Path).href,
      "saidas/videos/demo.mp4",
    ];
    for (const url of urls) {
      const res = await readVideoTool({ url, frames: 2 }, { workspaceRoot: ws, spawnImpl });
      assert.equal(res.frames.length, 2);
      assert.ok(res.frames[0]?.startsWith("data:image/jpeg;base64,"));
      assert.equal(res.durationSeconds, 12);
    }
    assert.equal(invoked.includes("yt-dlp"), false);

    // Travas anti-traversal, anti-SSRF e fora de pasta autorizada
    await assert.rejects(() =>
      readVideoTool({ url: "/api/arquivos/raw?path=../../.env" }, { workspaceRoot: ws, spawnImpl })
    );
    await assert.rejects(() =>
      readVideoTool({ url: "http://127.0.0.1:3117/api/cofre" }, { workspaceRoot: ws, spawnImpl })
    );
    await assert.rejects(() =>
      readVideoTool({ url: "http://169.254.169.254/latest" }, { workspaceRoot: ws, spawnImpl })
    );
    const outsideDir = mkdtempSync(join(tmpdir(), "crv-rt50-04-out-"));
    try {
      const outsideMp4 = join(outsideDir, "privado.mp4");
      writeFileSync(outsideMp4, "OUTSIDE");
      await assert.rejects(() =>
        readVideoTool(
          { url: outsideMp4 },
          {
            workspaceRoot: ws,
            spawnImpl,
            assertLocalPathAllowed: () => {
              throw new Error("Acesso bloqueado fora das pastas autorizadas");
            },
          }
        )
      );
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("RT50-05: LazyToolRouter BM25/sinonimos, Catalogo unico no MCP e orcamento para estrategista", async () => {
  assert.equal(DEFAULT_CORE_EXPOSED_TOOLS.has("ler_arquivo"), false);
  assert.equal(DEFAULT_CORE_EXPOSED_TOOLS.has("listar_arquivos"), false);

  const syntheticTools: ToolDefinition[] = [
    { name: "load_skill", description: "Carrega skill", parameters: { type: "object", properties: {} } },
    { name: "fs_list", description: "Lista arquivos e pastas", parameters: { type: "object", properties: { path: { type: "string" } } } },
    { name: "fs_move", description: "Move e organiza arquivos em pastas", parameters: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } } } },
    { name: "fs_delete", description: "Apaga arquivo com confirmacao", parameters: { type: "object", properties: { path: { type: "string" } } } },
    { name: "read_video", description: "Le video local ou URL", parameters: { type: "object", properties: { url: { type: "string" } } } },
    { name: "list_workflows", description: "Lista fluxos e automacoes", parameters: { type: "object", properties: {} } },
    { name: "execute_data", description: "Executa consultas de dados e tabelas", parameters: { type: "object", properties: { sql: { type: "string" } } } },
  ];
  for (let i = 1; i <= 8; i += 1) {
    syntheticTools.push({
      name: `extra_tool_${i}`,
      description: `Ferramenta auxiliar ${i}`,
      parameters: { type: "object", properties: {} },
    });
  }

  const router = new LazyToolRouter(syntheticTools, { threshold: 10 });
  const exposedDefault = router.selectExposedTools();
  const searchDefault = exposedDefault.find((t) => t.name === "tool_search");
  assert.ok(searchDefault?.description.includes("Catalogo: "));
  assert.equal(
    LAZY_META_TOOLS_SCHEMA.find((t) => t.name === "tool_search")?.description.includes("Catalogo:"),
    false
  );

  const exposedWithoutCatalog = router.selectExposedTools({ includeCatalogInSearch: false });
  assert.equal(
    exposedWithoutCatalog.find((t) => t.name === "tool_search")?.description.includes("Catalogo:"),
    false
  );

  // buildLazyMcpToolCatalog injeta Catalogo: uma única vez (sem duplicação)
  const mcpCatalog = buildLazyMcpToolCatalog(syntheticTools, { threshold: 10 });
  const mcpSearchDesc = mcpCatalog.exposedTools.find((t) => t.name === "tool_search")?.description ?? "";
  assert.equal(mcpSearchDesc.split("Catalogo: ").length - 1, 1);

  // Buscas BM25 + sinônimos PT/EN
  assert.equal(router.search({ query: "listar arquivos" })[0]?.name, "fs_list");
  assert.equal(router.search({ query: "list_files" })[0]?.name, "fs_list");
  assert.ok(router.search({ query: "organize folder" }).some((r) => r.name === "fs_move" || r.name === "fs_list"));
  assert.equal(router.search({ query: "apagar arquivo" })[0]?.name, "fs_delete");
  assert.equal(router.search({ query: "ler video clipe" })[0]?.name, "read_video");
  assert.equal(router.search({ query: "listar fluxos automacao" })[0]?.name, "list_workflows");
  assert.equal(router.search({ query: "consultar dados tabela" })[0]?.name, "execute_data");
  assert.ok(expandQueryTokensWithSynonyms(["apagar"]).some((t) => t.token === "delete"));
  assert.equal(
    rankToolsBm25(
      [{ name: "fs_move", category: "arquivos", summary: "Move arquivo", paramKeys: ["from", "to"] }],
      ["organizar"]
    )[0]?.doc.name,
    "fs_move"
  );

  // Validação real no MCP Bridge para `estrategista` (orçamentos default e Antigravity)
  const tmpDir = mkdtempSync(join(tmpdir(), "crv-rt50-05-mcp-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  const rt = await createDaemonServer({
    workspaceRoot: tmpDir,
    dbPath: join(tmpDir, "rt50-05.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });
  try {
    const defResp = (await callMcpHttp(
      rt.studioMcpBridge,
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      "?agentId=estrategista"
    )) as { result: { tools: Array<{ name: string; description: string }> } };
    const defBytes = Buffer.byteLength(JSON.stringify(defResp.result.tools), "utf8");
    const defSearch = defResp.result.tools.find((t) => t.name === "tool_search");
    assert.ok(defSearch && defSearch.description.length > 75);
    assert.equal(defSearch.description.split("Catalogo: ").length - 1, 1);
    assert.ok(defResp.result.tools.length <= 15, `Esperado <= 15 tools, veio ${defResp.result.tools.length}`);
    assert.ok(defBytes <= 16_000, `Payload MCP default excedeu 16000B: ${defBytes}`);

    const agResp = (await callMcpHttp(
      rt.studioMcpBridge,
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      "?agentId=estrategista&provider=antigravity"
    )) as { result: { tools: Array<{ name: string; description: string }> } };
    const agBytes = Buffer.byteLength(JSON.stringify(agResp.result.tools), "utf8");
    const agSearch = agResp.result.tools.find((t) => t.name === "tool_search");
    assert.ok(agSearch && agSearch.description.includes("Catalogo: "));
    assert.equal(agSearch.description.split("Catalogo: ").length - 1, 1);
    assert.ok(agBytes <= 12_000, `Payload MCP Antigravity excedeu 12000B: ${agBytes}`);
  } finally {
    await rt.close();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
