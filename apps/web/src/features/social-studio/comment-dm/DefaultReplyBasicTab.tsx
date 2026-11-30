import React, { useState } from "react";
import type { CommentDmRule, CreateCommentDmRuleInput } from "@criativo/contracts";
import { ArrowRight, Clock, Pencil, Power, ShieldCheck, Sparkles } from "lucide-react";
import { CommentDmSelect } from "./CommentDmSelect";

export interface DefaultReplyBasicTabProps {
  defaultReplyRule: CommentDmRule | null;
  onEditRule: (rule: CommentDmRule | CreateCommentDmRuleInput) => void;
  onToggleRule: (rule: CommentDmRule) => Promise<void>;
  onUpdateCooldown: (ruleId: string, cooldownSec: number) => Promise<void>;
}

const COOLDOWN_OPTIONS = [
  { value: "900", label: "15 minutos por contato" },
  { value: "3600", label: "1 hora por contato (Recomendado)" },
  { value: "21600", label: "6 horas por contato" },
  { value: "86400", label: "24 horas por contato" },
];

export const DefaultReplyBasicTab: React.FC<DefaultReplyBasicTabProps> = ({
  defaultReplyRule,
  onEditRule,
  onToggleRule,
  onUpdateCooldown,
}) => {
  const [savingCooldown, setSavingCooldown] = useState(false);

  const openEditor = () => {
    onEditRule(
      defaultReplyRule ?? {
        conta_id: null,
        nome: "Instagram Default Reply",
        ativo: false,
        trigger_type: "default_reply",
        match_mode: "any",
        post_scope: "all_posts",
        cooldown_sec: 3600,
        opening_message: {
          text: "Olá! Obrigado pela mensagem. Em instantes nossa equipe responde por aqui.",
          button_label: "Ver opções",
        },
        flow_nodes: [],
      },
    );
  };

  const handleCooldownChange = async (value: string) => {
    if (!defaultReplyRule) return;
    setSavingCooldown(true);
    try {
      await onUpdateCooldown(defaultReplyRule.rule_id, Number(value) || 3600);
    } finally {
      setSavingCooldown(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-studio bg-studio-native-canvas p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-studio-info" />
              <h2 className="text-base font-semibold text-studio-primary">
                Resposta Padrão do Instagram (Default Reply)
              </h2>
              {defaultReplyRule && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wider ${
                    defaultReplyRule.ativo
                      ? "border-studio-success/40 bg-studio-success/15 text-studio-success"
                      : "border-studio bg-studio-control text-studio-muted"
                  }`}
                >
                  {defaultReplyRule.ativo ? "LIVE" : "PAUSADA"}
                </span>
              )}
            </div>
            <p className="text-xs text-studio-muted leading-relaxed">
              Dispara automaticamente quando um seguidor envia uma mensagem direta que não aciona
              nenhuma automação específica, sempre respeitando proteção anti-echo e cooldown anti-spam.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {defaultReplyRule && (
              <button
                type="button"
                onClick={() => void onToggleRule(defaultReplyRule)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                  defaultReplyRule.ativo
                    ? "border-studio-warning/40 bg-studio-warning/15 text-studio-warning"
                    : "border-studio-success/40 bg-studio-success/15 text-studio-success"
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                {defaultReplyRule.ativo ? "Pausar" : "Ativar"}
              </button>
            )}
            <button
              type="button"
              onClick={openEditor}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              <Pencil className="h-3.5 w-3.5" />
              {defaultReplyRule ? "Editar Fluxo da Resposta Padrão" : "Configurar Resposta Padrão"}
            </button>
          </div>
        </div>

        {defaultReplyRule ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 rounded-xl border border-studio bg-studio-frame p-4 text-xs">
            <div className="lg:col-span-2 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-studio-muted">
                Mensagem atual configurada
              </p>
              <p className="whitespace-pre-line text-studio-primary">
                “{defaultReplyRule.opening_message.text || "(Sem texto)"}”
              </p>
              <p className="text-[11px] text-studio-muted">
                {defaultReplyRule.flow_nodes.length} bloco(s) conectado(s) ·{" "}
                {defaultReplyRule.metrics?.executions ?? 0} disparo(s)
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-studio-secondary">
                <Clock className="h-3.5 w-3.5 text-studio-info" />
                Cooldown anti-spam {savingCooldown ? "(salvando...)" : ""}
              </label>
              <CommentDmSelect
                value={String(defaultReplyRule.cooldown_sec ?? 3600)}
                onChange={(v) => void handleCooldownChange(v)}
                options={COOLDOWN_OPTIONS}
              />
              <p className="text-[10px] text-studio-muted">
                Evita responder repetidamente o mesmo seguidor dentro da janela definida.
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-studio-strong bg-studio-frame p-5 text-xs text-studio-muted">
            Nenhuma Resposta Padrão criada ainda. Clique em{" "}
            <strong className="text-studio-primary">Configurar Resposta Padrão</strong> para ativar
            o atendimento automático fora de horário ou triagem inicial na Direct.
          </div>
        )}
      </div>

      {/* Card explicativo de Prioridade de Disparo */}
      <div className="rounded-2xl border border-studio bg-studio-native-canvas p-5 space-y-3 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-studio-success" />
          <h3 className="text-sm font-semibold text-studio-primary">
            Ordem de Prioridade de Disparo (Anti-Loop)
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {[
            "1. Anti-Echo (ignora mensagens da própria página)",
            "2. Sessão Ativa (coleta CRM / Follow-Gate / Botões)",
            "3. Resposta ou Menção em Story",
            "4. Palavra-chave na DM",
            "5. Resposta Padrão (com Cooldown)",
          ].map((step, idx, arr) => (
            <React.Fragment key={step}>
              <span className="rounded-lg border border-studio bg-studio-frame px-2.5 py-1.5 font-medium text-studio-primary">
                {step}
              </span>
              {idx < arr.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-studio-muted shrink-0" />}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
};
