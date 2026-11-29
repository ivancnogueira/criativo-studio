import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import {
  FILESYSTEM_TOOL_NAMES,
  executeFilesystemTool,
} from "../src/engine/tools/filesystem-tools.ts";
import {
  buildAcpAdditionalDirectories,
  evaluateAcpPermissionRequest,
} from "../src/providers/acp-folder-governance.ts";
import { computeAcpConfigFingerprint } from "../src/providers/acp-session-cache.ts";
import {
  buildClaudeCliArgs,
  computeClaudeFingerprint,
} from "../src/providers/cli-oauth/claude-session-settings.ts";
import {
  buildCodexThreadStartParams,
  computeCodexSessionFingerprint,
  resolveCodexServerApprovalResponse,
} from "../src/providers/cli-oauth/codex-prompt-settings.ts";
import { createDaemonServer } from "../src/server/daemon-server.ts";
import {
  type FolderGovernanceContext,
  isProtectedGovernanceRoot,
  resolveRealContainedPath,
} from "../src/server/tools/phase15-governance.ts";
import { buildStudioLiveContext } from "../src/server/tools/studio-context-builder.ts";
import { isAgentAuthorizedForStudioTool } from "../src/server/tools/studio-tool-auth.ts";

async function callMcpHttp(
  bridge: {
    handleHttpRequest: (
      req: IncomingMessage,
      res: ServerResponse,
      path: string,
      method: string,
      url: URL,
      readJsonBody: (r: IncomingMessage) => Promise<Record<string, unknown>>
    ) => Promise<boolean>;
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
    writeHead(code: number) {
      statusCode = code;
      return this;
    },
    end(chunk?: string | Buffer) {
      rawBody += chunk ? chunk.toString() : "";
      return this;
    },
  } as unknown as ServerResponse;

  await bridge.handleHttpRequest(
    req,
    res,
    "/api/internal/mcp",
    "POST",
    new URL(`http://127.0.0.1/api/internal/mcp${query}`),
    async () => body
  );
  assert.equal(statusCode, 200);
  return JSON.parse(rawBody) as Record<string, unknown>;
}

test("RT50-03: isolamento zero-budget, 5 primitivas fs_*, anti-symlink, confirmed_by_human e prompt de pastas", async () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-rt50-03-ws-"));
  const rwDir = mkdtempSync(join(tmpdir(), "crv-rt50-03-rw-"));
  const roDir = mkdtempSync(join(tmpdir(), "crv-rt50-03-ro-"));
  const extDir = mkdtempSync(join(tmpdir(), "crv-rt50-03-ext-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";

  const rt = await createDaemonServer({
    workspaceRoot: ws,
    dbPath: join(ws, "rt50-03.sqlite"),
    port: 0,
    bypassLicense: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });

  try {
    // 1. Agente padrão (`estrategista`, workspace, allowed_folders: []) recebe 0 bytes de fs_*
    const defaultTools = rt.studioMcpBridge.listToolsForAgent("estrategista");
    for (const fsName of FILESYSTEM_TOOL_NAMES) {
      assert.equal(
        defaultTools.some((t) => t.name === fsName),
        false,
        `Agente padrão não deve expor ${fsName}`
      );
      assert.equal(isAgentAuthorizedForStudioTool(fsName, "estrategista", { db: rt.db }), false);
    }
    const mcpDefault = (await callMcpHttp(
      rt.studioMcpBridge,
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      "?agentId=estrategista"
    )) as { result: { tools: Array<{ name: string; description: string }> } };
    const defaultSearchDesc = mcpDefault.result.tools.find((t) => t.name === "tool_search")?.description ?? "";
    assert.equal(defaultSearchDesc.includes("fs_list"), false);
    assert.equal(defaultSearchDesc.includes("fs_delete"), false);

    // Chamada direta a fs_list bloqueada para agente sem pasta autorizada
    await assert.rejects(
      () => executeFilesystemTool("fs_list", { path: rwDir }, { db: rt.db, agenteId: "estrategista", workspaceRoot: ws }),
      /Pasta Autorizada/i
    );

    // 2. Agente `[NOME_DO_USUARIO]` (`organizador_teste`) com pastas rwDir e roDir
    const now = new Date().toISOString();
    rt.db.connection
      .prepare(
        `INSERT INTO projecao_agentes (
          agente_id, nome, papel, modelo_padrao, permission_level, config_json, atualizado_em
        ) VALUES (?, ?, ?, ?, 'workspace', ?, ?);`
      )
      .run(
        "organizador_teste",
        "[NOME_DO_USUARIO]",
        "Organizador de arquivos em Pastas Autorizadas",
        "opencode/gpt-5-nano",
        JSON.stringify({
          allowed_folders: [
            { path: rwDir, mode: "read_write", added_at: now },
            { path: roDir, mode: "read", added_at: now },
          ],
        }),
        now
      );

    const orgTools = rt.studioMcpBridge.listToolsForAgent("organizador_teste");
    for (const fsName of FILESYSTEM_TOOL_NAMES) {
      assert.equal(
        orgTools.some((t) => t.name === fsName),
        true,
        `Agente com pasta autorizada deve liberar ${fsName}`
      );
      assert.equal(isAgentAuthorizedForStudioTool(fsName, "organizador_teste", { db: rt.db }), true);
    }

    // Operações fs_list, fs_read, fs_mkdir, fs_move em rwDir
    const sampleFile = join(rwDir, "notas.txt");
    writeFileSync(sampleFile, "linha 1\nlinha 2\nlinha 3\n", "utf8");
    const roFile = join(roDir, "manual.txt");
    writeFileSync(roFile, "conteudo somente leitura", "utf8");

    const listed = (await executeFilesystemTool(
      "fs_list",
      { path: rwDir },
      { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
    )) as { ok: boolean; entries: Array<{ name: string }> };
    assert.equal(listed.ok, true);
    assert.ok(listed.entries.some((e) => e.name === "notas.txt"));

    const readRes = (await executeFilesystemTool(
      "fs_read",
      { path: sampleFile, startLine: 2, endLine: 2 },
      { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
    )) as { ok: boolean; content: string };
    assert.equal(readRes.ok, true);
    assert.equal(readRes.content.trim(), "linha 2");

    const subDir = join(rwDir, "organizado");
    const mkdirRes = (await executeFilesystemTool(
      "fs_mkdir",
      { path: subDir },
      { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
    )) as { ok: boolean };
    assert.equal(mkdirRes.ok, true);
    assert.equal(existsSync(subDir), true);

    const movedTarget = join(subDir, "notas-movidas.txt");
    const moveRes = (await executeFilesystemTool(
      "fs_move",
      { from: sampleFile, to: movedTarget },
      { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
    )) as { ok: boolean };
    assert.equal(moveRes.ok, true);
    assert.equal(existsSync(sampleFile), false);
    assert.equal(readFileSync(movedTarget, "utf8").includes("linha 2"), true);

    // Leitura em roDir permitida; escrita em roDir bloqueada
    const roRead = (await executeFilesystemTool(
      "fs_read",
      { path: roFile },
      { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
    )) as { ok: boolean; content: string };
    assert.equal(roRead.ok, true);

    await assert.rejects(
      () =>
        executeFilesystemTool(
          "fs_mkdir",
          { path: join(roDir, "proibido") },
          { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
        ),
      /somente leitura/i
    );

    // fs_delete exige confirmed_by_human === true e bloqueia raiz protegida
    await assert.rejects(
      () =>
        executeFilesystemTool(
          "fs_delete",
          { path: movedTarget, confirmed_by_human: false },
          { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
        ),
      /confirmação humana|confirmed_by_human/i
    );
    await assert.rejects(
      () =>
        executeFilesystemTool(
          "fs_delete",
          { path: rwDir, recursive: true, confirmed_by_human: true },
          { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
        ),
      /raiz|protegida/i
    );
    assert.equal(
      isProtectedGovernanceRoot(rwDir, ws, [{ path: rwDir, mode: "read_write" }]),
      true
    );

    const delOk = (await executeFilesystemTool(
      "fs_delete",
      { path: movedTarget, confirmed_by_human: true },
      { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
    )) as { ok: boolean };
    assert.equal(delOk.ok, true);
    assert.equal(existsSync(movedTarget), false);

    // Anti-symlink real (com fallback gracioso se o SO bloquear criação de symlink sem Developer Mode)
    const secretExt = join(extDir, "segredo.txt");
    writeFileSync(secretExt, "SEGREDO_EXTERNO", "utf8");
    const linkInsideRw = join(rwDir, "escape-link.txt");
    let symlinkCreated = false;
    try {
      symlinkSync(secretExt, linkInsideRw, "file");
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      await assert.rejects(() =>
        executeFilesystemTool(
          "fs_read",
          { path: linkInsideRw },
          { db: rt.db, agenteId: "organizador_teste", workspaceRoot: ws }
        )
      );
    }
    // Validação determinística de resolveRealContainedPath contra .ssh e escape fora da raiz
    assert.throws(() =>
      resolveRealContainedPath({
        rawPath: join(rwDir, "..", ".ssh", "id_rsa"),
        workspaceRoot: ws,
        permissionLevel: "workspace",
        agenteId: "organizador_teste",
        operation: "read",
        allowedFolders: [{ path: rwDir, mode: "read_write" }],
      })
    );
    assert.throws(() =>
      resolveRealContainedPath({
        rawPath: secretExt,
        workspaceRoot: ws,
        permissionLevel: "workspace",
        agenteId: "organizador_teste",
        operation: "read",
        allowedFolders: [{ path: rwDir, mode: "read_write" }],
      })
    );

    // 3. Visibilidade explícita no prompt completo (`buildStudioLiveContext` com compact: false)
    const livePrompt = buildStudioLiveContext({
      db: rt.db,
      vault: rt.vault,
      providerConnection: rt.providerConnection,
      workspaceRoot: ws,
      agenteId: "organizador_teste",
      compact: false,
    });
    assert.ok(livePrompt.includes("Pastas Autorizadas"));
    assert.ok(livePrompt.includes(rwDir));
    assert.ok(livePrompt.includes("leitura e escrita"));
    assert.ok(livePrompt.includes(roDir));
    assert.ok(livePrompt.includes("somente leitura"));
  } finally {
    await rt.close();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(ws, { recursive: true, force: true });
    rmSync(rwDir, { recursive: true, force: true });
    rmSync(roDir, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
});

test("RT50-03: paridade nativa de Pastas Autorizadas em Codex, Claude Code CLI e ACP (OpenCode/Antigravity)", () => {
  const ws = mkdtempSync(join(tmpdir(), "crv-rt50-cli-ws-"));
  const rwDir = mkdtempSync(join(tmpdir(), "crv-rt50-cli-rw-"));
  const roDir = mkdtempSync(join(tmpdir(), "crv-rt50-cli-ro-"));
  const extDir = mkdtempSync(join(tmpdir(), "crv-rt50-cli-ext-"));

  try {
    const govRw: FolderGovernanceContext = {
      permissionLevel: "workspace",
      workspaceRoot: ws,
      allowedFolders: [
        { path: rwDir, mode: "read_write" },
        { path: roDir, mode: "read" },
      ],
    };
    const govRoOnly: FolderGovernanceContext = {
      permissionLevel: "workspace",
      workspaceRoot: ws,
      allowedFolders: [{ path: roDir, mode: "read" }],
    };
    const govNone: FolderGovernanceContext = {
      permissionLevel: "workspace",
      workspaceRoot: ws,
      allowedFolders: [],
    };

    // --- 1. Codex ---
    const codexThread = buildCodexThreadStartParams({
      modelId: "gpt-5.4",
      cwd: ws,
      turnMode: "action",
      folderGovernance: govRw,
    });
    assert.equal(codexThread.sandbox, "workspace-write");
    const codexCfg = codexThread.config as Record<string, unknown>;
    const writableRoots = codexCfg["sandbox_workspace_write.writable_roots"] as string[];
    assert.ok(writableRoots.includes(resolve(rwDir)));
    assert.equal(writableRoots.includes(resolve(roDir)), false);

    assert.deepEqual(
      resolveCodexServerApprovalResponse(
        "item/fileChange/requestApproval",
        { path: join(rwDir, "ok.txt") },
        govRw
      ),
      { decision: "accept" }
    );
    assert.deepEqual(
      resolveCodexServerApprovalResponse(
        "item/fileChange/requestApproval",
        { path: join(roDir, "bloqueado.txt") },
        govRw
      ),
      { decision: "decline" }
    );
    assert.deepEqual(
      resolveCodexServerApprovalResponse(
        "item/commandExecution/requestApproval",
        { cwd: rwDir, command: "ls -la" },
        govRw
      ),
      { decision: "accept" }
    );
    assert.deepEqual(
      resolveCodexServerApprovalResponse(
        "item/commandExecution/requestApproval",
        { cwd: rwDir, command: "cat ~/.ssh/id_rsa" },
        govRw
      ),
      { decision: "decline" }
    );
    assert.deepEqual(
      resolveCodexServerApprovalResponse(
        "item/commandExecution/requestApproval",
        { cwd: extDir, command: "ls" },
        govRw
      ),
      { decision: "decline" }
    );

    const cxFpNone = computeCodexSessionFingerprint({ modelId: "gpt-5.4", turnMode: "action", folderGovernance: govNone });
    const cxFpRw = computeCodexSessionFingerprint({ modelId: "gpt-5.4", turnMode: "action", folderGovernance: govRw });
    assert.notEqual(cxFpNone, cxFpRw);

    // --- 2. Claude Code CLI ---
    const claudeNoneArgs = buildClaudeCliArgs({
      targetModel: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govNone,
    });
    assert.equal(claudeNoneArgs[claudeNoneArgs.indexOf("--tools") + 1], "");
    assert.equal(claudeNoneArgs.includes("--add-dir"), false);

    const claudeRoArgs = buildClaudeCliArgs({
      targetModel: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govRoOnly,
    });
    assert.equal(claudeRoArgs[claudeRoArgs.indexOf("--tools") + 1], "Read,Glob,Grep,LS");
    assert.ok(claudeRoArgs.includes(resolve(roDir)));

    const claudeRwArgs = buildClaudeCliArgs({
      targetModel: "claude-sonnet-4-6",
      turnMode: "action",
      folderGovernance: govRw,
    });
    assert.equal(
      claudeRwArgs[claudeRwArgs.indexOf("--tools") + 1],
      "Read,Glob,Grep,LS,Edit,Write,MultiEdit,Bash"
    );
    assert.ok(claudeRwArgs.includes(resolve(rwDir)));

    const clFpNone = computeClaudeFingerprint({ modelId: "claude-sonnet-4-6", turnMode: "action", folderGovernance: govNone });
    const clFpRw = computeClaudeFingerprint({ modelId: "claude-sonnet-4-6", turnMode: "action", folderGovernance: govRw });
    assert.notEqual(clFpNone, clFpRw);

    // --- 3. ACP (OpenCode / Antigravity) ---
    const acpDirs = buildAcpAdditionalDirectories(govRw, "action");
    assert.ok(acpDirs.includes(resolve(rwDir)));
    assert.ok(acpDirs.includes(resolve(roDir)));
    assert.deepEqual(buildAcpAdditionalDirectories(govRw, "light"), []);

    const permOpts = [
      { optionId: "allow_once", kind: "allow_once" },
      { optionId: "reject_once", kind: "reject_once" },
    ];
    assert.equal(
      evaluateAcpPermissionRequest(
        {
          options: permOpts,
          toolCall: { kind: "edit_file", rawInput: { path: join(rwDir, "ok.txt") } },
        },
        govRw
      ),
      "allow_once"
    );
    assert.equal(
      evaluateAcpPermissionRequest(
        {
          options: permOpts,
          toolCall: { kind: "write_file", rawInput: { path: join(roDir, "negado.txt") } },
        },
        govRw
      ),
      "reject_once"
    );
    assert.equal(
      evaluateAcpPermissionRequest(
        {
          options: permOpts,
          toolCall: { kind: "read_file", rawInput: { path: join(extDir, "fora.txt") } },
        },
        govRw
      ),
      "reject_once"
    );

    const acpFpNone = computeAcpConfigFingerprint({ modelId: "gemini-3.8-flash", turnMode: "action", folderGovernance: govNone });
    const acpFpRw = computeAcpConfigFingerprint({ modelId: "gemini-3.8-flash", turnMode: "action", folderGovernance: govRw });
    assert.notEqual(acpFpNone, acpFpRw);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(rwDir, { recursive: true, force: true });
    rmSync(roDir, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
});
