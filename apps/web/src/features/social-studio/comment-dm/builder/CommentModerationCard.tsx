import React from "react";
import type { CommentHideRules } from "@criativo/contracts";
import { EyeOff } from "lucide-react";

export interface CommentModerationCardProps {
  value: CommentHideRules | null;
  onChange: (next: CommentHideRules) => void;
}

export const CommentModerationCard: React.FC<CommentModerationCardProps> = ({
  value,
  onChange,
}) => {
  const rules: CommentHideRules = value ?? {
    enabled: false,
    hide_links: false,
    hide_phones: false,
    hide_after_reply: false,
    hide_all: false,
    hide_keywords: [],
  };

  const patch = (next: Partial<CommentHideRules>) => onChange({ ...rules, ...next });

  return (
    <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <EyeOff className="h-3.5 w-3.5 shrink-0 text-studio-warning" />
          <span className="font-semibold text-studio-primary">
            Ocultar comentários automaticamente
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={rules.enabled}
          aria-label="Ativar ocultação automática de comentários"
          onClick={() => patch({ enabled: !rules.enabled })}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            rules.enabled ? "bg-studio-info" : "bg-studio-control border border-studio-strong"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              rules.enabled ? "translate-x-4.5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {rules.enabled && (
        <div className="space-y-2.5 pt-1 text-studio-secondary">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(rules.hide_links)}
              onChange={(e) => patch({ hide_links: e.target.checked })}
            />
            <span>Ocultar comentários contendo links/URLs</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(rules.hide_phones)}
              onChange={(e) => patch({ hide_phones: e.target.checked })}
            />
            <span>Ocultar comentários com telefone / WhatsApp</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(rules.hide_after_reply)}
              onChange={(e) => patch({ hide_after_reply: e.target.checked })}
            />
            <span>Ocultar comentário após enviar a DM (DM + Ocultar)</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(rules.hide_all)}
              onChange={(e) => patch({ hide_all: e.target.checked })}
            />
            <span>Ocultar todos os comentários capturados por esta regra</span>
          </label>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-studio-muted">
              Ocultar comentários com palavras proibidas (separe por vírgula)
            </label>
            <input
              value={(rules.hide_keywords ?? []).join(", ")}
              onChange={(e) =>
                patch({
                  hide_keywords: e.target.value
                    .split(",")
                    .map((w) => w.trim())
                    .filter(Boolean),
                })
              }
              placeholder="Ex.: golpe, spam, concorrente"
              className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-1.5 text-[11px] text-studio-primary"
            />
          </div>
          <p className="text-[10px] text-studio-muted">
            Execução segura via Meta Graph API (<code>hide=true</code>) com registro auditado nos logs.
          </p>
        </div>
      )}
    </div>
  );
};
