import {
  Link2,
  Trash2,
  X,
} from "lucide-react";
import {
  daemonApi,
} from "../../services/websocket-client";
import { stepBadgeMeta } from "./routine-flows-helpers";
import type { RoutineFlowsController } from "./useRoutineFlowsController";

export function RoutineFlowsInspectorAside({ ctrl }: { ctrl: RoutineFlowsController }) {
  const { agente, onOpenRoutineSettings, onOpenAgentChat, selectedItem, setSelectedItem, edgeInstructionDraft, setEdgeInstructionDraft, savingInstruction, setSavingInstruction, loadCanvas, ownerId, activeRun, selectedLink } = ctrl;
  return (
    <>
        {/* Inspetor Lateral do Canvas */}
        {selectedItem && (
          <aside className="w-[300px] shrink-0 bg-studio-canvas border-l border-studio p-4 overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-studio-primary">
                {selectedItem.kind === "link"
                  ? "Conexão do Fluxo"
                  : selectedItem.kind === "routine"
                    ? "Detalhes da Rotina"
                    : "Criativo no Fluxo"}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Fechar detalhes"
                className="text-studio-muted hover:text-studio-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedItem.kind === "link" && selectedLink && (
              <div className="space-y-3">
                <p className="text-[12px] text-studio-muted">
                  <Link2 className="inline h-3.5 w-3.5 mr-1 text-studio-success" />
                  {selectedLink.from_agent_id} → {selectedLink.to_agent_id}
                </p>
                <textarea
                  rows={4}
                  value={edgeInstructionDraft}
                  onChange={(e) => setEdgeInstructionDraft(e.target.value)}
                  placeholder="Instrução específica para este passo..."
                  className="w-full rounded-xl bg-studio-surface border border-studio-strong focus:border-studio-info p-2.5 text-[12px] text-studio-primary focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={savingInstruction}
                    onClick={async () => {
                      setSavingInstruction(true);
                      try {
                        await daemonApi.updateRoutineFlowLink(
                          selectedLink.link_id,
                          edgeInstructionDraft
                        );
                        await loadCanvas(ownerId);
                      } finally {
                        setSavingInstruction(false);
                      }
                    }}
                    className="rounded-xl bg-studio-light hover:bg-studio-light-hover px-3 py-1.5 text-[12px] font-semibold text-studio-on-light"
                  >
                    Salvar instrução
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await daemonApi.deleteRoutineFlowLink(selectedLink.link_id, ownerId);
                      setSelectedItem(null);
                      await loadCanvas(ownerId);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-studio-danger/15 px-3 py-1.5 text-[12px] font-semibold text-studio-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remover conexão</span>
                  </button>
                </div>
              </div>
            )}

            {selectedItem.kind === "routine" && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => onOpenRoutineSettings(selectedItem.id)}
                  className="w-full rounded-xl bg-studio-surface hover:bg-studio-control-active border border-studio py-2 text-[14px] font-semibold text-studio-primary"
                >
                  Configurar rotina
                </button>
              </div>
            )}

            {selectedItem.kind === "agent" && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => onOpenAgentChat(selectedItem.id)}
                  className="w-full rounded-xl bg-studio-surface hover:bg-studio-control-active border border-studio py-2 text-[14px] font-semibold text-studio-info"
                >
                  Abrir chat
                </button>
                {selectedItem.id !== ownerId && (
                  <button
                    type="button"
                    onClick={async () => {
                      await daemonApi.deleteRoutineFlowPosition(
                        ownerId,
                        `agent:${selectedItem.id}`
                      );
                      setSelectedItem(null);
                      await loadCanvas(ownerId);
                    }}
                    className="w-full rounded-xl bg-studio-danger/15 py-2 text-[12px] font-semibold text-studio-danger"
                  >
                    Remover Criativo do fluxo
                  </button>
                )}
              </div>
            )}

            {activeRun && (
              <div className="pt-3 border-t border-studio space-y-2">
                <h3 className="text-[12px] font-semibold text-studio-muted">
                  Linha do tempo da execução
                </h3>
                {activeRun.steps.map((st) => {
                  const stBadge = stepBadgeMeta(st.status);
                  return (
                    <div
                      key={st.step_id}
                      className="rounded-xl bg-studio-surface border border-studio p-2.5 space-y-1 text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-studio-primary">{st.agente_id}</span>
                        <span className={`rounded-full px-2 py-0.5 ${stBadge.classes}`}>
                          {stBadge.label}
                        </span>
                      </div>
                      {st.output && <p className="text-studio-secondary line-clamp-3">{st.output}</p>}
                      {st.erro && <p className="text-studio-danger">{st.erro}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        )}
    </>
  );
}
