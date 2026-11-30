import React, { useEffect, useState } from "react";
import type {
  EditorialPostFormato,
  MetaPostingIntelligenceReport,
} from "@criativo/contracts";
import { Award, CalendarPlus, ChevronDown, ChevronUp, Clock, Sparkles } from "lucide-react";
import { daemonApi } from "../../services/websocket-client";

export interface EditorialBestTimesBarProps {
  initialReport?: MetaPostingIntelligenceReport | null;
  onApplyRecommendation: (dataIso: string, formato: EditorialPostFormato) => void;
}

const FORMAT_LABELS: Record<EditorialPostFormato, string> = {
  carrossel: "Carrossel",
  reels: "Reels",
  feed_4_5: "Feed 4:5",
  story: "Story",
};

/**
 * Faixa compacta colapsável de recomendação de melhores horários e preenchimento rápido no Calendário Editorial (META42-03).
 */
export const EditorialBestTimesBar: React.FC<EditorialBestTimesBarProps> = ({
  initialReport,
  onApplyRecommendation,
}) => {
  const [report, setReport] = useState<MetaPostingIntelligenceReport | null>(initialReport ?? null);
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(!initialReport);

  useEffect(() => {
    if (initialReport) {
      setReport(initialReport);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
    setLoading(true);
    void daemonApi
      .getPostingIntelligence({ periodo: "30d", timezone })
      .then((res) => {
        if (!cancelled) setReport(res);
      })
      .catch(() => {
        // Silencioso no calendário caso ainda não haja dados ou backend offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialReport]);

  if (loading || !report) return null;

  const top3 = report.melhores_horarios.slice(0, 3);
  const champion = report.formatos_campeoes.find((f) => f.campeao) ?? report.formatos_campeoes[0];
  const slot = report.proximo_slot_sugerido;

  return (
    <div className="rounded-2xl border border-studio bg-studio-native-canvas px-4 py-3 text-studio-primary">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-studio-success" />
          <span className="text-xs font-semibold text-studio-primary">
            Melhores Horários & Formato Campeão
          </span>
          {champion && (
            <span className="inline-flex items-center gap-1 rounded-md bg-studio-success/15 px-2 py-0.5 text-[10.5px] font-semibold text-studio-success">
              <Award className="h-3 w-3" />
              {FORMAT_LABELS[champion.editorial_formato]}
            </span>
          )}
          <span className="text-[11px] text-studio-muted">({report.timezone})</span>
        </div>

        <div className="flex items-center gap-2">
          {slot && (
            <button
              type="button"
              onClick={() => onApplyRecommendation(slot.data_agendada, slot.formato_recomendado)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              <span>Agendar no melhor horário</span>
            </button>
          )}
          <button
            type="button"
            aria-label={expanded ? "Recolher melhores horários" : "Expandir melhores horários"}
            onClick={() => setExpanded((prev) => !prev)}
            className="rounded-lg border border-studio-strong bg-studio-canvas p-1.5 text-studio-muted hover:text-studio-primary"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-studio pt-2.5 text-xs">
          {top3.length === 0 ? (
            <p className="text-[11.5px] text-studio-muted">
              Sincronize sua Galeria IG para liberar recomendações automáticas de horários e formatos campeões.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {top3.map((h) => (
                <span
                  key={`${h.dia_semana}-${h.hora}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-studio bg-studio-canvas px-2.5 py-1 text-[11px] text-studio-secondary"
                >
                  <Clock className="h-3 w-3 text-studio-info" />
                  <span className="font-medium text-studio-primary">{h.faixa_label}</span>
                  <span className="text-studio-muted">score {h.score_medio}</span>
                </span>
              ))}
            </div>
          )}

          {slot && (
            <p className="text-[11px] text-studio-muted">
              Próximo slot livre:{" "}
              <span className="font-semibold text-studio-primary">
                {slot.dia_label} {slot.data_agendada} às {slot.hora_sugerida}
              </span>{" "}
              ({FORMAT_LABELS[slot.formato_recomendado]})
            </p>
          )}
        </div>
      )}
    </div>
  );
};
