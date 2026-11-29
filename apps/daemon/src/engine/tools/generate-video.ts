import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { VaultService } from "../../vault/vault-service.ts";
import type { FetchLike } from "../providers/provider-interface.ts";
import { loadReferenceImages, resolveVaultSecretCaseInsensitive } from "./generate-image.ts";

export const DEFAULT_GEMINI_VIDEO_MODEL = "gemini-omni-1.2-flash";
export const MAX_VIDEO_REFERENCE_IMAGES = 6;

export interface GenerateVideoParams {
  prompt: string;
  aspect_ratio?: "9:16" | "16:9" | "1:1";
  duration_seconds?: number;
  resolution?: "360p" | "720p" | "1080p" | "4k";
  image_paths?: string[];
  output_path: string;
  model?: string;
  poll_interval_ms?: number;
  timeout_ms?: number;
}

export interface GenerateVideoResult {
  output_path: string;
  model_used: string;
  aspect_ratio: string;
  duration_seconds: number;
  resolution: string;
  references_loaded: number;
  size_bytes: number;
  interaction_id: string | null;
}

export interface ExtractedVideoPayloadRef {
  interactionId: string | null;
  status: string | null;
  fileUri: string | null;
  inlineBase64: string | null;
  errorMessage: string | null;
  textSummary: string | null;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function pickString(rec: Record<string, unknown> | null, ...keys: string[]): string | null {
  if (!rec) return null;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function formatApiErrorDetail(payload: unknown, httpStatus: number, fallbackContext: string): string {
  const root = asRecord(payload);
  const errObj = asRecord(root?.error);
  const msg =
    pickString(errObj, "message", "detail", "status") ??
    pickString(root, "message", "detail", "error");
  const code = errObj?.code !== undefined ? String(errObj.code) : pickString(errObj, "status");
  if (msg) {
    return `${fallbackContext} (HTTP ${httpStatus}${code ? ` · ${code}` : ""}): ${msg}`;
  }
  return `${fallbackContext}: HTTP ${httpStatus}`;
}

async function readJsonSafely(res: Response): Promise<{ json: Record<string, unknown>; rawText: string }> {
  const rawText = await res.text();
  try {
    const parsed = JSON.parse(rawText) as unknown;
    return { json: asRecord(parsed) ?? {}, rawText };
  } catch {
    return { json: {}, rawText };
  }
}

/**
 * Extrai de forma defensiva URI do Files API, base64 inline, estado de polling ou erro
 * da resposta retornada pelo endpoint Gemini Interactions (incluindo `steps[].content[]`).
 */
export function extractVideoRefFromInteractionPayload(
  payload: unknown
): ExtractedVideoPayloadRef {
  const root = asRecord(payload);
  if (!root) {
    return {
      interactionId: null,
      status: null,
      fileUri: null,
      inlineBase64: null,
      errorMessage: null,
      textSummary: null,
    };
  }

  const interactionId = pickString(root, "id", "name", "interaction_id");
  const status = pickString(root, "status", "state");

  const rootErrorObj = asRecord(root.error);
  let errorMessage =
    pickString(rootErrorObj, "message", "detail") ??
    (typeof root.error === "string" && root.error.trim().length > 0 ? root.error.trim() : null);

  let inlineBase64: string | null = null;
  let fileUri: string | null = null;
  const textSnippets: string[] = [];

  const inspectNode = (rawNode: unknown, depth: number): void => {
    if (depth > 5 || !rawNode) return;
    if (Array.isArray(rawNode)) {
      for (const entry of rawNode) {
        inspectNode(entry, depth + 1);
      }
      return;
    }
    const rec = asRecord(rawNode);
    if (!rec) return;

    if (!errorMessage) {
      const nestedErr = asRecord(rec.error);
      const errType = pickString(rec, "type");
      if (nestedErr) {
        errorMessage = pickString(nestedErr, "message", "detail", "status");
      } else if (errType && /error|fail/i.test(errType)) {
        errorMessage = pickString(rec, "message", "text", "reason");
      }
    }

    const mime = pickString(rec, "mime_type", "mimeType");
    const nodeType = pickString(rec, "type");
    const isVideoNode =
      Boolean(mime && mime.toLowerCase().startsWith("video/")) ||
      nodeType === "video" ||
      nodeType === "output_video";

    if (isVideoNode) {
      if (!fileUri) {
        fileUri = pickString(rec, "downloadUri", "download_uri", "file_uri", "fileUri", "uri", "url");
      }
      if (!inlineBase64) {
        inlineBase64 = pickString(rec, "data");
      }
    }

    if (nodeType === "text" || (!isVideoNode && nodeType !== "thought" && nodeType !== "user_input")) {
      const txt = pickString(rec, "text");
      if (txt && nodeType !== "user_input" && rec.type !== "thought") {
        textSnippets.push(txt);
      }
    }

    const nestedContainers = [
      rec.output_video,
      rec.output,
      rec.video,
      rec.file,
      rec.inline_data,
      rec.inlineData,
      rec.file_data,
      rec.fileData,
    ];
    for (const container of nestedContainers) {
      const cRec = asRecord(container);
      if (cRec) {
        if (!fileUri) {
          fileUri = pickString(cRec, "downloadUri", "download_uri", "file_uri", "fileUri", "uri", "url");
        }
        if (!inlineBase64) {
          const cMime = pickString(cRec, "mime_type", "mimeType");
          if (!cMime || cMime.toLowerCase().startsWith("video/")) {
            inlineBase64 = pickString(cRec, "data");
          }
        }
        inspectNode(cRec, depth + 1);
      }
    }

    if (!fileUri && (rec === root || "video_uri" in rec || "file_uri" in rec)) {
      fileUri = pickString(rec, "video_uri", "file_uri");
    }

    const childArrays = [rec.outputs, rec.steps, rec.content, rec.parts, rec.candidates, rec.items];
    for (const arr of childArrays) {
      if (Array.isArray(arr)) {
        for (const item of arr) {
          inspectNode(item, depth + 1);
        }
      }
    }
  };

  inspectNode(root, 0);

  return {
    interactionId,
    status,
    fileUri,
    inlineBase64,
    errorMessage,
    textSummary: textSnippets.length > 0 ? textSnippets.join(" ").slice(0, 320) : null,
  };
}

function clampDurationSeconds(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 8;
  return Math.max(3, Math.min(15, Math.round(raw)));
}

function extractGeminiFileId(fileUri: string): string | null {
  const match = fileUri.match(/(?:^|\/)files\/([^/?:#]+)/i);
  return match?.[1] ? match[1] : null;
}

function buildVideoPrompt(rawPrompt: string, referencesCount: number): string {
  const clauses = [rawPrompt.trim()];
  if (referencesCount > 0) {
    clauses.push(
      "CONSISTÊNCIA VISUAL: Preserve fielmente os traços, rosto, cores, produto e identidade dos elementos presentes nas imagens de referência enviadas."
    );
  }
  clauses.push(
    "REGRA ANTI-CÓPIA: Nunca inclua marcas d'água, assinaturas ou @handles de terceiros no vídeo gerado."
  );
  return clauses.join("\n\n");
}

/**
 * Gera vídeo com áudio nativo sincronizado via Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`),
 * aceitando até 6 imagens de referência, aguardando processamento no Files API e salvando `.mp4`.
 */
export async function generateVideoTool(
  params: GenerateVideoParams,
  deps: {
    vault: VaultService;
    fetchImpl?: FetchLike;
    sleepImpl?: (ms: number) => Promise<void>;
    onProgress?: (msg: string) => void;
  }
): Promise<GenerateVideoResult> {
  const apiKey = resolveVaultSecretCaseInsensitive(deps.vault, "gemini_api_key", "google_api_key");
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY ausente no Cofre para gerar vídeos com Gemini Omni 1.2 Flash."
    );
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const sleepFn = deps.sleepImpl ?? ((ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)));

  const model = (params.model || process.env.CRIATIVO_GEMINI_VIDEO_MODEL || DEFAULT_GEMINI_VIDEO_MODEL).trim();
  const aspectRatio = params.aspect_ratio ?? "9:16";
  const durationSeconds = clampDurationSeconds(params.duration_seconds);
  const resolution = params.resolution ?? "720p";
  const pollIntervalMs = Math.max(10, params.poll_interval_ms ?? 5_000);
  const timeoutMs = Math.max(5_000, params.timeout_ms ?? 300_000);

  const references = loadReferenceImages(params.image_paths ?? [], MAX_VIDEO_REFERENCE_IMAGES);
  const finalPrompt = buildVideoPrompt(params.prompt, references.length);

  mkdirSync(dirname(params.output_path), { recursive: true });
  deps.onProgress?.(`Enviando pedido de vídeo (${model}, ${durationSeconds}s, ${resolution})...`);

  const multimodalInput =
    references.length > 0
      ? [
          { type: "text", text: finalPrompt },
          ...references.map((ref) => ({
            type: "image",
            data: ref.base64,
            mime_type: ref.mimeType,
          })),
        ]
      : finalPrompt;

  const requestBody: Record<string, unknown> = {
    model,
    input: multimodalInput,
    response_format: {
      type: "video",
      duration: `${durationSeconds}s`,
      aspect_ratio: aspectRatio,
      resolution,
      delivery: "uri",
    },
  };

  const startRes = await fetchFn(
    `https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    }
  );

  const { json: startJson, rawText: startRawText } = await readJsonSafely(startRes);
  if (!startRes.ok) {
    const baseErr = formatApiErrorDetail(startJson, startRes.status, `Erro Gemini ${model}`);
    throw new Error(
      Object.keys(startJson).length > 0 || !startRawText.trim()
        ? baseErr
        : `${baseErr}: ${startRawText.trim().slice(0, 220)}`
    );
  }

  const deadline = Date.now() + timeoutMs;
  let extracted = extractVideoRefFromInteractionPayload(startJson);
  const interactionId = extracted.interactionId;
  let lastPayloadKeys = Object.keys(startJson);

  // Se a interação ainda não retornou URI nem base64 inline, faz polling até concluir ou falhar
  while (!extracted.fileUri && !extracted.inlineBase64) {
    if (extracted.errorMessage) {
      throw new Error(`Geração de vídeo falhou na API Gemini (${extracted.status ?? "erro"}): ${extracted.errorMessage}`);
    }
    if (extracted.status && /fail|error|cancel|reject|block/i.test(extracted.status)) {
      throw new Error(
        `Geração de vídeo falhou na API Gemini (status=${extracted.status}${extracted.textSummary ? ` · ${extracted.textSummary}` : ""}).`
      );
    }
    if (extracted.status && /^(completed|succeeded|done)$/i.test(extracted.status)) {
      throw new Error(
        `Interação Gemini (${model}) concluiu com status=${extracted.status} sem retornar URI nem payload de vídeo` +
          `${extracted.textSummary ? ` (resposta: ${extracted.textSummary})` : ` (chaves: ${lastPayloadKeys.join(", ")})`}.`
      );
    }
    if (!interactionId) {
      break;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Timeout (${Math.round(timeoutMs / 1000)}s) aguardando URI de vídeo da interação ${interactionId} (${model}, último status=${extracted.status ?? "desconhecido"}).`
      );
    }
    deps.onProgress?.(
      `Aguardando renderização na API Gemini (status: ${extracted.status ?? "processando"})...`
    );
    await sleepFn(pollIntervalMs);

    const pollRes = await fetchFn(
      `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interactionId)}?key=${encodeURIComponent(apiKey)}`,
      { method: "GET" }
    );
    const { json: pollJson } = await readJsonSafely(pollRes);
    if (!pollRes.ok) {
      throw new Error(
        formatApiErrorDetail(pollJson, pollRes.status, `Erro ao consultar interação de vídeo (${interactionId})`)
      );
    }
    lastPayloadKeys = Object.keys(pollJson);
    extracted = extractVideoRefFromInteractionPayload(pollJson);
  }

  let videoBuf: Buffer;

  if (extracted.inlineBase64) {
    deps.onProgress?.("Salvando vídeo MP4 retornado inline pela API Gemini...");
    videoBuf = Buffer.from(extracted.inlineBase64, "base64");
  } else if (extracted.fileUri) {
    const fileId = extractGeminiFileId(extracted.fileUri);
    if (fileId) {
      while (true) {
        if (Date.now() >= deadline) {
          throw new Error(
            `Timeout (${Math.round(timeoutMs / 1000)}s) aguardando processamento do arquivo ${fileId} no Gemini Files API.`
          );
        }
        deps.onProgress?.("Verificando arquivo MP4 no Gemini Files API...");
        const statusRes = await fetchFn(
          `https://generativelanguage.googleapis.com/v1beta/files/${encodeURIComponent(fileId)}?key=${encodeURIComponent(apiKey)}`,
          { method: "GET" }
        );
        const { json: statusJson } = await readJsonSafely(statusRes);
        if (!statusRes.ok) {
          throw new Error(
            formatApiErrorDetail(statusJson, statusRes.status, `Erro ao consultar status do vídeo (${fileId})`)
          );
        }
        const state = pickString(statusJson, "state") ?? "ACTIVE";
        if (state === "ACTIVE") {
          break;
        }
        if (state === "FAILED") {
          throw new Error(
            formatApiErrorDetail(statusJson, 500, `Processamento de vídeo falhou no Gemini Files API (file=${fileId}, state=FAILED)`)
          );
        }
        deps.onProgress?.(`Processando arquivo de vídeo no Gemini Files API (estado: ${state})...`);
        await sleepFn(pollIntervalMs);
      }

      deps.onProgress?.("Baixando vídeo MP4 pronto da API Gemini...");
      const dlRes = await fetchFn(
        `https://generativelanguage.googleapis.com/v1beta/files/${encodeURIComponent(fileId)}:download?alt=media&key=${encodeURIComponent(apiKey)}`,
        { method: "GET" }
      );
      if (!dlRes.ok) {
        const { json: dlJson } = await readJsonSafely(dlRes);
        throw new Error(
          formatApiErrorDetail(dlJson, dlRes.status, `Falha ao baixar vídeo MP4 (${fileId}) do Gemini Files API`)
        );
      }
      videoBuf = Buffer.from(await dlRes.arrayBuffer());
    } else {
      deps.onProgress?.("Baixando vídeo MP4 pronto...");
      const dlUrl =
        extracted.fileUri.includes("generativelanguage.googleapis.com") &&
        !extracted.fileUri.includes("key=")
          ? `${extracted.fileUri}${extracted.fileUri.includes("?") ? "&" : "?"}key=${encodeURIComponent(apiKey)}`
          : extracted.fileUri;
      const dlRes = await fetchFn(dlUrl, { method: "GET" });
      if (!dlRes.ok) {
        const { json: dlJson } = await readJsonSafely(dlRes);
        throw new Error(formatApiErrorDetail(dlJson, dlRes.status, "Falha ao baixar vídeo MP4"));
      }
      videoBuf = Buffer.from(await dlRes.arrayBuffer());
    }
  } else {
    throw new Error(
      `Gemini (${model}) não retornou URI nem payload de vídeo` +
        `${extracted.textSummary ? ` (resposta: ${extracted.textSummary})` : ` (status=${extracted.status ?? "n/d"}, chaves: ${lastPayloadKeys.join(", ")})`}.`
    );
  }

  if (videoBuf.byteLength === 0) {
    throw new Error("Arquivo MP4 retornado pela API Gemini está vazio.");
  }

  writeFileSync(params.output_path, videoBuf);

  return {
    output_path: params.output_path,
    model_used: model,
    aspect_ratio: aspectRatio,
    duration_seconds: durationSeconds,
    resolution,
    references_loaded: references.length,
    size_bytes: videoBuf.byteLength,
    interaction_id: interactionId,
  };
}
