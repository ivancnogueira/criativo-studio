import { useEffect, useRef } from "react";
import {
  Check,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Radio,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { ComposerAutocomplete } from "./ComposerAutocomplete";
import { OpenWaitsCard } from "./OpenWaitsCard";
import { QueuePanel } from "./QueuePanel";
import { resolveActiveServerUrl } from "../../services/http-client";
import type { AgentConversationViewProps } from "./chat-types";
import type { ChatConversationController } from "./useChatConversationController";

export function ChatComposerBar({
  ctrl,
  props,
}: {
  ctrl: ChatConversationController;
  props: AgentConversationViewProps;
}) {
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const {
    mode,
    sending,
    onOpenConnectors,
    onJumpToMessage,
    esperas = [],
    filaSnapshot = null,
    editingQueueItem = null,
    onCloseWait,
    onBeginEditQueueItem,
    onDiscardEditQueueItem,
    onCancelOrDeleteQueueItem,
    onReorderQueue,
    onSteerQueueItem,
    onMoveQueueItemToTask,
    onInterruptTurn,
    onAskSideQuestion,
    sendShortcut = "enter",
    liveVoiceEnabled = false,
    liveVoiceActive = false,
    onToggleLiveVoice,
  } = props;

  const {
    draft,
    setDraft,
    pendingAttachments,
    setPendingAttachments,
    pageContext,
    setPageContext,
    uploading,
    plusMenuOpen,
    setPlusMenuOpen,
    setSidePanelOpen,
    editError,
    setEditError,
    savingEdit,
    listeningVoice,
    setCursorPos,
    autocompleteIndex,
    setAutocompleteIndex,
    setDismissedTriggerKey,
    recordingSeconds,
    recordingLevel,
    transcribingVoice,
    voiceError,
    speechDetected,
    transcriptionProgress,
    maxDurationSec,
    setVoiceError,
    pendingFailedAudio,
    setPendingFailedAudio,
    textareaRef,
    fileInputRef,
    isWorking,
    currentThreadId,
    titleName,
    handlePickFiles,
    handlePaste,
    handleSend,
    replyingTo,
    setReplyingTo,
    triggerKey,
    activeTrigger,
    autocompleteItems,
    applyComposerItem,
    formatRecordingTimer,
    stopRecordingAndTranscribe,
    cancelVoiceRecording,
    handleAttachFailedAudio,
    handleVoiceDictation,
  } = ctrl;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 260;
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${Math.max(44, nextHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [draft, textareaRef]);

  return (
      <div className="px-5 pb-4 pt-2 shrink-0">
        <div className="max-w-[820px] mx-auto">
          {mode === "agent" && onCloseWait && (
            <OpenWaitsCard
              esperas={esperas}
              onViewOriginPedido={(w) => {
                if (onJumpToMessage && w.entrega_origem_id) {
                  void onJumpToMessage(currentThreadId, w.entrega_origem_id);
                }
              }}
              onCloseWait={onCloseWait}
            />
          )}

          {mode === "agent" &&
            filaSnapshot &&
            filaSnapshot.entregas.length > 0 &&
            onBeginEditQueueItem &&
            onCancelOrDeleteQueueItem &&
            onReorderQueue &&
            onSteerQueueItem &&
            onMoveQueueItemToTask && (
              <QueuePanel
                entregas={filaSnapshot.entregas}
                suportaSteerNativo={filaSnapshot.suporta_steer_nativo}
                onBeginEdit={onBeginEditQueueItem}
                onCancelOrDelete={onCancelOrDeleteQueueItem}
                onReorder={onReorderQueue}
                onSteer={onSteerQueueItem}
                onMoveToTask={onMoveQueueItemToTask}
              />
            )}

          {!editingQueueItem && editError && (
            <div className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-studio-danger/40 bg-studio-danger/10 px-3 py-2 text-[12px] text-studio-danger">
              <span>{editError}</span>
              <button
                type="button"
                aria-label="Dispensar erro de upload"
                onClick={() => setEditError(null)}
                className="shrink-0 font-bold text-studio-danger hover:text-studio-primary"
              >
                ×
              </button>
            </div>
          )}
          {editingQueueItem && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-studio-info/40 bg-studio-raised px-4 py-2">
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-studio-info">
                  Editando mensagem na fila (travada contra consumo automático)
                </div>
                {editError && (
                  <div className="text-[12px] font-normal text-studio-danger">{editError}</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {onDiscardEditQueueItem && (
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={async () => {
                      setEditError(null);
                      await onDiscardEditQueueItem(editingQueueItem.entrega_id);
                      setDraft("");
                      setPendingAttachments([]);
                    }}
                    className="rounded-lg border border-studio bg-studio-native-canvas px-2 py-1 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active"
                  >
                    Descartar edição
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingEdit || !draft.trim()}
                  onClick={() => void handleSend()}
                  className="rounded-lg bg-studio-light px-3 py-1 text-[12px] font-semibold text-studio-on-light hover:bg-studio-light-hover disabled:opacity-40"
                >
                  {savingEdit ? "Aplicando edição..." : "Aplicar edição"}
                </button>
              </div>
            </div>
          )}
          {pageContext && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-studio-raised border border-studio-strong px-3 py-1.5 text-[12px]">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="h-3.5 w-3.5 text-studio-info shrink-0" />
                <span className="font-semibold text-studio-primary shrink-0">
                  Contexto ativo da página
                </span>
                <span className="text-studio-secondary truncate">{pageContext}</span>
              </div>
              <button
                type="button"
                onClick={() => setPageContext(null)}
                aria-label="Remover contexto da página"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-semibold text-studio-muted hover:text-studio-primary shrink-0"
              >
                <X className="h-3.5 w-3.5" />
                <span>Limpar contexto</span>
              </button>
            </div>
          )}
        </div>

        <div className="max-w-[820px] mx-auto">
          <ComposerAutocomplete
            trigger={activeTrigger}
            items={autocompleteItems}
            selectedIndex={autocompleteIndex}
            onHoverIndex={setAutocompleteIndex}
            onSelect={applyComposerItem}
          />
        </div>

        <div className="max-w-[820px] mx-auto rounded-2xl bg-studio-surface border border-studio-strong px-3.5 py-2.5 shadow-studio-popover">
          {replyingTo && (
            <div
              data-testid="composer-reply-preview"
              className="mb-2 flex items-start justify-between gap-2.5 rounded-xl border border-studio border-l-[3px] border-l-studio-accent bg-studio-canvas/90 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[11.5px] font-semibold text-studio-accent truncate">
                  {replyingTo.autor === "usuario" ? "Você" : replyingTo.autorNome}
                </p>
                <div className="flex items-start gap-1.5 text-[12px] text-studio-secondary leading-snug">
                  {replyingTo.hasMedia && (
                    <ImageIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-studio-muted" />
                  )}
                  <p className="line-clamp-2 break-words">
                    {replyingTo.previewTexto || replyingTo.mediaLabel || "Mídia anexada"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                aria-label="Cancelar resposta"
                title="Cancelar resposta (Esc)"
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {listeningVoice && (
            <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-studio-danger/35 bg-studio-danger/10 px-3 py-2 text-[12px]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full bg-studio-danger animate-pulse shrink-0" />
                <span className="font-semibold text-studio-primary">Gravando áudio</span>
                <span className="font-mono text-[11.5px] text-studio-danger tabular-nums">
                  {formatRecordingTimer(recordingSeconds)} / {formatRecordingTimer(maxDurationSec)}
                </span>
                <span
                  className={`text-[11px] font-medium ${speechDetected ? "text-studio-success" : "text-studio-muted"}`}
                >
                  {speechDetected ? "Fala detectada" : "Aguardando fala..."}
                </span>
                <div
                  className="flex items-end gap-0.5 h-4 ml-1"
                  aria-hidden="true"
                >
                  {[20, 40, 60, 80, 100].map((bar) => (
                    <span
                      key={bar}
                      style={{
                        height: `${Math.max(25, recordingLevel >= bar ? 100 : Math.max(25, Math.round(recordingLevel * 0.9)))}%`,
                      }}
                      className={`w-1 rounded-full transition-all ${
                        recordingLevel >= bar - 15 ? "bg-studio-danger" : "bg-studio-danger/35"
                      }`}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={cancelVoiceRecording}
                  className="inline-flex items-center gap-1 rounded-lg border border-studio-strong bg-studio-control px-2.5 py-1 text-[11.5px] font-medium text-studio-secondary hover:bg-studio-control-hover"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Cancelar</span>
                </button>
                <button
                  type="button"
                  onClick={stopRecordingAndTranscribe}
                  className="inline-flex items-center gap-1 rounded-lg bg-studio-light px-2.5 py-1 text-[11.5px] font-semibold text-studio-on-light hover:bg-studio-light-hover"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Finalizar e transcrever</span>
                </button>
              </div>
            </div>
          )}

          {transcribingVoice && (
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-studio-info/35 bg-studio-info/10 px-3 py-2 text-[12px] text-studio-info">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-studio-info" />
              <span>{transcriptionProgress ?? "Transcrevendo áudio..."}</span>
            </div>
          )}

          {voiceError && (
            <div className="mb-2 rounded-xl border border-studio-danger/35 bg-studio-danger/10 px-3 py-2 text-[12px] text-studio-danger">
              <div className="flex items-start justify-between gap-2">
                <span>{voiceError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setVoiceError(null);
                    setPendingFailedAudio(null);
                  }}
                  aria-label="Fechar aviso de microfone"
                  className="text-studio-danger hover:text-studio-primary shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {(pendingFailedAudio || onOpenConnectors) && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {pendingFailedAudio && (
                    <button
                      type="button"
                      onClick={() => void handleAttachFailedAudio()}
                      disabled={uploading}
                      className="inline-flex items-center gap-1 rounded-lg border border-studio-strong bg-studio-control px-2.5 py-1 text-[11.5px] font-semibold text-studio-primary hover:bg-studio-control-hover"
                    >
                      Anexar áudio gravado no chat
                    </button>
                  )}
                  {onOpenConnectors && (
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceError(null);
                        onOpenConnectors();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-studio-info/40 bg-studio-info/15 px-2.5 py-1 text-[11.5px] font-semibold text-studio-info hover:bg-studio-info/25"
                    >
                      Configurar chave em Conexões
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-2 pb-2 mb-2 border-b border-studio">
              {pendingAttachments.map((att, idx) => (
                <div
                  key={`${att.caminho_relativo}-${idx}`}
                  className="flex items-center gap-2 rounded-lg bg-studio-control-active border border-studio-strong px-2.5 py-1 text-[11.5px] text-studio-primary"
                >
                  {att.mime_type.startsWith("image/") ? (
                    <img
                      src={resolveActiveServerUrl(att.url)}
                      alt={att.nome}
                      className="h-5 w-5 rounded object-cover"
                    />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-studio-info" />
                  )}
                  <span className="max-w-[140px] truncate">{att.nome}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((_, pIdx) => pIdx !== idx))
                    }
                    aria-label={`Remover anexo ${att.nome}`}
                    className="text-studio-muted hover:text-studio-primary"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <input
              ref={fileInputRef}
              id="composer-imagepaths-input"
              name="composer_attachments"
              aria-label="Anexar imagens ou referências ImagePaths"
              type="file"
              multiple
              accept="image/*,video/mp4,.pdf,.csv,.txt,.srt"
              className="hidden"
              onChange={(e) => {
                void handlePickFiles(e.target.files);
                e.currentTarget.value = "";
              }}
            />

            <div className="relative w-full">
              {draft.length > 0 && (
                <div
                  ref={mirrorRef}
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-1 pt-0.5 pb-1.5 text-[14px] leading-[1.55] text-studio-primary"
                >
                  {draft.split(/(@[a-zA-Z0-9_-]+)/g).map((part, idx) =>
                    part.startsWith("@") && part.length > 1 ? (
                      <span
                        key={idx}
                        className="rounded bg-studio-info/20 px-0.5 font-medium text-studio-info"
                      >
                        {part}
                      </span>
                    ) : (
                      <span key={idx}>{part}</span>
                    )
                  )}
                  {draft.endsWith("\n") ? "\u200b" : null}
                </div>
              )}
              <textarea
                ref={textareaRef}
                id="composer-message-input"
                name="composer_message"
                aria-label={`Mensagem para ${titleName}`}
                rows={1}
                value={draft}
                onPaste={handlePaste}
                onScroll={(e) => {
                  if (mirrorRef.current) {
                    mirrorRef.current.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setCursorPos(e.target.selectionStart ?? e.target.value.length);
                }}
                onClick={(e) => {
                  setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                }}
                onKeyUp={(e) => {
                  setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                }}
                onKeyDown={(e) => {
                  if (activeTrigger && autocompleteItems.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setAutocompleteIndex((idx) => (idx + 1) % autocompleteItems.length);
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setAutocompleteIndex(
                        (idx) => (idx - 1 + autocompleteItems.length) % autocompleteItems.length
                      );
                      return;
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      const picked = autocompleteItems[autocompleteIndex] ?? autocompleteItems[0];
                      if (picked) {
                        applyComposerItem(picked);
                      }
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      if (triggerKey) {
                        setDismissedTriggerKey(triggerKey);
                      }
                      return;
                    }
                  } else if (e.key === "Escape" && replyingTo) {
                    e.preventDefault();
                    setReplyingTo(null);
                    return;
                  }

                  if (sendShortcut === "mod_enter") {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      void handleSend();
                    }
                  } else if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={
                  uploading
                    ? "Enviando arquivo..."
                    : transcribingVoice
                      ? "Transcrevendo áudio..."
                      : sendShortcut === "mod_enter"
                        ? `Mensagem para ${titleName} (/ comandos · @ menções · Ctrl/⌘+Enter)`
                        : `Mensagem para ${titleName} (/ comandos · @ menções)`
                }
                className={`relative z-10 w-full bg-transparent px-1 pt-0.5 pb-1.5 text-[14px] leading-[1.55] caret-studio-primary placeholder:text-studio-dim focus:outline-none resize-none min-h-[44px] max-h-[260px] ${
                  draft.length > 0 ? "text-transparent" : "text-studio-primary"
                }`}
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="relative shrink-0">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => {
                    if (mode === "agent" && onAskSideQuestion) {
                      setPlusMenuOpen((prev) => !prev);
                    } else {
                      fileInputRef.current?.click();
                    }
                  }}
                  title="Anexar foto, logo ou referência facial (ImagePaths)"
                  aria-label="Anexar referência ImagePaths"
                  className="h-9 w-9 rounded-full flex items-center justify-center text-studio-muted hover:text-studio-primary hover:bg-studio-control-active transition-colors shrink-0"
                >
                  <Plus className="h-4 w-4" />
                </button>

                {plusMenuOpen && (
                  <div className="absolute bottom-full left-0 z-40 mb-2 w-48 rounded-xl border border-studio-strong bg-studio-native-canvas p-1 shadow-studio-popover">
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="block w-full rounded-lg px-2 py-2 text-left text-[12px] font-semibold text-studio-secondary hover:bg-studio-control"
                    >
                      Anexar arquivo
                    </button>
                    {onAskSideQuestion && (
                      <button
                        type="button"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          setSidePanelOpen(true);
                        }}
                        className="block w-full rounded-lg px-2 py-2 text-left text-[12px] font-semibold text-studio-secondary hover:bg-studio-control"
                      >
                        Perguntar ao lado
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {liveVoiceEnabled && onToggleLiveVoice && (
                  <button
                    type="button"
                    onClick={onToggleLiveVoice}
                    aria-label={liveVoiceActive ? "Encerrar voz contínua" : "Iniciar voz contínua"}
                    title={liveVoiceActive ? "Encerrar voz contínua" : "Iniciar voz contínua"}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition shrink-0 ${
                      liveVoiceActive
                        ? "border-studio-info bg-studio-info/20 text-studio-info"
                        : "border-studio bg-studio-native-canvas text-studio-secondary hover:bg-studio-control"
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span>{liveVoiceActive ? "Encerrar voz contínua" : "Iniciar voz contínua"}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={transcribingVoice}
                  onClick={() => void handleVoiceDictation()}
                  title={listeningVoice ? "Finalizar gravação e transcrever" : "Gravar pedido por voz"}
                  aria-label={
                    listeningVoice ? "Finalizar gravação de áudio" : "Gravar ou ditar pedido por voz"
                  }
                  className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 ${
                    listeningVoice
                      ? "bg-studio-danger/20 text-studio-danger ring-1 ring-studio-danger/50"
                      : "text-studio-muted hover:text-studio-primary hover:bg-studio-control-active"
                  }`}
                >
                  {transcribingVoice ? (
                    <Loader2 className="h-4 w-4 animate-spin text-studio-info" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>

                {isWorking && onInterruptTurn && mode === "agent" && (
                  <button
                    type="button"
                    onClick={() => void onInterruptTurn()}
                    aria-label="Interromper turno"
                    className="inline-flex h-9 items-center gap-1 rounded-full border border-studio-danger/60 bg-studio-danger/15 px-3 text-[12px] font-semibold text-studio-danger transition hover:bg-studio-danger/25 shrink-0"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Interromper turno</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    (mode === "channel" && sending) ||
                    uploading ||
                    (!draft.trim() && pendingAttachments.length === 0)
                  }
                  onClick={() => void handleSend()}
                  aria-label="Enviar mensagem"
                  className="h-9 w-9 rounded-full bg-studio-light hover:bg-studio-light-hover disabled:opacity-40 text-studio-on-light flex items-center justify-center transition-colors shrink-0"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
  );
}
