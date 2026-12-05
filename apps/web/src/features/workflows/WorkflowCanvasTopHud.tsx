import React, { useEffect, useState } from "react";
import {
  Activity,
  ChevronDown,
  LayoutGrid,
  ListChecks,
  Pause,
  Play,
  Redo2,
  Save,
  Square,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import { normalizeWorkflowGraph, type WorkflowPresenceMember } from "@criativo/contracts";
import { daemonApi } from "../../services/websocket-client";
import { subscribeWsEvent } from "../../services/ws-transport";
import { WorkflowSwitcher } from "./WorkflowSwitcher";
import { WorkflowVersionBar } from "./WorkflowVersionBar";
import { WORKFLOW_STATUS_META } from "./workflow-canvas-helpers";
import type { WorkflowsCanvasPageProps } from "./workflow-canvas-types";
import type { WorkflowCanvasController } from "./useWorkflowCanvasController";

export function WorkflowCanvasTopHud({
  ctrl,
  props,
  initialPresenceMembers,
}: {
  ctrl: WorkflowCanvasController;
  props: WorkflowsCanvasPageProps;
  initialPresenceMembers?: WorkflowPresenceMember[];
}) {
  const {
    workflows,
    onCreateWorkflow,
    onSaveWorkflow,
    onDeleteWorkflow,
    onGetVersion,
    onRestoreVersion,
    onStopRun,
  } = props;
  const {
    setHiddenDeletedIds,
    visibleWorkflows,
    setActiveWfId,
    currentWf,
    localNos,
    setLocalNos,
    localArestas,
    setLocalArestas,
    localTracos,
    setLocalTracos,
    setLocalRevision,
    selectedEdgeId,
    runsMenuOpen,
    setRunsMenuOpen,
    setInspectorOpen,
    versions,
    setVersions,
    runs,
    setSelectedRunId,
    previewVersion,
    setPreviewVersion,
    restoringVersion,
    setRestoringVersion,
    setPendingDelete,
    setStatusFeedback,
    executing,
    undoStack,
    redoStack,
    localRevRef,
    hydrateWorkflowSideData,
    isReadOnly,
    liveRun,
    handleDeleteEdge,
    handleUndo,
    handleRedo,
    handleAutoLayout,
    handleSaveNow,
    handleRunWorkflow,
    handleCreateFlow,
    doneCount,
    totalExecCount,
  } = ctrl;

  const [presenceMembers, setPresenceMembers] = useState<WorkflowPresenceMember[]>(
    () => initialPresenceMembers ?? []
  );

  useEffect(() => {
    const wfId = currentWf?.workflow_id;
    if (!wfId) {
      setPresenceMembers([]);
      return;
    }
    let active = true;
    const unsubPresence = subscribeWsEvent("workflow:presence", (evt) => {
      if (active && evt.workflowId === wfId) {
        setPresenceMembers(evt.members);
      }
    });
    void daemonApi
      .updateWorkflowPresence(wfId, "join")
      .then((members) => {
        if (active) setPresenceMembers(members);
      })
      .catch(() => {
        void daemonApi
          .listWorkflowPresence(wfId)
          .then((members) => {
            if (active) setPresenceMembers(members);
          })
          .catch(() => {});
      });

    return () => {
      active = false;
      unsubPresence();
      void daemonApi.updateWorkflowPresence(wfId, "leave").catch(() => {});
    };
  }, [currentWf?.workflow_id]);

  return (
    <>
      {/* HUD Superior contido dentro do quadro de Fluxos Criativos */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex max-w-full flex-wrap items-start justify-between gap-2">
        <div className="pointer-events-auto flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <WorkflowSwitcher
            workflows={visibleWorkflows}
            activeWorkflow={currentWf}
            versions={versions}
            onSelectWorkflow={(wfId) => setActiveWfId(wfId)}
            onCreateWorkflow={() => void handleCreateFlow()}
            onRenameWorkflow={(wfId, nextName) => {
              const target = visibleWorkflows.find((w) => w.workflow_id === wfId);
              if (!target) return;
              void onSaveWorkflow({
                workflow_id: wfId,
                nome: nextName,
                descricao: target.descricao,
                nos: localNos,
                arestas: localArestas,
                tracos: localTracos,
                base_revision: localRevRef.current,
              }).then((saved) => setLocalRevision(saved.revisao_grafo ?? localRevRef.current + 1));
            }}
            onDuplicateWorkflow={(wf) => {
              if (onCreateWorkflow) {
                void onCreateWorkflow({
                  nome: `${wf.nome} (Cópia)`,
                  nos: localNos,
                  arestas: localArestas,
                  tracos: localTracos,
                }).then((c) => setActiveWfId(c.workflow_id));
              }
            }}
            onDeleteWorkflow={(wf) => {
              setHiddenDeletedIds((prev) => new Set([...prev, wf.workflow_id]));
              setPendingDelete({ workflowId: wf.workflow_id, nome: wf.nome });
            }}
            onPreviewVersion={async (verId) => {
              if (!currentWf || !onGetVersion) return;
              const rec = await onGetVersion(currentWf.workflow_id, verId);
              setPreviewVersion(rec);
            }}
            onExportWorkflow={async (wf) => {
              try {
                const bundle = await daemonApi.exportWorkflowBundle(wf.workflow_id);
                const slug =
                  wf.nome.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
                  wf.workflow_id;
                const blob = new Blob([JSON.stringify(bundle, null, 2)], {
                  type: "application/json",
                });
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement("a");
                anchor.href = url;
                anchor.download = `${slug}.workflow.json`;
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
                URL.revokeObjectURL(url);
                setStatusFeedback(`Fluxo "${wf.nome}" exportado (${bundle.assets.length} asset(s)).`);
              } catch (err) {
                setStatusFeedback(err instanceof Error ? err.message : "Falha ao exportar fluxo.");
              }
            }}
            onImportWorkflowFile={async (file) => {
              try {
                const rawText = await file.text();
                const parsed = JSON.parse(rawText) as unknown;
                const result = await daemonApi.importWorkflowBundle(parsed);
                await props.onRefreshWorkflows?.();
                const norm = normalizeWorkflowGraph(result.workflow);
                setLocalNos(norm.nos);
                setLocalArestas(norm.arestas);
                setLocalTracos(norm.tracos);
                setLocalRevision(result.workflow.revisao_grafo ?? 0);
                setActiveWfId(result.workflow.workflow_id);
                await hydrateWorkflowSideData(result.workflow.workflow_id);
                setStatusFeedback(
                  "Fluxo importado em estado pausado (ativo: false). Revise gatilhos antes de ativar."
                );
              } catch (err) {
                setStatusFeedback(err instanceof Error ? err.message : "Falha ao importar arquivo .workflow.");
              }
            }}
          />
          {currentWf && !isReadOnly && (
            <button
              type="button"
              data-testid="workflow-active-toggle-btn"
              onClick={() => {
                const nextActive = !currentWf.ativo;
                void onSaveWorkflow({
                  workflow_id: currentWf.workflow_id,
                  nome: currentWf.nome,
                  descricao: currentWf.descricao,
                  nos: localNos,
                  arestas: localArestas,
                  tracos: localTracos,
                  ativo: nextActive,
                  base_revision: localRevRef.current,
                }).then((saved) => {
                  setLocalRevision(saved.revisao_grafo ?? localRevRef.current + 1);
                  setStatusFeedback(nextActive ? "Fluxo ativado." : "Fluxo pausado.");
                });
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                currentWf.ativo
                  ? "border-studio-success/40 bg-studio-success/15 text-studio-success hover:bg-studio-success/25"
                  : "border-studio-warning/40 bg-studio-warning/15 text-studio-warning hover:bg-studio-warning/25"
              }`}
            >
              {currentWf.ativo ? <Play className="h-2.5 w-2.5 fill-current" /> : <Pause className="h-2.5 w-2.5" />}
              <span>{currentWf.ativo ? "Ativo" : "Pausado"}</span>
            </button>
          )}
        </div>

        {/* Barra de versão somente leitura centrada */}
        <div className="pointer-events-auto flex flex-col items-center gap-2">
          <WorkflowVersionBar
            previewVersion={previewVersion}
            restoring={restoringVersion}
            onExitPreview={() => setPreviewVersion(null)}
            onRestoreVersion={async (verId) => {
              if (!currentWf || !onRestoreVersion) return;
              setRestoringVersion(true);
              try {
                const det = await onRestoreVersion(currentWf.workflow_id, verId);
                const norm = normalizeWorkflowGraph(det.workflow);
                setLocalNos(norm.nos);
                setLocalArestas(norm.arestas);
                setLocalTracos(norm.tracos);
                setLocalRevision(det.workflow.revisao_grafo ?? 0);
                setVersions(det.versions ?? []);
                setPreviewVersion(null);
                setStatusFeedback("Versão restaurada para revisão atual.");
              } finally {
                setRestoringVersion(false);
              }
            }}
          />

          {liveRun && (
            <button
              type="button"
              onClick={() => {
                setSelectedRunId(liveRun.run.run_id);
                setInspectorOpen(true);
              }}
              className="flex items-center gap-2 rounded-full border border-studio-info/40 bg-studio-surface px-3 py-1 text-[12px] font-semibold text-studio-primary shadow-xl"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: WORKFLOW_STATUS_META[liveRun.run.status].color }}
              />
              <span>
                Execução #{liveRun.run.numero} · {WORKFLOW_STATUS_META[liveRun.run.status].label} ({doneCount}/
                {Math.max(1, totalExecCount)})
              </span>
            </button>
          )}
        </div>

        {/* Controles à direita do HUD */}
        <div className="pointer-events-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1.5">
          {!isReadOnly && currentWf && (
            <div className="flex items-center gap-1 rounded-xl border border-studio-strong bg-studio-surface p-1 shadow-2xl">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title="Desfazer (Ctrl+Z)"
                aria-label="Desfazer (Ctrl+Z)"
                className="rounded-lg p-1.5 text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Refazer (Ctrl+Shift+Z / Ctrl+Y)"
                aria-label="Refazer (Ctrl+Y)"
                className="rounded-lg p-1.5 text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <Redo2 className="h-4 w-4" />
              </button>
              <div className="mx-0.5 h-4 w-px bg-studio-control-hover" />
              <button
                type="button"
                data-testid="workflow-tidy-up-btn"
                disabled={localNos.length === 0}
                onClick={handleAutoLayout}
                title="Organizar nós em camadas topológicas (Tidy up)"
                aria-label="Organizar (Tidy up)"
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <LayoutGrid className="h-3.5 w-3.5 text-studio-info" />
                <span className="hidden xl:inline">Organizar (Tidy up)</span>
              </button>
            </div>
          )}

          {selectedEdgeId && !isReadOnly && (
            <button
              type="button"
              onClick={() => handleDeleteEdge(selectedEdgeId)}
              className="flex shrink-0 items-center gap-1 rounded-xl border border-studio-danger/40 bg-studio-surface px-2.5 py-1.5 text-[12px] font-semibold whitespace-nowrap text-studio-danger shadow-2xl"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remover conexão</span>
            </button>
          )}

          {presenceMembers.length > 0 && (
            <div
              data-testid="workflow-presence-badge"
              title={presenceMembers.map((m) => `${m.displayName} (${m.role})`).join(", ")}
              aria-label={`${presenceMembers.length} membro(s) ativo(s) no fluxo`}
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[12px] whitespace-nowrap text-studio-success"
            >
              <Users className="h-3.5 w-3.5" />
              <span>{presenceMembers.length} ativo(s)</span>
            </div>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setRunsMenuOpen((v) => !v)}
              className="flex shrink-0 items-center gap-1 rounded-xl border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-studio-secondary shadow-2xl hover:bg-studio-control-active"
            >
              <ListChecks className="h-3.5 w-3.5 text-studio-muted" />
              <span>Histórico de execuções</span>
              <ChevronDown className="h-3.5 w-3.5 text-studio-muted" />
            </button>
            {runsMenuOpen && (
              <div className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-studio-strong bg-studio-surface p-2 shadow-2xl">
                {runs.length === 0 ? (
                  <p className="p-2 text-[12px] text-studio-muted">
                    Aguardando primeira execução deste fluxo.
                  </p>
                ) : (
                  <div className="max-h-60 space-y-1 overflow-y-auto">
                    {runs.slice(0, 15).map((r) => (
                      <button
                        key={r.run.run_id}
                        type="button"
                        onClick={() => {
                          setSelectedRunId(r.run.run_id);
                          setInspectorOpen(true);
                          setRunsMenuOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[12px] text-studio-secondary hover:bg-studio-control-active"
                      >
                        <span>Execução #{r.run.numero}</span>
                        <span className={WORKFLOW_STATUS_META[r.run.status].badgeTextClass}>
                          {WORKFLOW_STATUS_META[r.run.status].label}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {!isReadOnly && currentWf && (
            <button
              type="button"
              onClick={() => void handleSaveNow()}
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[12px] font-semibold whitespace-nowrap text-studio-secondary shadow-2xl hover:bg-studio-control-active"
            >
              <Save className="h-3.5 w-3.5 text-studio-success" />
              <span>Salvar fluxo</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            className="flex shrink-0 items-center gap-1 rounded-xl border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-studio-secondary shadow-2xl hover:bg-studio-control-active"
          >
            <Activity className="h-3.5 w-3.5 text-studio-info" />
            <span>Abrir inspetor</span>
          </button>

          {liveRun && onStopRun ? (
            <button
              type="button"
              onClick={() => void onStopRun(liveRun.run.run_id).then(() => currentWf && hydrateWorkflowSideData(currentWf.workflow_id))}
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-studio-danger/50 bg-studio-danger/15 px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap text-studio-danger shadow-2xl hover:bg-studio-danger/25"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Interromper execução</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!currentWf || executing}
              onClick={() => void handleRunWorkflow()}
              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-studio-light px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap text-studio-on-light shadow-2xl hover:bg-studio-light-hover disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{executing ? "Executando fluxo..." : "Executar fluxo"}</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
