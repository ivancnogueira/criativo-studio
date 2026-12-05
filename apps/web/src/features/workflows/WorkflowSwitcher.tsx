import React, { useEffect, useRef, useState } from "react";
import type { WorkflowVersionSummary, WorkflowVisual } from "@criativo/contracts";
import { Check, ChevronDown, ChevronRight, Copy, Download, Edit3, History, Plus, Trash2, Upload } from "lucide-react";

const VERSION_KIND_LABELS: Record<WorkflowVersionSummary["kind"], string> = {
  auto: "Automática",
  run: "Pré-execução",
  restore: "Restauração",
};

export interface WorkflowSwitcherProps {
  workflows: WorkflowVisual[];
  activeWorkflow: WorkflowVisual | null;
  versions: WorkflowVersionSummary[];
  onSelectWorkflow: (workflowId: string) => void;
  onCreateWorkflow: () => void;
  onRenameWorkflow: (workflowId: string, nextName: string) => void;
  onDuplicateWorkflow: (workflow: WorkflowVisual) => void;
  onDeleteWorkflow: (workflow: WorkflowVisual) => void;
  onPreviewVersion: (versionId: string) => void;
  onExportWorkflow?: (workflow: WorkflowVisual) => void;
  onImportWorkflowFile?: (file: File) => void;
}

export const WorkflowSwitcher: React.FC<WorkflowSwitcherProps> = ({
  workflows,
  activeWorkflow,
  versions,
  onSelectWorkflow,
  onCreateWorkflow,
  onRenameWorkflow,
  onDuplicateWorkflow,
  onDeleteWorkflow,
  onPreviewVersion,
  onExportWorkflow,
  onImportWorkflowFile,
}) => {
  const [open, setOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setRenaming(false);
      }
    };
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setRenaming(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDocDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDocDown);
    };
  }, [open]);

  const activeExecSteps =
    activeWorkflow?.nos.filter((n) => n.tipo !== "nota" && n.tipo !== "shape" && n.tipo !== "text")
      .length ?? 0;

  return (
    <div ref={containerRef} className="relative max-w-full">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Alternar fluxo de trabalho"
        onClick={() => setOpen((v) => !v)}
        className="flex max-w-full items-center gap-2 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-left shadow-2xl hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
      >
        <div className="min-w-0">
          <span className="block max-w-[200px] truncate text-[13px] font-semibold text-studio-primary">
            {activeWorkflow?.nome ?? "Selecionar fluxo"}
          </span>
          <span className="block truncate text-[11px] font-normal text-studio-muted">
            {activeExecSteps} etapa(s) · rev. {activeWorkflow?.revisao_grafo ?? 0}
          </span>
        </div>
        <ChevronDown className="h-4 w-4 shrink-0 text-studio-muted" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-50 mt-2 w-80 rounded-xl border border-studio-strong bg-studio-surface p-2 shadow-2xl"
        >
          <div className="max-h-52 space-y-1 overflow-y-auto">
            {workflows.map((wf) => {
              const isSelected = wf.workflow_id === activeWorkflow?.workflow_id;
              const etapasCount = wf.nos.filter(
                (n) => n.tipo !== "nota" && n.tipo !== "shape" && n.tipo !== "text"
              ).length;
              return (
                <button
                  key={wf.workflow_id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectWorkflow(wf.workflow_id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[14px] ${
                    isSelected
                      ? "bg-studio-control-active font-semibold text-studio-primary"
                      : "font-normal text-studio-secondary hover:bg-studio-control-active/70"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0">
                      {isSelected && <Check className="h-4 w-4 text-studio-info" />}
                    </span>
                    <span className="truncate">{wf.nome}</span>
                  </span>
                  <span className="shrink-0 text-[12px] font-normal text-studio-muted">
                    {etapasCount} etapas
                  </span>
                </button>
              );
            })}
          </div>

          <div className="my-2 h-px bg-studio-control-hover" />

          <div className="space-y-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCreateWorkflow();
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-semibold text-studio-info hover:bg-studio-control-active"
            >
              <Plus className="h-4 w-4" />
              <span>Criar fluxo</span>
            </button>

            {activeWorkflow && !renaming && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDraftName(activeWorkflow.nome);
                  setRenaming(true);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-normal text-studio-secondary hover:bg-studio-control-active"
              >
                <Edit3 className="h-4 w-4 text-studio-muted" />
                <span>Renomear fluxo</span>
              </button>
            )}

            {activeWorkflow && renaming && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draftName.trim()) {
                    onRenameWorkflow(activeWorkflow.workflow_id, draftName.trim());
                  }
                  setRenaming(false);
                  setOpen(false);
                }}
                className="flex items-center gap-1 px-1 py-1"
              >
                <input
                  autoFocus
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="flex-1 rounded-lg border border-studio-info bg-studio-control px-2 py-1 text-[14px] text-studio-primary focus-visible:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-studio-light px-2 py-1 text-[12px] font-semibold text-studio-on-light"
                >
                  Aplicar nome
                </button>
              </form>
            )}

            {activeWorkflow && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDuplicateWorkflow(activeWorkflow);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-normal text-studio-secondary hover:bg-studio-control-active"
              >
                <Copy className="h-4 w-4 text-studio-muted" />
                <span>Duplicar fluxo</span>
              </button>
            )}

            {activeWorkflow && onExportWorkflow && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onExportWorkflow(activeWorkflow);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-normal text-studio-secondary hover:bg-studio-control-active"
              >
                <Download className="h-4 w-4 text-studio-info" />
                <span>Exportar fluxo (.workflow)</span>
              </button>
            )}

            {onImportWorkflowFile && (
              <button
                type="button"
                role="menuitem"
                onClick={() => importInputRef.current?.click()}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-normal text-studio-secondary hover:bg-studio-control-active"
              >
                <Upload className="h-4 w-4 text-studio-success" />
                <span>Importar fluxo (.workflow)</span>
              </button>
            )}

            {activeWorkflow && (
              <div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setVersionsOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-normal text-studio-secondary hover:bg-studio-control-active"
                >
                  <span className="flex items-center gap-2">
                    <History className="h-4 w-4 text-studio-muted" />
                    <span>Histórico de versões</span>
                  </span>
                  <ChevronRight
                    className={`h-4 w-4 text-studio-muted transition-transform ${
                      versionsOpen ? "rotate-90" : ""
                    }`}
                  />
                </button>
                {versionsOpen && (
                  <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-lg bg-studio-inset p-1">
                    {versions.length === 0 ? (
                      <p className="px-2 py-1 text-[12px] text-studio-muted">
                        Nenhuma versão gravada ainda.
                      </p>
                    ) : (
                      versions.slice(0, 50).map((ver) => (
                        <button
                          key={ver.version_id}
                          type="button"
                          onClick={() => {
                            onPreviewVersion(ver.version_id);
                            setOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[12px] text-studio-secondary hover:bg-studio-control-active"
                        >
                          <span>
                            {VERSION_KIND_LABELS[ver.kind]} · rev. #{ver.revisao_grafo}
                          </span>
                          <span className="text-studio-muted">
                            {new Date(ver.criado_em).toLocaleTimeString("pt-BR", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {activeWorkflow && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDeleteWorkflow(activeWorkflow);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[14px] font-semibold text-studio-danger hover:bg-studio-danger/10"
              >
                <Trash2 className="h-4 w-4" />
                <span>Excluir fluxo</span>
              </button>
            )}
          </div>
        </div>
      )}
      <input
        ref={importInputRef}
        type="file"
        accept=".json,.workflow,.workflow.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && onImportWorkflowFile) {
            onImportWorkflowFile(file);
          }
          e.target.value = "";
          setOpen(false);
        }}
      />
    </div>
  );
};
