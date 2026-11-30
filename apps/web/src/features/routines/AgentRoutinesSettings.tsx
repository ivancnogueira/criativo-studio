import React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Play,
  Trash2,
} from "lucide-react";
import { daemonApi } from "../../services/websocket-client";
import type { AgentRoutinesSettingsProps } from "./routine-settings-types";
import { useAgentRoutinesController } from "./useAgentRoutinesController";
import { RoutineListView, RoutineRunsHistoryPanel } from "./RoutineListAndHistory";
import { RoutineTriggerConfigFields } from "./RoutineTriggerConfigFields";
import { RoutinePoliciesAndDestinationFields } from "./RoutinePoliciesAndDestinationFields";

export const AgentRoutinesSettings: React.FC<AgentRoutinesSettingsProps> = (props) => {
  const ctrl = useAgentRoutinesController(props);
  const {
    onRoutinesChanged
  } = props;
  const {
    mode,
    setMode,
    draft,
    setDraft,
    saving,
    testingNow,
    setTestingNow,
    confirmDeleteOpen,
    setConfirmDeleteOpen,
    unsavedConfirmOpen,
    setUnsavedConfirmOpen,
    errorMsg,
    setErrorMsg,
    statusBanner,
    setStatusBanner,
    isDirty,
    reloadRoutines,
    loadRoutineHistory,
    handleSave,
    handleBackFromEditor
  } = ctrl;

  if (mode === "list") {
    return <RoutineListView ctrl={ctrl} props={props} />;
  }

  return (
    <div className="w-full min-w-0 space-y-4 text-studio-primary">
      {/* Cabeçalho do Editor */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBackFromEditor}
          className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-studio-secondary hover:text-studio-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Voltar à lista</span>
        </button>

        {draft.rotina_id && (
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-studio-danger hover:underline"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Excluir rotina</span>
          </button>
        )}
      </div>

      {unsavedConfirmOpen && (
        <div className="rounded-xl bg-studio-surface border border-studio-warning/50 p-4 space-y-3">
          <div className="flex items-center gap-2 text-studio-warning">
            <AlertTriangle className="h-4 w-4" />
            <span className="text-[14px] font-semibold">Há alterações não salvas</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setUnsavedConfirmOpen(false);
                setMode("list");
              }}
              className="rounded-xl bg-studio-danger px-3 py-1.5 text-[12px] font-semibold text-white"
            >
              Descartar alterações
            </button>
            <button
              type="button"
              onClick={() => setUnsavedConfirmOpen(false)}
              className="rounded-xl bg-studio-control-active hover:bg-studio-control-hover px-3 py-1.5 text-[12px] font-semibold text-studio-primary"
            >
              Continuar editando
            </button>
          </div>
        </div>
      )}

      {confirmDeleteOpen && draft.rotina_id && (
        <div className="rounded-xl bg-studio-surface border border-studio-danger/50 p-4 space-y-3">
          <p className="text-[14px] font-normal text-studio-secondary">
            Excluir esta rotina removerá também sua agenda e webhook dedicado.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                if (!draft.rotina_id) return;
                await daemonApi.deleteRoutine(draft.rotina_id);
                setConfirmDeleteOpen(false);
                await reloadRoutines();
                onRoutinesChanged?.();
                setMode("list");
              }}
              className="rounded-xl bg-studio-danger px-3 py-1.5 text-[12px] font-semibold text-white"
            >
              Confirmar exclusão
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className="rounded-xl bg-studio-control-active hover:bg-studio-control-hover px-3 py-1.5 text-[12px] font-semibold text-studio-primary"
            >
              Manter rotina
            </button>
          </div>
        </div>
      )}

      {/* Barra de Ações */}
      <div className="rounded-xl bg-studio-surface border border-studio p-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={draft.ativa}
          onClick={() => setDraft((d) => ({ ...d, ativa: !d.ativa }))}
          className="inline-flex items-center gap-2 text-[14px] font-semibold text-studio-primary"
        >
          <span
            className={`inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              draft.ativa ? "bg-studio-success" : "bg-studio-control-active"
            }`}
          >
            <span
              className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                draft.ativa ? "translate-x-4" : "translate-x-1"
              }`}
            />
          </span>
          <span>{draft.ativa ? "Rotina ativa" : "Rotina pausada"}</span>
        </button>

        <div className="flex items-center gap-2">
          {draft.rotina_id && !isDirty && (
            <button
              type="button"
              disabled={testingNow}
              onClick={async () => {
                if (!draft.rotina_id) return;
                setTestingNow(true);
                setErrorMsg(null);
                try {
                  await daemonApi.testRoutine(draft.rotina_id);
                  setStatusBanner("Execução de teste colocada na fila.");
                  await loadRoutineHistory(draft.rotina_id);
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : "Erro ao testar rotina.");
                } finally {
                  setTestingNow(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-control-active hover:bg-studio-control-hover px-3 py-1.5 text-[14px] font-semibold text-studio-primary"
            >
              <Play className="h-3.5 w-3.5 text-studio-success" />
              <span>{testingNow ? "Enfileirando..." : "Testar rotina"}</span>
            </button>
          )}

          <button
            type="button"
            disabled={saving || (Boolean(draft.rotina_id) && !isDirty)}
            onClick={() => void handleSave()}
            className="rounded-xl bg-studio-light hover:bg-studio-light-hover px-4 py-1.5 text-[14px] font-semibold text-studio-on-light disabled:opacity-45"
          >
            {saving ? "Salvando..." : "Salvar rotina"}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-studio-danger/10 border border-studio-danger/40 p-3 text-[12px] text-studio-danger">
          {errorMsg}
        </div>
      )}
      {statusBanner && (
        <div className="rounded-xl bg-studio-success/10 border border-studio-success/40 p-3 text-[12px] text-studio-success">
          {statusBanner}
        </div>
      )}

      {/* Nome da rotina */}
      <div className="space-y-1">
        <label
          htmlFor="routine-name-input"
          className="block text-[12px] font-semibold text-studio-secondary"
        >
          Nome da rotina
        </label>
        <input
          id="routine-name-input"
          type="text"
          value={draft.nome}
          onChange={(e) => setDraft((d) => ({ ...d, nome: e.target.value }))}
          placeholder="Ex.: Resumo diário de engajamento"
          className="w-full rounded-xl bg-studio-surface border border-studio-strong focus:border-studio-info px-3 py-2 text-[14px] font-normal text-studio-primary focus:outline-none"
        />
      </div>

      <RoutineTriggerConfigFields ctrl={ctrl} props={props} />
      <RoutinePoliciesAndDestinationFields ctrl={ctrl} props={props} />
      <RoutineRunsHistoryPanel ctrl={ctrl} props={props} />
    </div>
  );
};
