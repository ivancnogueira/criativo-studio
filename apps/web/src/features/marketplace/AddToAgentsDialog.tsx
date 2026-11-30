import { useEffect, useState } from "react";
import type { AgenteRegistro, MarketplaceSkillItem } from "@criativo/contracts";
import { X } from "lucide-react";

export interface AddToAgentsDialogProps {
  skill: MarketplaceSkillItem | null;
  agentes: AgenteRegistro[];
  onClose: () => void;
  onConfirmBatch: (
    skill: MarketplaceSkillItem,
    nextAgentIds: string[]
  ) => Promise<void>;
}

export function AddToAgentsDialog({
  skill,
  agentes,
  onClose,
  onConfirmBatch,
}: AddToAgentsDialogProps) {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!skill) return;
    setSelected(skill.agentIds ?? []);
    setFilter("");
  }, [skill]);

  if (!skill) return null;

  const filtered = agentes.filter(
    (ag) =>
      ag.nome.toLowerCase().includes(filter.toLowerCase()) ||
      ag.papel.toLowerCase().includes(filter.toLowerCase())
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      await onConfirmBatch(skill, selected);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Adicionar habilidade ${skill.name} aos Criativos`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-studio-overlay p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg space-y-4 rounded-[16px] border border-studio-strong bg-studio-surface p-6 shadow-studio-dialog">
        <div className="flex items-center justify-between">
          <h3 className="text-[20px] font-semibold text-studio-primary">
            Adicionar aos Criativos
          </h3>
          <button
            type="button"
            aria-label="Fechar janela"
            onClick={onClose}
            className="rounded-[8px] p-1 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
          >
            <X size={18} />
          </button>
        </div>

        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filtrar Criativos..."
          className="w-full rounded-[10px] border border-studio bg-studio-control px-3 py-2 text-[14px] text-studio-primary placeholder:text-studio-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
        />

        <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {filtered.map((ag) => {
            const checked = selected.includes(ag.agente_id);
            return (
              <label
                key={ag.agente_id}
                className="flex cursor-pointer items-center justify-between rounded-[10px] border border-studio bg-studio-canvas px-3 py-2 text-[14px] text-studio-primary"
              >
                <span className="truncate">{ag.nome}</span>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelected((prev) =>
                      checked
                        ? prev.filter((id) => id !== ag.agente_id)
                        : [...prev, ag.agente_id]
                    )
                  }
                  className="accent-[var(--studio-info)]"
                />
              </label>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 border-t border-studio pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-studio bg-studio-control px-4 py-2 text-[14px] font-semibold text-studio-primary hover:bg-studio-control-hover"
          >
            Manter registro
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="studio-btn-primary px-5 py-2 text-[14px] disabled:opacity-50"
          >
            Atualizar vínculos
          </button>
        </div>
      </div>
    </div>
  );
}
