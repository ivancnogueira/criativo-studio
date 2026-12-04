import type { TaskAsyncOperationState, TarefaRegistro } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { FifoQueueManager } from "../queue/fifo-queue.ts";
import type { DeliverablePublisherService } from "../social/deliverable-publisher-service.ts";
import type { VaultService } from "../vault/vault-service.ts";
import type { StudioRoutesDeps } from "./routes/route-helpers.ts";
import {
  approveAndPublishTaskOp,
  validateApproveAndPublishPreconditions,
} from "./task-approval-publish.ts";
import {
  findCopywriterAgent,
  generateTaskCaptionWithCopywriterOp,
  type GenerateCaptionWithCopywriterDeps,
} from "./task-caption-helper.ts";
import type { WebSocketHub } from "./websocket-hub.ts";

const activeTaskOperations = new Map<string, Promise<void>>();

export interface StartAsyncTaskOperationResult {
  status: number;
  accepted?: boolean;
  tarefa?: TarefaRegistro;
  error?: string;
  code?: string;
}

function readActiveOperationFromTask(task: TarefaRegistro): TaskAsyncOperationState | null {
  const raw = (task.resultado ?? {}) as Record<string, unknown>;
  const op = raw.operacao_ativa;
  if (!op || typeof op !== "object" || Array.isArray(op)) return null;
  const candidate = op as Partial<TaskAsyncOperationState>;
  if (
    typeof candidate.tipo === "string" &&
    typeof candidate.status === "string" &&
    typeof candidate.etapa === "string" &&
    typeof candidate.mensagem === "string"
  ) {
    return candidate as TaskAsyncOperationState;
  }
  return null;
}

export function persistOperacaoAtiva(
  queue: FifoQueueManager,
  wsHub: WebSocketHub,
  tarefaId: string,
  op: TaskAsyncOperationState,
  extraResult?: Record<string, unknown>,
): TarefaRegistro | null {
  const current = queue.getTask(tarefaId);
  if (!current) return null;
  const prevResult = (current.resultado ?? {}) as Record<string, unknown>;
  const updated = queue.updateTaskStatus(current.tarefa_id, current.status, {
    ...prevResult,
    ...(extraResult ?? {}),
    operacao_ativa: op,
  });
  wsHub.broadcast("task:updated", {
    tarefa: updated,
    origem: op.tipo,
  });
  return updated;
}

export function startBackgroundTaskCaptionOp(
  deps: GenerateCaptionWithCopywriterDeps,
  existing: TarefaRegistro,
): StartAsyncTaskOperationResult {
  const existingOp = readActiveOperationFromTask(existing);
  if (
    activeTaskOperations.has(existing.tarefa_id) ||
    existingOp?.status === "executando"
  ) {
    return { status: 202, accepted: true, tarefa: existing };
  }

  const copywriter = findCopywriterAgent(deps.db);
  if (!copywriter) {
    return {
      status: 422,
      error: "Agente Copywriter não encontrado no estúdio para gerar a legenda.",
    };
  }
  if (!deps.captionGenerator && !deps.studioDeps) {
    return {
      status: 500,
      error: "Motor do Copywriter indisponível nesta rota.",
    };
  }

  const nowIso = new Date().toISOString();
  const initialOp: TaskAsyncOperationState = {
    tipo: "gerar_legenda",
    status: "executando",
    etapa: "gerando_copy",
    mensagem: "Gerando legenda com o Copywriter em segundo plano...",
    erro: null,
    iniciado_em: nowIso,
    atualizado_em: nowIso,
    concluido_em: null,
  };
  const initialTask =
    persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, initialOp) ?? existing;

  const job = (async () => {
    try {
      const freshTask = deps.queue.getTask(existing.tarefa_id) ?? initialTask;
      const resOp = await generateTaskCaptionWithCopywriterOp(deps, freshTask);
      const doneIso = new Date().toISOString();
      if (resOp.status >= 400 || !resOp.tarefa) {
        const failOp: TaskAsyncOperationState = {
          tipo: "gerar_legenda",
          status: "falha",
          etapa: "falha",
          mensagem: "Falha ao gerar legenda com o Copywriter.",
          erro: resOp.error ?? "Falha ao gerar legenda com o Copywriter.",
          iniciado_em: nowIso,
          atualizado_em: doneIso,
          concluido_em: doneIso,
        };
        persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, failOp);
        return;
      }

      const doneOp: TaskAsyncOperationState = {
        tipo: "gerar_legenda",
        status: "concluido",
        etapa: "concluido",
        mensagem: "Legenda gerada pelo Copywriter.",
        erro: null,
        iniciado_em: nowIso,
        atualizado_em: doneIso,
        concluido_em: doneIso,
      };
      persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, doneOp, {
        ...(resOp.legenda ? { legenda: resOp.legenda } : {}),
        ...(resOp.agente_id ? { legenda_agente_id: resOp.agente_id } : {}),
        legenda_origem: "copywriter",
        legenda_gerada_em: doneIso,
      });
    } catch (err) {
      const doneIso = new Date().toISOString();
      const failOp: TaskAsyncOperationState = {
        tipo: "gerar_legenda",
        status: "falha",
        etapa: "falha",
        mensagem: "Falha inesperada ao gerar legenda com o Copywriter.",
        erro:
          err instanceof Error
            ? err.message
            : "Falha inesperada ao gerar legenda com o Copywriter.",
        iniciado_em: nowIso,
        atualizado_em: doneIso,
        concluido_em: doneIso,
      };
      persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, failOp);
    } finally {
      activeTaskOperations.delete(existing.tarefa_id);
    }
  })();

  activeTaskOperations.set(existing.tarefa_id, job);
  return {
    status: 202,
    accepted: true,
    tarefa: initialTask,
  };
}

export function startBackgroundTaskPublishOp(
  deps: {
    db: CriativoDatabase;
    wsHub: WebSocketHub;
    queue: FifoQueueManager;
    vault: VaultService;
    studioDeps?: StudioRoutesDeps;
    deliverablePublisher?: DeliverablePublisherService;
    workspaceRoot?: string;
    publicBaseUrl?: string | null;
    fetchImpl?: FetchLike;
    containerPollIntervalMs?: number;
  },
  existing: TarefaRegistro,
  opts?: { caption?: string | null },
): StartAsyncTaskOperationResult {
  const existingOp = readActiveOperationFromTask(existing);
  if (
    activeTaskOperations.has(existing.tarefa_id) ||
    existingOp?.status === "executando"
  ) {
    return { status: 202, accepted: true, tarefa: existing };
  }

  const precheck = validateApproveAndPublishPreconditions(deps, existing, opts);
  if (!("ok" in precheck)) {
    return {
      status: precheck.status,
      error: precheck.error,
      ...(precheck.code ? { code: precheck.code } : {}),
    };
  }

  const nowIso = new Date().toISOString();
  const initialOp: TaskAsyncOperationState = {
    tipo: "publicar_instagram",
    status: "executando",
    etapa: "iniciando",
    mensagem: "Preparando publicação no Instagram em segundo plano...",
    erro: null,
    iniciado_em: nowIso,
    atualizado_em: nowIso,
    concluido_em: null,
  };
  const initialTask =
    persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, initialOp) ?? existing;

  const job = (async () => {
    try {
      const freshTask = deps.queue.getTask(existing.tarefa_id) ?? initialTask;
      const resOp = await approveAndPublishTaskOp(deps, freshTask, {
        caption: opts?.caption,
        onProgress: (etapa, mensagem) => {
          const stepIso = new Date().toISOString();
          persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, {
            tipo: "publicar_instagram",
            status: "executando",
            etapa,
            mensagem,
            erro: null,
            iniciado_em: nowIso,
            atualizado_em: stepIso,
            concluido_em: null,
          });
        },
      });
      if (resOp.status >= 400) {
        const doneIso = new Date().toISOString();
        persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, {
          tipo: "publicar_instagram",
          status: "falha",
          etapa: "falha",
          mensagem: "Falha ao publicar no Instagram.",
          erro: resOp.error ?? "Falha ao publicar a arte na Meta Graph API.",
          iniciado_em: nowIso,
          atualizado_em: doneIso,
          concluido_em: doneIso,
        });
      }
    } catch (err) {
      const doneIso = new Date().toISOString();
      persistOperacaoAtiva(deps.queue, deps.wsHub, existing.tarefa_id, {
        tipo: "publicar_instagram",
        status: "falha",
        etapa: "falha",
        mensagem: "Falha inesperada na publicação no Instagram.",
        erro:
          err instanceof Error
            ? err.message
            : "Falha inesperada na publicação no Instagram.",
        iniciado_em: nowIso,
        atualizado_em: doneIso,
        concluido_em: doneIso,
      });
    } finally {
      activeTaskOperations.delete(existing.tarefa_id);
    }
  })();

  activeTaskOperations.set(existing.tarefa_id, job);
  return {
    status: 202,
    accepted: true,
    tarefa: initialTask,
  };
}
