import type { RoutineOwnerKind, TaskAsyncOperationState, TarefaRegistro } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import { resolveMetaCredentials } from "../engine/tools/meta-insights.ts";
import { metaPublishTool } from "../engine/tools/meta-publish.ts";
import type { FifoQueueManager } from "../queue/fifo-queue.ts";
import type { DeliverablePublisherService } from "../social/deliverable-publisher-service.ts";
import type { VaultService } from "../vault/vault-service.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import { resolveVerifiedPublishCaption } from "./task-caption-helper.ts";
import type { WebSocketHub } from "./websocket-hub.ts";

interface RoutineRunCancelledRow {
  execucao_id: string;
  rotina_id: string;
  owner_kind: RoutineOwnerKind;
  owner_id: string;
  silenciada: number;
  rotina_nome: string;
}

export function reconcileCancelledRoutineRunOp(
  deps: { db: CriativoDatabase; wsHub: WebSocketHub },
  tarefaId: string,
): number {
  const rows = deps.db.connection
    .prepare(
      `
      SELECT execucao_id, rotina_id, owner_kind, owner_id, silenciada, rotina_nome
      FROM projecao_rotina_execucoes
      WHERE tarefa_id = ? AND status IN ('queued', 'running', 'needs-attention');
    `,
    )
    .all(tarefaId) as unknown as RoutineRunCancelledRow[];

  if (rows.length === 0) return 0;

  const agora = new Date().toISOString();
  deps.db.connection
    .prepare(
      `
      UPDATE projecao_rotina_execucoes
      SET status = 'cancelled',
          erro = COALESCE(erro, 'Cancelado manualmente pelo usuário.'),
          atualizado_em = ?
      WHERE tarefa_id = ? AND status IN ('queued', 'running', 'needs-attention');
    `,
    )
    .run(agora, tarefaId);

  for (const row of rows) {
    deps.wsHub.broadcast("routine:run_updated", {
      rotina_id: row.rotina_id,
      execucao_id: row.execucao_id,
      owner_kind: row.owner_kind,
      owner_id: row.owner_id,
      status: "cancelled",
      silenciada: Boolean(row.silenciada),
      target_canal_id: null,
      rotina_nome: row.rotina_nome,
    });
  }
  return rows.length;
}

function canonicalMediaDedupKey(raw: string): string {
  const clean = raw.trim();
  if (/^(https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?)?\/api\/arquivos\/raw/i.test(clean)) {
    try {
      const u = new URL(clean, "http://127.0.0.1");
      const qPath = u.searchParams.get("path");
      if (qPath) return qPath.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    } catch {
      // fallback abaixo
    }
  }
  return clean.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").toLowerCase();
}

function collectMediaUrls(existing: TarefaRegistro): string[] {
  const resultado = (existing.resultado ?? {}) as Record<string, unknown>;
  const payload = (existing.payload ?? {}) as Record<string, unknown>;
  const out: string[] = [];
  const seenKeys = new Set<string>();
  const pushUnique = (val: unknown): void => {
    if (typeof val !== "string") return;
    const clean = val.trim();
    if (!clean) return;
    const key = canonicalMediaDedupKey(clean);
    if (/\.(md|markdown|txt|json|csv|pdf|yml|yaml|html|htm|xml|docx?|xlsx?|pptx?)(\?|#|$)/i.test(key)) {
      return;
    }
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    out.push(clean);
  };

  for (const key of ["imagem_caminho", "caminho_relativo"]) {
    pushUnique(resultado[key]);
  }
  if (Array.isArray(resultado.previews)) {
    for (const item of resultado.previews) pushUnique(item);
  }
  for (const key of ["arte_url", "preview_url"]) {
    pushUnique(resultado[key]);
  }
  for (const key of ["imagem_caminho", "caminho_relativo"]) {
    pushUnique(payload[key]);
  }
  if (Array.isArray(payload.media_urls)) {
    for (const item of payload.media_urls) pushUnique(item);
  }
  for (const key of ["arte_url", "preview_url"]) {
    pushUnique(payload[key]);
  }
  return out;
}

function resolvePublishMediaType(
  existing: TarefaRegistro,
  mediaUrls: string[],
): "IMAGE" | "CAROUSEL" | "REELS" | "STORIES" {
  if (mediaUrls.length >= 2) return "CAROUSEL";
  const first = (mediaUrls[0] ?? "").toLowerCase();
  const tipo = String(existing.tipo ?? "").toLowerCase();
  if (tipo.includes("reel") || /\.(mp4|mov|m4v)(\?|#|$)/i.test(first)) {
    return "REELS";
  }
  if (tipo.includes("stor")) {
    return "STORIES";
  }
  return "IMAGE";
}

export interface ApproveAndPublishResult {
  status: number;
  tarefa?: TarefaRegistro;
  published: boolean;
  permalink?: string | null;
  media_id?: string | null;
  note?: string;
  error?: string;
  code?: string;
}

export interface ApproveAndPublishPrecheckOk {
  ok: true;
  mediaUrls: string[];
  existingPermalink: string | null;
  mediaType: "IMAGE" | "CAROUSEL" | "REELS" | "STORIES";
  verifiedCaption: string | null;
}

export type ApproveAndPublishPrecheckResult =
  | ApproveAndPublishPrecheckOk
  | ApproveAndPublishResult;

export function validateApproveAndPublishPreconditions(
  deps: { vault: VaultService },
  existing: TarefaRegistro,
  opts?: { caption?: string | null },
): ApproveAndPublishPrecheckResult {
  const mediaUrls = collectMediaUrls(existing);
  const existingPermalink =
    typeof existing.resultado?.permalink === "string" &&
    existing.resultado.permalink.trim().length > 0
      ? existing.resultado.permalink.trim()
      : null;

  if (mediaUrls.length > 0 && !existingPermalink) {
    const creds = resolveMetaCredentials(deps.vault);
    if (!creds.configured) {
      return {
        status: 422,
        published: false,
        error:
          "Credenciais do Instagram/Meta não configuradas no Cofre. Configure Token de Acesso e Account ID para publicar.",
      };
    }

    const mediaType = resolvePublishMediaType(existing, mediaUrls);
    const verifiedCaption = resolveVerifiedPublishCaption(existing, opts?.caption);
    if (mediaType !== "STORIES" && !verifiedCaption) {
      return {
        status: 422,
        published: false,
        code: "CAPTION_REQUIRED",
        error:
          "Esta arte ainda está sem legenda pronta para o Instagram (o texto do seu pedido não é usado como legenda). Clique em 'Gerar Legenda com Copywriter' ou escreva uma legenda antes de publicar.",
      };
    }
    return { ok: true, mediaUrls, existingPermalink, mediaType, verifiedCaption };
  }

  return {
    ok: true,
    mediaUrls,
    existingPermalink,
    mediaType: resolvePublishMediaType(existing, mediaUrls),
    verifiedCaption: null,
  };
}

export async function approveAndPublishTaskOp(
  deps: {
    db: CriativoDatabase;
    wsHub: WebSocketHub;
    queue: FifoQueueManager;
    vault: VaultService;
    deliverablePublisher?: DeliverablePublisherService;
    workspaceRoot?: string;
    publicBaseUrl?: string | null;
    fetchImpl?: FetchLike;
    containerPollIntervalMs?: number;
  },
  existing: TarefaRegistro,
  opts?: {
    caption?: string | null;
    onProgress?: (
      etapa: "hospedando_midia" | "criando_container" | "processando_meta" | "publicando",
      mensagem: string,
    ) => void;
  },
): Promise<ApproveAndPublishResult> {
  const precheck = validateApproveAndPublishPreconditions(deps, existing, opts);
  if (!("ok" in precheck)) {
    return precheck;
  }
  const { mediaUrls, existingPermalink, mediaType, verifiedCaption } = precheck;

  if (mediaUrls.length > 0 && !existingPermalink) {
    try {
      const pubRes = await metaPublishTool(
        {
          media_type: mediaType,
          media_urls: mediaUrls,
          caption: verifiedCaption ?? "",
          approved_by_human: true,
        },
        {
          vault: deps.vault,
          db: deps.db,
          deliverablePublisher: deps.deliverablePublisher,
          workspaceRoot: deps.workspaceRoot,
          publicBaseUrl: deps.publicBaseUrl,
          fetchImpl: deps.fetchImpl,
          containerPollIntervalMs: deps.containerPollIntervalMs,
          onProgress: opts?.onProgress,
        },
      );

      const nowIso = new Date().toISOString();
      const prevRes = (existing.resultado ?? {}) as Record<string, unknown>;
      const prevOp = prevRes.operacao_ativa as TaskAsyncOperationState | undefined;
      const doneOp: TaskAsyncOperationState | null = prevOp
        ? {
            tipo: "publicar_instagram",
            status: "concluido",
            etapa: "concluido",
            mensagem: "Publicado no Instagram com sucesso!",
            erro: null,
            iniciado_em: prevOp.iniciado_em ?? nowIso,
            atualizado_em: nowIso,
            concluido_em: nowIso,
          }
        : null;

      const updated = deps.queue.updateTaskStatus(existing.tarefa_id, "concluido", {
        ...prevRes,
        ...(verifiedCaption ? { legenda: verifiedCaption } : {}),
        ...(doneOp ? { operacao_ativa: doneOp } : {}),
        aprovado: true,
        aprovado_em: nowIso,
        publicado: pubRes.published,
        media_id: pubRes.media_id,
        permalink: pubRes.permalink,
      });

      deps.wsHub.broadcast("task:updated", {
        tarefa: updated,
        origem: "publish",
      });
      deps.wsHub.broadcast("task:completed", {
        tarefa_id: updated.tarefa_id,
        permalink_instagram: pubRes.permalink,
        tempo_total_ms: 0,
      });

      return {
        status: 200,
        tarefa: updated,
        published: Boolean(pubRes.published),
        permalink: pubRes.permalink,
        media_id: pubRes.media_id,
      };
    } catch (err) {
      return {
        status: 422,
        published: false,
        error:
          err instanceof Error
            ? err.message
            : "Falha ao publicar a arte na Meta Graph API.",
      };
    }
  }

  const nowIso = new Date().toISOString();
  const prevRes = (existing.resultado ?? {}) as Record<string, unknown>;
  const prevOp = prevRes.operacao_ativa as TaskAsyncOperationState | undefined;
  const doneOp: TaskAsyncOperationState | null = prevOp
    ? {
        tipo: "publicar_instagram",
        status: "concluido",
        etapa: "concluido",
        mensagem: existingPermalink
          ? "Publicado no Instagram com sucesso!"
          : "Tarefa aprovada e concluída!",
        erro: null,
        iniciado_em: prevOp.iniciado_em ?? nowIso,
        atualizado_em: nowIso,
        concluido_em: nowIso,
      }
    : null;

  const updated = deps.queue.updateTaskStatus(existing.tarefa_id, "concluido", {
    ...prevRes,
    ...(doneOp ? { operacao_ativa: doneOp } : {}),
    aprovado: true,
    aprovado_em: nowIso,
  });
  deps.wsHub.broadcast("task:updated", {
    tarefa: updated,
    origem: "publish",
  });
  deps.wsHub.broadcast("task:completed", {
    tarefa_id: updated.tarefa_id,
    permalink_instagram: existingPermalink,
    tempo_total_ms: 0,
  });

  return {
    status: 200,
    tarefa: updated,
    published: Boolean(existingPermalink),
    permalink: existingPermalink,
    note:
      mediaUrls.length === 0
        ? "Tarefa aprovada sem mídia anexada para publicação automática na Meta."
        : undefined,
  };
}
