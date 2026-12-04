import {
  ChevronDown,
  Database,
  MessageCircleQuestion,
  PanelRight,
  RotateCcw,
  Settings,
  Trash2,
} from "lucide-react";
import { ChannelMascoteCluster, MascoteAvatar } from "../../components/MascoteAvatar";
import {
  findProviderModelInfo,
  pickCompatibleEffort,
  resolveModelSupportedEfforts,
} from "../../components/ModelProviderPopover";
import { ProviderLogo } from "../../components/ProviderLogo";
import { PinnedMessagesPopover } from "./PinnedMessagesPopover";
import { EFFORT_LABELS, type AgentConversationViewProps } from "./chat-types";
import type { ChatConversationController } from "./useChatConversationController";

export function ChatHeaderBar({
  ctrl,
  props,
}: {
  ctrl: ChatConversationController;
  props: AgentConversationViewProps;
}) {
  const {
    mode,
    agente,
    canal,
    mensagens,
    inspectorOpen,
    onToggleInspector,
    onOpenChannelSettings,
    activeThread = null,
    onJumpToMessage,
    pins = [],
    onTogglePinMessage,
    onAskSideQuestion,
    onStartNewChat,
    onOpenSharedTables,
    compactActions = false,
    onClearHistory,
    hideInspectorToggle = false,
  } = props;

  const {
    channelMembers,
    channelWorkingAgentIds,
    agentAvatar,
    liveMood,
    liveActivity,
    isWorking,
    titleName,
    setPopoverOpen,
    currentProvider,
    currentModel,
    currentEffort,
    currentThreadId,
    setSidePanelOpen,
    sidePanelOpen,
    allowNewChat,
    confirmClearHistory,
    setConfirmClearHistory,
    clearingHistory,
    setClearingHistory,
  } = ctrl;

  return (
        <div className="h-[48px] shrink-0 border-b border-studio px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {mode === "channel" ? (
              <ChannelMascoteCluster
                members={channelMembers}
                size={34}
                workingAgentIds={channelWorkingAgentIds}
              />
            ) : (
              <MascoteAvatar
                avatar={agentAvatar}
                agentKey={agente?.agente_id}
                size={36}
                mood={liveMood}
                activity={liveActivity}
                animated={isWorking}
              />
            )}
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-studio-primary truncate">
                {activeThread ? `${titleName} · ${activeThread.titulo}` : titleName}
              </div>
              <div className="text-[11px] text-studio-dim truncate">
                {mode === "channel"
                  ? canal?.descricao?.trim() ||
                    `${canal?.membros_agentes?.length ?? 0} Criativos coordenados`
                  : agente?.papel}
              </div>
            </div>
          </div>

          {/* Botão central de Modelo + Esforço: exibido apenas em conversa individual (em equipes cada agente usa seu próprio provedor/modelo) */}
          {mode === "agent" && (() => {
            const selectedModelInfo = findProviderModelInfo(props.provedores, currentModel);
            const supportedEfforts = resolveModelSupportedEfforts(selectedModelInfo);
            const displayEffort = pickCompatibleEffort(selectedModelInfo, currentEffort);
            return (
              <button
                type="button"
                onClick={() => setPopoverOpen(true)}
                aria-label="Trocar provedor, modelo e esforço"
                className="inline-flex items-center gap-2 rounded-full bg-studio-surface hover:bg-studio-control-active border border-studio-strong px-3.5 py-1.5 text-[12px] font-medium text-studio-primary transition-colors shrink-0"
              >
                <ProviderLogo provider={currentProvider} size={14} />
                <span className="max-w-[150px] truncate">{currentModel}</span>
                {supportedEfforts.length > 1 && (
                  <>
                    <span className="text-studio-dim">·</span>
                    <span className="text-studio-muted">{EFFORT_LABELS[displayEffort]}</span>
                  </>
                )}
                <ChevronDown className="h-3.5 w-3.5 text-studio-muted" />
              </button>
            );
          })()}

          <div className={`flex items-center shrink-0 ${compactActions ? "gap-1" : "gap-2"}`}>
            {mode === "channel" && onOpenChannelSettings && (
              <button
                type="button"
                onClick={onOpenChannelSettings}
                aria-label="Configurações da equipe"
                title="Configurações da equipe"
                className={`inline-flex items-center gap-1.5 rounded-lg border border-studio bg-studio-surface font-semibold text-studio-secondary transition hover:bg-studio-control hover:text-studio-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info ${
                  compactActions ? "h-7 px-2 text-[11px]" : "h-8 px-2.5 text-[12px]"
                }`}
              >
                <Settings className="h-3.5 w-3.5 text-studio-muted" />
                <span>Configurações</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenSharedTables?.()}
              aria-label="Abrir tabelas SQL compartilhadas"
              title="Tabelas SQL"
              className={`inline-flex items-center gap-1 rounded-lg border border-studio bg-studio-surface font-semibold text-studio-secondary transition hover:bg-studio-control hover:text-studio-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info ${
                compactActions ? "h-7 px-1.5 text-[11px]" : "h-8 px-2 text-[12px]"
              }`}
            >
              <Database className="h-3.5 w-3.5 text-studio-info" />
              <span>Tabelas SQL</span>
            </button>

            {mode === "agent" && onTogglePinMessage && onJumpToMessage && (
              <PinnedMessagesPopover
                pins={pins}
                currentThreadId={currentThreadId}
                onJumpToPin={async (pin) => {
                  await onJumpToMessage(pin.thread_id, pin.mensagem_id);
                }}
                onUnpin={async (pin) => {
                  await onTogglePinMessage(
                    {
                      mensagem_id: pin.mensagem_id,
                      canal_id: pin.thread_id,
                      agente_id: agente?.agente_id ?? null,
                      autor: pin.autor,
                      conteudo_markdown: pin.conteudo_resumo,
                      anexos: [],
                      steps: [],
                      thread_id: pin.thread_id,
                      lida: true,
                      criado_em: pin.criado_em,
                    },
                    false
                  );
                }}
              />
            )}

            {mode === "agent" && onAskSideQuestion && (
              <button
                type="button"
                onClick={() => setSidePanelOpen((s) => !s)}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info ${
                  sidePanelOpen
                    ? "border-studio-info bg-studio-control-active text-studio-primary"
                    : "border-studio bg-studio-surface text-studio-secondary hover:bg-studio-control hover:text-studio-primary"
                }`}
              >
                <MessageCircleQuestion className="h-3.5 w-3.5" />
                <span>Perguntar ao lado</span>
              </button>
            )}

            {mode === "agent" && !activeThread && allowNewChat && onStartNewChat && (
              <button
                type="button"
                onClick={() => void onStartNewChat()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-studio bg-studio-surface px-2 text-[12px] font-semibold text-studio-secondary transition hover:bg-studio-control hover:text-studio-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reiniciar contexto</span>
              </button>
            )}

            {onClearHistory && !activeThread && mensagens.length > 0 && (
              confirmClearHistory ? (
                <div className="inline-flex items-center gap-1 rounded-lg border border-studio-danger/40 bg-studio-native-canvas px-2 py-1 text-[11px]">
                  <span className="text-studio-danger font-medium">Apagar histórico?</span>
                  <button
                    type="button"
                    disabled={clearingHistory}
                    onClick={async () => {
                      setClearingHistory(true);
                      try {
                        await onClearHistory();
                        setConfirmClearHistory(false);
                      } finally {
                        setClearingHistory(false);
                      }
                    }}
                    className="rounded px-1.5 py-0.5 bg-studio-danger text-white font-semibold hover:opacity-90"
                  >
                    Sim
                  </button>
                  <button
                    type="button"
                    disabled={clearingHistory}
                    onClick={() => setConfirmClearHistory(false)}
                    className="rounded px-1.5 py-0.5 bg-studio-control-active text-studio-secondary hover:bg-studio-control-hover"
                  >
                    Não
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  title="Apagar histórico do chat"
                  aria-label="Apagar histórico do chat"
                  onClick={() => setConfirmClearHistory(true)}
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-studio-muted hover:bg-studio-danger/15 hover:text-studio-danger transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )
            )}

            {!hideInspectorToggle && (
              <button
                type="button"
                onClick={onToggleInspector}
                title={inspectorOpen ? "Recolher painel direito" : "Abrir inspetor lateral"}
                aria-label="Alternar inspetor lateral"
                className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                  inspectorOpen
                    ? "bg-studio-control-active text-studio-primary"
                    : "text-studio-muted hover:bg-studio-surface hover:text-studio-primary"
                }`}
              >
                <PanelRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
  );
}
