import { useState } from "react";
import type { StatusTarefa, TarefaRegistro } from "@criativo/contracts";
import { AlertCircle, CheckCircle2, Clock, Loader2, RotateCcw, Trash2 } from "lucide-react";

interface TaskCardProps {
  tarefa: TarefaRegistro;
  isSelected: boolean;
  onSelect: (tarefaId: string) => void;
  onRetry: (tarefaId: string) => void;
  onCancel: (tarefaId: string) => void;
}

const STATUS_BADGE: Record<StatusTarefa, { label: string; classes: string }> = {
  pendente: {
    label: "Pendente",
    classes: "border-studio-strong bg-studio-control text-studio-muted",
  },
  executando: {
    label: "Executando",
    classes: "border-studio-info/40 bg-studio-info/15 text-studio-info",
  },
  aguardando_aprovacao: {
    label: "Aguardando Aprovação",
    classes: "border-studio-warning/40 bg-studio-warning/15 text-studio-warning",
  },
  concluido: {
    label: "Concluído",
    classes: "border-studio-success/40 bg-studio-success/15 text-studio-success",
  },
  falha: {
    label: "Falha",
    classes: "border-studio-danger/40 bg-studio-danger/15 text-studio-danger",
  },
  cancelado: {
    label: "Cancelado",
    classes: "border-studio bg-studio-control/60 text-studio-dim",
  },
};

export function TaskCard({
  tarefa,
  isSelected,
  onSelect,
  onRetry,
  onCancel,
}: TaskCardProps) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const badge = STATUS_BADGE[tarefa.status];

  return (
    <div
      className={`rounded-xl border p-3 transition ${
        isSelected
          ? "border-studio-info bg-studio-control-active"
          : "border-studio bg-studio-canvas hover:border-studio-strong"
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(tarefa.tarefa_id)}
        className="w-full text-left"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded bg-studio-native-canvas border border-studio px-1.5 py-0.5 font-mono text-[11px] text-studio-muted">
              P{tarefa.prioridade} • {tarefa.tipo}
            </span>
            <span className="rounded bg-studio-native-canvas border border-studio px-1.5 py-0.5 text-[11px] uppercase text-studio-muted">
              {tarefa.canal_origem}
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.classes}`}
          >
            {tarefa.status === "executando" && <Loader2 className="h-3 w-3 animate-spin" />}
            {tarefa.status === "concluido" && <CheckCircle2 className="h-3 w-3" />}
            {tarefa.status === "pendente" && <Clock className="h-3 w-3" />}
            {tarefa.status === "falha" && <AlertCircle className="h-3 w-3" />}
            {badge.label}
          </span>
        </div>

        <h3 className="mt-2 text-sm font-semibold text-studio-primary">{tarefa.titulo}</h3>

        {tarefa.agente_id && (
          <p className="mt-1 text-xs text-studio-muted">
            Especialista: <span className="text-studio-secondary">{tarefa.agente_id}</span>
          </p>
        )}
      </button>

      {tarefa.status === "falha" && (
        <div className="mt-2 rounded-lg border border-studio-danger/30 bg-studio-danger/10 p-2 text-xs text-studio-danger">
          <p>
            Falha na execução do Criativo [{tarefa.agente_id ?? "Especialista"}].{" "}
            {tarefa.erro_detalhes ?? "Erro inesperado no processamento."}
          </p>
          <button
            type="button"
            onClick={() => onRetry(tarefa.tarefa_id)}
            className="mt-1.5 inline-flex items-center gap-1 rounded bg-studio-danger px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
          >
            <RotateCcw className="h-3 w-3" />
            Tentar Novamente
          </button>
        </div>
      )}

      {(tarefa.status === "pendente" || tarefa.status === "executando") && (
        <div className="mt-2 flex items-center justify-end gap-2">
          {!confirmCancel ? (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="inline-flex items-center gap-1 text-xs text-studio-muted hover:text-studio-danger"
            >
              <Trash2 className="h-3 w-3" />
              Cancelar
            </button>
          ) : (
            <div className="flex w-full items-center justify-between gap-2 rounded-lg border border-studio-danger/40 bg-studio-native-canvas p-2 text-xs">
              <span className="text-studio-danger">
                Tem certeza que deseja cancelar esta tarefa em andamento?
              </span>
              <div className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmCancel(false);
                    onCancel(tarefa.tarefa_id);
                  }}
                  className="rounded bg-studio-danger px-2 py-0.5 text-white"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  className="rounded border border-studio-strong px-2 py-0.5 text-studio-muted"
                >
                  Voltar
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
