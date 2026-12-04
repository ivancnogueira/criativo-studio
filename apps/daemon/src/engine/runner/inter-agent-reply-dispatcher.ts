import { randomUUID } from "node:crypto";
import type { MensagemChat } from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import type { QueueControlsService } from "../../queue/queue-controls-service.ts";
import type { WebSocketHub } from "../../server/websocket-hub.ts";
import type { StudioRoutesDeps } from "../../server/routes/route-helpers.ts";
import type { Phase14ToolServices } from "../../server/tools/phase14-tools-schema.ts";
import { syncCaptionToActiveApprovalTask } from "../../server/task-caption-helper.ts";
import { DIRECTOR_AGENT_IDS } from "./agent-prompts-catalog.ts";
import {
  formatInterAgentReturnMarkdown,
  MAX_INTER_AGENT_HOP_DEPTH,
  type CanalMensagemRow,
  type HandoffBus,
} from "./handoff-bus.ts";

export interface InterAgentTurnExecutorFn {
  (params: {
    deps: StudioRoutesDeps;
    agente: {
      agente_id: string;
      nome: string;
      papel: string;
      modelo_padrao: string;
      config_json: string;
      backup_models_json?: string | null;
    };
    userPrompt: string;
    threadId?: string | null;
    turnoId: string;
    signal?: AbortSignal;
    isHandoff?: boolean;
    hopDepth?: number;
    originalUserPrompt?: string;
    respostaParaMensagemId?: string | null;
    extraMetadados?: Record<string, unknown>;
  }): Promise<{ agentMsg: MensagemChat }>;
}

export interface InterAgentDispatcherDeps {
  db: CriativoDatabase;
  wsHub: WebSocketHub;
  handoffBus: HandoffBus;
  queueControls: QueueControlsService;
  getPhase14Services: () => Phase14ToolServices;
  buildTurnDeps: () => StudioRoutesDeps;
  executeTurn: InterAgentTurnExecutorFn;
  isBaseAgentBusy: (agId: string) => { busy: boolean; policy: "steer" | "queue" };
}

type AgentRowRecord = {
  agente_id: string;
  nome: string;
  papel: string;
  modelo_padrao: string;
  config_json: string;
  backup_models_json?: string | null;
};

export function resolveOriginCanalId(threadOrigemId: string | null | undefined, fallbackSenderId: string): string {
  const raw = (threadOrigemId ?? "").trim();
  if (!raw) return `agente:${fallbackSenderId}`;
  if (raw.startsWith("agente:") || raw.startsWith("canal-") || raw.startsWith("thread:")) {
    return raw;
  }
  if (raw.startsWith("main:")) {
    return `agente:${raw.slice(5)}`;
  }
  return `thread:${raw}`;
}

export function resolveOriginThreadId(threadOrigemId: string | null | undefined, senderAgentId: string): string {
  const raw = (threadOrigemId ?? "").trim();
  if (!raw) return `main:${senderAgentId}`;
  if (raw.startsWith("thread:")) return raw.slice(7);
  if (raw.startsWith("agente:")) return `main:${raw.slice(7)}`;
  if (raw.startsWith("canal-")) return `main:${senderAgentId}`;
  return raw;
}

export function createInterAgentDispatcher(deps: InterAgentDispatcherDeps) {
  const activeRecipientCounts = new Map<string, number>();
  const activeAbortsByChain = new Map<
    string,
    { controller: AbortController; senderId: string; recipientId: string }
  >();
  const activeHopDepthByThread = new Map<string, number>();

  const loadAgentRow = (agenteId: string): AgentRowRecord | undefined =>
    deps.db.connection
      .prepare("SELECT * FROM projecao_agentes WHERE agente_id = ? LIMIT 1;")
      .get(agenteId) as AgentRowRecord | undefined;

  const isInterAgentBusy = (agenteId: string): { busy: boolean; policy: "steer" | "queue" } => {
    const base = deps.isBaseAgentBusy(agenteId);
    const runningHere = (activeRecipientCounts.get(agenteId) ?? 0) > 0;
    return {
      busy: base.busy || runningHere,
      policy: base.policy,
    };
  };

  const getActiveHopDepth = (agenteId: string, threadId?: string | null): number | undefined => {
    const key = `${agenteId}::${threadId ?? `main:${agenteId}`}`;
    return activeHopDepthByThread.get(key);
  };

  const cancelChainsInvolvingAgent = (targetAgentId: string, callerAgentId?: string): number => {
    let abortedCount = 0;
    for (const [msgId, entry] of activeAbortsByChain.entries()) {
      const matchesTarget =
        entry.recipientId === targetAgentId && (!callerAgentId || entry.senderId === callerAgentId);
      const matchesChildOfTarget = entry.senderId === targetAgentId;
      if ((matchesTarget || matchesChildOfTarget) && !entry.controller.signal.aborted) {
        entry.controller.abort(
          new Error(
            callerAgentId
              ? `Cadeia inter-agente interrompida por @${callerAgentId}.`
              : "Cadeia inter-agente interrompida.",
          ),
        );
        deps.wsHub.broadcast("agent:message_updated", {
          mensagem_id: msgId,
          de_agente_id: entry.senderId,
          para_agente_id: entry.recipientId,
          status: "interrompida",
        });
        abortedCount += 1;
      }
    }
    return abortedCount;
  };

  const handleSteerMessage = (recipientId: string, row: CanalMensagemRow): void => {
    const notice = `[Aviso sem bloqueio de @${row.de_agente_id} — ID ${row.mensagem_id}]: ${row.conteudo}`;
    deps.queueControls.pushSteerNotice(recipientId, null, notice);
    deps.wsHub.broadcast("agent:message_updated", {
      mensagem_id: row.mensagem_id,
      de_agente_id: row.de_agente_id,
      para_agente_id: recipientId,
      canal_origem_id: resolveOriginCanalId(row.thread_origem_id, row.de_agente_id),
      status: "entregue_steer",
      resumo: row.conteudo.slice(0, 140),
    });
  };

  const runDispatchNow = async (
    recipientId: string,
    row: CanalMensagemRow,
    nextHopDepth: number,
  ): Promise<void> => {
    const targetAg = loadAgentRow(recipientId);
    if (!targetAg) return;

    const originCanalId = resolveOriginCanalId(row.thread_origem_id, row.de_agente_id);
    const maxRounds = deps.handoffBus.getMaxReviewRounds(row.de_agente_id, recipientId);
    const reviewRound = Math.max(
      1,
      deps.handoffBus.countExchangeRounds(row.de_agente_id, recipientId, row.thread_origem_id ?? null),
    );
    const peerRole: "director" | "specialist" = DIRECTOR_AGENT_IDS.has(recipientId)
      ? "director"
      : "specialist";

    if (nextHopDepth > MAX_INTER_AGENT_HOP_DEPTH) {
      deps.wsHub.broadcast("agent:message_updated", {
        mensagem_id: row.mensagem_id,
        de_agente_id: row.de_agente_id,
        para_agente_id: recipientId,
        canal_origem_id: originCanalId,
        status: "interrompida",
        resumo: "Profundidade máxima de delegação entre agentes atingida.",
      });
      return;
    }

    const abortCtrl = new AbortController();
    activeAbortsByChain.set(row.mensagem_id, {
      controller: abortCtrl,
      senderId: row.de_agente_id,
      recipientId,
    });
    activeRecipientCounts.set(recipientId, (activeRecipientCounts.get(recipientId) ?? 0) + 1);
    const senderAgForInbound = loadAgentRow(row.de_agente_id);
    const recipientCanalId = `agente:${recipientId}`;
    const recipientThreadId = `main:${recipientId}`;
    const inboundTurnId = `ia-${randomUUID().slice(0, 8)}`;
    const hopKey = `${recipientId}::${recipientThreadId}`;
    activeHopDepthByThread.set(hopKey, nextHopDepth);

    deps.wsHub.broadcast("chat:progress", {
      canal_id: recipientCanalId,
      agente_id: recipientId,
      turno_id: inboundTurnId,
      fase: "iniciado",
      mensagem_status: `${senderAgForInbound?.nome ?? row.de_agente_id} acionou este especialista...`,
    });
    deps.wsHub.broadcast("agent:message_updated", {
      mensagem_id: row.mensagem_id,
      de_agente_id: row.de_agente_id,
      para_agente_id: recipientId,
      canal_origem_id: originCanalId,
      status: "executando",
      review_round: reviewRound,
      max_review_rounds: maxRounds,
      peer_role: peerRole,
    });

    try {
      let artefatosList: string[] = [];
      try {
        const parsedArt = JSON.parse(row.artefatos_json || "[]") as unknown;
        if (Array.isArray(parsedArt)) {
          artefatosList = parsedArt.filter((v): v is string => typeof v === "string");
        }
      } catch {
        artefatosList = [];
      }

      const expectsText =
        row.expects_reply === 1
          ? `Rodada ${reviewRound}/${maxRounds}. Execute dentro da sua especialidade e comece sua resposta com \`Status: concluido | parcial | bloqueado\`, listando arquivos reais gerados.`
          : "Aviso informativo (`expectsReply: false`): registre/aproveite no seu contexto e NÃO responda com mensagens de cortesia.";
      const artBlock =
        artefatosList.length > 0
          ? `\nArquivos/artefatos anexados: ${artefatosList.join(", ")}`
          : "";

      const senderLabel = senderAgForInbound
        ? `${senderAgForInbound.nome} (@${row.de_agente_id})`
        : `@${row.de_agente_id}`;
      const inboundMsgId = `msg-in-${randomUUID()}`;
      const inboundIso = new Date().toISOString();
      const inboundMarkdown = `📩 **Solicitação recebida de ${senderLabel} (Rodada ${reviewRound}/${maxRounds}):**\n\n${row.conteudo}${artBlock}`;
      const inboundMeta = {
        inter_agent: {
          mensagem_id: row.mensagem_id,
          de_agente_id: row.de_agente_id,
          de_agente_nome: senderAgForInbound?.nome ?? row.de_agente_id,
          para_agente_id: recipientId,
          status: "executando",
          review_round: reviewRound,
          max_review_rounds: maxRounds,
          peer_role: peerRole,
        },
      };
      deps.db.connection
        .prepare(
          `INSERT INTO projecao_conversas_chat (
            mensagem_id, canal_id, agente_id, autor, autor_nome,
            conteudo_markdown, anexos_json, steps_json, tarefa_id,
            lida, criado_em, thread_id, item_type, status, resposta_para_mensagem_id, metadados_json
          ) VALUES (?, ?, ?, 'agente', ?, ?, '[]', '[]', NULL, 0, ?, ?, 'mensagem', 'completed', NULL, ?);`,
        )
        .run(
          inboundMsgId,
          recipientCanalId,
          row.de_agente_id,
          senderLabel,
          inboundMarkdown,
          inboundIso,
          recipientThreadId,
          JSON.stringify(inboundMeta),
        );
      deps.wsHub.broadcast("chat:message", {
        canal_id: recipientCanalId,
        agente_id: row.de_agente_id,
        mensagem: {
          mensagem_id: inboundMsgId,
          canal_id: recipientCanalId,
          agente_id: row.de_agente_id,
          autor: "agente",
          autor_nome: senderLabel,
          conteudo_markdown: inboundMarkdown,
          anexos: [],
          steps: [],
          thread_id: recipientThreadId,
          item_type: "mensagem",
          status: "completed",
          metadados: inboundMeta,
          lida: false,
          criado_em: inboundIso,
        },
      });

      const promptParaDestinatario = [
        `[Solicitação de agência de @${row.de_agente_id} — ID: ${row.mensagem_id}]`,
        row.conteudo,
        artBlock,
        expectsText,
      ]
        .filter(Boolean)
        .join("\n\n");

      const turnOut = await deps.executeTurn({
        deps: deps.buildTurnDeps(),
        agente: targetAg,
        userPrompt: promptParaDestinatario,
        threadId: recipientThreadId,
        turnoId: inboundTurnId,
        signal: abortCtrl.signal,
        isHandoff: true,
        hopDepth: nextHopDepth,
        originalUserPrompt: row.conteudo,
      });

      if (row.expects_reply !== 1 || !row.thread_origem_id || abortCtrl.signal.aborted) {
        deps.wsHub.broadcast("agent:message_updated", {
          mensagem_id: row.mensagem_id,
          de_agente_id: row.de_agente_id,
          para_agente_id: recipientId,
          canal_origem_id: originCanalId,
          status: abortCtrl.signal.aborted ? "interrompida" : "respondida",
          review_round: reviewRound,
          max_review_rounds: maxRounds,
          peer_role: peerRole,
          resumo: turnOut.agentMsg.conteudo_markdown.slice(0, 160),
        });
        return;
      }

      deps.handoffBus.markRequestAnswered(row.mensagem_id);
      const turnDeps = deps.buildTurnDeps();
      if (
        recipientId === "copywriter" ||
        /saidas\/copy\/|legenda/i.test(turnOut.agentMsg.conteudo_markdown)
      ) {
        syncCaptionToActiveApprovalTask({
          db: deps.db,
          queue: turnDeps.queue,
          wsHub: deps.wsHub,
          workspaceRoot: turnDeps.workspaceRoot ?? process.cwd(),
          targetAgentId: row.de_agente_id,
          sourceAgentId: recipientId,
          markdown: turnOut.agentMsg.conteudo_markdown,
          anexos: turnOut.agentMsg.anexos,
          tarefaIdHint: row.tarefa_id,
          fromCopywriter: recipientId === "copywriter",
        });
      }
      const returnMsgId = `msg-${randomUUID()}`;
      const returnIso = new Date().toISOString();
      const returnMarkdown = formatInterAgentReturnMarkdown(
        targetAg.nome,
        recipientId,
        turnOut.agentMsg.conteudo_markdown,
        turnOut.agentMsg.anexos,
      );
      const interAgentMeta = {
        inter_agent: {
          mensagem_id: row.mensagem_id,
          de_agente_id: recipientId,
          de_agente_nome: targetAg.nome,
          para_agente_id: row.de_agente_id,
          status: "respondida",
          review_round: reviewRound,
          max_review_rounds: maxRounds,
          peer_role: peerRole,
        },
      };

      deps.db.connection
        .prepare(
          `INSERT INTO projecao_conversas_chat (
            mensagem_id, canal_id, agente_id, autor, autor_nome,
            conteudo_markdown, anexos_json, steps_json, tarefa_id,
            lida, criado_em, thread_id, item_type, status, resposta_para_mensagem_id, metadados_json
          ) VALUES (?, ?, ?, 'agente', ?, ?, ?, '[]', NULL, 1, ?, ?, 'mensagem', 'completed', ?, ?);`,
        )
        .run(
          returnMsgId,
          originCanalId,
          recipientId,
          targetAg.nome,
          returnMarkdown,
          JSON.stringify(turnOut.agentMsg.anexos ?? []),
          returnIso,
          row.thread_origem_id,
          row.mensagem_id,
          JSON.stringify(interAgentMeta),
        );

      deps.wsHub.broadcast("chat:message", {
        canal_id: originCanalId,
        agente_id: recipientId,
        mensagem: {
          mensagem_id: returnMsgId,
          canal_id: originCanalId,
          agente_id: recipientId,
          autor: "agente",
          autor_nome: targetAg.nome,
          conteudo_markdown: returnMarkdown,
          anexos: turnOut.agentMsg.anexos ?? [],
          steps: [],
          thread_id: row.thread_origem_id,
          item_type: "mensagem",
          status: "completed",
          resposta_para_mensagem_id: row.mensagem_id,
          metadados: interAgentMeta,
          lida: true,
          criado_em: returnIso,
        },
      });

      deps.wsHub.broadcast("agent:message_updated", {
        mensagem_id: row.mensagem_id,
        de_agente_id: row.de_agente_id,
        para_agente_id: recipientId,
        canal_origem_id: originCanalId,
        status: "respondida",
        review_round: reviewRound,
        max_review_rounds: maxRounds,
        peer_role: peerRole,
        resumo: turnOut.agentMsg.conteudo_markdown.slice(0, 180),
      });

      // Auto-despertar bidirecional 1-para-1 do solicitante (fora de canais de grupo, onde o próprio canal coordena rodadas)
      const senderAg = loadAgentRow(row.de_agente_id);
      const shouldWakeSender =
        Boolean(senderAg) &&
        !originCanalId.startsWith("canal-") &&
        nextHopDepth + 1 <= MAX_INTER_AGENT_HOP_DEPTH &&
        !abortCtrl.signal.aborted;

      if (shouldWakeSender && senderAg) {
        const pendingPeers = deps.handoffBus.listPendingOutgoingRequests(
          row.de_agente_id,
          row.thread_origem_id,
        );
        const generatedFiles = (turnOut.agentMsg.anexos ?? [])
          .map((a) => a.caminho_relativo || a.nome)
          .filter((v): v is string => Boolean(v && v.trim()));
        const pendingSummary =
          pendingPeers.length > 0
            ? `Colegas ainda trabalhando em paralelo nesta solicitação: ${pendingPeers.map((p) => `@${p.para_agente_id}`).join(", ")}.`
            : "Nenhum outro colega desta cadeia permanece pendente.";
        const wakePrompt = [
          `[Retorno de colega na agência — @${recipientId} (${targetAg.nome})]`,
          `Solicitação original ID: ${row.mensagem_id} · Rodada de revisão ${reviewRound}/${maxRounds}.`,
          generatedFiles.length > 0
            ? `Arquivos/entregas anexados pelo colega: ${generatedFiles.join(", ")}`
            : "Arquivos/entregas anexados pelo colega: nenhum anexo direto retornado.",
          `Conteúdo entregue por @${recipientId}:\n${turnOut.agentMsg.conteudo_markdown}`,
          pendingSummary,
          [
            "DECISÃO DE ORQUESTRAÇÃO E REVISÃO:",
            `1. Revise criticamente se a entrega atende ao padrão (se existir arquivo/imagem gerada relevante, inspecione-a antes de aprovar).`,
            reviewRound < maxRounds
              ? `2. Se houver erro ou ajuste necessário, envie orientação técnica cirúrgica via \`send_message\` para \`@${recipientId}\` (restam ${maxRounds - reviewRound} volta(s) permitida(s)).`
              : `2. O teto desta etapa (${maxRounds} rodadas) foi alcançado — não reenvie ajustes ao mesmo colega sem decisão do usuário.`,
            "3. Se estiver aprovada e houver próxima etapa dependente (ex.: copy aprovada -> designer, roteiro -> produtor/editor), acione agora o próximo especialista via `send_message` com caminhos reais e encerre o turno imediatamente (NUNCA use `schedule` ou timers após delegar).",
            "4. Se ainda faltam colegas pendentes e você precisa consolidar tudo junto, avalie brevemente o progresso, informe ao usuário e finalize este turno sem aguardar por timer. Se tudo foi concluído e aprovado, entregue a síntese final ao usuário.",
          ].join("\n"),
        ].join("\n\n");

        const wakeThreadId = resolveOriginThreadId(row.thread_origem_id, row.de_agente_id);
        const wakeHopKey = `${senderAg.agente_id}::${wakeThreadId}`;
        const wakeTurnId = `ia-wake-${randomUUID().slice(0, 8)}`;
        activeHopDepthByThread.set(wakeHopKey, nextHopDepth + 1);
        deps.wsHub.broadcast("chat:progress", {
          canal_id: originCanalId,
          agente_id: senderAg.agente_id,
          turno_id: wakeTurnId,
          fase: "iniciado",
          mensagem_status: "Revisando entrega recebida...",
        });
        try {
          await deps.executeTurn({
            deps: deps.buildTurnDeps(),
            agente: senderAg,
            userPrompt: wakePrompt,
            threadId: wakeThreadId,
            turnoId: wakeTurnId,
            signal: abortCtrl.signal,
            isHandoff: true,
            hopDepth: nextHopDepth + 1,
            originalUserPrompt: row.conteudo,
            respostaParaMensagemId: returnMsgId,
            extraMetadados: {
              inter_agent_wake: {
                from_agent_id: recipientId,
                origin_message_id: row.mensagem_id,
                review_round: reviewRound,
                max_review_rounds: maxRounds,
              },
            },
          });
        } finally {
          activeHopDepthByThread.delete(wakeHopKey);
          deps.wsHub.broadcast("chat:progress", {
            canal_id: originCanalId,
            agente_id: senderAg.agente_id,
            turno_id: wakeTurnId,
            fase: "concluido",
          });
        }
      }
    } catch (err) {
      const aborted = abortCtrl.signal.aborted;
      const errMsg = err instanceof Error ? err.message : String(err);
      deps.wsHub.broadcast("agent:message_updated", {
        mensagem_id: row.mensagem_id,
        de_agente_id: row.de_agente_id,
        para_agente_id: recipientId,
        canal_origem_id: originCanalId,
        status: aborted ? "interrompida" : "erro",
        review_round: reviewRound,
        max_review_rounds: maxRounds,
        peer_role: peerRole,
        resumo: errMsg.slice(0, 160),
      });
    } finally {
      activeAbortsByChain.delete(row.mensagem_id);
      activeHopDepthByThread.delete(hopKey);
      const curCount = activeRecipientCounts.get(recipientId) ?? 0;
      if (curCount <= 1) activeRecipientCounts.delete(recipientId);
      else activeRecipientCounts.set(recipientId, curCount - 1);

      deps.wsHub.broadcast("chat:progress", {
        canal_id: recipientCanalId,
        agente_id: recipientId,
        turno_id: inboundTurnId,
        fase: "concluido",
      });

      void deps.handoffBus.drainMailboxForAgent(recipientId, async (nextRec, nextRow, nextHop) => {
        await runDispatchNow(nextRec, nextRow, nextHop);
      });
    }
  };

  const dispatchQueuedInterAgent = (
    recipientId: string,
    row: CanalMensagemRow,
    nextHopDepth: number,
  ): void => {
    queueMicrotask(() => {
      void runDispatchNow(recipientId, row, nextHopDepth);
    });
  };

  return {
    isInterAgentBusy,
    getActiveHopDepth,
    cancelChainsInvolvingAgent,
    handleSteerMessage,
    dispatchQueuedInterAgent,
    runDispatchNow,
  };
}
