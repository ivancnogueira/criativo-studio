import { Undo2 } from "lucide-react";
import { daemonApi } from "../../services/websocket-client";
import { AddToAgentsDialog } from "./AddToAgentsDialog";
import { CreateSkillModal } from "./CreateSkillModal";
import { CustomMcpModal } from "./CustomMcpModal";
import type { MarketplacePageController, MarketplacePageProps } from "./useMarketplacePageController";

export function MarketplaceModalsAndToasts({
  ctrl,
  props,
}: {
  ctrl: MarketplacePageController;
  props: MarketplacePageProps;
}) {
  const { agentes, onCreateSkillWithAgent } = props;
  const {
    customMcpModalOpen,
    setCustomMcpModalOpen,
    editingServer,
    setEditingServer,
    createSkillModalOpen,
    setCreateSkillModalOpen,
    batchSkillTarget,
    setBatchSkillTarget,
    skillPendingDelete,
    setSkillPendingDelete,
    undoState,
    unlockedAgents,
    loadCatalogAndApps,
    handleConfirmSkillBatch,
    handleUndoSkillBatch,
  } = ctrl;

  return (
    <>
      {/* Modal Excluir Habilidade */}
      {skillPendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-studio-overlay p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md space-y-4 rounded-[16px] border border-studio-strong bg-studio-surface p-6 shadow-studio-dialog">
            <h3 className="text-[20px] font-semibold text-studio-primary">
              Excluir habilidade {skillPendingDelete.name}?
            </h3>
            <p className="text-[14px] text-studio-muted">
              Os Criativos vinculados perderão acesso imediato às instruções desta habilidade.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSkillPendingDelete(null)}
                className="rounded-full border border-studio bg-studio-control px-4 py-2 text-[14px] font-semibold text-studio-primary hover:bg-studio-control-hover"
              >
                Manter registro
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = skillPendingDelete.skillId;
                  setSkillPendingDelete(null);
                  void daemonApi.deleteLojaSkill(id).then(() => loadCatalogAndApps());
                }}
                className="rounded-full border border-studio-danger/40 bg-studio-danger/15 px-4 py-2 text-[14px] font-semibold text-studio-danger hover:bg-studio-danger/25"
              >
                Excluir habilidade
              </button>
            </div>
          </div>
        </div>
      )}

      <CustomMcpModal
        open={customMcpModalOpen}
        editingServer={editingServer}
        agentes={unlockedAgents}
        onClose={() => {
          setCustomMcpModalOpen(false);
          setEditingServer(null);
        }}
        onSaved={() => void loadCatalogAndApps()}
        onDeleted={() => void loadCatalogAndApps()}
      />

      <CreateSkillModal
        open={createSkillModalOpen}
        agentes={unlockedAgents}
        defaultAgentId={unlockedAgents[0]?.agente_id ?? agentes[0]?.agente_id ?? "estrategista"}
        onClose={() => setCreateSkillModalOpen(false)}
        onCreated={() => void loadCatalogAndApps()}
        onCreateWithAgent={onCreateSkillWithAgent}
      />

      <AddToAgentsDialog
        skill={batchSkillTarget}
        agentes={unlockedAgents}
        onClose={() => setBatchSkillTarget(null)}
        onConfirmBatch={handleConfirmSkillBatch}
      />

      {/* Toast de Undo (6 segundos) */}
      {undoState && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-50 flex items-center gap-3 rounded-[12px] border border-studio-strong bg-studio-surface px-4 py-3 shadow-studio-popover"
        >
          <span className="text-[14px] text-studio-primary">
            Vínculos de <strong>{undoState.skillName}</strong> atualizados.
          </span>
          <button
            type="button"
            onClick={() => void handleUndoSkillBatch()}
            className="inline-flex items-center gap-1 rounded-full border border-studio-info/40 bg-studio-info/15 px-3 py-1 text-[12px] font-semibold text-studio-info hover:bg-studio-info/25"
          >
            <Undo2 size={12} /> Desfazer vínculo
          </button>
        </div>
      )}
    </>
  );
}
