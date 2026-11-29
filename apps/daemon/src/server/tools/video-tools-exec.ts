import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { AnexoChat } from "@criativo/contracts";
import { executeRemotionRender } from "../../engine/tools/remotion-bridge.ts";
import {
  execFfmpegEdit,
  videoInspectAndSilences,
  videoTranscribeWords,
} from "../../engine/tools/video-editing-tools.ts";
import { resolveRemotionCompositionId } from "../../engine/tools/video-runtime-resolver.ts";
import { readAgentGovernance } from "./phase15-governance.ts";
import type { StudioExtensionToolDeps } from "./phase10-tools-schema.ts";
import { readStringArg } from "./studio-tool-helpers.ts";

export const VIDEO_STUDIO_TOOL_NAMES = new Set([
  "exec_remotion_render",
  "video_inspect_and_silences",
  "video_transcribe_words",
  "exec_ffmpeg_edit",
]);

export function isVideoStudioToolName(toolName: string): boolean {
  return VIDEO_STUDIO_TOOL_NAMES.has(toolName);
}

function registerGeneratedVideoAttachment(
  deps: StudioExtensionToolDeps,
  workspaceRoot: string,
  absPath: string,
  opts?: { mimeType?: string; tipoUso?: "video" | "gerado" }
): AnexoChat {
  const mimeType = opts?.mimeType ?? "video/mp4";
  const tipoUso = opts?.tipoUso ?? "video";
  const rel = relative(resolve(workspaceRoot), absPath).replace(/\\/g, "/");
  const fallbackDir = tipoUso === "gerado" ? "saidas/artes" : "saidas/videos";
  const relPath =
    rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : `${fallbackDir}/${basename(absPath)}`;
  const fileName = basename(absPath);
  const sizeBytes = statSync(absPath).size;
  const arquivoId = `${tipoUso === "gerado" ? "arte" : "vid"}-${randomUUID().slice(0, 8)}`;
  const urlRaw = `/api/arquivos/raw?path=${encodeURIComponent(relPath)}`;

  deps.db.connection
    .prepare(
      `INSERT INTO projecao_arquivos (arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso, agente_id, tarefa_id, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?);`
    )
    .run(arquivoId, fileName, relPath, mimeType, sizeBytes, tipoUso, deps.agenteId ?? null, new Date().toISOString());

  return {
    arquivo_id: arquivoId,
    nome: fileName,
    caminho_relativo: relPath,
    url: urlRaw,
    mime_type: mimeType,
    tamanho_bytes: sizeBytes,
    tipo_uso: tipoUso,
  };
}

export async function executeVideoStudioTool(
  toolName: string,
  args: Record<string, unknown>,
  deps: StudioExtensionToolDeps,
  workspaceRoot: string
): Promise<unknown> {
  const governance = deps.agenteId ? readAgentGovernance(deps.db, deps.agenteId) : null;
  const toolCtx = {
    workspaceRoot,
    appDataDir: process.env.CRIATIVO_USER_DATA_DIR,
    allowedFolders: governance?.allowedFolders ?? [],
    vault: deps.vault,
    transcription: deps.transcription,
  };

  if (toolName === "video_inspect_and_silences") {
    const inputPath = readStringArg(args, "input_path");
    if (!inputPath) throw new Error("Parâmetro 'input_path' é obrigatório.");
    return await videoInspectAndSilences(
      {
        input_path: inputPath,
        noise_db: typeof args.noise_db === "number" ? args.noise_db : undefined,
        min_silence_duration:
          typeof args.min_silence_duration === "number" ? args.min_silence_duration : undefined,
      },
      toolCtx
    );
  }

  if (toolName === "video_transcribe_words") {
    const inputPath = readStringArg(args, "input_path");
    if (!inputPath) throw new Error("Parâmetro 'input_path' é obrigatório.");
    return await videoTranscribeWords(
      {
        input_path: inputPath,
        language: readStringArg(args, "language"),
      },
      toolCtx
    );
  }

  if (toolName === "exec_ffmpeg_edit") {
    const inputPath = readStringArg(args, "input_path");
    if (!inputPath) throw new Error("Parâmetro 'input_path' é obrigatório.");
    const operation =
      readStringArg(args, "operation") === "extract_last_frame"
        ? "extract_last_frame"
        : "edit_video";
    const rawSegs = Array.isArray(args.keep_segments) ? args.keep_segments : [];
    const keepSegments = rawSegs
      .filter((s): s is { start: number; end: number } =>
        Boolean(s && typeof s === "object" && typeof (s as { start?: unknown }).start === "number" && typeof (s as { end?: unknown }).end === "number")
      )
      .map((s) => ({ start: s.start, end: s.end }));
    const rawAspect = readStringArg(args, "aspect");
    const aspect =
      rawAspect === "9:16" || rawAspect === "16:9" || rawAspect === "1:1" || rawAspect === "original"
        ? rawAspect
        : undefined;
    const outputFilename = readStringArg(args, "output_filename");
    const subtitlesPath = readStringArg(args, "subtitles_path");
    const backgroundMusicPath = readStringArg(args, "background_music_path");
    const musicVolume = typeof args.music_volume === "number" ? args.music_volume : undefined;
    const attachmentOpts =
      operation === "extract_last_frame"
        ? { mimeType: "image/png", tipoUso: "gerado" as const }
        : { mimeType: "video/mp4", tipoUso: "video" as const };

    if (args.background === true && operation !== "extract_last_frame" && deps.backgroundJobService) {
      const targetOutLabel = outputFilename ?? basename(inputPath);
      const onCompleteInstruction =
        readStringArg(args, "on_complete_instruction", "onCompleteInstruction") ??
        `O render FFmpeg ('${targetOutLabel}') concluiu em background. Confira o arquivo gerado, anexe-o se aplicável e continue o fluxo pendente.`;
      const snap = deps.backgroundJobService.startAsyncTask(
        {
          agenteId: deps.agenteId ?? "editor_video",
          canalId: deps.canalId,
          threadId: deps.threadId,
          channelOrigin: deps.channelOrigin,
          whatsappContaId: deps.whatsappContaId,
          whatsappChatJid: deps.whatsappChatJid,
          workspaceRoot,
        },
        {
          label: `Render FFmpeg: ${targetOutLabel}`,
          onCompleteInstruction,
          run: async () => {
            const editRes = await execFfmpegEdit(
              {
                operation,
                input_path: inputPath,
                output_filename: outputFilename,
                keep_segments: keepSegments,
                subtitles_path: subtitlesPath,
                background_music_path: backgroundMusicPath,
                music_volume: musicVolume,
                aspect,
              },
              toolCtx
            );
            const anexo = registerGeneratedVideoAttachment(
              deps,
              workspaceRoot,
              editRes.output_path,
              attachmentOpts
            );
            return { ...editRes, ok: true, anexo };
          },
        }
      );
      return {
        ok: true,
        background: true,
        jobId: snap.jobId,
        status: snap.status,
        label: snap.label,
        mensagem:
          "Render iniciado em segundo plano no CriativoOS. Você será acordado automaticamente nesta conversa assim que o MP4 finalizar.",
      };
    }

    const editRes = await execFfmpegEdit(
      {
        operation,
        input_path: inputPath,
        output_filename: outputFilename,
        keep_segments: keepSegments,
        subtitles_path: subtitlesPath,
        background_music_path: backgroundMusicPath,
        music_volume: musicVolume,
        aspect,
      },
      toolCtx
    );
    const anexo = registerGeneratedVideoAttachment(
      deps,
      workspaceRoot,
      editRes.output_path,
      attachmentOpts
    );
    return { ...editRes, anexo };
  }

  if (toolName === "exec_remotion_render") {
    const rawComp = readStringArg(args, "composicao") ?? "ReelsFaceless";
    const composicao = resolveRemotionCompositionId(rawComp);
    const audioPath = readStringArg(args, "audio_path") ?? "";
    const srtPath = readStringArg(args, "legendas_srt_path");
    const outArg = readStringArg(args, "output_path");
    const outDir = resolve(workspaceRoot, "saidas", "videos");
    mkdirSync(outDir, { recursive: true });
    const outputAbs = outArg
      ? isAbsolute(outArg)
        ? resolve(outArg)
        : resolve(workspaceRoot, outArg)
      : join(outDir, `remotion-${composicao.toLowerCase()}-${randomUUID().slice(0, 6)}.mp4`);
    const renderProps =
      args.props && typeof args.props === "object"
        ? (args.props as Record<string, unknown>)
        : undefined;

    if (args.background === true && deps.backgroundJobService) {
      const onCompleteInstruction =
        readStringArg(args, "on_complete_instruction", "onCompleteInstruction") ??
        `O render Remotion '${composicao}' concluiu em background (${basename(outputAbs)}). Valide o MP4 gerado e continue os próximos passos.`;
      const snap = deps.backgroundJobService.startAsyncTask(
        {
          agenteId: deps.agenteId ?? "editor_video",
          canalId: deps.canalId,
          threadId: deps.threadId,
          channelOrigin: deps.channelOrigin,
          whatsappContaId: deps.whatsappContaId,
          whatsappChatJid: deps.whatsappChatJid,
          workspaceRoot,
        },
        {
          label: `Render Remotion (${composicao}): ${basename(outputAbs)}`,
          onCompleteInstruction,
          run: async () => {
            const renderRes = await executeRemotionRender({
              composicao,
              audio_path: audioPath,
              legendas_srt_path: srtPath,
              output_path: outputAbs,
              props: renderProps,
              workspaceRoot,
              productRoot: deps.productRoot,
              appDataDir: process.env.CRIATIVO_USER_DATA_DIR,
            });
            const anexo = registerGeneratedVideoAttachment(deps, workspaceRoot, renderRes.output_path);
            return { ok: true, ...renderRes, anexo };
          },
        }
      );
      return {
        ok: true,
        background: true,
        jobId: snap.jobId,
        status: snap.status,
        label: snap.label,
        mensagem:
          "Render Remotion iniciado em segundo plano no CriativoOS. Você será acordado automaticamente nesta conversa assim que o MP4 finalizar.",
      };
    }

    const renderRes = await executeRemotionRender({
      composicao,
      audio_path: audioPath,
      legendas_srt_path: srtPath,
      output_path: outputAbs,
      props: renderProps,
      workspaceRoot,
      productRoot: deps.productRoot,
      appDataDir: process.env.CRIATIVO_USER_DATA_DIR,
    });
    const anexo = registerGeneratedVideoAttachment(deps, workspaceRoot, renderRes.output_path);
    return { ok: true, ...renderRes, anexo };
  }

  throw new Error(`Ferramenta de vídeo não suportada: ${toolName}`);
}
