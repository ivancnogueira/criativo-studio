import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;
import type {
  AnexoChat,
  MensagemChat,
  NivelEsforco,
  UsageLimitAskPayload,
} from "@criativo/contracts";
import { computeBubbleColors } from "./chat-bubble-theme";
import { extractClipboardImageFiles } from "./chat-paste-helpers";
import { resolveActiveServerUrl } from "../../services/http-client";
import {
  inferTaskContextFromActivity,
  resolveAgentAvatarConfig,
} from "../../components/MascoteAvatar";
import { inferProviderFromModelId } from "../../components/ModelProviderPopover";
import {
  buildComposerAutocompleteItems,
  detectComposerTrigger,
  type ComposerAutocompleteItem,
} from "./ComposerAutocomplete";
import type { AgentConversationViewProps, ReplyingToMessage } from "./chat-types";
import { useChatVoiceRecorder } from "./useChatVoiceRecorder";

function buildReplyPreviewText(raw: string): string {
  const cleaned = String(raw ?? "")
    .replace(/```[\s\S]*?```/g, " [código] ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^>\s?\*\*Respondendo a [^*\n]+\*\*\s*/i, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/[*_`~#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

export function useChatConversationController(props: AgentConversationViewProps) {
  const {
    mode,
    agente,
    canal,
    allAgentes = [],
    arquivos = [],
    mensagens,
    sending,
    liveRun,
    onSendMessage,
    onUploadFile,
    prefilledDraft,
    activeThread = null,
    highlightedMessageId = null,
    editingQueueItem = null,
    onSaveEditQueueItem,
    onAskSideQuestion,
    onStartNewChat,
    onCompactContext,
    onOpenSharedTables,
    takeoverSession = null,
    secretRequest = null,
    captureRequest = null,
    usageLimitAsk = null,
    workingAgentIds,
    userBubbleColor = "#2A2A2A",
  } = props;

  const [draft, setDraft] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<AnexoChat[]>([]);
  const [pageContext, setPageContext] = useState<string | null>(null);
  const [dismissedUsageAskIds, setDismissedUsageAskIds] = useState<string[]>([]);

  const effectiveUsageLimitAsk = useMemo<UsageLimitAskPayload | null>(() => {
    if (usageLimitAsk && !dismissedUsageAskIds.includes(usageLimitAsk.ask_id)) {
      return usageLimitAsk;
    }
    const lastMsg = mensagens[mensagens.length - 1];
    if (!lastMsg || lastMsg.autor === "usuario") return null;
    const meta = (lastMsg as unknown as { metadados?: Record<string, unknown> }).metadados;
    if (!meta || meta.usage_limit_resolved) return null;
    const candidate = meta.usage_limit_ask as UsageLimitAskPayload | undefined;
    if (candidate && typeof candidate.ask_id === "string" && !dismissedUsageAskIds.includes(candidate.ask_id)) {
      return candidate;
    }
    return null;
  }, [dismissedUsageAskIds, mensagens, usageLimitAsk]);

  useEffect(() => {
    if (typeof prefilledDraft === "string" && prefilledDraft.trim().length > 0) {
      setDraft(prefilledDraft);
    }
  }, [prefilledDraft]);

  useEffect(() => {
    if (editingQueueItem) {
      setDraft(editingQueueItem.conteudo_markdown);
      setPendingAttachments(editingQueueItem.anexos ?? []);
    }
  }, [editingQueueItem]);

  const [uploading, setUploading] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [openMessageMenuId, setOpenMessageMenuId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyingToMessage | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [cursorPos, setCursorPos] = useState(0);
  const [autocompleteIndex, setAutocompleteIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);

  const operatorPalette = useMemo(
    () => computeBubbleColors(userBubbleColor, "#2A2A2A"),
    [userBubbleColor]
  );

  const [elapsedSec, setElapsedSec] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const prevScrollHeightRef = useRef<number | null>(null);
  const stickToBottomRef = useRef<boolean>(true);

  const voice = useChatVoiceRecorder({
    textareaRef,
    onUploadFile,
    setDraft,
    setPendingAttachments,
    setUploading,
  });

  const isWorking = Boolean(liveRun || sending || activeThread?.estado === "executando");
  const currentThreadId =
    activeThread?.thread_id ?? `main:${agente?.agente_id ?? "estrategista"}`;
  const conversationKey =
    mode === "channel"
      ? `channel:${canal?.canal_id ?? ""}`
      : `agent:${agente?.agente_id ?? ""}:${currentThreadId}`;
  const allowNewChat = (agente?.config as Record<string, unknown> | undefined)?.allow_new_chat !== false;

  useEffect(() => {
    setReplyingTo(null);
  }, [conversationKey]);

  const snapScrollToBottomInstant = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el || prevScrollHeightRef.current !== null) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceToBottom <= 64;
  }, []);

  useEffect(() => {
    if (!isWorking) {
      setElapsedSec(0);
      return;
    }
    const baseStart = liveRun?.startedAt ?? Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - baseStart) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [isWorking, liveRun?.startedAt]);

  // Ao abrir ou trocar de conversa, reativa o modo "sempre no fim" e posiciona antes do paint (sem animação do topo)
  useIsomorphicLayoutEffect(() => {
    prevScrollHeightRef.current = null;
    stickToBottomRef.current = true;
    if (!highlightedMessageId) {
      snapScrollToBottomInstant();
    }
  }, [conversationKey, highlightedMessageId, snapScrollToBottomInstant]);

  // Mantém a conversa posicionada instantaneamente no fim quando o histórico chega ou novas mensagens/streaming entram
  useIsomorphicLayoutEffect(() => {
    const scrollEl = messagesScrollRef.current;
    if (prevScrollHeightRef.current !== null && scrollEl) {
      const diff = scrollEl.scrollHeight - prevScrollHeightRef.current;
      scrollEl.scrollTop += diff;
      prevScrollHeightRef.current = null;
      return;
    }
    if (!highlightedMessageId && stickToBottomRef.current) {
      snapScrollToBottomInstant();
    }
  }, [
    conversationKey,
    mensagens.length,
    liveRun?.steps.length,
    liveRun?.streamingText,
    isWorking,
    highlightedMessageId,
    snapScrollToBottomInstant,
  ]);

  // Acompanha crescimento de altura (ex.: imagens/miniaturas/blocos renderizando) mantendo cravado no final
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const contentEl = messagesContentRef.current;
    if (!contentEl) return;
    const observer = new ResizeObserver(() => {
      if (
        stickToBottomRef.current &&
        prevScrollHeightRef.current === null &&
        !highlightedMessageId
      ) {
        snapScrollToBottomInstant();
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [conversationKey, highlightedMessageId, snapScrollToBottomInstant]);

  useEffect(() => {
    if (!highlightedMessageId || typeof document === "undefined") return;
    const el = document.getElementById(`msg-anchor-${highlightedMessageId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightedMessageId, mensagens.length]);

  const agentConfig = (agente?.config ?? {}) as Record<string, unknown>;
  const agentAvatar = resolveAgentAvatarConfig(agente, agente?.agente_id ?? "estrategista");

  const lastLiveStep = liveRun?.steps?.[liveRun.steps.length - 1];
  const liveMood = (isWorking
    ? "working"
    : takeoverSession || secretRequest || captureRequest || usageLimitAsk
      ? "waiting"
      : "idle") as "working" | "waiting" | "idle";
  const liveActivity = inferTaskContextFromActivity({
    mood: liveMood,
    toolName: lastLiveStep?.ferramenta ?? null,
    statusText: liveRun?.statusText ?? lastLiveStep?.titulo ?? null,
    isStreaming: Boolean(liveRun?.streamingText),
    awaitingApproval: Boolean(
      takeoverSession || secretRequest || captureRequest || usageLimitAsk
    ),
    agentStatus: agente?.status ?? null,
  });

  const currentModel = agente?.modelo_padrao ?? "opencode/glm-5.3-flash-free";
  const currentEffort = (
    typeof agentConfig.effort === "string" ? agentConfig.effort : "alto"
  ) as NivelEsforco;
  const currentProvider = inferProviderFromModelId(currentModel);

  const titleName = mode === "channel" ? canal?.nome ?? "#equipe" : agente?.nome ?? "Criativo";

  const channelMembers = useMemo(() => {
    if (mode !== "channel" || !canal) return [];
    return canal.membros_agentes.map((id) => {
      const match = allAgentes.find((a) => a.agente_id === id);
      const vis = resolveAgentAvatarConfig(match, id);
      return {
        agente_id: id,
        ...vis,
      };
    });
  }, [mode, canal, allAgentes]);

  const handleCopy = async (key: string, value: string) => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied && typeof document !== "undefined") {
      try {
        const tmp = document.createElement("textarea");
        tmp.value = value;
        tmp.setAttribute("readonly", "");
        tmp.style.position = "fixed";
        tmp.style.opacity = "0";
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        document.body.removeChild(tmp);
        copied = true;
      } catch {
        // ambiente sem suporte a clipboard
      }
    }
    setCopiedId(key);
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
  };

  const focusComposerEnd = (nextLength: number) => {
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextLength, nextLength);
      el.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    });
  };

  const handleReplyToMessage = (msg: MensagemChat) => {
    const raw = (msg.conteudo_markdown ?? "").trim();
    const previewTexto = buildReplyPreviewText(raw);
    const firstAnexo = msg.anexos?.[0];
    setReplyingTo({
      mensagemId: msg.mensagem_id,
      autor: msg.autor,
      autorNome: msg.autor === "usuario" ? "Você" : (msg.autor_nome?.trim() || titleName),
      conteudoCompleto: raw,
      previewTexto,
      hasMedia: Boolean(msg.anexos && msg.anexos.length > 0),
      mediaLabel: firstAnexo?.nome ?? null,
    });
    focusComposerEnd(draft.length);
  };

  const handleEditAsDraft = (conteudo: string) => {
    const next = conteudo.trim();
    setDraft(next);
    focusComposerEnd(next.length);
  };

  const handlePickFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setEditError(null);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await onUploadFile(file);
        setPendingAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Falha ao enviar arquivo.");
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFiles = extractClipboardImageFiles(e.clipboardData);
    if (imageFiles.length === 0) return;
    if (!e.clipboardData?.getData("text/plain")?.trim()) {
      e.preventDefault();
    }
    void handlePickFiles(imageFiles);
  };

  const handleSend = async () => {
    if (uploading) return;
    if (!draft.trim() && pendingAttachments.length === 0) return;

    if (editingQueueItem && onSaveEditQueueItem) {
      setSavingEdit(true);
      setEditError(null);
      try {
        await onSaveEditQueueItem(
          editingQueueItem.entrega_id,
          draft.trim(),
          [...pendingAttachments]
        );
        setDraft("");
        setPendingAttachments([]);
      } catch (err) {
        setEditError(
          err instanceof Error
            ? err.message
            : "Não foi possível salvar a edição; seu texto foi mantido no rascunho."
        );
      } finally {
        setSavingEdit(false);
      }
      return;
    }

    if (mode === "channel" && sending) return;
    const textToSend = draft.trim();
    if (
      (mode === "agent" || mode === "channel") &&
      pendingAttachments.length === 0 &&
      /^\/(?:compact|compactar|novo)\s*$/i.test(textToSend)
    ) {
      const actionFn = /^\/novo\s*$/i.test(textToSend)
        ? onStartNewChat
        : onCompactContext ?? onStartNewChat;
      if (actionFn) {
        setDraft("");
        await actionFn();
        return;
      }
    }
    const filesToSend = [...pendingAttachments];
    const ctxToSend = pageContext;
    const replySnapshot = replyingTo;
    const finalPayloadText = replySnapshot
      ? (() => {
          const replyAuthor =
            replySnapshot.autor === "usuario" ? "Você" : replySnapshot.autorNome;
          const fullQuote =
            replySnapshot.conteudoCompleto || replySnapshot.mediaLabel || "Mídia anexada";
          const quotedLines = fullQuote
            .split(/\r?\n/)
            .map((line) => `> ${line}`)
            .join("\n");
          return textToSend
            ? `> **Respondendo a ${replyAuthor}**\n${quotedLines}\n\n${textToSend}`
            : `> **Respondendo a ${replyAuthor}**\n${quotedLines}`;
        })()
      : textToSend;
    setDraft("");
    setReplyingTo(null);
    setPendingAttachments([]);
    stickToBottomRef.current = true;
    await onSendMessage(finalPayloadText, filesToSend, ctxToSend);
    snapScrollToBottomInstant();
  };

  const rawTrigger = useMemo(() => detectComposerTrigger(draft, cursorPos), [draft, cursorPos]);
  const triggerKey = rawTrigger
    ? `${rawTrigger.kind}:${rawTrigger.startIndex}:${rawTrigger.query}`
    : null;
  const activeTrigger =
    rawTrigger && triggerKey && triggerKey !== dismissedTriggerKey ? rawTrigger : null;

  const canNewOrCompactInAgent = mode === "agent" && !activeThread && allowNewChat;
  const autocompleteItems = useMemo(
    () =>
      buildComposerAutocompleteItems({
        trigger: activeTrigger,
        agentes: allAgentes,
        arquivos,
        capabilities: {
          allowNewChat:
            (canNewOrCompactInAgent && Boolean(onStartNewChat)) ||
            (mode === "channel" && Boolean(onStartNewChat)),
          allowCompact:
            (canNewOrCompactInAgent || mode === "channel") &&
            Boolean(onCompactContext ?? onStartNewChat),
          hasSideQuestion: mode === "agent" && Boolean(onAskSideQuestion),
          hasSharedTables: Boolean(onOpenSharedTables),
        },
      }),
    [
      activeTrigger,
      allAgentes,
      arquivos,
      canNewOrCompactInAgent,
      mode,
      onAskSideQuestion,
      onCompactContext,
      onOpenSharedTables,
      onStartNewChat,
    ]
  );

  useEffect(() => {
    setAutocompleteIndex(0);
  }, [triggerKey]);

  useEffect(() => {
    if (!triggerKey && dismissedTriggerKey) {
      setDismissedTriggerKey(null);
    }
  }, [dismissedTriggerKey, triggerKey]);

  const applyComposerItem = (item: ComposerAutocompleteItem) => {
    if (!activeTrigger) return;
    const before = draft.slice(0, activeTrigger.startIndex);
    const after = draft.slice(activeTrigger.endIndex);

    if (item.kind === "slash") {
      if (item.command.action) {
        const cleaned = `${before}${after.replace(/^\s+/, "")}`;
        setDraft(cleaned);
        setCursorPos(before.length);
        setDismissedTriggerKey(null);
        if (item.command.action === "new_chat") {
          void onStartNewChat?.();
        } else if (item.command.action === "compact") {
          void (onCompactContext ?? onStartNewChat)?.();
        } else if (item.command.action === "side_question") {
          setSidePanelOpen(true);
        } else if (item.command.action === "attach_file") {
          fileInputRef.current?.click();
        } else if (item.command.action === "open_tables") {
          onOpenSharedTables?.();
        }
        return;
      }

      const insertText = item.command.template ?? `${item.command.command} `;
      const nextText = `${before}${insertText}${after}`;
      const nextCursor = before.length + insertText.length;
      setDraft(nextText);
      setCursorPos(nextCursor);
      setDismissedTriggerKey(null);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      });
      return;
    }

    if (item.kind === "agent") {
      const insertText = `@${item.agente.agente_id} `;
      const nextText = `${before}${insertText}${after}`;
      const nextCursor = before.length + insertText.length;
      setDraft(nextText);
      setCursorPos(nextCursor);
      setDismissedTriggerKey(null);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      });
      return;
    }

    if (item.kind === "file") {
      const insertText = `@${item.arquivo.nome_original} `;
      const nextText = `${before}${insertText}${after}`;
      const nextCursor = before.length + insertText.length;
      setDraft(nextText);
      setCursorPos(nextCursor);
      setDismissedTriggerKey(null);
      setPendingAttachments((prev) => {
        if (prev.some((att) => att.caminho_relativo === item.arquivo.caminho_relativo)) {
          return prev;
        }
        return [
          ...prev,
          {
            arquivo_id: item.arquivo.arquivo_id,
            nome: item.arquivo.nome_original,
            caminho_relativo: item.arquivo.caminho_relativo,
            url: resolveActiveServerUrl(
              `/api/arquivos/raw?path=${encodeURIComponent(item.arquivo.caminho_relativo)}`
            ),
            mime_type: item.arquivo.mime_type,
            tamanho_bytes: item.arquivo.tamanho_bytes,
            tipo_uso: item.arquivo.tipo_uso,
          },
        ];
      });
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      });
    }
  };

  const channelWorkingAgentIds = useMemo<Set<string>>(() => {
    const out = new Set<string>(workingAgentIds ?? []);
    if (liveRun?.agenteId) {
      out.add(liveRun.agenteId);
    }
    for (const ag of allAgentes) {
      if (ag.status === "trabalhando") {
        out.add(ag.agente_id);
      }
    }
    return out;
  }, [allAgentes, liveRun?.agenteId, workingAgentIds]);

  return {
    draft,
    setDraft,
    pendingAttachments,
    setPendingAttachments,
    pageContext,
    setPageContext,
    dismissedUsageAskIds,
    setDismissedUsageAskIds,
    effectiveUsageLimitAsk,
    uploading,
    setUploading,
    popoverOpen,
    setPopoverOpen,
    plusMenuOpen,
    setPlusMenuOpen,
    sidePanelOpen,
    setSidePanelOpen,
    editError,
    setEditError,
    savingEdit,
    openMessageMenuId,
    setOpenMessageMenuId,
    copiedId,
    expandedSteps,
    setExpandedSteps,
    cursorPos,
    setCursorPos,
    autocompleteIndex,
    setAutocompleteIndex,
    dismissedTriggerKey,
    setDismissedTriggerKey,
    confirmClearHistory,
    setConfirmClearHistory,
    clearingHistory,
    setClearingHistory,
    operatorPalette,
    elapsedSec,
    textareaRef,
    fileInputRef,
    messagesScrollRef,
    messagesContentRef,
    messagesEndRef,
    prevScrollHeightRef,
    handleMessagesScroll,
    snapScrollToBottomInstant,
    isWorking,
    currentThreadId,
    allowNewChat,
    agentAvatar,
    liveMood,
    liveActivity,
    currentModel,
    currentEffort,
    currentProvider,
    titleName,
    channelMembers,
    channelWorkingAgentIds,
    handleCopy,
    replyingTo,
    setReplyingTo,
    handleReplyToMessage,
    handleEditAsDraft,
    handlePickFiles,
    handlePaste,
    handleSend,
    triggerKey,
    activeTrigger,
    autocompleteItems,
    applyComposerItem,
    ...voice,
  };
}

export type ChatConversationController = ReturnType<typeof useChatConversationController>;
