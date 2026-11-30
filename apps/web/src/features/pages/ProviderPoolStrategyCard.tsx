import React from "react";
import type { PoolEstrategiaContas } from "@criativo/contracts";

export interface ProviderPoolStrategyCardProps {
  strategy: PoolEstrategiaContas;
  disabled?: boolean;
  onChangeStrategy: (next: PoolEstrategiaContas) => void | Promise<void>;
}

const OPTIONS: Array<{
  value: PoolEstrategiaContas;
  title: string;
  description: string;
}> = [
  {
    value: "fill_first",
    title: "Preencher primeiro",
    description: "Usa a conta principal até chegar perto do limite antes de trocar.",
  },
  {
    value: "spread",
    title: "Distribuir",
    description: "Divide os Criativos automaticamente entre as contas com maior folga de cota.",
  },
];

export const ProviderPoolStrategyCard: React.FC<ProviderPoolStrategyCardProps> = ({
  strategy,
  disabled = false,
  onChangeStrategy,
}) => {
  return (
    <div className="px-4 py-3 border-t border-studio space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-studio-secondary">
          Estratégia do grupo de contas
        </span>
        <span className="text-[11px] text-studio-muted">
          {strategy === "spread" ? "Modo Spread ativo" : "Modo Fill first ativo"}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Estratégia do grupo de contas"
        className="grid grid-cols-1 sm:grid-cols-2 gap-2"
      >
        {OPTIONS.map((opt) => {
          const active = strategy === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              data-strategy={opt.value}
              onClick={() => {
                if (!active) void onChangeStrategy(opt.value);
              }}
              className={`rounded-xl border p-2.5 text-left transition disabled:opacity-50 ${
                active
                  ? "border-studio-info/60 bg-studio-info/12 text-studio-primary"
                  : "border-studio bg-studio-frame text-studio-secondary hover:border-studio-strong hover:text-studio-primary"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold">{opt.title}</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    active ? "bg-studio-info" : "bg-studio-dim"
                  }`}
                />
              </div>
              <p className="mt-1 text-[11px] leading-snug text-studio-muted">
                {opt.description}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
};
