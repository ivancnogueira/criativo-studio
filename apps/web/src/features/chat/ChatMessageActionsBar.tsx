import React, { useEffect, useRef, useState } from "react";
import type { MensagemChat } from "@criativo/contracts";
import {
  Check,
  Copy,
  CornerUpLeft,
  Edit3,
  GitBranch,
  Loader2,
  MoreHorizontal,
  Pin,
  PinOff,
  Quote,
} from "lucide-react";

interface ChatMessageActionsBarProps {
  msg: MensagemChat;
  isUser: boolean;
  isPinned: boolean;
  copiedId: string | null;
  openMessageMenuId: string | null;
  setOpenMessageMenuId: React.Dispatch<React.SetStateAction<string | null>>;
  onBranchFromMessage?: (mensagemId: string) => Promise<void>;
  onTogglePinMessage?: (mensagem: MensagemChat, pinned: boolean) => Promise<void>;
  onCopy: (key: string, value: string) => Promise<void> | void;
  onReplyToMessage: (msg: MensagemChat) => void;
  onEditAsDraft: (conteudo: string) => void;
}

export const ChatMessageActionsBar: React.FC<ChatMessageActionsBarProps> = ({
  msg,
  isUser,
  isPinned,
  copiedId,
  openMessageMenuId,
  setOpenMessageMenuId,
  onBranchFromMessage,
  onTogglePinMessage,
  onCopy,
  onReplyToMessage,
  onEditAsDraft,
}) => {
  const [branching, setBranching] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ text: string; isError?: boolean } | null>(
    null,
  );
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const isMenuOpen = openMessageMenuId === msg.mensagem_id;
  const isCopied = copiedId === msg.mensagem_id;
  const isOptimisticMsg = msg.mensagem_id.startsWith("temp-");

  useEffect(() => {
    if (!isMenuOpen || typeof document === "undefined") return;
    const onOutside = (evt: MouseEvent) => {
      if (
        menuContainerRef.current &&
        evt.target instanceof Node &&
        !menuContainerRef.current.contains(evt.target)
      ) {
        setOpenMessageMenuId(null);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [isMenuOpen, setOpenMessageMenuId]);

  const showTempFeedback = (text: string, isError = false) => {
    setActionFeedback({ text, isError });
    window.setTimeout(() => {
      setActionFeedback((cur) => (cur?.text === text ? null : cur));
    }, 3000);
  };

  const handleBranch = async () => {
    if (!onBranchFromMessage || branching) return;
    if (isOptimisticMsg) {
      showTempFeedback("Aguarde a mensagem terminar de enviar.", true);
      return;
    }
    setBranching(true);
    setActionFeedback(null);
    setOpenMessageMenuId(null);
    try {
      await onBranchFromMessage(msg.mensagem_id);
    } catch (err) {
      showTempFeedback(
        err instanceof Error ? err.message : "Não foi possível ramificar esta mensagem.",
        true,
      );
    } finally {
      setBranching(false);
    }
  };

  const handleTogglePin = async () => {
    if (!onTogglePinMessage || pinning) return;
    if (isOptimisticMsg) {
      showTempFeedback("Aguarde a mensagem terminar de enviar.", true);
      return;
    }
    setPinning(true);
    setActionFeedback(null);
    setOpenMessageMenuId(null);
    try {
      await onTogglePinMessage(msg, !isPinned);
      showTempFeedback(isPinned ? "Mensagem desafixada." : "Mensagem fixada.");
    } catch (err) {
      showTempFeedback(
        err instanceof Error ? err.message : "Falha ao atualizar fixação.",
        true,
      );
    } finally {
      setPinning(false);
    }
  };

  const alwaysVisibleClass =
    isMenuOpen || branching || pinning || isCopied || Boolean(actionFeedback)
      ? "opacity-100"
      : "opacity-0 group-hover:opacity-100 focus-within:opacity-100";

  return (
    <div
      className={`mt-1.5 flex flex-wrap items-center gap-1.5 transition-opacity ${
        isUser ? "justify-end" : "justify-start"
      } ${alwaysVisibleClass}`}
    >
      {onBranchFromMessage && (
        <button
          type="button"
          disabled={branching || isOptimisticMsg}
          onClick={() => void handleBranch()}
          className="inline-flex items-center gap-1 rounded-lg border border-studio bg-studio-surface px-2 py-1 text-[11.5px] font-semibold text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary disabled:opacity-50"
        >
          {branching ? <Loader2 className="h-3 w-3 animate-spin" /> : <GitBranch className="h-3 w-3" />}
          <span>{branching ? "Ramificando..." : "Ramificar conversa"}</span>
        </button>
      )}

      {onTogglePinMessage && (
        <button
          type="button"
          disabled={pinning || isOptimisticMsg}
          onClick={() => void handleTogglePin()}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] font-semibold transition disabled:opacity-50 ${
            isPinned
              ? "border-studio-info/40 bg-studio-info/10 text-studio-info hover:bg-studio-info/20"
              : "border-studio bg-studio-surface text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary"
          }`}
        >
          {pinning ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : isPinned ? (
            <PinOff className="h-3 w-3" />
          ) : (
            <Pin className="h-3 w-3" />
          )}
          <span>{isPinned ? "Desafixar mensagem" : "Fixar mensagem"}</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => void onCopy(msg.mensagem_id, msg.conteudo_markdown)}
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] font-semibold transition ${
          isCopied
            ? "border-studio-success/45 bg-studio-success/15 text-studio-success"
            : "border-studio bg-studio-surface text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary"
        }`}
      >
        {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        <span>{isCopied ? "Copiado!" : "Copiar texto"}</span>
      </button>

      <button
        type="button"
        onClick={() => onReplyToMessage(msg)}
        className="inline-flex items-center gap-1 rounded-lg border border-studio bg-studio-surface px-2 py-1 text-[11.5px] font-semibold text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary"
      >
        <CornerUpLeft className="h-3 w-3" />
        <span>Responder mensagem</span>
      </button>

      <div ref={menuContainerRef} className="relative">
        <button
          type="button"
          aria-label="Mais ações"
          aria-expanded={isMenuOpen}
          onClick={() =>
            setOpenMessageMenuId((cur) => (cur === msg.mensagem_id ? null : msg.mensagem_id))
          }
          className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-lg border border-studio bg-studio-surface text-studio-muted hover:bg-studio-control-active hover:text-studio-primary"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>

        {isMenuOpen && (
          <div
            role="menu"
            className={`absolute bottom-full z-30 mb-1.5 min-w-[205px] rounded-xl border border-studio-strong bg-studio-canvas p-1 shadow-studio-popover ${
              isUser ? "right-0" : "left-0"
            }`}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const quoted = msg.conteudo_markdown
                  .trim()
                  .split(/\r?\n/)
                  .map((line) => `> ${line}`)
                  .join("\n");
                void onCopy(`${msg.mensagem_id}-quote`, quoted);
                setOpenMessageMenuId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary"
            >
              <Quote className="h-3.5 w-3.5 text-studio-muted" />
              <span>Copiar como citação</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onEditAsDraft(msg.conteudo_markdown);
                setOpenMessageMenuId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary"
            >
              <Edit3 className="h-3.5 w-3.5 text-studio-muted" />
              <span>Editar e reenviar</span>
            </button>

            {onTogglePinMessage && (
              <button
                type="button"
                role="menuitem"
                disabled={pinning || isOptimisticMsg}
                onClick={() => void handleTogglePin()}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary disabled:opacity-50"
              >
                {isPinned ? (
                  <PinOff className="h-3.5 w-3.5 text-studio-info" />
                ) : (
                  <Pin className="h-3.5 w-3.5 text-studio-muted" />
                )}
                <span>{isPinned ? "Desafixar mensagem" : "Fixar mensagem"}</span>
              </button>
            )}

            {onBranchFromMessage && (
              <button
                type="button"
                role="menuitem"
                disabled={branching || isOptimisticMsg}
                onClick={() => void handleBranch()}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary disabled:opacity-50"
              >
                <GitBranch className="h-3.5 w-3.5 text-studio-muted" />
                <span>Ramificar a partir daqui</span>
              </button>
            )}
          </div>
        )}
      </div>

      {actionFeedback && (
        <span
          className={`text-[11px] font-medium ${
            actionFeedback.isError ? "text-studio-danger" : "text-studio-success"
          }`}
        >
          {actionFeedback.text}
        </span>
      )}
    </div>
  );
};
