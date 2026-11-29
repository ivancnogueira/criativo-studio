import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  getDeletedNativeAgentIds,
  isHiddenSystemAssistant,
  ROSTER_15_AGENTES,
  seedDefaultAgents,
} from "../src/engine/runner/roster-defaults.ts";
import { buildFfmpegLastFrameArgs } from "../src/engine/tools/video-editing-tools.ts";
import { resolveFfmpegBinaries } from "../src/engine/tools/video-runtime-resolver.ts";
import { queryVideoTechniques } from "../src/engine/tools/video-techniques-catalog.ts";
import {
  MCP_CORE_DIRECT_TOOLS,
  resolveMcpCoreToolsForAgent,
} from "../src/mcp/mcp-lazy-catalog.ts";
import { computeUnlockedAgentsSummary } from "../src/server/brand-onboarding-service.ts";
import { createDaemonServer } from "../src/server/daemon-server.ts";
import { executeStudioExtensionTool } from "../src/server/tools/phase10-tools-exec.ts";
import { isPhase10ExtensionTool } from "../src/server/tools/phase10-tools-schema.ts";
import { VIDEO_STUDIO_TOOLS_SCHEMA } from "../src/server/tools/video-tools-schema.ts";
import { toolBelongsToScopes } from "../src/server/turn-context-planner.ts";

async function withTempDaemon(fn: (ctx: {
  rt: Awaited<ReturnType<typeof createDaemonServer>>;
  tmpDir: string;
}) => Promise<void>): Promise<void> {
  const tmpDir = mkdtempSync(join(tmpdir(), "crv-phase49-"));
  const prevSkip = process.env.CRIATIVO_SKIP_LOCAL_PROBE;
  process.env.CRIATIVO_SKIP_LOCAL_PROBE = "1";
  const rt = await createDaemonServer({
    workspaceRoot: tmpDir,
    dbPath: join(tmpDir, "phase49.sqlite"),
    port: 0,
    bypassLicenseForTests: true,
    autoStartLoops: false,
    controlSocketPath: null,
  });
  try {
    await fn({ rt, tmpDir });
  } finally {
    await rt.close();
    if (prevSkip === undefined) delete process.env.CRIATIVO_SKIP_LOCAL_PROBE;
    else process.env.CRIATIVO_SKIP_LOCAL_PROBE = prevSkip;
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test("CR49-01: tools create_agent, read_agent, update_agent, update_agents, delete_agent e create_channel com sidebar:updated e FK segura", async () => {
  await withTempDaemon(async ({ rt, tmpDir }) => {
    for (const name of ["create_agent", "read_agent", "update_agent", "update_agents", "delete_agent", "create_channel"]) {
      assert.equal(isPhase10ExtensionTool(name), true);
      assert.equal(toolBelongsToScopes(name, new Set(["data_ui"])), true);
    }

    const broadcasts: Array<{ event: string; payload: unknown }> = [];
    const origBroadcast = rt.wsHub.broadcast.bind(rt.wsHub);
    rt.wsHub.broadcast = (event, payload) => {
      broadcasts.push({ event, payload });
      origBroadcast(event, payload);
    };

    const deps = {
      db: rt.db,
      wsHub: rt.wsHub,
      workspaceRoot: tmpDir,
      providerConnection: rt.providerConnection,
      agenteId: "arquiteto_criativos",
    };

    // 1. create_agent com requer_pasta_externa nasce em workspace e orienta aprovação
    const created1 = (await executeStudioExtensionTool("create_agent", {
      nome: "Organizador Downloads",
      papel: "Organiza arquivos para [NOME_DA_MARCA]",
      prompt_base: "Classifique documentos de [NOME_DA_MARCA] ([@SEU_PERFIL]).",
      pasta: "Equipe Automação",
      requer_pasta_externa: "Downloads",
    }, deps)) as {
      ok: boolean;
      requer_aprovacao_humana?: boolean;
      aviso_permissao?: string;
      agente: { agente_id: string; permission_level: string; cua_enabled: boolean; pasta: string };
    };
    assert.equal(created1.ok, true);
    assert.equal(created1.agente.permission_level, "workspace");
    assert.equal(created1.agente.cua_enabled, false);
    assert.equal(created1.requer_aprovacao_humana, true);
    assert.match(created1.aviso_permissao ?? "", /Downloads/);
    assert.ok(broadcasts.some((b) => b.event === "sidebar:updated"));

    const ag1Id = created1.agente.agente_id;

    // 2. read_agent
    const readRes = (await executeStudioExtensionTool("read_agent", { agente_id: ag1Id }, deps)) as {
      ok: boolean;
      agente: { agente_id: string; nome: string; permission_level: string };
    };
    assert.equal(readRes.ok, true);
    assert.equal(readRes.agente.agente_id, ag1Id);
    assert.equal(readRes.agente.nome, "Organizador Downloads");

    // 3. update_agent
    const updated1 = (await executeStudioExtensionTool("update_agent", {
      agente_id: ag1Id,
      effort: "medio",
      pasta: "Suporte [NOME_DA_MARCA]",
    }, deps)) as { ok: boolean; agente: { effort: string; pasta: string } };
    assert.equal(updated1.ok, true);
    assert.equal(updated1.agente.effort, "medio");
    assert.equal(updated1.agente.pasta, "Suporte [NOME_DA_MARCA]");

    // 4. Segundo agente + update_agents em lote (1 sucesso + 1 falha parcial)
    const created2 = (await executeStudioExtensionTool("create_agent", {
      nome: "Triagem Atendimento",
      papel: "Triagem inicial",
      prompt_base: "Faça triagem inicial para [@SEU_PERFIL].",
    }, deps)) as { ok: boolean; agente: { agente_id: string } };
    const ag2Id = created2.agente.agente_id;

    const batchRes = (await executeStudioExtensionTool("update_agents", {
      agente_ids: [ag1Id, ag2Id, "agente_inexistente_49"],
      pasta: "Atendimento Unificado",
      effort: "alto",
    }, deps)) as {
      ok: boolean;
      atualizado: number;
      falhou: number;
      resultados: Array<{ agente_id: string; ok: boolean; erro?: string }>;
    };
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.atualizado, 2);
    assert.equal(batchRes.falhou, 1);
    assert.equal(batchRes.resultados[2]?.ok, false);

    // 5. create_channel vinculando equipe + sidebar:updated
    const countBeforeChannel = broadcasts.filter((b) => b.event === "sidebar:updated").length;
    const chRes = (await executeStudioExtensionTool("create_channel", {
      nome: "#equipe-teste",
      descricao: "Canal da equipe [NOME_DA_MARCA]",
      membros_agentes: [ag1Id, ag2Id],
      lider_agente_id: ag2Id,
    }, deps)) as {
      ok: boolean;
      canal: { canal_id: string; membros_agentes: string[]; lider_agente_id: string };
    };
    assert.equal(chRes.ok, true);
    assert.deepEqual(chRes.canal.membros_agentes, [ag1Id, ag2Id]);
    assert.equal(chRes.canal.lider_agente_id, ag2Id);
    assert.ok(broadcasts.filter((b) => b.event === "sidebar:updated").length > countBeforeChannel);

    // 6. delete_agent exige confirmação humana, protege assistentes especiais e trata FK em projecao_tarefas
    await assert.rejects(
      () => executeStudioExtensionTool("delete_agent", { agente_id: ag1Id, confirmed_by_human: false }, deps),
      /confirmed_by_human/i,
    );
    for (const protectedId of ["arquiteto_criativos", "assistente_setup", "assistente_servidor_vps"]) {
      await assert.rejects(
        () => executeStudioExtensionTool("delete_agent", { agente_id: protectedId, confirmed_by_human: true }, deps),
        /protegido/i,
      );
    }

    const now = new Date().toISOString();
    rt.db.connection.prepare(
      `INSERT INTO projecao_tarefas (tarefa_id, agente_id, canal_origem, tipo, titulo, prioridade, status, payload_json, criado_em, atualizado_em)
       VALUES ('task-cr49-fk', ?, 'web', 'execucao', 'Tarefa vinculada antes da exclusão', 5, 'concluido', '{}', ?, ?);`,
    ).run(ag1Id, now, now);

    const delRes = (await executeStudioExtensionTool("delete_agent", {
      agente_id: ag1Id,
      confirmed_by_human: true,
    }, deps)) as { ok: boolean; agente_id: string; nativo: boolean };
    assert.equal(delRes.ok, true);
    assert.equal(delRes.agente_id, ag1Id);
    assert.equal(delRes.nativo, false);

    const taskAfter = rt.db.connection
      .prepare(`SELECT tarefa_id, agente_id FROM projecao_tarefas WHERE tarefa_id = 'task-cr49-fk';`)
      .get() as { tarefa_id: string; agente_id: string | null } | undefined;
    assert.equal(taskAfter?.tarefa_id, "task-cr49-fk");
    assert.equal(taskAfter?.agente_id, null);
  });
});

test("CR49-01: trava anti-escalonamento bloqueia ampliar acesso fora do workspace ou ativar Computer Use via tool", async () => {
  await withTempDaemon(async ({ rt, tmpDir }) => {
    const deps = {
      db: rt.db,
      wsHub: rt.wsHub,
      workspaceRoot: tmpDir,
      providerConnection: rt.providerConnection,
      agenteId: "arquiteto_criativos",
    };

    await assert.rejects(
      () => executeStudioExtensionTool("create_agent", {
        nome: "Agente Acesso Total",
        papel: "Tentativa de escalonamento",
        prompt_base: "Teste",
        permission_level: "full",
      }, deps),
      (err: unknown) => err instanceof Error && /Bloqueio de segurança/i.test(err.message),
    );

    await assert.rejects(
      () => executeStudioExtensionTool("create_agent", {
        nome: "Agente CUA",
        papel: "Tentativa de CUA",
        prompt_base: "Teste",
        cua_enabled: true,
      }, deps),
      (err: unknown) => err instanceof Error && /Bloqueio de segurança/i.test(err.message),
    );

    const created = (await executeStudioExtensionTool("create_agent", {
      nome: "Agente Seguro",
      papel: "Workspace",
      prompt_base: "Prompt seguro",
    }, deps)) as { agente: { agente_id: string } };

    await assert.rejects(
      () => executeStudioExtensionTool("update_agent", {
        agente_id: created.agente.agente_id,
        permission_level: "full",
      }, deps),
      (err: unknown) => err instanceof Error && /Bloqueio de segurança/i.test(err.message),
    );

    await assert.rejects(
      () => executeStudioExtensionTool("update_agent", {
        agente_id: created.agente.agente_id,
        cua_enabled: true,
      }, deps),
      (err: unknown) => err instanceof Error && /Bloqueio de segurança/i.test(err.message),
    );

    const batchEscalation = (await executeStudioExtensionTool("update_agents", {
      agente_ids: [created.agente.agente_id],
      cua_enabled: true,
    }, deps)) as { atualizado: number; falhou: number; resultados: Array<{ ok: boolean; erro?: string }> };
    assert.equal(batchEscalation.atualizado, 0);
    assert.equal(batchEscalation.falhou, 1);
    assert.match(batchEscalation.resultados[0]?.erro ?? "", /Bloqueio de segurança/i);
  });
});

test("CR49-02/03: seedDefaultAgents semeia arquiteto_criativos e produtor_cenas_ia preservando tombstones e contagem permanente", async () => {
  await withTempDaemon(async ({ rt, tmpDir }) => {
    const arch = rt.db.connection
      .prepare(`SELECT agente_id, nome FROM projecao_agentes WHERE agente_id = 'arquiteto_criativos';`)
      .get() as { agente_id: string; nome: string } | undefined;
    assert.equal(arch?.agente_id, "arquiteto_criativos");
    assert.equal(isHiddenSystemAssistant("arquiteto_criativos"), true);

    const produtor = rt.db.connection
      .prepare(`SELECT agente_id, nome, config_json FROM projecao_agentes WHERE agente_id = 'produtor_cenas_ia';`)
      .get() as { agente_id: string; nome: string; config_json: string } | undefined;
    assert.equal(produtor?.agente_id, "produtor_cenas_ia");
    const prodCfg = JSON.parse(produtor?.config_json ?? "{}") as { pacote?: string };
    assert.equal(prodCfg.pacote, "video");

    const summary = computeUnlockedAgentsSummary(rt.db, tmpDir);
    assert.equal(summary.total_permanent_agents, ROSTER_15_AGENTES.length);

    // Remover produtor_cenas_ia nativo grava tombstone e impede ressurreição no seedDefaultAgents
    const delProd = (await executeStudioExtensionTool("delete_agent", {
      agente_id: "produtor_cenas_ia",
      confirmed_by_human: true,
    }, { db: rt.db, wsHub: rt.wsHub, workspaceRoot: tmpDir, agenteId: "arquiteto_criativos" })) as {
      ok: boolean;
      nativo: boolean;
    };
    assert.equal(delProd.ok, true);
    assert.equal(delProd.nativo, true);
    assert.equal(getDeletedNativeAgentIds(rt.db).has("produtor_cenas_ia"), true);

    seedDefaultAgents(rt.db);
    const afterSeed = rt.db.connection
      .prepare(`SELECT agente_id FROM projecao_agentes WHERE agente_id = 'produtor_cenas_ia';`)
      .get();
    assert.equal(afterSeed, undefined);
  });
});

test("CR49-03: queryVideoTechniques retorna 39 técnicas e list_video_techniques funciona via executeStudioExtensionTool", async () => {
  const all = queryVideoTechniques();
  assert.equal(all.total, 39);
  assert.equal(queryVideoTechniques({ categoria: "camera" }).total, 14);
  assert.equal(queryVideoTechniques({ categoria: "product" }).total, 8);
  assert.equal(queryVideoTechniques({ categoria: "transition" }).total, 8);
  assert.equal(queryVideoTechniques({ categoria: "image" }).total, 9);

  const filtered = queryVideoTechniques({ categoria: "product", busca: "bokeh" });
  assert.ok(filtered.tecnicas.some((t) => t.id === "macro-bokeh"));

  await withTempDaemon(async ({ rt, tmpDir }) => {
    const res = (await executeStudioExtensionTool("list_video_techniques", {
      categoria: "camera",
      busca: "dolly",
    }, { db: rt.db, wsHub: rt.wsHub, workspaceRoot: tmpDir, agenteId: "produtor_cenas_ia" })) as {
      total: number;
      categoria: string;
      tecnicas: Array<{ id: string }>;
    };
    assert.equal(res.categoria, "camera");
    assert.ok(res.total >= 1);
    assert.ok(res.tecnicas.some((t) => t.id === "dolly-zoom"));
  });
});

test("CR49-02/03/04: resolveMcpCoreToolsForAgent preserva orçamento global/editor_video e prompts de vídeo delegam a produtor_cenas_ia", () => {
  // Conjunto global intacto
  for (const lazyOnly of ["create_agent", "read_agent", "update_agent", "update_agents", "delete_agent", "create_channel", "list_video_techniques"]) {
    assert.equal(MCP_CORE_DIRECT_TOOLS.has(lazyOnly), false);
  }

  const editorTools = resolveMcpCoreToolsForAgent("editor_video");
  assert.equal(editorTools.has("generate_video"), true);

  const prodTools = resolveMcpCoreToolsForAgent("produtor_cenas_ia");
  assert.equal(prodTools.has("generate_video"), true);
  assert.equal(prodTools.has("list_video_techniques"), true);

  const archTools = resolveMcpCoreToolsForAgent("arquiteto_criativos");
  for (const t of ["create_agent", "read_agent", "update_agent", "create_channel"]) {
    assert.equal(archTools.has(t), true);
  }

  for (const id of ["editor_video", "roteirista_faceless", "roteirista_talking_head"]) {
    const def = ROSTER_15_AGENTES.find((a) => a.agente_id === id);
    assert.ok(def, `Definição encontrada para ${id}`);
    assert.match(def.prompt_base, /produtor_cenas_ia/, `${id}.prompt_base deve referenciar produtor_cenas_ia`);
  }
  const editorDef = ROSTER_15_AGENTES.find((a) => a.agente_id === "editor_video");
  assert.ok(editorDef?.ferramentas.includes("generate_video"), "editor_video mantém generate_video retrocompatível");
});

test("CR49-03: exec_ffmpeg_edit suporta extract_last_frame com -sseof -0.1, governança de path e saída PNG", async () => {
  const ffmpegSchema = VIDEO_STUDIO_TOOLS_SCHEMA.find((t) => t.name === "exec_ffmpeg_edit");
  const props = (ffmpegSchema?.parameters as { properties?: Record<string, { enum?: string[] }> })?.properties;
  assert.deepEqual(props?.operation?.enum, ["edit_video", "extract_last_frame"]);

  assert.deepEqual(buildFfmpegLastFrameArgs("entrada.mp4", "saida.png"), [
    "-y",
    "-sseof",
    "-0.1",
    "-i",
    "entrada.mp4",
    "-frames:v",
    "1",
    "saida.png",
  ]);

  await withTempDaemon(async ({ rt, tmpDir }) => {
    const outsideDir = mkdtempSync(join(tmpdir(), "crv-p49-outside-"));
    const outsideVideo = join(outsideDir, "fora-workspace.mp4");
    writeFileSync(outsideVideo, "fake-video");

    try {
      const bins = resolveFfmpegBinaries();
      if (bins.ffmpeg) {
        rt.providerConnection.setStudioConfig("upgrades_instalados", ["video"]);
        await assert.rejects(
          () => rt.studioMcpBridge.callToolForAgent("exec_ffmpeg_edit", {
            operation: "extract_last_frame",
            input_path: outsideVideo,
          }, "produtor_cenas_ia"),
          /Pastas Autorizadas|não autorizada/i,
        );

        const videosDir = join(tmpDir, "saidas", "videos");
        mkdirSync(videosDir, { recursive: true });
        const sampleMp4 = join(videosDir, "cena-1.mp4");
        const mkVid = spawnSync(
          bins.ffmpeg,
          ["-y", "-f", "lavfi", "-i", "color=c=0x1e293b:s=320x240:d=0.4", "-pix_fmt", "yuv420p", sampleMp4],
          { encoding: "utf8" },
        );
        assert.equal(mkVid.status, 0, `Falha ao criar MP4 sintético: ${mkVid.stderr}`);

        const extRes = (await rt.studioMcpBridge.callToolForAgent("exec_ffmpeg_edit", {
          operation: "extract_last_frame",
          input_path: "saidas/videos/cena-1.mp4",
          output_filename: "cena-1-frame-final",
        }, "produtor_cenas_ia")) as {
          ok: boolean;
          operation: string;
          caminho_relativo: string;
          mime_type: string;
          output_path: string;
          anexo: { mime_type: string; tipo_uso: string; caminho_relativo: string };
        };
        assert.equal(extRes.ok, true);
        assert.equal(extRes.operation, "extract_last_frame");
        assert.equal(extRes.mime_type, "image/png");
        assert.equal(extRes.caminho_relativo, "saidas/artes/cena-1-frame-final.png");
        assert.equal(extRes.anexo.mime_type, "image/png");
        assert.equal(extRes.anexo.tipo_uso, "gerado");
        assert.equal(existsSync(extRes.output_path), true);
        const pngHead = readFileSync(extRes.output_path).subarray(0, 4);
        assert.deepEqual([...pngHead], [0x89, 0x50, 0x4e, 0x47], "Arquivo extraído deve ser PNG válido");
      }
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});
