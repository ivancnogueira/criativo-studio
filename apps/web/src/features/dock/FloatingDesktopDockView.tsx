import {
  ArrowUp,
  Check,
  ExternalLink,
  Pin,
  PinOff,
  Plus,
  Settings,
  Smartphone,
  X,
} from "lucide-react";
import {
  MascoteAvatar,
  resolveAgentAvatarConfig,
} from "../../components/MascoteAvatar";
import {
  getCriativoDesktopBridge,
} from "../../types/desktop-bridge";
import { CompactDockMarkdown } from "./floating-dock-helpers";
import type { FloatingDockController } from "./useFloatingDockController";

export function FloatingDesktopDockView({ ctrl }: { ctrl: FloatingDockController }) {
  const {
    agentes,
    dockSettings,
    selectedAgentId,
    pickerOpen,
    side,
    dockPinned,
    workingAgentIds,
    progressByAgent,
    draft,
    setDraft,
    sending,
    rosterError,
    activeServerName,
    pillRef,
    messagesEndRef,
    refreshRoster,
    eligibleAgents,
    includedIds,
    dockAgents,
    cancelScheduledCollapse,
    handleExpandPeek,
    handleLeaveDock,
    handleToggleDockPin,
    handleToggleAgentChat,
    handleToggleAgentPicker,
    handleToggleAgentInDock,
    handleCloseDrawer,
    beginDrag,
    moveDrag,
    endDrag,
    selectedAgent,
    selectedMessages,
    handleSendMessage,
    selectedVis,
    showExpandedPill,
    edgeRoundedClass,
    avatarSizePx,
    pillWidthPx,
  } = ctrl;
  return (
    <div
      data-testid="floating-desktop-dock"
      onMouseEnter={cancelScheduledCollapse}
      onMouseLeave={handleLeaveDock}
      className={`h-screen w-screen bg-transparent flex items-center justify-end p-0 gap-2 select-none overflow-hidden ${
        side === "left" ? "flex-row-reverse" : "flex-row"
      }`}
    >
      {/* Seletor de agentes existentes no dock (+) */}
      {pickerOpen && !selectedAgent && (
        <div
          data-testid="floating-dock-agent-picker"
          onPointerDown={(e) => e.stopPropagation()}
          className="w-[300px] max-h-[440px] rounded-[20px] border border-studio-strong bg-studio-frame flex flex-col overflow-hidden text-studio-primary shadow-studio-dialog"
        >
          <div className="h-[46px] shrink-0 px-3.5 border-b border-studio flex items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-studio-primary leading-tight">
                Criativos no dock
              </div>
              <div className="text-[10.5px] text-studio-muted">
                Adicionar ou remover Criativos existentes
              </div>
            </div>
            <button
              type="button"
              title="Fechar seletor"
              aria-label="Fechar seletor de Criativos"
              onClick={() => void handleCloseDrawer()}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {eligibleAgents.length === 0 ? (
              <div className="px-3 py-6 text-center space-y-2.5">
                <div className="text-[12px] text-studio-muted">
                  {rosterError || `Nenhum Criativo disponível em ${activeServerName}.`}
                </div>
                <button
                  type="button"
                  onClick={() => void refreshRoster()}
                  className="inline-flex items-center justify-center rounded-lg border border-studio-strong bg-studio-control hover:bg-studio-control-hover px-3 py-1 text-[11px] font-medium text-studio-primary transition-colors"
                >
                  Tentar novamente
                </button>
              </div>
            ) : (
              eligibleAgents.map((ag) => {
                const vis = resolveAgentAvatarConfig(ag);
                const included = includedIds.includes(ag.agente_id);
                return (
                  <button
                    key={ag.agente_id}
                    type="button"
                    onClick={() => void handleToggleAgentInDock(ag.agente_id, !included)}
                    className="w-full flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 hover:bg-studio-control-hover transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <MascoteAvatar
                        avatar={vis}
                        agentKey={ag.agente_id}
                        size={28}
                        hoverAnimate={false}
                      />
                      <span className="min-w-0">
                        <span className="block text-[12.5px] font-medium text-studio-primary truncate">
                          {ag.nome}
                        </span>
                        <span className="block text-[10.5px] text-studio-muted truncate">
                          {ag.papel}
                        </span>
                      </span>
                    </span>
                    <span
                      className={`h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        included
                          ? "border-studio-info bg-studio-info text-white"
                          : "border-studio-strong bg-transparent text-transparent"
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              void getCriativoDesktopBridge()?.openMainWindow?.({ action: "open-dock-settings" })
            }
            className="shrink-0 px-3.5 py-2.5 border-t border-studio bg-studio-native-canvas hover:bg-studio-control-hover text-[12px] font-medium text-studio-muted hover:text-studio-primary flex items-center justify-between transition-colors"
          >
            <span className="flex items-center gap-2">
              <Settings className="h-3.5 w-3.5" />
              <span>Configurações do dock</span>
            </span>
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      )}
      {/* Card Flutuante de Chat Inline (limpo, sem halo de sombra DWM) */}
      {selectedAgent && (
        <div
          data-testid="floating-dock-chat-card"
          className="w-[370px] h-[556px] rounded-[20px] border border-studio-strong bg-studio-frame flex flex-col overflow-hidden text-studio-primary shadow-studio-dialog"
        >
          {/* Header do Card */}
          <div
            onPointerDown={beginDrag}
            onPointerMove={moveDrag}
            onPointerUp={() => void endDrag()}
            className="h-[46px] shrink-0 px-3.5 border-b border-studio flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
          >
            <div className="flex items-center gap-2 min-w-0">
              <MascoteAvatar
                avatar={selectedVis}
                agentKey={selectedAgent.agente_id}
                size={26}
                animated={
                  workingAgentIds.has(selectedAgent.agente_id) ||
                  selectedAgent.status === "trabalhando"
                }
                mood={
                  workingAgentIds.has(selectedAgent.agente_id) ||
                  selectedAgent.status === "trabalhando"
                    ? "working"
                    : "idle"
                }
                activity={progressByAgent[selectedAgent.agente_id] ?? null}
              />
              <span className="text-[13px] font-semibold truncate">{selectedAgent.nome}</span>
            </div>

            <div
              className="flex items-center gap-1 shrink-0"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                title="Abrir na janela principal"
                aria-label="Abrir na janela principal"
                onClick={() =>
                  void getCriativoDesktopBridge()?.openMainWindow?.({
                    agenteId: selectedAgent.agente_id,
                  })
                }
                className="h-7 w-7 rounded-lg flex items-center justify-center text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Recolher chat flutuante"
                aria-label="Recolher chat flutuante"
                onClick={() => void handleCloseDrawer()}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Lista de mensagens */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 select-text">
            {selectedMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <MascoteAvatar
                  avatar={selectedVis}
                  agentKey={selectedAgent.agente_id}
                  size={44}
                  mood="idle"
                />
                <p className="mt-2.5 text-[13px] font-semibold text-studio-primary">
                  {selectedAgent.nome}
                </p>
                <p className="mt-1 text-[11.5px] text-studio-muted">
                  Envie uma mensagem rápida sem abrir a janela principal.
                </p>
              </div>
            ) : (
              selectedMessages.map((msg) => {
                const isUser = msg.autor === "usuario";
                const isWpp =
                  (msg.metadados as Record<string, unknown> | undefined)?.origem === "whatsapp";
                return (
                  <div
                    key={msg.mensagem_id}
                    className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[86%] rounded-2xl px-3.5 py-2 text-[12.5px] leading-relaxed ${
                        isUser
                          ? "bg-studio-control-active text-studio-primary border border-studio-strong"
                          : "bg-studio-canvas text-studio-primary border border-studio"
                      }`}
                    >
                      {isWpp && (
                        <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-studio-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-studio-success">
                          <Smartphone className="h-2.5 w-2.5" />
                          <span>WhatsApp</span>
                        </div>
                      )}
                      {isUser ? (
                        <p className="whitespace-pre-wrap break-words">{msg.conteudo_markdown}</p>
                      ) : (
                        <CompactDockMarkdown text={msg.conteudo_markdown} />
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {(workingAgentIds.has(selectedAgent.agente_id) ||
              progressByAgent[selectedAgent.agente_id]) && (
              <div className="flex items-center gap-2 text-[11.5px] text-studio-muted px-1">
                <span className="h-2 w-2 rounded-full bg-studio-success animate-pulse" />
                <span className="truncate">
                  {progressByAgent[selectedAgent.agente_id] || "Processando resposta..."}
                </span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input de envio rápido */}
          <form
            onSubmit={(e) => void handleSendMessage(e)}
            className="shrink-0 p-3 pt-2 border-t border-studio bg-studio-native-canvas"
          >
            <div className="flex items-center gap-2 rounded-full border border-studio-strong bg-studio-surface px-3 py-1.5 focus-within:border-studio-info">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={`Mensagem para ${selectedAgent.nome}`}
                className="flex-1 min-w-0 bg-transparent text-[12.5px] text-studio-primary outline-none placeholder:text-studio-dim"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                aria-label={`Enviar para ${selectedAgent.nome}`}
                className="h-7 w-7 rounded-full bg-studio-light hover:bg-studio-light-hover text-studio-on-light flex items-center justify-center transition disabled:opacity-35 shrink-0"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Lingueta discreta colada à borda quando configurada para recolher */}
      {!showExpandedPill ? (
        <button
          type="button"
          data-testid="floating-dock-peek-handle"
          aria-label="Expandir ilha de Criativos"
          title="Expandir ilha de Criativos"
          onMouseEnter={() => void handleExpandPeek()}
          onClick={() => void handleExpandPeek()}
          className={`h-24 ${
            dockSettings.mostrar_faixa_borda !== false
              ? "w-4 border border-studio bg-studio-frame hover:w-5"
              : "w-2 border-transparent bg-transparent opacity-10 hover:opacity-100 hover:w-4 hover:bg-studio-frame"
          } ${edgeRoundedClass} flex items-center justify-center transition-all cursor-pointer`}
        >
          {dockSettings.mostrar_faixa_borda !== false && (
            <span
              className={`h-9 w-1 rounded-full ${
                workingAgentIds.size > 0 ? "bg-studio-success animate-pulse" : "bg-studio-info/70"
              }`}
            />
          )}
        </button>
      ) : (
        /* Aba Lateral Limpa colada à borda (sem barra de nome, sem grip ruidoso e sem sombra difusa) */
        <div
          ref={pillRef}
          data-testid="floating-dock-pill"
          style={{ width: `${pillWidthPx}px` }}
          onPointerDown={beginDrag}
          onPointerMove={moveDrag}
          onPointerUp={() => void endDrag()}
          className={`${edgeRoundedClass} border border-studio bg-studio-frame py-2.5 px-1.5 flex flex-col items-center gap-2 cursor-grab active:cursor-grabbing`}
        >
          <div className="flex flex-col items-center gap-1.5">
            {dockAgents.map((ag) => {
              const vis = resolveAgentAvatarConfig(ag);
              const working = workingAgentIds.has(ag.agente_id) || ag.status === "trabalhando";
              const isSelected = selectedAgentId === ag.agente_id;

              return (
                <button
                  key={ag.agente_id}
                  type="button"
                  title={ag.nome}
                  aria-label={`Conversar com ${ag.nome}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    beginDrag(e);
                  }}
                  onPointerMove={moveDrag}
                  onPointerUp={() => void endDrag()}
                  onClick={() => void handleToggleAgentChat(ag.agente_id)}
                  className={`relative rounded-xl p-1 transition-colors ${
                    isSelected ? "bg-studio-info/20 ring-1 ring-studio-info" : "hover:bg-studio-control-hover"
                  }`}
                >
                  <MascoteAvatar
                    avatar={vis}
                    agentKey={ag.agente_id}
                    size={avatarSizePx}
                    animated={working}
                    mood={working ? "working" : "idle"}
                    activity={progressByAgent[ag.agente_id] ?? null}
                  />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="floating-dock-add-agents-btn"
            title="Adicionar Criativos ao dock"
            aria-label="Adicionar Criativos ao dock"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => void handleToggleAgentPicker()}
            className={`h-8 w-8 rounded-xl flex items-center justify-center transition-colors ${
              pickerOpen
                ? "bg-studio-info/25 text-studio-info ring-1 ring-studio-info"
                : "text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
            }`}
          >
            <Plus className="h-4 w-4" />
          </button>

          <button
            type="button"
            data-testid="floating-dock-pin-toggle"
            title={dockPinned ? "Recolher ilha na borda" : "Manter ilha fixa na borda"}
            aria-label={dockPinned ? "Recolher ilha na borda" : "Manter ilha fixa na borda"}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => void handleToggleDockPin()}
            className="h-6 w-6 rounded-lg flex items-center justify-center text-studio-dim hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
          >
            {dockPinned ? (
              <PinOff className="h-3 w-3" />
            ) : (
              <Pin className="h-3 w-3 text-studio-info" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
