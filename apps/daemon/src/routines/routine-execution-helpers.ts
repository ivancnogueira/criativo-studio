import { randomUUID } from "node:crypto";
import type { AgentRoutine, AnexoChat, RoutineRun } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { ProviderConnectionService } from "../providers/provider-connection-service.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import { AgentThreadStore } from "../threads/agent-thread-store.ts";
import { buildRoutineChatAnexosFromArtifacts } from "./routine-artifacts-helper.ts";
import type { RoutineResultDispatcher } from "./routine-result-dispatcher.ts";
import type { RoutineStore } from "./routine-store.ts";

export function resolveRoutineTargetChatCanalId(routine: AgentRoutine): string {
  if (routine.run_in === "side_thread") {
    return `rotina:${routine.rotina_id}`;
  }
  if (routine.owner_kind === "canal") {
    return routine.owner_id;
  }
  return `agente:${routine.owner_id}`;
}

export function broadcastRoutineRunUpdated(
  wsHub: WebSocketHub,
  params: {
    rotina_id: string;
    execucao_id: string;
    owner_kind: AgentRoutine["owner_kind"];
    owner_id: string;
    status: RoutineRun["status"];
    silenciada: boolean;
    target_canal_id?: string | null;
    rotina_nome?: string | null;
  }
): void {
  wsHub.broadcast("routine:run_updated", params);
}

export async function isRoutineAgentUsageLimited(params: {
  db: CriativoDatabase;
  providerConnection: ProviderConnectionService;
  agentId: string;
  usageLimitedHook?: (agentId: string) => Promise<boolean> | boolean;
}): Promise<boolean> {
  if (params.usageLimitedHook) {
    return await params.usageLimitedHook(params.agentId);
  }
  try {
    const agRow = params.db.connection
      .prepare(`SELECT modelo_padrao FROM projecao_agentes WHERE agente_id = ? LIMIT 1;`)
      .get(params.agentId) as { modelo_padrao?: string } | undefined;

    const modelo = (agRow?.modelo_padrao ?? "").toLowerCase();
    const targetProvider = modelo.includes("claude")
      ? "claude"
      : modelo.includes("gpt") || modelo.startsWith("o")
        ? "openai"
        : "gemini";

    const snap = await params.providerConnection.getUsageSnapshot(false);
    const accounts = (snap.contas ?? []).filter((c) => c.provedor === targetProvider);
    if (accounts.length === 0) return false;

    return accounts.every((acc) =>
      acc.grupos_cota.some(
        (g) =>
          (g.janela_5h && g.janela_5h.restante_percentual <= 0) ||
          (g.janela_semanal && g.janela_semanal.restante_percentual <= 0)
      )
    );
  } catch {
    return false;
  }
}

export function ensureRoutineSubthreadRow(
  db: CriativoDatabase,
  wsHub: WebSocketHub,
  routine: AgentRoutine
): string | null {
  if (routine.run_in !== "side_thread" || routine.owner_kind !== "agente") return null;
  const threadId = `rotina:${routine.rotina_id}`;
  const agora = new Date().toISOString();
  try {
    const existing = db.connection
      .prepare("SELECT thread_id FROM projecao_agente_threads WHERE thread_id = ? LIMIT 1;")
      .get(threadId) as { thread_id?: string } | undefined;
    if (!existing) {
      db.connection
        .prepare(
          `INSERT INTO projecao_agente_threads (
            thread_id, agente_id, tarefa_id, origem, titulo, titulo_origem,
            estado, desfecho, erro, progresso_atual, turno_ativo_id, sessao_provedor_id,
            branch_origem_thread_id, branch_origem_mensagem_id, branch_ate_mensagem_id,
            rotina_id, ultima_mensagem_lida_id, criado_em, atualizado_em, arquivada_em,
            ultima_sequencia_evento
          ) VALUES (?, ?, NULL, 'agente', ?, 'auto', 'ociosa', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, NULL, ?, ?, NULL, 0);`
        )
        .run(threadId, routine.owner_id, `Rotina: ${routine.nome}`.slice(0, 140), routine.rotina_id, agora, agora);
      const snap = new AgentThreadStore(db).listThreadsByAgent(routine.owner_id);
      wsHub.broadcast("threads:changed", { agente_id: routine.owner_id, snapshot: snap });
    }
  } catch {
    // ignora em bancos parciais sem tabela de threads
  }
  return threadId;
}

export function recordRoutineChatEntry(
  db: CriativoDatabase,
  wsHub: WebSocketHub,
  params: {
    canalId: string;
    agenteId: string | null;
    autor: "agente" | "sistema";
    autorNome: string;
    markdown: string;
    tarefaId: string | null;
    lida: boolean;
    broadcast: boolean;
    threadId?: string | null;
    anexos?: AnexoChat[];
  }
): void {
  const msgId = `msg-exec-${randomUUID()}`;
  const agora = new Date().toISOString();
  const effectiveThreadId = params.threadId ?? (params.canalId.startsWith("rotina:") ? params.canalId : null);
  const anexosList = params.anexos ?? [];

  db.connection
    .prepare(
      `INSERT INTO projecao_conversas_chat (
        mensagem_id, canal_id, agente_id, autor, autor_nome,
        conteudo_markdown, anexos_json, steps_json, tarefa_id, thread_id, lida, criado_em
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?);`
    )
    .run(
      msgId,
      params.canalId,
      params.agenteId,
      params.autor,
      params.autorNome,
      params.markdown,
      JSON.stringify(anexosList),
      params.tarefaId,
      effectiveThreadId,
      params.lida ? 1 : 0,
      agora
    );

  if (params.broadcast) {
    const msgObj = {
      mensagem_id: msgId,
      canal_id: params.canalId,
      agente_id: params.agenteId,
      autor: params.autor,
      autor_nome: params.autorNome,
      conteudo_markdown: params.markdown,
      anexos: anexosList,
      steps: [],
      tarefa_id: params.tarefaId,
      ...(effectiveThreadId ? { thread_id: effectiveThreadId } : {}),
      lida: params.lida,
      criado_em: agora,
    };
    wsHub.broadcast("chat:message", { canal_id: params.canalId, agente_id: params.agenteId, mensagem: msgObj });
    if (effectiveThreadId && params.agenteId) {
      wsHub.broadcast("thread:message", { agente_id: params.agenteId, thread_id: effectiveThreadId, mensagem: msgObj });
    }
  }
}

export async function finalizeRoutineTaskOutcome(params: {
  db: CriativoDatabase;
  routineStore: RoutineStore;
  dispatcher: RoutineResultDispatcher;
  wsHub: WebSocketHub;
  exec: RoutineRun;
  routine: AgentRoutine;
  finalText: string;
  artifacts: string[];
  isSilenced: boolean;
  failureMsg: string | null;
  targetCanalId: string;
  routineThreadId: string | null;
  onRunSettled?: (execucaoId: string) => Promise<void> | void;
}): Promise<RoutineRun | null> {
  const {
    db,
    routineStore,
    dispatcher,
    wsHub,
    exec,
    routine,
    finalText,
    artifacts,
    isSilenced,
    failureMsg,
    targetCanalId,
    routineThreadId,
    onRunSettled,
  } = params;
  const trimmedText = (finalText ?? "").trim();

  if (failureMsg) {
    const updated = routineStore.updateRun(exec.execucao_id, {
      status: "failed",
      silenciada: false,
      erro: failureMsg,
      resultado_resumo: trimmedText ? trimmedText.slice(0, 1200) : null,
    });
    if (routine.run_in === "side_thread" && routineThreadId) {
      try {
        db.connection
          .prepare(
            "UPDATE projecao_agente_threads SET estado = 'ociosa', turno_ativo_id = NULL, desfecho = 'falha', erro = ?, atualizado_em = ? WHERE thread_id = ?;"
          )
          .run(failureMsg.slice(0, 500), new Date().toISOString(), routineThreadId);
      } catch {
        /* ignora em bancos parciais */
      }
    }
    recordRoutineChatEntry(db, wsHub, {
      canalId: targetCanalId,
      agenteId: routine.owner_kind === "agente" ? routine.owner_id : null,
      autor: "sistema",
      autorNome: routine.nome,
      markdown: `⚠️ **Rotina "${routine.nome}" falhou:** ${failureMsg}`,
      tarefaId: exec.tarefa_id ?? null,
      threadId: routineThreadId,
      lida: false,
      broadcast: true,
    });
    if (routine.run_in === "side_thread" && routine.owner_kind === "agente") {
      recordRoutineChatEntry(db, wsHub, {
        canalId: `agente:${routine.owner_id}`,
        agenteId: routine.owner_id,
        autor: "sistema",
        autorNome: routine.nome,
        markdown: `⚠️ **Rotina "${routine.nome}" falhou:** ${failureMsg}`,
        tarefaId: exec.tarefa_id ?? null,
        lida: false,
        broadcast: true,
      });
    }
    if (updated) {
      broadcastRoutineRunUpdated(wsHub, {
        rotina_id: routine.rotina_id,
        execucao_id: updated.execucao_id,
        owner_kind: routine.owner_kind,
        owner_id: routine.owner_id,
        status: "failed",
        silenciada: false,
        target_canal_id: targetCanalId,
        rotina_nome: routine.nome,
      });
    }
    await onRunSettled?.(exec.execucao_id);
    return updated;
  }

  if (isSilenced) {
    const updated = routineStore.updateRun(exec.execucao_id, {
      status: "succeeded",
      silenciada: true,
      erro: null,
      resultado_resumo: null,
    });
    recordRoutineChatEntry(db, wsHub, {
      canalId: targetCanalId,
      agenteId: routine.owner_kind === "agente" ? routine.owner_id : null,
      autor: "sistema",
      autorNome: routine.nome,
      markdown: `• Rotina "${routine.nome}" verificada sem novidades.`,
      tarefaId: exec.tarefa_id ?? null,
      lida: true,
      broadcast: false,
    });
    await dispatcher.dispatchDelivery({
      execucao: updated ?? exec,
      routine,
      contentText: "",
      artifacts: [],
      silenced: true,
    });
    if (updated) {
      broadcastRoutineRunUpdated(wsHub, {
        rotina_id: routine.rotina_id,
        execucao_id: updated.execucao_id,
        owner_kind: routine.owner_kind,
        owner_id: routine.owner_id,
        status: "succeeded",
        silenciada: true,
        target_canal_id: targetCanalId,
        rotina_nome: routine.nome,
      });
    }
    await onRunSettled?.(exec.execucao_id);
    return updated;
  }

  const resumo = trimmedText.slice(0, 1200);
  const updated = routineStore.updateRun(exec.execucao_id, {
    status: "succeeded",
    silenciada: false,
    erro: null,
    resultado_resumo: resumo,
  });
  if (trimmedText.length > 0 || artifacts.length > 0) {
    const anexos = buildRoutineChatAnexosFromArtifacts(db, artifacts);
    recordRoutineChatEntry(db, wsHub, {
      canalId: targetCanalId,
      agenteId: routine.owner_kind === "agente" ? routine.owner_id : null,
      autor: "agente",
      autorNome: routine.nome,
      markdown: trimmedText || "Arte gerada pela rotina.",
      tarefaId: exec.tarefa_id ?? null,
      threadId: routineThreadId,
      anexos,
      lida: false,
      broadcast: true,
    });
  }
  await dispatcher.dispatchDelivery({
    execucao: updated ?? exec,
    routine,
    contentText: trimmedText,
    artifacts,
    silenced: false,
  });
  if (updated) {
    broadcastRoutineRunUpdated(wsHub, {
      rotina_id: routine.rotina_id,
      execucao_id: updated.execucao_id,
      owner_kind: routine.owner_kind,
      owner_id: routine.owner_id,
      status: "succeeded",
      silenciada: false,
      target_canal_id: targetCanalId,
      rotina_nome: routine.nome,
    });
  }
  await onRunSettled?.(exec.execucao_id);
  return updated;
}
