import { randomUUID } from "node:crypto";
import type {
  SendMessageInterAgenteInput,
  SendMessageInterAgenteResult,
  TipoMensagemCanal,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import type { FifoQueueManager } from "../../queue/fifo-queue.ts";
import { resolveAgentIdFromDb } from "../../server/agent-resolver.ts";
import type { WebSocketHub } from "../../server/websocket-hub.ts";
import type { MailboxDeliveryGate } from "../../waits/mailbox-delivery-gate.ts";
import type { MailboxStore } from "../../waits/mailbox-store.ts";
import { DIRECTOR_AGENT_IDS } from "./agent-prompts-catalog.ts";
import { ROSTER_15_AGENTES } from "./roster-defaults.ts";

export { DIRECTOR_AGENT_IDS };

export const MAX_SEND_MESSAGE_RECIPIENTS = 32;
export const MAX_SEND_MESSAGE_TEXT_CHARS = 100_000;
export const MAX_SEND_MESSAGE_PATHS = 10;
export const MAX_INTER_AGENT_HOP_DEPTH = 12;
export const MAX_PEER_REVIEW_ROUNDS = 2;
export const MAX_DIRECTOR_REVIEW_ROUNDS = 4;

export interface HandoffInput {
  tarefa_id?: string | null;
  de_agente_id: string;
  para_agente_id: string;
  instrucao: string;
  artefatos?: string[];
  enfileirarNovaTarefa?: boolean;
  tipoProximaTarefa?: string;
  prioridade?: number;
}

export interface CanalMensagemRow {
  mensagem_id: string;
  tarefa_id: string | null;
  de_agente_id: string;
  para_agente_id: string | null;
  tipo_mensagem: TipoMensagemCanal;
  conteudo: string;
  artefatos_json: string;
  enviado_em: string;
  reply_to_message_id?: string | null;
  expects_reply?: number;
  thread_origem_id?: string | null;
  status_entrega?: "enfileirada" | "entregue_steer" | "respondida" | "sem_resposta_necessaria";
}

export interface SendMessageAsyncContext extends SendMessageInterAgenteInput {
  senderAgentId: string;
  sourceCanalId: string;
  sourceThreadId?: string | null;
  tarefaId?: string | null;
  hopDepth?: number;
  wsHub?: WebSocketHub;
  isAgentBusy?: (agenteId: string) => { busy: boolean; policy: "steer" | "queue" };
  onSteerMessage?: (recipientId: string, row: CanalMensagemRow) => void;
  onDispatchQueued?: (recipientId: string, row: CanalMensagemRow, nextHopDepth: number) => void | Promise<void>;
}

export function formatInterAgentReturnMarkdown(
  senderName: string,
  senderId: string,
  conteudo: string,
  anexos?: Array<{ nome?: string; caminho_relativo?: string }>,
): string {
  const cleanBody = conteudo.trim() || "(sem texto retornado)";
  const files = (anexos ?? [])
    .map((a) => a.caminho_relativo || a.nome)
    .filter((v): v is string => Boolean(v && v.trim()));
  const fileLine = files.length > 0 ? `\n\n**Arquivos gerados/anexos:** ${files.map((f) => `\`${f}\``).join(", ")}` : "";
  return `**Retorno de ${senderName} (\`@${senderId}\`):**\n\n${cleanBody}${fileLine}`;
}

/**
 * Barramento inter-agentes: registra passagens de bastão em `projecao_canal_mensagens`,
 * audita em `eventos_orquestracao` e suporta mensageria assíncrona multi-agente (`send_message` — CHAT-04).
 */
export class HandoffBus {
  private readonly db: CriativoDatabase;
  private readonly queue: FifoQueueManager;
  private wsHub?: WebSocketHub;
  private mailboxStore?: MailboxStore;
  private mailboxGate?: MailboxDeliveryGate;

  constructor(db: CriativoDatabase, queue: FifoQueueManager, wsHub?: WebSocketHub) {
    this.db = db;
    this.queue = queue;
    this.wsHub = wsHub;
  }

  public setWebSocketHub(wsHub: WebSocketHub): void {
    this.wsHub = wsHub;
  }

  public attachMailbox(store: MailboxStore, gate?: MailboxDeliveryGate): void {
    this.mailboxStore = store;
    this.mailboxGate = gate;
  }

  private agentExists(agenteId: string): boolean {
    if (ROSTER_15_AGENTES.some((a) => a.agente_id === agenteId)) {
      return true;
    }
    const row = this.db.connection
      .prepare("SELECT 1 AS ok FROM projecao_agentes WHERE agente_id = ? LIMIT 1;")
      .get(agenteId) as { ok?: number } | undefined;
    return row?.ok === 1;
  }

  public postChannelMessage(params: {
    tarefa_id?: string | null;
    de_agente_id: string;
    para_agente_id?: string | null;
    tipo_mensagem: TipoMensagemCanal;
    conteudo: string;
    artefatos?: string[];
    reply_to_message_id?: string | null;
    expects_reply?: boolean;
    thread_origem_id?: string | null;
    status_entrega?: "enfileirada" | "entregue_steer" | "respondida" | "sem_resposta_necessaria";
  }): CanalMensagemRow {
    const mensagemId = randomUUID();
    const agora = new Date().toISOString();
    const artefatosJson = JSON.stringify(params.artefatos ?? []);
    const expectsReplyInt = params.expects_reply === false ? 0 : 1;
    const statusEntrega =
      params.status_entrega ??
      (params.expects_reply === false ? "sem_resposta_necessaria" : "enfileirada");

    this.db.runInTransaction(() => {
      this.db.connection
        .prepare(
          `
          INSERT INTO projecao_canal_mensagens (
            mensagem_id, tarefa_id, de_agente_id, para_agente_id,
            tipo_mensagem, conteudo, artefatos_json, enviado_em,
            reply_to_message_id, expects_reply, thread_origem_id, status_entrega
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        `,
        )
        .run(
          mensagemId,
          params.tarefa_id ?? null,
          params.de_agente_id,
          params.para_agente_id ?? null,
          params.tipo_mensagem,
          params.conteudo,
          artefatosJson,
          agora,
          params.reply_to_message_id ?? null,
          expectsReplyInt,
          params.thread_origem_id ?? null,
          statusEntrega,
        );
    });

    return this.db.connection
      .prepare("SELECT * FROM projecao_canal_mensagens WHERE mensagem_id = ?;")
      .get(mensagemId) as unknown as CanalMensagemRow;
  }

  public dispatchHandoff(input: HandoffInput): {
    mensagem: CanalMensagemRow;
    proximaTarefaId: string | null;
  } {
    const resolvedRecipient =
      resolveAgentIdFromDb(this.db, input.para_agente_id) ?? input.para_agente_id;
    const mensagem = this.postChannelMessage({
      tarefa_id: input.tarefa_id ?? null,
      de_agente_id: input.de_agente_id,
      para_agente_id: resolvedRecipient,
      tipo_mensagem: "handoff",
      conteudo: input.instrucao,
      artefatos: input.artefatos ?? [],
    });

    this.db.connection
      .prepare(
        `
        INSERT INTO eventos_orquestracao (
          evento_id, comando_id, tipo_agregado, agregado_id, tipo_evento, ocorrido_em, payload_json
        ) VALUES (?, ?, 'canal', ?, 'handoff_agentes', ?, ?);
      `,
      )
      .run(
        randomUUID(),
        randomUUID(),
        input.tarefa_id ?? mensagem.mensagem_id,
        new Date().toISOString(),
        JSON.stringify({
          de: input.de_agente_id,
          para: resolvedRecipient,
          artefatos: input.artefatos ?? [],
        }),
      );

    let proximaTarefaId: string | null = null;
    if (input.enfileirarNovaTarefa) {
      const nextTask = this.queue.enqueueTask({
        agente_id: resolvedRecipient,
        tipo: input.tipoProximaTarefa ?? "carrossel",
        titulo: `Handoff [${input.de_agente_id} -> ${resolvedRecipient}]`,
        prioridade: input.prioridade ?? 3,
        payload: {
          tarefa_origem_id: input.tarefa_id ?? null,
          instrucao: input.instrucao,
          artefatos: input.artefatos ?? [],
        },
      });
      proximaTarefaId = nextTask.tarefa_id;
    }

    return { mensagem, proximaTarefaId };
  }

  public listTaskMessages(tarefaId: string): CanalMensagemRow[] {
    return this.db.connection
      .prepare("SELECT * FROM projecao_canal_mensagens WHERE tarefa_id = ? ORDER BY enviado_em ASC;")
      .all(tarefaId) as unknown as CanalMensagemRow[];
  }

  public listOpenInboundRequests(recipientAgentId: string): Array<{
    mensagem_id: string;
    de_agente_id: string;
    trecho: string;
    thread_origem_id: string | null;
    criado_em: string;
  }> {
    const rows = this.db.connection
      .prepare(
        `SELECT mensagem_id, de_agente_id, conteudo, thread_origem_id, enviado_em
         FROM projecao_canal_mensagens
         WHERE para_agente_id = ?
           AND expects_reply = 1
           AND status_entrega IN ('enfileirada', 'entregue_steer')
         ORDER BY enviado_em DESC
         LIMIT 15;`,
      )
      .all(recipientAgentId) as Array<{
      mensagem_id: string;
      de_agente_id: string;
      conteudo: string;
      thread_origem_id: string | null;
      enviado_em: string;
    }>;

    return rows.map((r) => ({
      mensagem_id: r.mensagem_id,
      de_agente_id: r.de_agente_id,
      trecho: r.conteudo.slice(0, 140),
      thread_origem_id: r.thread_origem_id,
      criado_em: r.enviado_em,
    }));
  }

  public markRequestAnswered(mensagemId: string): void {
    this.db.connection
      .prepare("UPDATE projecao_canal_mensagens SET status_entrega = 'respondida' WHERE mensagem_id = ?;")
      .run(mensagemId);
  }

  public getMaxReviewRounds(agentA: string, agentB: string): number {
    return DIRECTOR_AGENT_IDS.has(agentA) || DIRECTOR_AGENT_IDS.has(agentB)
      ? MAX_DIRECTOR_REVIEW_ROUNDS
      : MAX_PEER_REVIEW_ROUNDS;
  }

  private resolveRoundResetTimestamp(senderId: string, threadOrigemId: string | null): string | null {
    const candidates: string[] = [];
    try {
      const agRow = this.db.connection
        .prepare("SELECT config_json FROM projecao_agentes WHERE agente_id = ? LIMIT 1;")
        .get(senderId) as { config_json?: string } | undefined;
      if (agRow?.config_json) {
        const cfg = JSON.parse(agRow.config_json) as { context_cutoff_at?: unknown };
        if (typeof cfg.context_cutoff_at === "string" && cfg.context_cutoff_at.trim()) {
          candidates.push(cfg.context_cutoff_at.trim());
        }
      }
    } catch {
      // ignora JSON inválido
    }
    try {
      const canalHint = threadOrigemId?.startsWith("canal-") ? threadOrigemId : `agente:${senderId}`;
      const threadHint = threadOrigemId ?? `main:${senderId}`;
      const row = this.db.connection
        .prepare(
          `SELECT MAX(criado_em) AS last_user_at
           FROM projecao_conversas_chat
           WHERE autor = 'usuario'
             AND (thread_id = ? OR canal_id = ?);`,
        )
        .get(threadHint, canalHint) as { last_user_at?: string | null } | undefined;
      if (row?.last_user_at) {
        candidates.push(row.last_user_at);
      }
    } catch {
      // ignora caso tabela ainda não esteja pronta
    }
    if (candidates.length === 0) return null;
    candidates.sort();
    return candidates[candidates.length - 1]!;
  }

  public countExchangeRounds(
    senderId: string,
    recipientId: string,
    threadOrigemId: string | null,
  ): number {
    const sinceIso = this.resolveRoundResetTimestamp(senderId, threadOrigemId);
    const row = (threadOrigemId
      ? sinceIso
        ? this.db.connection
            .prepare(
              `SELECT COUNT(*) AS total
               FROM projecao_canal_mensagens
               WHERE tipo_mensagem = 'handoff'
                 AND expects_reply = 1
                 AND reply_to_message_id IS NULL
                 AND thread_origem_id = ?
                 AND de_agente_id = ?
                 AND para_agente_id = ?
                 AND enviado_em >= ?;`,
            )
            .get(threadOrigemId, senderId, recipientId, sinceIso)
        : this.db.connection
            .prepare(
              `SELECT COUNT(*) AS total
               FROM projecao_canal_mensagens
               WHERE tipo_mensagem = 'handoff'
                 AND expects_reply = 1
                 AND reply_to_message_id IS NULL
                 AND thread_origem_id = ?
                 AND de_agente_id = ?
                 AND para_agente_id = ?;`,
            )
            .get(threadOrigemId, senderId, recipientId)
      : sinceIso
        ? this.db.connection
            .prepare(
              `SELECT COUNT(*) AS total
               FROM projecao_canal_mensagens
               WHERE tipo_mensagem = 'handoff'
                 AND expects_reply = 1
                 AND reply_to_message_id IS NULL
                 AND thread_origem_id IS NULL
                 AND de_agente_id = ?
                 AND para_agente_id = ?
                 AND enviado_em >= ?;`,
            )
            .get(senderId, recipientId, sinceIso)
        : this.db.connection
            .prepare(
              `SELECT COUNT(*) AS total
               FROM projecao_canal_mensagens
               WHERE tipo_mensagem = 'handoff'
                 AND expects_reply = 1
                 AND reply_to_message_id IS NULL
                 AND thread_origem_id IS NULL
                 AND de_agente_id = ?
                 AND para_agente_id = ?;`,
            )
            .get(senderId, recipientId)) as { total?: number } | undefined;
    return Number(row?.total ?? 0);
  }

  public listPendingOutgoingRequests(
    senderAgentId: string,
    threadOrigemId?: string | null,
  ): Array<{
    mensagem_id: string;
    para_agente_id: string;
    trecho: string;
    criado_em: string;
  }> {
    const rows = (threadOrigemId
      ? this.db.connection
          .prepare(
            `SELECT mensagem_id, para_agente_id, conteudo, enviado_em
             FROM projecao_canal_mensagens
             WHERE de_agente_id = ?
               AND thread_origem_id = ?
               AND expects_reply = 1
               AND status_entrega IN ('enfileirada', 'entregue_steer')
             ORDER BY enviado_em ASC
             LIMIT 20;`,
          )
          .all(senderAgentId, threadOrigemId)
      : this.db.connection
          .prepare(
            `SELECT mensagem_id, para_agente_id, conteudo, enviado_em
             FROM projecao_canal_mensagens
             WHERE de_agente_id = ?
               AND expects_reply = 1
               AND status_entrega IN ('enfileirada', 'entregue_steer')
             ORDER BY enviado_em ASC
             LIMIT 20;`,
          )
          .all(senderAgentId)) as Array<{
      mensagem_id: string;
      para_agente_id: string | null;
      conteudo: string;
      enviado_em: string;
    }>;

    return rows
      .filter((r): r is { mensagem_id: string; para_agente_id: string; conteudo: string; enviado_em: string } =>
        Boolean(r.para_agente_id),
      )
      .map((r) => ({
        mensagem_id: r.mensagem_id,
        para_agente_id: r.para_agente_id,
        trecho: r.conteudo.slice(0, 120),
        criado_em: r.enviado_em,
      }));
  }

  public async drainMailboxForAgent(
    agenteId: string,
    onDispatchQueued?: (recipientId: string, row: CanalMensagemRow, nextHopDepth: number) => Promise<void> | void,
  ): Promise<boolean> {
    if (!this.mailboxGate || !onDispatchQueued) return false;
    return await this.mailboxGate.tryDispatchNext(agenteId, async (claimed) => {
      let payload: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(claimed.payload_json || "{}") as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          payload = parsed as Record<string, unknown>;
        }
      } catch {
        payload = {};
      }
      const msgId = typeof payload.mensagem_id === "string" ? payload.mensagem_id : null;
      if (!msgId) return;
      const row = this.db.connection
        .prepare("SELECT * FROM projecao_canal_mensagens WHERE mensagem_id = ? LIMIT 1;")
        .get(msgId) as unknown as CanalMensagemRow | undefined;
      if (!row) return;
      const rawHop = typeof payload.next_hop_depth === "number" ? payload.next_hop_depth : 1;
      await onDispatchQueued(agenteId, row, rawHop);
    });
  }

  /**
   * Envia mensagem assíncrona estruturada para 1..32 agentes (`send_message` — CHAT-04),
   * com suporte a `expectsReply`, `replyToMessageId`, roteamento `steer` vs `queue` e proteção `hopDepth <= 12`.
   */
  public sendMessageAsync(input: SendMessageAsyncContext): SendMessageInterAgenteResult {
    const hopDepth = input.hopDepth ?? 0;
    if (hopDepth >= MAX_INTER_AGENT_HOP_DEPTH) {
      throw new Error(
        `Profundidade máxima de delegação entre agentes (${MAX_INTER_AGENT_HOP_DEPTH} saltos) atingida para prevenir loop infinito.`,
      );
    }

    if (!Array.isArray(input.recipientAgentIds) || input.recipientAgentIds.length === 0) {
      throw new Error("Informe pelo menos 1 agente destinatário em recipientAgentIds.");
    }
    if (input.recipientAgentIds.length > MAX_SEND_MESSAGE_RECIPIENTS) {
      throw new Error(
        `Máximo de ${MAX_SEND_MESSAGE_RECIPIENTS} agentes destinatários permitido por chamada.`,
      );
    }

    const seen = new Set<string>();
    const cleanRecipients: string[] = [];
    for (const rawId of input.recipientAgentIds) {
      const rawTrimmed = String(rawId ?? "").trim();
      if (!rawTrimmed) continue;
      const id = resolveAgentIdFromDb(this.db, rawTrimmed) ?? rawTrimmed;
      if (id === input.senderAgentId) {
        throw new Error("Um agente não pode enviar send_message para si mesmo.");
      }
      if (seen.has(id)) {
        throw new Error(`Agente destinatário duplicado na chamada: '${id}'.`);
      }
      if (!this.agentExists(id)) {
        throw new Error(`Agente destinatário inexistente: '${rawTrimmed}'.`);
      }
      seen.add(id);
      cleanRecipients.push(id);
    }

    if (cleanRecipients.length === 0) {
      throw new Error("Nenhum agente destinatário válido informado.");
    }

    const cleanText = (input.text ?? "").trim();
    if (cleanText.length < 1 || cleanText.length > MAX_SEND_MESSAGE_TEXT_CHARS) {
      throw new Error(
        `O texto de send_message deve ter entre 1 e ${MAX_SEND_MESSAGE_TEXT_CHARS} caracteres.`,
      );
    }

    const cleanPaths = (input.paths ?? []).map((p) => p.trim()).filter(Boolean);
    if (cleanPaths.length > MAX_SEND_MESSAGE_PATHS) {
      throw new Error(`Máximo de ${MAX_SEND_MESSAGE_PATHS} arquivos anexados por send_message.`);
    }

    const expectsReply = input.expectsReply !== false;
    const replyTo = input.replyToMessageId?.trim() || null;
    let effectiveOriginThread = input.sourceThreadId ?? input.sourceCanalId;

    if (replyTo) {
      const originRow = this.db.connection
        .prepare(
          `SELECT mensagem_id, de_agente_id, para_agente_id, thread_origem_id, status_entrega
           FROM projecao_canal_mensagens
           WHERE mensagem_id = ? AND para_agente_id = ?
           LIMIT 1;`,
        )
        .get(replyTo, input.senderAgentId) as
        | {
            mensagem_id: string;
            de_agente_id: string;
            para_agente_id: string;
            thread_origem_id: string | null;
            status_entrega: string;
          }
        | undefined;

      if (!originRow || originRow.status_entrega === "respondida") {
        const pendentes = this.listOpenInboundRequests(input.senderAgentId);
        return {
          ok: false,
          entregas: [],
          corretivo: {
            erro: !originRow
              ? `replyToMessageId '${replyTo}' não encontrado para o agente '${input.senderAgentId}'.`
              : `A solicitação '${replyTo}' já foi respondida anteriormente.`,
            pendentes: pendentes.map((p) => ({
              mensagem_id: p.mensagem_id,
              de_agente_id: p.de_agente_id,
              trecho: p.trecho,
              criado_em: p.criado_em,
            })),
          },
        };
      }

      if (originRow.thread_origem_id) {
        effectiveOriginThread = originRow.thread_origem_id;
      }
      if (!expectsReply) {
        this.markRequestAnswered(replyTo);
      }
    }

    const hub = input.wsHub ?? this.wsHub;
    const entregas: SendMessageInterAgenteResult["entregas"] = [];

    if (expectsReply && !replyTo) {
      for (const recipientId of cleanRecipients) {
        const maxRounds = this.getMaxReviewRounds(input.senderAgentId, recipientId);
        const existingRounds = this.countExchangeRounds(
          input.senderAgentId,
          recipientId,
          effectiveOriginThread ?? null,
        );
        if (existingRounds >= maxRounds) {
          const pendentes = this.listOpenInboundRequests(input.senderAgentId);
          return {
            ok: false,
            entregas: [],
            corretivo: {
              erro: `Limite de rodadas de revisão (${maxRounds}) atingido entre '@${input.senderAgentId}' e '@${recipientId}' nesta conversa. Consolide o resultado para aprovação humana ou solicite decisão do usuário antes de nova rodada.`,
              pendentes: pendentes.map((p) => ({
                mensagem_id: p.mensagem_id,
                de_agente_id: p.de_agente_id,
                trecho: p.trecho,
                criado_em: p.criado_em,
              })),
            },
          };
        }
      }
    }

    for (const recipientId of cleanRecipients) {
      const maxRounds = this.getMaxReviewRounds(input.senderAgentId, recipientId);
      const currentRound = expectsReply && !replyTo
        ? this.countExchangeRounds(input.senderAgentId, recipientId, effectiveOriginThread ?? null) + 1
        : 1;
      const busyState = input.isAgentBusy?.(recipientId) ?? { busy: false, policy: "queue" as const };
      const canSteer = busyState.busy && busyState.policy === "steer" && !expectsReply;
      const statusEntrega: CanalMensagemRow["status_entrega"] = canSteer
        ? "entregue_steer"
        : expectsReply
          ? "enfileirada"
          : "sem_resposta_necessaria";

      const row = this.postChannelMessage({
        tarefa_id: input.tarefaId ?? null,
        de_agente_id: input.senderAgentId,
        para_agente_id: recipientId,
        tipo_mensagem: "handoff",
        conteudo: cleanText,
        artefatos: cleanPaths,
        reply_to_message_id: replyTo,
        expects_reply: expectsReply,
        thread_origem_id: effectiveOriginThread,
        status_entrega: statusEntrega,
      });

      const outcome: "steered" | "queued" = canSteer ? "steered" : "queued";
      const queuedBecause: "own-turn" | "recipient-queues" | "idle-dispatched" | undefined =
        canSteer
          ? undefined
          : busyState.busy
            ? busyState.policy === "queue"
              ? "recipient-queues"
              : "own-turn"
            : "idle-dispatched";

      entregas.push({
        mensagem_id: row.mensagem_id,
        para_agente_id: recipientId,
        outcome,
        ...(queuedBecause ? { queuedBecause } : {}),
        reply_to_message_id: replyTo,
        expects_reply: expectsReply,
      });

      hub?.broadcast("agent:message_queued", {
        mensagem_id: row.mensagem_id,
        de_agente_id: input.senderAgentId,
        para_agente_id: recipientId,
        outcome,
        reply_to_message_id: replyTo,
        expects_reply: expectsReply,
        canal_origem_id: effectiveOriginThread ?? null,
        review_round: currentRound,
        max_review_rounds: maxRounds,
      });

      if (this.mailboxStore) {
        const { item } = this.mailboxStore.enqueue({
          agente_id: recipientId,
          source_kind: "handoff",
          idempotency_key: `handoff:${row.mensagem_id}:${recipientId}`,
          payload: {
            mensagem_id: row.mensagem_id,
            de_agente_id: input.senderAgentId,
            para_agente_id: recipientId,
            conteudo: cleanText,
            thread_origem_id: effectiveOriginThread,
            next_hop_depth: hopDepth + 1,
          },
          priority: 3,
        });
        if (!canSteer && this.mailboxGate) {
          if (!busyState.busy) {
            void this.mailboxGate.tryDispatchNext(recipientId, async () => {
              await input.onDispatchQueued?.(recipientId, row, hopDepth + 1);
            });
          }
          continue;
        }
        if (canSteer) {
          this.mailboxStore.markDelivered(item.mailbox_id);
        }
      }

      if (canSteer) {
        input.onSteerMessage?.(recipientId, row);
      } else {
        void input.onDispatchQueued?.(recipientId, row, hopDepth + 1);
      }
    }

    return {
      ok: true,
      entregas,
    };
  }
}
