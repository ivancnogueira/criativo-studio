/**
 * Leitura estruturada de vídeos públicos (`read_video` — BRWS-03 / D-03).
 * Extrai metadados, legendas temporizadas (yt-dlp + fallback oEmbed/OpenGraph + fallback TranscriptionService)
 * e até 12 frames-chave JPEG via ffmpeg usando `spawn(..., { shell: false })` e limpeza garantida em `finally`.
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReadVideoResult } from "@criativo/contracts";
import type { TranscriptionService } from "../../voice/transcription-service.ts";
import { assertSafeNavigationUrl } from "./browser-snapshot.ts";

export const MAX_VIDEO_DOWNLOAD_BYTES = 150 * 1024 * 1024; // 150 MB
export const MAX_LOCAL_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_VIDEO_FRAMES = 12;

export interface ReadVideoDeps {
  transcription?: TranscriptionService;
  spawnImpl?: typeof spawn;
  fetchImpl?: typeof fetch;
  /** Raiz do workspace para resolver caminhos locais e `/api/arquivos/raw`. */
  workspaceRoot?: string;
  /** Governança de pastas do agente; deve lançar erro quando o caminho não for permitido. */
  assertLocalPathAllowed?: (candidatePath: string) => void;
}

export type ResolvedVideoSource =
  | { kind: "local"; filePath: string; sourceLabel: string }
  | { kind: "remote"; url: URL };

const RAW_ROUTE = "/api/arquivos/raw";
const MEDIA_SUBDIRS = ["recursos", "conteudos", "saidas", "previas"] as const;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function isOutside(rel: string): boolean {
  return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith("../") || isAbsolute(rel);
}

function denyLocal(): never {
  throw new Error("Acesso negado: leitura de vídeo local exige workspace autorizado.");
}

/** Valida caminho local já resolvido: governança do agente ou contenção na raiz do workspace. */
function finalizeLocalPath(candidate: string, deps: ReadVideoDeps | undefined, label: string): ResolvedVideoSource {
  const absCandidate = resolve(candidate);
  if (deps?.assertLocalPathAllowed) {
    deps.assertLocalPathAllowed(absCandidate);
  } else if (deps?.workspaceRoot) {
    if (isOutside(relative(resolve(deps.workspaceRoot), absCandidate))) denyLocal();
  } else {
    denyLocal();
  }
  if (!existsSync(absCandidate)) throw new Error(`Vídeo local não encontrado: ${label}`);
  const realPath = realpathSync(absCandidate);
  if (deps?.assertLocalPathAllowed) {
    if (realPath !== absCandidate) deps.assertLocalPathAllowed(realPath);
  } else if (deps?.workspaceRoot) {
    const rootReal = realpathSync(resolve(deps.workspaceRoot));
    if (isOutside(relative(rootReal, realPath))) denyLocal();
  }
  return { kind: "local", filePath: realPath, sourceLabel: label };
}

function resolveRawRoute(pathname: string, search: URLSearchParams, deps: ReadVideoDeps | undefined, label: string): ResolvedVideoSource {
  let relPath = search.get("path") ?? "";
  if (!relPath && pathname.startsWith(`${RAW_ROUTE}/`)) {
    try {
      relPath = decodeURIComponent(pathname.slice(RAW_ROUTE.length + 1));
    } catch {
      throw new Error("Caminho inválido em /api/arquivos/raw.");
    }
  }
  relPath = relPath.trim();
  if (
    !relPath ||
    relPath.includes("\0") ||
    relPath.split(/[\\/]+/).includes("..") ||
    relPath.startsWith("/") ||
    relPath.startsWith("\\") ||
    /^[a-zA-Z]:/.test(relPath)
  ) {
    throw new Error("Caminho inválido em /api/arquivos/raw.");
  }
  if (!deps?.workspaceRoot && !deps?.assertLocalPathAllowed) denyLocal();
  const root = resolve(deps?.workspaceRoot ?? process.cwd());
  const target = resolve(root, relPath);
  const subdir = MEDIA_SUBDIRS.find((d) => !isOutside(relative(resolve(root, d), target)));
  if (!subdir) throw new Error("Acesso negado: /api/arquivos/raw só serve recursos, conteudos, saidas ou previas.");
  if (!existsSync(target)) throw new Error(`Vídeo local não encontrado: ${relPath}`);
  // Revalida a contenção no diretório real para impedir fuga via symlink.
  const realTarget = realpathSync(target);
  const realSubdir = realpathSync(resolve(root, subdir));
  if (isOutside(relative(realSubdir, realTarget))) denyLocal();
  deps?.assertLocalPathAllowed?.(realTarget);
  return { kind: "local", filePath: realTarget, sourceLabel: label };
}

/**
 * Classifica a entrada de `read_video`: rota interna `/api/arquivos/raw`, `file://`, caminho local
 * ou URL remota (esta sempre validada por `assertSafeNavigationUrl`, sem relaxar o anti-SSRF).
 */
export function resolveLocalVideoSource(rawInput: string, deps?: ReadVideoDeps): ResolvedVideoSource {
  const trimmed = (rawInput ?? "").trim();
  if (!trimmed) throw new Error("URL do vídeo é obrigatória.");
  if (trimmed.startsWith(RAW_ROUTE)) {
    const parsed = new URL(trimmed, "http://127.0.0.1");
    if (parsed.pathname === RAW_ROUTE || parsed.pathname.startsWith(`${RAW_ROUTE}/`)) {
      return resolveRawRoute(parsed.pathname, parsed.searchParams, deps, trimmed);
    }
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    const isRaw = parsed.pathname === RAW_ROUTE || parsed.pathname.startsWith(`${RAW_ROUTE}/`);
    if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) && isRaw) {
      return resolveRawRoute(parsed.pathname, parsed.searchParams, deps, trimmed);
    }
    return { kind: "remote", url: assertSafeNavigationUrl(trimmed) };
  }
  if (/^file:\/\//i.test(trimmed)) {
    if (!deps?.workspaceRoot && !deps?.assertLocalPathAllowed) denyLocal();
    return finalizeLocalPath(fileURLToPath(trimmed), deps, trimmed);
  }
  // Esquemas com 2+ letras (javascript:, data:, ftp:...) seguem para a trava padrão; `C:\` é caminho.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(trimmed)) {
    return { kind: "remote", url: assertSafeNavigationUrl(trimmed) };
  }
  if (!deps?.workspaceRoot && !deps?.assertLocalPathAllowed) denyLocal();
  const candidate = resolve(deps?.workspaceRoot ?? process.cwd(), trimmed);
  return finalizeLocalPath(candidate, deps, trimmed);
}

function parseFfmpegDuration(stderr: string): number | null {
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 10) / 10;
}

interface SpawnCaptureResult {
  code: number | null;
  stdout: string;
  stderr: string;
  notFound: boolean;
}

function runSpawnSafe(
  spawnFn: typeof spawn,
  command: string,
  args: string[],
  timeoutMs = 30_000,
): Promise<SpawnCaptureResult> {
  return new Promise((resolvePromise) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let notFound = false;

    let child: ReturnType<typeof spawn>;
    try {
      child = spawnFn(command, args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      resolvePromise({ code: null, stdout: "", stderr: "spawn error", notFound: true });
      return;
    }

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGKILL");
        resolvePromise({ code: null, stdout, stderr: `${stderr}\ntimeout`, notFound: false });
      }
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (stdout.length < 4 * 1024 * 1024) {
        stdout += chunk.toString();
      }
    });

    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < 512 * 1024) {
        stderr += chunk.toString();
      }
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") notFound = true;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ code: null, stdout, stderr: err.message, notFound });
      }
    });

    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ code, stdout, stderr, notFound });
      }
    });
  });
}

function parseTimestampToSeconds(raw: string): number | null {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) {
    return Math.round((parts[0]! * 3600 + parts[1]! * 60 + parts[2]!) * 10) / 10;
  }
  if (parts.length === 2) {
    return Math.round((parts[0]! * 60 + parts[1]!) * 10) / 10;
  }
  return null;
}

export function parseSubtitleContent(raw: string): Array<{ seconds: number; text: string }> {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const cues: Array<{ seconds: number; text: string }> = [];

  let currentSec: number | null = null;
  let currentText: string[] = [];

  const flush = () => {
    if (currentSec !== null && currentText.length > 0) {
      const joined = currentText
        .join(" ")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (joined && (cues.length === 0 || cues[cues.length - 1]!.text !== joined)) {
        cues.push({ seconds: currentSec, text: joined });
      }
    }
    currentSec = null;
    currentText = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (trimmed === "WEBVTT" || /^\d+$/.test(trimmed) || trimmed.startsWith("NOTE")) {
      continue;
    }
    const arrowIdx = trimmed.indexOf("-->");
    if (arrowIdx > 0) {
      flush();
      const startToken = trimmed.slice(0, arrowIdx).trim().split(/\s+/)[0] ?? "";
      currentSec = parseTimestampToSeconds(startToken);
      continue;
    }
    if (currentSec !== null) {
      currentText.push(trimmed);
    }
  }
  flush();

  return cues.slice(0, 800);
}

async function fetchOpenGraphAndOEmbedFallback(
  targetUrl: URL,
  fetchFn: typeof fetch,
): Promise<{
  title: string;
  uploader: string | null;
  description: string | null;
}> {
  const host = targetUrl.hostname.toLowerCase();
  let oembedEndpoint: string | null = null;
  if (host.includes("youtube.com") || host.includes("youtu.be")) {
    oembedEndpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl.toString())}&format=json`;
  } else if (host.includes("tiktok.com")) {
    oembedEndpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(targetUrl.toString())}`;
  } else if (host.includes("vimeo.com")) {
    oembedEndpoint = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(targetUrl.toString())}`;
  }

  if (oembedEndpoint) {
    try {
      const oRes = await fetchFn(oembedEndpoint, {
        headers: { Accept: "application/json" },
      });
      if (oRes.ok) {
        const oJson = (await oRes.json()) as {
          title?: string;
          author_name?: string;
        };
        if (oJson.title) {
          return {
            title: oJson.title,
            uploader: oJson.author_name ?? null,
            description: null,
          };
        }
      }
    } catch {
      // segue para OpenGraph HTML
    }
  }

  try {
    const res = await fetchFn(targetUrl.toString(), {
      headers: {
        "User-Agent": "CriativoOS-MediaReader/2.0",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    const html = (await res.text()).slice(0, 250_000);
    const extractMeta = (prop: string): string | null => {
      const rx = new RegExp(
        `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`,
        "i",
      );
      const revRx = new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`,
        "i",
      );
      const m = html.match(rx) ?? html.match(revRx);
      return m?.[1]?.trim() ?? null;
    };
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? null;
    return {
      title: extractMeta("og:title") ?? titleTag ?? targetUrl.hostname,
      uploader: extractMeta("og:site_name"),
      description: extractMeta("og:description") ?? extractMeta("description"),
    };
  } catch {
    return {
      title: targetUrl.hostname,
      uploader: null,
      description: null,
    };
  }
}

export async function readVideoTool(
  params: { url: string; frames?: number; timeoutMs?: number },
  deps?: ReadVideoDeps,
): Promise<ReadVideoResult> {
  const resolved = resolveLocalVideoSource(params.url, deps);
  const safeUrl = resolved.kind === "remote" ? resolved.url : null;
  if (resolved.kind === "local") {
    const st = statSync(resolved.filePath);
    if (!st.isFile()) throw new Error(`O caminho informado não é um arquivo de vídeo: ${resolved.sourceLabel}`);
    if (st.size > MAX_LOCAL_VIDEO_BYTES) throw new Error("Vídeo local excede o limite de 500 MB para leitura.");
  }
  const requestedFrames = Math.min(
    Math.max(0, Math.round(params.frames ?? 6)),
    MAX_VIDEO_FRAMES,
  );
  const timeoutMs = Math.min(Math.max(5_000, params.timeoutMs ?? 45_000), 120_000);
  const spawnFn = deps?.spawnImpl ?? spawn;
  const fetchFn = deps?.fetchImpl ?? fetch;

  const tmpDir = mkdtempSync(join(tmpdir(), "criativo-video-"));

  try {
    // Fontes locais nunca acionam yt-dlp: leitura direta via FFmpeg.
    const ytdlpCheck = safeUrl
      ? await runSpawnSafe(spawnFn, "yt-dlp", ["--version"], 6_000)
      : null;
    const ffmpegCheck = await runSpawnSafe(spawnFn, "ffmpeg", ["-version"], 6_000);
    const hasYtDlp = Boolean(ytdlpCheck && !ytdlpCheck.notFound && ytdlpCheck.code === 0);
    const hasFfmpeg = !ffmpegCheck.notFound && ffmpegCheck.code === 0;

    let title = safeUrl ? safeUrl.hostname : basename(resolved.kind === "local" ? resolved.filePath : "");
    let uploader: string | null = null;
    let webpageUrl: string | null = safeUrl ? safeUrl.toString() : (resolved.kind === "local" ? resolved.sourceLabel : null);
    let durationSeconds: number | null = null;
    let uploadDate: string | null = null;
    let viewCount: number | null = null;
    let likeCount: number | null = null;
    let commentCount: number | null = null;
    let description: string | null = null;
    let transcript: Array<{ seconds: number; text: string }> = [];
    const frames: string[] = [];
    let transcriptNote: string | undefined;
    let framesNote: string | undefined;

    if (safeUrl && hasYtDlp) {
      const subPrefix = join(tmpDir, "meta");
      const metaRun = await runSpawnSafe(
        spawnFn,
        "yt-dlp",
        [
          "--dump-single-json",
          "--no-playlist",
          "--write-subs",
          "--write-auto-subs",
          "--sub-langs",
          "pt,pt-BR,en",
          "--skip-download",
          "-o",
          subPrefix,
          safeUrl.toString(),
        ],
        timeoutMs,
      );

      if (metaRun.stdout.trim()) {
        try {
          const lines = metaRun.stdout.trim().split("\n");
          const jsonLine = lines.reverse().find((l) => l.trim().startsWith("{")) ?? metaRun.stdout;
          const meta = JSON.parse(jsonLine) as Record<string, unknown>;
          if (typeof meta.title === "string") title = meta.title;
          if (typeof meta.uploader === "string") uploader = meta.uploader;
          if (typeof meta.webpage_url === "string") webpageUrl = meta.webpage_url;
          if (typeof meta.duration === "number") durationSeconds = meta.duration;
          if (typeof meta.upload_date === "string") uploadDate = meta.upload_date;
          if (typeof meta.view_count === "number") viewCount = meta.view_count;
          if (typeof meta.like_count === "number") likeCount = meta.like_count;
          if (typeof meta.comment_count === "number") commentCount = meta.comment_count;
          if (typeof meta.description === "string") description = meta.description.slice(0, 4000);
        } catch {
          // ignora JSON parcial
        }
      }

      const files = readdirSync(tmpDir);
      const subFile = files.find((f) => f.endsWith(".vtt") || f.endsWith(".srt"));
      if (subFile) {
        const subRaw = readFileSync(join(tmpDir, subFile), "utf8");
        transcript = parseSubtitleContent(subRaw);
      }
    } else if (safeUrl) {
      const fb = await fetchOpenGraphAndOEmbedFallback(safeUrl, fetchFn);
      title = fb.title;
      uploader = fb.uploader;
      description = fb.description;
      transcriptNote =
        "Binário 'yt-dlp' não detectado no host; metadados extraídos via oEmbed/OpenGraph.";
    }

    let localVideoPath: string | null = resolved.kind === "local" ? resolved.filePath : null;
    if (localVideoPath && hasFfmpeg) {
      // Duração sem yt-dlp: ffprobe primeiro; fallback `ffmpeg -i` (sai com código 1, Duration no stderr).
      const probe = await runSpawnSafe(
        spawnFn,
        "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", localVideoPath],
        8_000,
      );
      const probed = Number(probe.stdout.trim());
      if (!probe.notFound && probe.code === 0 && Number.isFinite(probed) && probed > 0) {
        durationSeconds = Math.round(probed * 10) / 10;
      } else {
        const ffInfo = await runSpawnSafe(spawnFn, "ffmpeg", ["-i", localVideoPath], 8_000);
        if (!ffInfo.notFound && !ffInfo.stderr.endsWith("timeout")) {
          durationSeconds = parseFfmpegDuration(ffInfo.stderr);
        }
      }
    }

    const isDirectVideoUrl = safeUrl ? /\.(mp4|webm|mov)(?:$|\?)/i.test(safeUrl.pathname) : false;
    const needVideoDownload =
      requestedFrames > 0 || (transcript.length === 0 && Boolean(deps?.transcription));

    if (safeUrl && needVideoDownload && (hasYtDlp || isDirectVideoUrl)) {
      const targetVideoFile = join(tmpDir, "video.mp4");
      if (isDirectVideoUrl) {
        try {
          const vRes = await fetchFn(safeUrl.toString());
          if (vRes.ok) {
            const arrBuf = await vRes.arrayBuffer();
            if (arrBuf.byteLength <= MAX_VIDEO_DOWNLOAD_BYTES && arrBuf.byteLength > 0) {
              writeFileSync(targetVideoFile, Buffer.from(arrBuf));
              localVideoPath = targetVideoFile;
            }
          }
        } catch {
          localVideoPath = null;
        }
      } else if (hasYtDlp) {
        const dlRun = await runSpawnSafe(
          spawnFn,
          "yt-dlp",
          [
            "--no-playlist",
            "--max-filesize",
            "150M",
            "-f",
            "mp4[height<=720]/best[height<=720]/best",
            "-o",
            targetVideoFile,
            safeUrl.toString(),
          ],
          timeoutMs,
        );
        if (dlRun.code === 0 && existsSync(targetVideoFile)) {
          localVideoPath = targetVideoFile;
        } else {
          const anyVid = readdirSync(tmpDir).find((f) =>
            f.startsWith("video.") && /\.(mp4|webm|mkv)$/i.test(f),
          );
          if (anyVid) localVideoPath = join(tmpDir, anyVid);
        }
      }
    }

    // Extração de frames-chave via ffmpeg
    if (requestedFrames > 0) {
      if (!hasFfmpeg) {
        framesNote =
          "Binário 'ffmpeg' não detectado no host; extração de quadros-chave indisponível.";
      } else if (!localVideoPath || !existsSync(localVideoPath)) {
        framesNote =
          framesNote ?? "Arquivo de vídeo local não pôde ser baixado para extração de quadros.";
      } else {
        const effDuration = durationSeconds && durationSeconds > 0 ? durationSeconds : 12;
        for (let i = 0; i < requestedFrames; i += 1) {
          const tsSec = Math.max(0, Number(((effDuration * (i + 0.5)) / requestedFrames).toFixed(2)));
          const outFrame = join(tmpDir, `frame-${i}.jpg`);
          const ffRes = await runSpawnSafe(
            spawnFn,
            "ffmpeg",
            [
              "-y",
              "-ss",
              String(tsSec),
              "-i",
              localVideoPath,
              "-frames:v",
              "1",
              "-vf",
              "scale=720:-2",
              "-q:v",
              "5",
              outFrame,
            ],
            15_000,
          );
          if (ffRes.code === 0 && existsSync(outFrame)) {
            const jpgBuf = readFileSync(outFrame);
            frames.push(`data:image/jpeg;base64,${jpgBuf.toString("base64")}`);
          }
        }
      }
    }

    // Fallback de transcrição de áudio quando não havia legendas prontas
    if (transcript.length === 0 && hasFfmpeg && localVideoPath && deps?.transcription) {
      const audioPath = join(tmpDir, "audio.mp3");
      const audioExt = await runSpawnSafe(
        spawnFn,
        "ffmpeg",
        [
          "-y",
          "-i",
          localVideoPath,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-b:a",
          "48k",
          audioPath,
        ],
        25_000,
      );
      if (audioExt.code === 0 && existsSync(audioPath)) {
        try {
          const audioBuf = readFileSync(audioPath);
          const text = await deps.transcription.transcribeAudio(audioBuf, "audio/mpeg");
          if (text.trim()) {
            transcript = [{ seconds: 0, text: text.trim() }];
            transcriptNote = "Transcrição gerada a partir da faixa de áudio via TranscriptionService.";
          }
        } catch (err) {
          transcriptNote =
            err instanceof Error
              ? `Transcrição de áudio indisponível: ${err.message}`
              : "Transcrição de áudio indisponível.";
        }
      }
    } else if (transcript.length === 0 && !transcriptNote) {
      transcriptNote = "O vídeo não possui legendas públicas disponíveis.";
    }

    return {
      url: safeUrl ? safeUrl.toString() : (resolved.kind === "local" ? resolved.sourceLabel : params.url),
      title,
      uploader,
      webpage_url: webpageUrl,
      durationSeconds,
      uploadDate,
      viewCount,
      likeCount,
      commentCount,
      description,
      transcript,
      frames,
      ...(transcriptNote ? { transcriptNote } : {}),
      ...(framesNote ? { framesNote } : {}),
    };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
