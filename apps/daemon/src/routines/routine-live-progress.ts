import type { PassoChat } from "@criativo/contracts";
import type { WebSocketHub } from "../server/websocket-hub.ts";

export interface RoutineLiveProgressContext {
  wsHub?: WebSocketHub;
  canalId: string;
  agenteId: string | null;
  turnoId: string;
  rotinaId?: string | null;
  execucaoId: string;
  rotinaNome?: string | null;
}

export interface RoutineLiveProgressEmitter {
  emitStarted: () => void;
  emitDelta: (delta: string) => void;
  emitToolStep: (step: {
    id: string;
    toolName: string;
    title: string;
    status: "executando" | "concluido" | "erro";
    duracaoMs?: number;
    details?: string;
  }) => void;
  emitStep: (step: PassoChat, statusMsg?: string) => void;
  emitFinished: (statusMsg?: string) => void;
  emitError: (errMsg: string) => void;
}

/**
 * Emissor dedicado de eventos `chat:progress` com metadados de rotina (`origem: "rotina"`),
 * permitindo exibir etapas e texto ao vivo dentro do chat durante qualquer execução CLI/ACP/API.
 */
export function createRoutineLiveProgressFromTask(
  wsHub: WebSocketHub | undefined,
  tarefa: { tarefa_id: string; agente_id: string | null; titulo?: string | null },
  agenteId: string,
  payloadRec: Record<string, unknown>,
): RoutineLiveProgressEmitter | null {
  const execucaoId = typeof payloadRec.rotina_execucao_id === "string" ? payloadRec.rotina_execucao_id : null;
  const canalId = typeof payloadRec.target_canal_id === "string" ? payloadRec.target_canal_id : null;
  if (!execucaoId || !canalId) return null;
  const rotinaId = typeof payloadRec.rotina_id === "string" ? payloadRec.rotina_id : null;
  const rotinaNome = typeof payloadRec.rotina_nome === "string" ? payloadRec.rotina_nome : tarefa.titulo || "Rotina";
  return createRoutineLiveProgressEmitter({
    wsHub,
    canalId,
    agenteId: tarefa.agente_id ?? agenteId,
    turnoId: tarefa.tarefa_id,
    rotinaId,
    execucaoId,
    rotinaNome,
  });
}

export function createRoutineLiveProgressEmitter(
  ctx: RoutineLiveProgressContext,
): RoutineLiveProgressEmitter {
  const baseFields = {
    canal_id: ctx.canalId,
    agente_id: ctx.agenteId,
    turno_id: ctx.turnoId,
    origem: "rotina" as const,
    rotina_id: ctx.rotinaId ?? null,
    rotina_execucao_id: ctx.execucaoId,
    rotina_nome: ctx.rotinaNome ?? null,
  };

  return {
    emitStarted: () => {
      ctx.wsHub?.broadcast("chat:progress", {
        ...baseFields,
        fase: "iniciado",
        mensagem_status: ctx.rotinaNome
          ? `Executando rotina: ${ctx.rotinaNome}`
          : "Executando rotina agendada...",
      });
    },
    emitDelta: (delta: string) => {
      if (!delta) return;
      ctx.wsHub?.broadcast("chat:progress", {
        ...baseFields,
        fase: "chunk",
        delta,
      });
    },
    emitToolStep: (step) => {
      ctx.wsHub?.broadcast("chat:progress", {
        ...baseFields,
        fase: "etapa",
        mensagem_status: step.title,
        step: {
          id: step.id,
          ferramenta: step.toolName,
          titulo: step.title,
          status: step.status,
          ...(typeof step.duracaoMs === "number" ? { duracao_ms: step.duracaoMs } : {}),
          ...(step.details ? { detalhes: step.details } : {}),
        },
      });
    },
    emitStep: (step, statusMsg) => {
      ctx.wsHub?.broadcast("chat:progress", {
        ...baseFields,
        fase: "etapa",
        mensagem_status: statusMsg ?? step.titulo,
        step,
      });
    },
    emitFinished: (statusMsg) => {
      ctx.wsHub?.broadcast("chat:progress", {
        ...baseFields,
        fase: "concluido",
        mensagem_status: statusMsg ?? "Rotina concluída",
      });
    },
    emitError: (errMsg) => {
      ctx.wsHub?.broadcast("chat:progress", {
        ...baseFields,
        fase: "erro",
        mensagem_status: errMsg.slice(0, 180),
      });
    },
  };
}
