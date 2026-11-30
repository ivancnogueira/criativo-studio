import React, { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Sparkles } from "lucide-react";
import type { SkillSugestaoItem } from "@criativo/contracts";

export interface SkillSuggestionChatCardProps {
  sugestao: SkillSugestaoItem;
  onSave?: (mensagemId: string) => Promise<void> | void;
  onDismiss?: (mensagemId: string) => Promise<void> | void;
}

/**
 * Cartao de sugestao de auto-aprendizado de habilidade no modo ask (LRN-02).
 * Permite inspecionar instrucoes, gravar/atualizar SKILL.md ou dispensar sugestao.
 */
export function SkillSuggestionChatCard({
  sugestao,
  onSave,
  onDismiss,
}: SkillSuggestionChatCardProps): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  const isUpdate = sugestao.acao === "update";
  const previewContent =
    sugestao.instrucoes_preview ?? sugestao.pergunta_markdown;

  const handleSave = async (): Promise<void> => {
    if (busy || !onSave) return;
    setBusy(true);
    try {
      await onSave(sugestao.mensagem_id);
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async (): Promise<void> => {
    if (busy || !onDismiss) return;
    setBusy(true);
    try {
      await onDismiss(sugestao.mensagem_id);
    } finally {
      setBusy(false);
    }
  };

  if (sugestao.status === "dispensada") {
    return (
      <div className="w-full rounded-[14px] bg-studio-canvas border border-studio p-4 flex items-center justify-between gap-2">
        <span className="text-[14px] font-semibold text-studio-muted">{sugestao.nome_skill}</span>
        <span className="text-[12px] font-semibold text-studio-muted">Sugestão dispensada</span>
      </div>
    );
  }

  return (
    <div className="w-full rounded-[14px] bg-studio-surface border border-studio-strong p-4 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="inline-flex items-center gap-1 rounded-full bg-studio-control px-2 py-1 text-[12px] font-semibold text-studio-info">
          <Sparkles className="w-3.5 h-3.5" />
          {isUpdate ? "Revisão de habilidade existente" : "Nova habilidade sugerida"}
        </span>

        {sugestao.status === "salva" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-studio-inset px-2 py-1 text-[12px] font-semibold text-studio-success">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {isUpdate ? "Habilidade atualizada" : "Habilidade gravada"}
          </span>
        )}
      </div>

      <h3 className="text-[14px] font-semibold leading-[1.43] text-studio-primary">
        {sugestao.nome_skill}
      </h3>
      <p className="text-[14px] font-normal leading-[1.43] text-studio-secondary">
        {sugestao.pergunta_markdown}
      </p>

      <div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[12px] font-semibold text-studio-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info rounded"
        >
          {expanded ? (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Recolher instruções
            </>
          ) : (
            <>
              <ChevronRight className="w-3.5 h-3.5" />
              Expandir instruções
            </>
          )}
        </button>
      </div>

      {expanded && (
        <pre className="rounded-lg bg-studio-inset border border-studio p-4 max-h-60 overflow-y-auto text-[12px] font-normal leading-[1.33] font-terminal text-studio-secondary whitespace-pre-wrap">
          {previewContent}
        </pre>
      )}

      {sugestao.status === "aberta" && (
        <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-studio">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSave()}
            className="studio-btn-primary rounded-lg bg-studio-light hover:bg-studio-light-hover px-4 py-2 text-[14px] font-semibold text-studio-on-light disabled:opacity-50"
          >
            {isUpdate ? "Atualizar habilidade" : "Gravar habilidade"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDismiss()}
            className="rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[14px] font-semibold text-studio-secondary"
          >
            Dispensar sugestão
          </button>
        </div>
      )}
    </div>
  );
}
