import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MensagemChat, TarefaRegistro } from "@criativo/contracts";
import { DynamicIsland, type StudioTabItem } from "../components/DynamicIsland";
import {
  inferTaskContextFromActivity,
  MascoteAvatar,
  resolveAgentAvatarConfig,
  type AvatarTaskContext,
  type MascotEyeMood,
} from "../components/MascoteAvatar";
import {
  AgentConversationView,
  type ChatLiveRunState,
  type McpSignInCardState,
} from "../features/chat/AgentConversationView";
import { resolveActiveServerUrl } from "../services/http-client";
import { getThreadLaneKey, type AgenteEnriquecido , getAgentAvatar } from "../utils/studio-storage";
import { isVisualMediaRef } from "../features/preview/caption-validation";
import type { StudioAppState } from "./useStudioState";

function hasTaskMedia(t: { resultado?: Record<string, unknown> | null; payload?: Record<string, unknown> | null }): boolean {
  const res = (t.resultado ?? {}) as Record<string, unknown>;
  const pay = (t.payload ?? {}) as Record<string, unknown>;
  for (const obj of [res, pay]) {
    if (Array.isArray(obj.previews) && obj.previews.some(isVisualMediaRef)) return true;
    if (Array.isArray(obj.media_urls) && obj.media_urls.some(isVisualMediaRef)) return true;
    if (Array.isArray(obj.anexos)) {
      for (const item of obj.anexos) {
        if (item && typeof item === "object") {
          const rec = item as Record<string, unknown>;
          const mime = typeof rec.mime_type === "string" ? rec.mime_type.toLowerCase() : "";
          const ref = rec.url ?? rec.caminho_relativo;
          if (
            typeof ref === "string" &&
            (mime.startsWith("image/") || mime.startsWith("video/") || isVisualMediaRef(ref)) &&
            !/\.(md|markdown|txt|json|csv|pdf|yml|yaml|html|htm|xml)(\?|#|$)/i.test(ref)
          ) {
            return true;
          }
        }
      }
    }
    for (const k of ["arte_url", "preview_url", "imagem_caminho", "caminho_relativo", "url"]) {
      if (isVisualMediaRef(obj[k])) return true;
    }
  }
  return false;
}

interface ChatVisualPreviewCandidate {
  imgUrl: string;
  caminhoRelativo: string;
  copy: string;
  criadoEm: string;
  mensagemId: string;
}

function extractLatestChatImagePreview(messages: MensagemChat[]): ChatVisualPreviewCandidate | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || msg.autor !== "agente" || !Array.isArray(msg.anexos) || msg.anexos.length === 0) {
      continue;
    }
    for (let j = msg.anexos.length - 1; j >= 0; j -= 1) {
      const a = msg.anexos[j];
      if (!a) continue;
      const mime = typeof a.mime_type === "string" ? a.mime_type : "";
      const rel = typeof a.caminho_relativo === "string" ? a.caminho_relativo.trim() : "";
      const rawUrl = typeof a.url === "string" ? a.url.trim() : "";
      const isImg =
        mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif)$/i.test(rel || rawUrl);
      if (!isImg) continue;
      const imgUrl =
        rawUrl || (rel ? `/api/arquivos/raw?path=${encodeURIComponent(rel.replace(/\\/g, "/"))}` : "");
      if (!imgUrl) continue;
      return {
        imgUrl,
        caminhoRelativo: rel,
        copy: typeof msg.conteudo_markdown === "string" ? msg.conteudo_markdown.trim() : "",
        criadoEm: typeof msg.criado_em === "string" ? msg.criado_em : new Date().toISOString(),
        mensagemId: msg.mensagem_id,
      };
    }
  }
  return null;
}

export function useStudioDerivedData(state: StudioAppState) {
  const {
    onboarding,
    arquivos,
    activeSection,
    centerMode,
    agentes,
    canais,
    tarefas,
    selectedTaskId,
    steps,
    chatByKey,
    liveRunByChat,
    openTabs,
    activeTabId,
    activeSideThreadId,
    threadsByAgent,
    allThreads,
    threadChatById,
    threadPaginationById,
    liveRunByThread,
    queueByLane,
    activeThreadIdByAgent,
    editingQueueByLane,
    takeoverByAgent,
  } = state;

  const activeAgent = useMemo(() => {
    if (centerMode.type !== "agent" && centerMode.type !== "thread") return null;
    return agentes.find((a) => a.agente_id === centerMode.agenteId) ?? agentes[0] ?? null;
  }, [agentes, centerMode]);

  const activeChannel = useMemo(() => {
    if (centerMode.type !== "channel") return null;
    return canais.find((c) => c.canal_id === centerMode.canalId) ?? null;
  }, [canais, centerMode]);

  const activeThread = useMemo(() => {
    if (!activeAgent) return null;
    const threadId =
      centerMode.type === "thread"
        ? centerMode.threadId
        : activeThreadIdByAgent[activeAgent.agente_id] ?? null;
    if (!threadId || threadId.startsWith("main:")) return null;
    return (
      threadsByAgent[activeAgent.agente_id]?.threads.find((t) => t.thread_id === threadId) ??
      allThreads.find((t) => t.thread_id === threadId) ??
      null
    );
  }, [activeAgent, activeThreadIdByAgent, allThreads, centerMode, threadsByAgent]);

  const activeThreadKey =
    centerMode.type === "thread"
      ? centerMode.threadId
      : activeAgent
        ? `main:${activeAgent.agente_id}`
        : "";

  const workingAgentIds = useMemo<Set<string>>(() => {
    const ids = new Set<string>();
    for (const [key, run] of Object.entries(liveRunByChat)) {
      if (run?.agenteId) ids.add(run.agenteId);
      if (key.startsWith("agente:")) ids.add(key.slice("agente:".length));
    }
    for (const [thId, run] of Object.entries(liveRunByThread)) {
      if (run?.agenteId) {
        ids.add(run.agenteId);
        continue;
      }
      const matched = allThreads.find((t) => t.thread_id === thId);
      if (matched?.agente_id) ids.add(matched.agente_id);
    }
    for (const ag of agentes) {
      if (ag.status === "trabalhando") ids.add(ag.agente_id);
    }
    return ids;
  }, [agentes, allThreads, liveRunByChat, liveRunByThread]);

  const agentActivityByAgentId = useMemo<
    Record<string, { mood: MascotEyeMood; activity: AvatarTaskContext }>
  >(() => {
    const out: Record<string, { mood: MascotEyeMood; activity: AvatarTaskContext }> = {};

    for (const ag of agentes) {
      const id = ag.agente_id;
      const runFromChat = liveRunByChat[`agente:${id}`];
      const threadEntry = Object.entries(liveRunByThread).find(([thId, r]) => {
        if (r?.agenteId === id) return true;
        return allThreads.some((t) => t.thread_id === thId && t.agente_id === id);
      });
      const activeRun = runFromChat ?? threadEntry?.[1] ?? null;
      const awaitingTakeover = Boolean(takeoverByAgent[id]);

      const agentTasks = tarefas.filter((t) => t.agente_id === id);
      const runningTask = agentTasks.find((t) => t.status === "executando");
      const waitingTask = agentTasks.find((t) => t.status === "aguardando_aprovacao");
      const recentFailedTask = agentTasks.find((t) => t.status === "falha");

      const isWorking = workingAgentIds.has(id);
      const lastStep = activeRun?.steps?.[activeRun.steps.length - 1];

      let mood: MascotEyeMood = "idle";
      if (recentFailedTask && !isWorking && !activeRun) {
        mood = "failed";
      } else if (awaitingTakeover || waitingTask) {
        mood = "waiting";
      } else if (isWorking || activeRun || runningTask) {
        mood = "working";
      }

      const activity = inferTaskContextFromActivity({
        mood,
        toolName: lastStep?.ferramenta ?? null,
        statusText:
          activeRun?.statusText ??
          lastStep?.titulo ??
          runningTask?.titulo ??
          recentFailedTask?.titulo ??
          null,
        isStreaming: Boolean(activeRun?.streamingText),
        awaitingApproval: awaitingTakeover || Boolean(waitingTask),
        agentStatus: ag.status,
      });

      out[id] = { mood, activity };
    }

    return out;
  }, [agentes, allThreads, liveRunByChat, liveRunByThread, takeoverByAgent, tarefas, workingAgentIds]);

  const dynamicIslandTabs = useMemo<StudioTabItem[]>(() => {
    if (centerMode.type === "channel") {
      const ch = activeChannel;
      return [
        {
          id: `channel:${centerMode.canalId}`,
          titulo: ch?.nome ?? centerMode.canalId,
          kind: "agent",
          closable: false,
          shape: "rounded_square",
          color: "#31cf76",
        },
      ];
    }

    if (centerMode.type === "new_agent") {
      return [
        {
          id: "new-agent",
          titulo: "Novo agente",
          kind: "agent",
          closable: false,
          shape: "rounded_square",
          color: "#38bdf8",
        },
      ];
    }

    const ag = activeAgent;
    if (!ag) return [];
    const vis = getAgentAvatar(ag);
    const live = agentActivityByAgentId[ag.agente_id];
    const agentTab: StudioTabItem = {
      id: `agent:${ag.agente_id}`,
      titulo: ag.nome,
      kind: "agent",
      closable: false,
      style: vis.style,
      shape: vis.shape,
      variant: vis.variant,
      color: vis.color,
      imageUrl: vis.imageUrl,
      working: workingAgentIds.has(ag.agente_id),
      mood: live?.mood,
      activity: live?.activity,
    };

    const agentThreads = (threadsByAgent[ag.agente_id]?.threads ?? allThreads.filter((t) => t.agente_id === ag.agente_id)).filter(
      (t) => !t.arquivada_em
    );

    const topicTabs: StudioTabItem[] = agentThreads.map((th) => {
      const customTab = openTabs.find((o) => o.id === `thread:${ag.agente_id}:${th.thread_id}`);
      const isWorking =
        Boolean(liveRunByThread[th.thread_id]) ||
        th.estado === "executando" ||
        th.turno_ativo_id !== null;
      return {
        id: `thread:${ag.agente_id}:${th.thread_id}`,
        titulo: customTab?.titulo || th.titulo || "Nova Subconversa",
        kind: "topic",
        closable: true,
        shape: vis.shape,
        color: vis.color,
        working: isWorking,
      };
    });

    return [agentTab, ...topicTabs];
  }, [
    activeAgent,
    activeChannel,
    agentActivityByAgentId,
    allThreads,
    centerMode,
    liveRunByThread,
    openTabs,
    threadsByAgent,
    workingAgentIds,
  ]);

  const headerActiveTabId = useMemo(() => {
    if (centerMode.type === "thread") {
      return `thread:${centerMode.agenteId}:${centerMode.threadId}`;
    }
    if (centerMode.type === "agent") {
      return `agent:${activeAgent?.agente_id ?? centerMode.agenteId}`;
    }
    if (centerMode.type === "channel") {
      return `channel:${centerMode.canalId}`;
    }
    if (centerMode.type === "new_agent") {
      return "new-agent";
    }
    return activeTabId;
  }, [activeAgent, activeTabId, centerMode]);

  const activeChatKey =
    activeSideThreadId && activeSideThreadId.startsWith("rotina:")
      ? activeSideThreadId
      : centerMode.type === "thread"
        ? `thread:${centerMode.threadId}`
        : centerMode.type === "channel"
          ? centerMode.canalId
          : centerMode.type === "agent"
            ? `agente:${activeAgent?.agente_id ?? "estrategista"}`
            : "";

  const activeMessages =
    activeSideThreadId && activeSideThreadId.startsWith("rotina:")
      ? chatByKey[activeSideThreadId] ?? []
      : centerMode.type === "thread"
        ? threadChatById[centerMode.threadId] ?? []
        : activeChatKey
          ? chatByKey[activeChatKey] ?? []
          : [];

  const activeLiveRun: ChatLiveRunState | null =
    activeSideThreadId && activeSideThreadId.startsWith("rotina:")
      ? liveRunByChat[activeSideThreadId] ?? null
      : centerMode.type === "thread"
        ? liveRunByThread[centerMode.threadId] ?? null
        : activeChatKey
          ? liveRunByChat[activeChatKey] ?? null
          : null;

  const activePaginationState = activeThreadKey ? threadPaginationById[activeThreadKey] : undefined;
  const activeLaneThreadId = centerMode.type === "thread" ? centerMode.threadId : null;
  const activeLaneKeyStr = activeAgent ? getThreadLaneKey(activeAgent.agente_id, activeLaneThreadId) : "";
  const activeQueueSnapshot = activeLaneKeyStr ? queueByLane[activeLaneKeyStr] ?? null : null;
  const activeEditingEntry = activeLaneKeyStr ? editingQueueByLane[activeLaneKeyStr] ?? null : null;

  const runningCount = useMemo(
    () =>
      tarefas.filter((t) => {
        if (t.status === "executando") return true;
        const op = (t.resultado as Record<string, unknown> | null)?.operacao_ativa as
          | { status?: string }
          | undefined;
        return op?.status === "executando";
      }).length,
    [tarefas]
  );
  const pendingCount = useMemo(
    () => tarefas.filter((t) => t.status === "pendente").length,
    [tarefas]
  );
  const awaitingApprovalCount = useMemo(
    () => tarefas.filter((t) => t.status === "aguardando_aprovacao").length,
    [tarefas]
  );

  const latestChatVisual = useMemo(
    () => extractLatestChatImagePreview(activeMessages),
    [activeMessages]
  );

  const previewTarefa = useMemo<TarefaRegistro | null>(() => {
    const selected = selectedTaskId ? tarefas.find((t) => t.tarefa_id === selectedTaskId) ?? null : null;
    if (activeSection === "tarefas" && selected) {
      return selected;
    }

    const agId = activeAgent?.agente_id ?? null;
    const isAgent = (t: TarefaRegistro) => Boolean(agId && t.agente_id === agId);
    const awaiting = tarefas.filter((t) => t.status === "aguardando_aprovacao");

    if (
      selected &&
      selected.status !== "falha" &&
      selected.status !== "cancelado" &&
      hasTaskMedia(selected) &&
      (!agId || isAgent(selected))
    ) {
      return selected;
    }

    const agentAwaitingMedia = awaiting.find((t) => isAgent(t) && hasTaskMedia(t));
    if (agentAwaitingMedia) return agentAwaitingMedia;

    const agentValidMedia = tarefas.find(
      (t) => isAgent(t) && t.status !== "falha" && t.status !== "cancelado" && hasTaskMedia(t)
    );
    if (agentValidMedia) return agentValidMedia;

    if (agId && latestChatVisual) {
      const agentAwaitingNoMedia = awaiting.find((t) => isAgent(t));
      if (agentAwaitingNoMedia) {
        const resPrev = (agentAwaitingNoMedia.resultado ?? {}) as Record<string, unknown>;
        return {
          ...agentAwaitingNoMedia,
          resultado: {
            ...resPrev,
            previews: [latestChatVisual.imgUrl],
            arte_url: latestChatVisual.imgUrl,
            imagem_caminho: latestChatVisual.caminhoRelativo || undefined,
            copy:
              (typeof resPrev.copy === "string" && resPrev.copy.trim()) ||
              latestChatVisual.copy.slice(0, 2200),
          },
        };
      }
      return {
        tarefa_id: `chat-preview:${latestChatVisual.mensagemId}`,
        agente_id: agId,
        canal_origem: "web",
        tipo: "post_individual",
        titulo: "Arte gerada no chat",
        prioridade: 3,
        status: "concluido",
        payload: {},
        resultado: {
          previews: [latestChatVisual.imgUrl],
          arte_url: latestChatVisual.imgUrl,
          imagem_caminho: latestChatVisual.caminhoRelativo || undefined,
          copy: latestChatVisual.copy.slice(0, 2200),
        },
        erro_detalhes: null,
        tentativas: 0,
        criado_em: latestChatVisual.criadoEm,
        atualizado_em: latestChatVisual.criadoEm,
        concluido_em: latestChatVisual.criadoEm,
      };
    }

    if (agId) {
      return null;
    }

    return (
      awaiting.find((t) => hasTaskMedia(t)) ??
      tarefas.find((t) => t.status !== "falha" && t.status !== "cancelado" && hasTaskMedia(t)) ??
      null
    );
  }, [tarefas, selectedTaskId, activeSection, activeAgent?.agente_id, latestChatVisual]);

  const brandProfile = useMemo(() => {
    const rawName = onboarding?.marca_nome?.trim() ?? "";
    const brandName = rawName && !rawName.includes("[NOME_DA_MARCA]") ? rawName : null;
    const rawHandle = onboarding?.perfil_handle?.trim() ?? "";
    const cleanHandle =
      rawHandle && !rawHandle.includes("SEU_PERFIL")
        ? rawHandle.startsWith("@")
          ? rawHandle
          : `@${rawHandle}`
        : null;
    const onboardingLogoUrl =
      typeof onboarding?.logo_url === "string" && onboarding.logo_url.trim().length > 0
        ? onboarding.logo_url.trim()
        : null;
    const logoFile = onboardingLogoUrl
      ? null
      : (
          arquivos.find(
            (a) =>
              a.mime_type?.startsWith("image/") &&
              (a.tipo_uso === "logo" ||
                a.caminho_relativo?.replace(/\\/g, "/").startsWith("recursos/logos/"))
          ) ??
          arquivos.find(
            (a) =>
              a.mime_type?.startsWith("image/") &&
              a.caminho_relativo?.replace(/\\/g, "/").includes("recursos/") &&
              /(logo|avatar|perfil|marca)/i.test(a.caminho_relativo ?? a.nome_original ?? "")
          ) ??
          null
        );
    const rawAvatar =
      onboardingLogoUrl ||
      (logoFile
        ? logoFile.url || `/api/arquivos/raw?path=${encodeURIComponent(logoFile.caminho_relativo)}`
        : "");
    const brandAvatarUrl = rawAvatar ? resolveActiveServerUrl(rawAvatar) : null;
    return { brandName, brandHandle: cleanHandle, brandAvatarUrl };
  }, [onboarding?.marca_nome, onboarding?.perfil_handle, onboarding?.logo_url, arquivos]);

  return {
    activeAgent,
    activeChannel,
    activeThread,
    activeThreadKey,
    workingAgentIds,
    agentActivityByAgentId,
    dynamicIslandTabs,
    headerActiveTabId,
    activeChatKey,
    activeMessages,
    activeLiveRun,
    activePaginationState,
    activeLaneThreadId,
    activeLaneKeyStr,
    activeQueueSnapshot,
    activeEditingEntry,
    runningCount,
    pendingCount,
    awaitingApprovalCount,
    previewTarefa,
    brandProfile,
  };
}

export type StudioDerivedData = ReturnType<typeof useStudioDerivedData>;
