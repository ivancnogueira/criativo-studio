import { CheckCircle2, PartyPopper, ArrowRight, Settings2 } from "lucide-react";

export interface SetupCompletionCardProps {
  summary?: string[];
  busy?: boolean;
  onFinishAndHide: () => void | Promise<void>;
  onContinueConfiguring?: () => void;
}

export function SetupCompletionCard({
  summary = [],
  busy = false,
  onFinishAndHide,
  onContinueConfiguring,
}: SetupCompletionCardProps) {
  const items =
    summary.length > 0
      ? summary
      : [
          "Identidade e posicionamento da marca registrados no estúdio",
          "Agentes prontos para operar com pastas e ferramentas nativas",
        ];

  return (
    <div
      data-testid="setup-completion-card"
      className="mx-auto mt-4 max-w-[820px] rounded-2xl border border-studio-strong bg-studio-surface p-5 shadow-studio-popover"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-studio-success/15 text-studio-success">
          <PartyPopper className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[15px] font-semibold text-studio-primary">
              Configuração inicial concluída com sucesso!
            </h4>
            <span className="rounded-full bg-studio-success/15 px-2.5 py-0.5 text-[11px] font-semibold text-studio-success">
              Tudo pronto
            </span>
          </div>
          <p className="text-[13px] text-studio-secondary leading-relaxed">
            Seu ambiente do CriativoOS está preparado. Confira o resumo abaixo antes de ir para o
            Estrategista Editorial:
          </p>
          <ul className="space-y-1.5 pt-1">
            {items.map((item, idx) => (
              <li
                key={`${idx}-${item}`}
                className="flex items-start gap-2 text-[12.5px] text-studio-primary"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-studio-success" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2.5 pt-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onFinishAndHide()}
              className="inline-flex items-center gap-2 rounded-xl bg-studio-info px-4 py-2 text-[13px] font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
            >
              <span>Finalizar e ocultar assistente</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            {onContinueConfiguring && (
              <button
                type="button"
                disabled={busy}
                onClick={onContinueConfiguring}
                className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-control px-3.5 py-2 text-[12.5px] font-medium text-studio-secondary transition hover:bg-studio-control-hover hover:text-studio-primary"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Continuar configurando</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
