import React from "react";
import type { AutomationTriggerType, CreateCommentDmRuleInput } from "@criativo/contracts";
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  MessageCircle,
  MessageSquareText,
  Plus,
  Sparkles,
  UserCheck,
} from "lucide-react";
import {
  buildBlankRulePayload,
  INSTAGRAM_AUTOMATION_TEMPLATES,
} from "./automation-templates";

export interface NewAutomationTemplateModalProps {
  open: boolean;
  activeFolderId?: string | null;
  onClose: () => void;
  onSelectPayload: (payload: CreateCommentDmRuleInput) => void;
}

function renderTriggerIcon(trigger: AutomationTriggerType) {
  if (trigger === "story_mention" || trigger === "story_reply") {
    return <AtSign className="h-4 w-4 text-studio-warning" />;
  }
  if (trigger === "dm_keyword" || trigger === "default_reply") {
    return <MessageSquareText className="h-4 w-4 text-studio-info" />;
  }
  return <MessageCircle className="h-4 w-4 text-studio-success" />;
}

/**
 * Tela in-focus (substitui a listagem sem overlay modal) para iniciar
 * uma nova automação a partir de um dos 5 templates ou do zero.
 */
export const NewAutomationTemplateModal: React.FC<NewAutomationTemplateModalProps> = ({
  open,
  activeFolderId = null,
  onClose,
  onSelectPayload,
}) => {
  if (!open) return null;

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-studio-inset text-studio-primary">
      {/* Cabeçalho in-focus */}
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-studio bg-studio-frame px-5 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Minhas Automações
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-studio-info" />
              <h2 className="truncate text-sm font-semibold text-studio-primary">
                Nova Automação Instagram
              </h2>
            </div>
            <p className="truncate text-[11px] text-studio-muted">
              Escolha um modelo pronto em 1 clique ou comece do zero no construtor híbrido.
            </p>
          </div>
        </div>
      </header>

      {/* Grade full-width in-focus */}
      <div className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {INSTAGRAM_AUTOMATION_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelectPayload(tpl.buildPayload(activeFolderId))}
              className="group flex flex-col justify-between text-left rounded-2xl border border-studio bg-studio-native-canvas p-5 hover:border-studio-info/60 hover:bg-studio-surface transition-all shadow-xs"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-studio-strong bg-studio-frame">
                    {tpl.id === "comment_follow_gate" ? (
                      <UserCheck className="h-4 w-4 text-studio-success" />
                    ) : (
                      renderTriggerIcon(tpl.triggerType)
                    )}
                  </span>
                  <span className="rounded-full border border-studio-info/30 bg-studio-info/10 px-2.5 py-0.5 text-[10px] font-semibold text-studio-info">
                    {tpl.badge}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-studio-primary group-hover:text-studio-info transition-colors">
                    {tpl.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-studio-muted">
                    {tpl.subtitle}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tpl.stepsSummary.map((st) => (
                    <span
                      key={st}
                      className="rounded-md border border-studio bg-studio-frame px-2 py-0.5 text-[10px] text-studio-secondary"
                    >
                      {st}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-5 flex items-center justify-between border-t border-studio pt-3 text-xs font-semibold text-studio-info">
                <span>Usar modelo</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          ))}

          <div className="flex flex-col justify-between rounded-2xl border border-dashed border-studio-strong bg-studio-frame/60 p-5">
            <div className="space-y-2.5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-studio-strong bg-studio-native-canvas">
                <Plus className="h-4 w-4 text-studio-primary" />
              </span>
              <h3 className="text-sm font-semibold text-studio-primary">Começar do Zero</h3>
              <p className="text-xs leading-relaxed text-studio-muted">
                Escolha o gatilho inicial e monte seu fluxo no Construtor Guiado ou Grafo Visual.
              </p>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-2">
              {[
                { type: "comment" as const, label: "Comentário em Post / Reel" },
                { type: "story_reply" as const, label: "Resposta / Menção em Story" },
                { type: "dm_keyword" as const, label: "Palavra-chave na DM" },
              ].map((opt) => (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => onSelectPayload(buildBlankRulePayload(opt.type, activeFolderId))}
                  className="flex items-center justify-between rounded-xl border border-studio-strong bg-studio-surface px-3.5 py-2 text-xs font-medium text-studio-primary hover:bg-studio-control-hover transition-colors"
                >
                  <span>{opt.label}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-studio-muted" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
