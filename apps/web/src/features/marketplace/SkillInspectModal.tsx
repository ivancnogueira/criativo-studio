import { FileCode2, Loader2, X } from "lucide-react";
import type { SkillInspectTarget } from "./marketplace-helpers";
import { SkillCategoryIcon } from "./SkillCategoryIcon";

export interface SkillInspectModalProps {
  target: SkillInspectTarget | null;
  onClose: () => void;
}

/**
 * Modal temático Light/Dark para inspecionar o conteúdo completo de `SKILL.md` e seu caminho em disco.
 */
export function SkillInspectModal({ target, onClose }: SkillInspectModalProps) {
  if (!target) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Inspecionar SKILL.md de ${target.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-studio-overlay p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[84vh] w-full max-w-2xl flex-col overflow-hidden rounded-[16px] border border-studio-strong bg-studio-surface shadow-studio-dialog"
      >
        <div className="flex items-start justify-between gap-3 border-b border-studio px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <SkillCategoryIcon category={target.category} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-[16px] font-semibold tracking-[-0.01em] text-studio-primary">
                  {target.name}
                </h3>
                <span className="rounded-full border border-studio bg-studio-control px-2 py-0.5 text-[11px] font-medium text-studio-secondary">
                  {target.sourceLabel}
                </span>
              </div>
              {target.pathOnDisk && (
                <p className="mt-0.5 truncate font-mono text-[11.5px] text-studio-muted">
                  {target.pathOnDisk}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar janela"
            onClick={onClose}
            className="rounded-[8px] p-1.5 text-studio-muted transition-colors hover:bg-studio-control-hover hover:text-studio-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-studio/60 bg-studio-canvas/60 px-5 py-2 text-[11.5px] text-studio-muted">
          <span className="inline-flex items-center gap-1.5 font-medium text-studio-secondary">
            <FileCode2 size={14} className="text-studio-info" />
            SKILL.md
          </span>
          {target.loading && (
            <span className="inline-flex items-center gap-1.5 text-studio-info">
              <Loader2 size={12} className="animate-spin" />
              Carregando arquivo completo...
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <pre className="whitespace-pre-wrap rounded-[12px] border border-studio bg-studio-inset p-4 font-mono text-[12px] leading-relaxed text-studio-secondary">
            {target.markdown || "# Sem conteúdo markdown disponível para esta habilidade."}
          </pre>
        </div>
      </div>
    </div>
  );
}
