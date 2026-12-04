import React from "react";
import { ChevronUp } from "lucide-react";
import { ChannelMascoteCluster, MascoteAvatar } from "../../components/MascoteAvatar";
import { ModelProviderPopover } from "../../components/ModelProviderPopover";
import { SideQuestionPanel } from "./SideQuestionPanel";
import { ThreadTabsBar } from "./ThreadTabsBar";
import { ChatHeaderBar } from "./ChatHeaderBar";
import { ChatMessageItem } from "./ChatMessageItem";
import { ChatLiveActivityAndCards } from "./ChatLiveActivityAndCards";
import { ChatComposerBar } from "./ChatComposerBar";
import { useChatConversationController } from "./useChatConversationController";
import type { AgentConversationViewProps } from "./chat-types";

export {
  McpSignInChatCard,
  type McpSignInCardState,
  type MarketplaceAppSuggestionItem,
  type McpSignInChatCardProps,
} from "./McpSignInChatCard";
export type { ChatLiveRunState, AgentConversationViewProps } from "./chat-types";

/**
 * Tela de Conversa rica por Agente ou Canal em Equipe com fidelidade visual ao criativo.
 */
export const AgentConversationView: React.FC<AgentConversationViewProps> = (props) => {
  const ctrl = useChatConversationController(props);
  const {
    mode,
    agente,
    mensagens,
    provedores,
    onUpdateModelAndEffort,
    onOpenConnectors,
    threads = [],
    activeThread = null,
    onSelectThread,
    onCreateQuickThread,
    onDismissThreadTab,
    hideInlineThreadTabs = false,
    pagination,
    onLoadOlderMessages,
    onJumpToLatest,
    onAskSideQuestion,
    compactActions = false,
    chatFooterExtra,
    emptyStateFooter,
  } = props;

  const {
    messagesScrollRef,
    messagesContentRef,
    messagesEndRef,
    prevScrollHeightRef,
    handleMessagesScroll,
    snapScrollToBottomInstant,
    channelMembers,
    channelWorkingAgentIds,
    agentAvatar,
    isWorking,
    liveMood,
    liveActivity,
    titleName,
    popoverOpen,
    setPopoverOpen,
    currentModel,
    currentEffort,
    sidePanelOpen,
    setSidePanelOpen,
  } = ctrl;

  return (
    <div
      data-compact-actions={compactActions ? "true" : "false"}
      className="flex-1 min-w-0 h-full bg-studio-canvas flex overflow-hidden"
    >
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {!hideInlineThreadTabs && mode === "agent" && onSelectThread && onCreateQuickThread && (
          <ThreadTabsBar
            threads={threads}
            activeThreadId={activeThread?.thread_id ?? null}
            onSelectThread={onSelectThread}
            onStartNewTaskTab={onCreateQuickThread}
            onDismissThreadTab={onDismissThreadTab}
          />
        )}

        <ChatHeaderBar ctrl={ctrl} props={props} />

        {/* Área de mensagens rolável */}
        <div
          ref={messagesScrollRef}
          onScroll={handleMessagesScroll}
          className="relative flex-1 overflow-y-auto px-5 py-5"
        >
          <div
            ref={messagesContentRef}
            className={mensagens.length === 0 ? "h-full flex flex-col" : "space-y-5"}
          >
            {pagination?.has_older && onLoadOlderMessages && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={pagination.loading_older}
                  onClick={async () => {
                    if (messagesScrollRef.current) {
                      prevScrollHeightRef.current = messagesScrollRef.current.scrollHeight;
                    }
                    await onLoadOlderMessages();
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-studio bg-studio-surface px-4 py-1 text-[12px] font-semibold text-studio-secondary transition hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>
                    {pagination.loading_older ? "Carregando anteriores..." : "Carregar anteriores"}
                  </span>
                </button>
              </div>
            )}

            {mensagens.length === 0 ? (
              <div
                className={`h-full flex flex-col items-center justify-center text-center mx-auto ${
                  emptyStateFooter ? "max-w-2xl w-full" : "max-w-md"
                }`}
              >
                {mode === "channel" ? (
                  <ChannelMascoteCluster
                    members={channelMembers}
                    size={64}
                    workingAgentIds={channelWorkingAgentIds}
                  />
                ) : (
                  <MascoteAvatar
                    avatar={agentAvatar}
                    agentKey={agente?.agente_id}
                    size={68}
                    animated={isWorking}
                    trackCursor
                    mood={liveMood}
                    activity={liveActivity}
                  />
                )}
                <h3 className="text-[17px] font-semibold text-studio-primary mt-4">{titleName}</h3>
                <p className="text-[12.5px] text-studio-muted mt-1 max-w-md">
                  {mode === "channel"
                    ? "Envie um briefing para coordenar todos os especialistas deste canal simultaneamente."
                    : `${agente?.papel}. Envie um tema ou anexe referências ImagePaths em + abaixo.`}
                </p>
                {emptyStateFooter}
              </div>
            ) : (
              mensagens.map((msg) => (
                <ChatMessageItem key={msg.mensagem_id} msg={msg} ctrl={ctrl} props={props} />
              ))
            )}

            <ChatLiveActivityAndCards ctrl={ctrl} props={props} />

            {chatFooterExtra}

            <div ref={messagesEndRef} />
          </div>

          {pagination?.has_newer && onJumpToLatest && (
            <div className="sticky bottom-2 flex justify-center pointer-events-none">
              <button
                type="button"
                onClick={() => {
                  void Promise.resolve(onJumpToLatest()).finally(() => snapScrollToBottomInstant());
                }}
                className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-studio-info bg-studio-surface px-4 py-1 text-[12px] font-semibold text-studio-primary shadow-studio-popover hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
              >
                <span>Voltar ao fim</span>
              </button>
            </div>
          )}
        </div>

        <ChatComposerBar ctrl={ctrl} props={props} />

        {mode === "agent" && (
          <ModelProviderPopover
            open={popoverOpen}
            onClose={() => setPopoverOpen(false)}
            provedores={provedores}
            selectedModel={currentModel}
            selectedEffort={currentEffort}
            onSelectModelAndEffort={(m, eff) => {
              void onUpdateModelAndEffort(m, eff);
            }}
            onOpenConnectors={onOpenConnectors}
          />
        )}
      </div>

      {mode === "agent" && onAskSideQuestion && (
        <SideQuestionPanel
          open={sidePanelOpen}
          agenteNome={titleName}
          agenteAvatar={agentAvatar}
          threadId={activeThread?.thread_id ?? null}
          onAsk={onAskSideQuestion}
          onClose={() => setSidePanelOpen(false)}
        />
      )}
    </div>
  );
};
