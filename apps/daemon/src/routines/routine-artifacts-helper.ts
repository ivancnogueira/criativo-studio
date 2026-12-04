import { basename, extname } from "node:path";
import type { AnexoChat } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { ProviderConnectionService } from "../providers/provider-connection-service.ts";
import { syncTurnGeneratedMediaAttachments } from "../server/routes/agent-enrichment-helpers.ts";

function inferMimeTypeFromPath(rawPath: string): string {
  const clean = rawPath.split("?")[0]?.toLowerCase() ?? "";
  const ext = extname(clean);
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".avif") return "image/avif";
  if (ext === ".mp4" || ext === ".mov") return "video/mp4";
  if (ext === ".pdf") return "application/pdf";
  return "image/png";
}

function normalizeArtifactKey(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (trimmed.includes("/api/arquivos/raw?")) {
    try {
      const u = new URL(trimmed, "http://localhost");
      const p = u.searchParams.get("path");
      if (p) return p.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    } catch {
      // ignora URL inválida
    }
  }
  return trimmed.replace(/^\/+/, "");
}

/**
 * Extrai lista deduplicada de caminhos/URLs de artefatos a partir do JSON de resultado da tarefa.
 */
export function extractArtifactsFromTaskResult(result?: Record<string, unknown> | null): string[] {
  if (!result || typeof result !== "object") return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const pushVal = (val: unknown) => {
    if (typeof val !== "string") return;
    const clean = val.trim();
    if (!clean) return;
    const key = normalizeArtifactKey(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  for (const k of ["imagem_caminho", "caminho_relativo", "arte_url", "preview_url"]) {
    pushVal(result[k]);
  }
  if (Array.isArray(result.previews)) {
    for (const item of result.previews) pushVal(item);
  }
  if (Array.isArray(result.artefatos)) {
    for (const item of result.artefatos) pushVal(item);
  }
  return out;
}

/**
 * Converte caminhos/URLs de artefatos gerados em `AnexoChat[]` prontos para gravação e exibição no chat de rotinas.
 */
export function buildRoutineChatAnexosFromArtifacts(
  db: CriativoDatabase,
  artifacts: string[],
): AnexoChat[] {
  const out: AnexoChat[] = [];
  const seen = new Set<string>();
  for (const raw of artifacts) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const norm = normalizeArtifactKey(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);

    const row = db.connection
      .prepare(
        `SELECT arquivo_id, nome_original, caminho_relativo, mime_type, tamanho_bytes, tipo_uso
         FROM projecao_arquivos
         WHERE replace(caminho_relativo, '\\', '/') = ? OR arquivo_id = ?
         ORDER BY criado_em DESC
         LIMIT 1;`,
      )
      .get(norm, norm) as
      | {
          arquivo_id: string;
          nome_original: string;
          caminho_relativo: string;
          mime_type: string;
          tamanho_bytes: number;
          tipo_uso: string;
        }
      | undefined;

    if (row) {
      const rel = row.caminho_relativo.replace(/\\/g, "/");
      out.push({
        arquivo_id: row.arquivo_id,
        nome: row.nome_original,
        caminho_relativo: rel,
        url: `/api/arquivos/raw?path=${encodeURIComponent(rel)}`,
        mime_type: row.mime_type,
        tamanho_bytes: row.tamanho_bytes,
        tipo_uso:
          row.tipo_uso === "video" ? "video" : row.tipo_uso === "gerado" ? "gerado" : undefined,
      });
      continue;
    }

    const cleanTrim = raw.trim();
    const isHttpOrApi = /^(https?:|\/api\/|data:|blob:)/i.test(cleanTrim);
    const mimeType = inferMimeTypeFromPath(norm);
    out.push({
      arquivo_id: `rotina-art-${out.length + 1}`,
      nome: basename(norm) || "arte-gerada.png",
      caminho_relativo: norm,
      url: isHttpOrApi ? cleanTrim : `/api/arquivos/raw?path=${encodeURIComponent(norm)}`,
      mime_type: mimeType,
      tamanho_bytes: 0,
      tipo_uso: mimeType.startsWith("video/") ? "video" : "gerado",
    });
  }
  return out;
}

/**
 * Consolida anexos gerados pelo agente durante o turno da fila/rotina (tanto tools REST quanto MCP ACP/CLI).
 */
export function collectRunnerGeneratedMedia(params: {
  db: CriativoDatabase;
  providerConnection?: ProviderConnectionService;
  agenteId: string;
  threadId?: string | null;
  startedAtMs: number;
  existingArtifacts: string[];
}): {
  artifacts: string[];
  anexos: AnexoChat[];
  firstRelPath: string | null;
  firstUrl: string | null;
  firstArquivoId: string | null;
} {
  const anexos: AnexoChat[] = [];
  const effectiveThreadId = params.threadId || `main:${params.agenteId}`;
  const explicitPaths =
    params.providerConnection
      ?.getStudioMcpBridge?.()
      ?.consumeExplicitAttachments(params.agenteId, effectiveThreadId, params.startedAtMs) ?? null;

  syncTurnGeneratedMediaAttachments(
    params.db,
    params.agenteId,
    new Date(params.startedAtMs).toISOString(),
    anexos,
    explicitPaths,
  );

  const seen = new Set<string>();
  const artifacts: string[] = [];
  const pushArtifact = (val: string) => {
    const clean = val.trim();
    if (!clean) return;
    const key = normalizeArtifactKey(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    artifacts.push(clean);
  };

  for (const a of anexos) pushArtifact(a.caminho_relativo || a.url);
  for (const item of params.existingArtifacts) pushArtifact(item);

  const finalAnexos =
    anexos.length > 0 ? anexos : buildRoutineChatAnexosFromArtifacts(params.db, artifacts);
  const first = finalAnexos[0] ?? null;

  return {
    artifacts,
    anexos: finalAnexos,
    firstRelPath: first?.caminho_relativo ?? (artifacts[0] ? normalizeArtifactKey(artifacts[0]) : null),
    firstUrl: first?.url ?? artifacts[0] ?? null,
    firstArquivoId: first?.arquivo_id ?? null,
  };
}
