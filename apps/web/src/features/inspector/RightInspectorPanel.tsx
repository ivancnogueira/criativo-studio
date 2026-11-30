import React from "react";
import {
  ArrowLeft,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { AgentRoutinesSettings } from "../routines/AgentRoutinesSettings";
import { InspectorHubAndToolsTabs } from "./InspectorHubAndToolsTabs";
import { InspectorAgentExtraTabs } from "./InspectorAgentExtraTabs";
import { InspectorAgentConfigTab } from "./InspectorAgentConfigTab";
import { InspectorChannelConfigTab } from "./InspectorChannelConfigTab";
import type { InspectorSubView, RightInspectorPanelProps } from "./inspector-types";
import { useRightInspectorController } from "./useRightInspectorController";

export type { InspectorSubView, RightInspectorPanelProps };

export const RightInspectorPanel: React.FC<RightInspectorPanelProps> = (props) => {
  const ctrl = useRightInspectorController(props);
  const {
    open,
    widthPx,
    agente,
    canal = null,
    canais = [],
    routineFocusSignal = null,
    onClose,
    onOpenRoutineThread,
    onRoutinesChanged,
    onAddChannelMemory,
    onDeleteChannelMemory,
  } = props;

  const {
    subView,
    setSubView,
    backTarget,
    panelTitle,
    channelMemories,
    setChannelMemories,
    channelMemoryDraft,
    setChannelMemoryDraft,
    pendingPermissionModal,
    setPendingPermissionModal,
    handleConfirmPermission,
  } = ctrl;

  if (!open) return null;

  return (
    <aside
      aria-label={canal && !agente ? "Inspetor contextual da equipe" : "Inspetor contextual do Criativo"}
      style={widthPx ? { width: `${widthPx}px` } : { width: "330px" }}
      className="relative shrink-0 bg-studio-canvas border-l border-studio flex flex-col h-full overflow-hidden"
    >
      <div className="h-[48px] shrink-0 px-3.5 flex items-center justify-between gap-2 border-b border-studio">
        {subView === "hub" ? (
          <span className="text-[12px] font-medium text-studio-dim">
            {canal && !agente ? "Painel da equipe" : "Painel do Criativo"}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setSubView(backTarget)}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-studio-secondary hover:text-studio-primary transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{panelTitle}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar inspetor lateral"
          className="h-7 w-7 rounded-lg flex items-center justify-center text-studio-muted hover:text-studio-primary hover:bg-studio-control ml-auto"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 min-w-0">
        <InspectorHubAndToolsTabs ctrl={ctrl} props={props} />
        <InspectorAgentExtraTabs ctrl={ctrl} props={props} />
        <InspectorAgentConfigTab ctrl={ctrl} props={props} />
        {subView === "channel_routines" && canal && (
          <AgentRoutinesSettings
            ownerKind="canal"
            ownerId={canal.canal_id}
            ownerName={canal.nome}
            canais={canais}
            initialSelectedRoutineId={routineFocusSignal?.rotinaId ?? null}
            onBackToHub={() => setSubView("channel_config")}
            onOpenThreadOrChat={onOpenRoutineThread}
            onRoutinesChanged={onRoutinesChanged}
          />
        )}

        {subView === "channel_memories" && canal && (
          <div className="space-y-4">
            <p className="rounded-xl bg-studio-surface border border-studio p-3 text-[11.5px] text-studio-muted leading-relaxed">
              Memórias salvas aqui pertencem exclusivamente à equipe <strong className="text-studio-primary">{canal.nome}</strong>. Outras conversas individuais dos Criativos não as enxergam.
            </p>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={channelMemoryDraft}
                onChange={(e) => setChannelMemoryDraft(e.target.value)}
                placeholder="Ex.: Aprovar copy antes de gerar arte..."
                aria-label="Adicionar memória da equipe"
                className="flex-1 rounded-xl bg-studio-surface border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim focus:outline-none"
              />
              <button
                type="button"
                disabled={!channelMemoryDraft.trim() || !onAddChannelMemory}
                onClick={async () => {
                  if (!onAddChannelMemory || !channelMemoryDraft.trim()) return;
                  const txt = channelMemoryDraft.trim();
                  setChannelMemoryDraft("");
                  const next = await onAddChannelMemory(canal.canal_id, txt);
                  setChannelMemories(next);
                }}
                className="rounded-xl bg-studio-control-active hover:bg-studio-control-hover disabled:opacity-40 px-3 py-1.5 text-[12px] font-medium text-studio-primary"
              >
                Fixar
              </button>
            </div>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {channelMemories.length === 0 ? (
                <p className="rounded-xl border border-studio bg-studio-surface p-3.5 text-[11.5px] text-studio-dim">
                  Nenhuma memória salva para esta equipe ainda.
                </p>
              ) : (
                channelMemories.map((m) => (
                  <div
                    key={m.memoria_id}
                    className="flex items-start justify-between gap-2 rounded-lg bg-studio-surface border border-studio px-3 py-2 text-[11.5px] text-studio-secondary"
                  >
                    <span className="min-w-0 flex-1 break-words">{m.texto}</span>
                    {onDeleteChannelMemory && (
                      <button
                        type="button"
                        aria-label="Remover memória da equipe"
                        onClick={async () => {
                          await onDeleteChannelMemory(canal.canal_id, m.memoria_id);
                          setChannelMemories((prev) =>
                            prev.filter((item) => item.memoria_id !== m.memoria_id)
                          );
                        }}
                        className="text-studio-dim hover:text-studio-danger shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
        <InspectorChannelConfigTab ctrl={ctrl} props={props} />
      </div>

      {/* Modal de confirmação explícita ao ampliar permission_level */}
      {pendingPermissionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-studio-overlay p-[16px] backdrop-blur-sm">
          <div className="w-full max-w-[420px] space-y-[16px] rounded-xl border border-studio-warning/40 bg-studio-surface p-[20px] shadow-studio-dialog">
            <div className="flex items-start gap-[12px]">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-studio-warning/15 text-studio-warning">
                <ShieldAlert size={18} />
              </div>
              <div className="space-y-1">
                <h4 className="text-[14px] font-semibold text-studio-primary">
                  Ampliar permissões de {agente?.nome ?? "agente"}?
                </h4>
                <p className="text-[12px] text-studio-muted">
                  Acesso ampliado permite editar pastas fora das restrições padrão do Criativo.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-[8px]">
              <button
                type="button"
                onClick={() => setPendingPermissionModal(null)}
                className="rounded-lg bg-studio-control-active px-3 py-2 text-[12px] font-semibold text-studio-primary hover:bg-studio-control-hover"
              >
                Manter restrição
              </button>
              <button
                type="button"
                onClick={handleConfirmPermission}
                className="rounded-lg bg-studio-light px-4 py-2 text-[12px] font-semibold text-studio-on-light hover:bg-studio-light-hover"
              >
                Conceder acesso
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
