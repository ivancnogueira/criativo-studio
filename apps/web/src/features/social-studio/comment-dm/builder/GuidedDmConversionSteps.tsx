import React, { useState } from "react";
import type { CommentDmButton, PublicDeliverableRecord } from "@criativo/contracts";
import {
  BellRing,
  Edit3,
  Info,
  Link2,
  Mail,
  Plus,
  Trash2,
  UserPlus,
} from "lucide-react";
import { CommentDmSelect } from "../CommentDmSelect";
import { AddDmLinkModal } from "./AddDmLinkModal";
import type { GuidedFlowDraftState } from "./guided-flow-serializer";

export interface GuidedDmConversionStepsProps {
  draft: GuidedFlowDraftState;
  deliverables: PublicDeliverableRecord[];
  onChange: (patch: Partial<GuidedFlowDraftState>) => void;
  onFocusPreviewTab?: (tab: "post" | "comments" | "dm") => void;
}

const ToggleSwitch: React.FC<{ checked: boolean; onToggle: () => void; label: string }> = ({
  checked,
  onToggle,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={onToggle}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
      checked ? "bg-studio-info" : "bg-studio-control border border-studio-strong"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
        checked ? "translate-x-4.5" : "translate-x-0.5"
      }`}
    />
  </button>
);

export const GuidedDmConversionSteps: React.FC<GuidedDmConversionStepsProps> = ({
  draft,
  deliverables,
  onChange,
  onFocusPreviewTab,
}) => {
  const [whyWelcomeOpen, setWhyWelcomeOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [editingBtnIndex, setEditingBtnIndex] = useState<number | null>(null);

  const focusDm = () => onFocusPreviewTab?.("dm");

  const openAddLink = () => {
    setEditingBtnIndex(null);
    setLinkModalOpen(true);
    focusDm();
  };

  const openEditLink = (idx: number) => {
    setEditingBtnIndex(idx);
    setLinkModalOpen(true);
    focusDm();
  };

  const handleSaveLink = (btn: CommentDmButton) => {
    const next = [...draft.link_buttons];
    if (editingBtnIndex !== null && editingBtnIndex >= 0 && editingBtnIndex < next.length) {
      next[editingBtnIndex] = btn;
    } else if (next.length < 3) {
      next.push(btn);
    }
    onChange({ link_buttons: next });
  };

  const removeLink = (idx: number) => {
    onChange({ link_buttons: draft.link_buttons.filter((_, i) => i !== idx) });
  };

  const welcomeRemaining = 1000 - draft.opening_text.length;
  const linkDmRemaining = 1000 - draft.link_dm_text.length;

  return (
    <div className="space-y-6" onClick={focusDm}>
      {/* ETAPA 3: Eles receberão */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-bold tracking-tight text-studio-primary">
          Eles receberão
        </h2>

        {/* Mensagem de boas-vindas */}
        <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-studio-primary">
              uma mensagem de boas-vindas
            </span>
            <ToggleSwitch
              checked={draft.welcome_enabled}
              onToggle={() => onChange({ welcome_enabled: !draft.welcome_enabled })}
              label="Ativar mensagem de boas-vindas"
            />
          </div>

          {draft.welcome_enabled && (
            <div className="space-y-2.5">
              <div className="relative">
                <textarea
                  rows={4}
                  value={draft.opening_text}
                  onFocus={focusDm}
                  onChange={(e) => onChange({ opening_text: e.target.value })}
                  placeholder="Olá! Muito obrigado pelo interesse. Clique abaixo para receber o link!"
                  className="w-full resize-none rounded-xl border border-studio-strong bg-studio-inset px-3 py-2.5 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
                />
                <span
                  className={`block text-right text-[10px] font-mono ${
                    welcomeRemaining < 0 ? "text-studio-danger font-bold" : "text-studio-muted"
                  }`}
                >
                  {welcomeRemaining}
                </span>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-studio-secondary">
                    Botão CTA de abertura (abre janela 24h)
                  </label>
                  <span
                    className={`text-[10px] font-mono ${
                      draft.opening_button_label.length > 20
                        ? "text-studio-danger font-bold"
                        : "text-studio-muted"
                    }`}
                  >
                    {draft.opening_button_label.length}/20
                  </span>
                </div>
                <input
                  value={draft.opening_button_label}
                  onFocus={focusDm}
                  onChange={(e) => onChange({ opening_button_label: e.target.value })}
                  maxLength={24}
                  placeholder="Me envie o link"
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={() => setWhyWelcomeOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-studio-info hover:underline"
              >
                <Info className="h-3.5 w-3.5" />
                Qual a importância de uma mensagem de boas-vindas?
              </button>
              {whyWelcomeOpen && (
                <p className="rounded-xl border border-studio-info/30 bg-studio-info/10 p-2.5 text-[11px] leading-relaxed text-studio-secondary">
                  A primeira DM responde o comentário via Private Reply oficial da Meta. Quando o seguidor
                  toca no botão, a janela interativa de 24 horas é aberta para enviar links, verificar se
                  ele segue o perfil e coletar e-mail ou WhatsApp com segurança.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Follow-Gate */}
        <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <UserPlus className="h-3.5 w-3.5 shrink-0 text-studio-info" />
              <span className="text-xs font-semibold text-studio-primary">
                uma DM solicitando que sigam seu perfil antes de receberem o link
              </span>
            </div>
            <ToggleSwitch
              checked={draft.follow_gate_enabled}
              onToggle={() => onChange({ follow_gate_enabled: !draft.follow_gate_enabled })}
              label="Ativar verificação de seguidor"
            />
          </div>

          {draft.follow_gate_enabled && (
            <div className="space-y-2.5 pt-1">
              <textarea
                rows={3}
                value={draft.follow_prompt_text}
                onFocus={focusDm}
                onChange={(e) => onChange({ follow_prompt_text: e.target.value })}
                placeholder="Siga nosso perfil para liberar o link exclusivo!"
                className="w-full resize-none rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
              />
              <div className="grid grid-cols-1 gap-2">
                <input
                  value={draft.follow_button_label}
                  onFocus={focusDm}
                  onChange={(e) => onChange({ follow_button_label: e.target.value })}
                  maxLength={20}
                  placeholder="Já estou seguindo"
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
                />
                <input
                  value={draft.follow_not_following_text}
                  onFocus={focusDm}
                  onChange={(e) => onChange({ follow_not_following_text: e.target.value })}
                  placeholder="Mensagem se ainda não seguir..."
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
                />
              </div>
            </div>
          )}
        </div>

        {/* Captura de E-mail ou WhatsApp */}
        <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Mail className="h-3.5 w-3.5 shrink-0 text-studio-success" />
              <span className="text-xs font-semibold text-studio-primary">
                uma DM solicitando o endereço de e-mail ou WhatsApp
              </span>
            </div>
            <ToggleSwitch
              checked={draft.collect_input_enabled}
              onToggle={() => onChange({ collect_input_enabled: !draft.collect_input_enabled })}
              label="Ativar coleta de e-mail ou WhatsApp"
            />
          </div>

          {draft.collect_input_enabled && (
            <div className="space-y-2.5 pt-1">
              <CommentDmSelect
                value={draft.collect_input_kind}
                onChange={(v) =>
                  onChange({
                    collect_input_kind: v as "email" | "phone_whatsapp" | "text",
                    collect_prompt_text:
                      v === "phone_whatsapp"
                        ? "Qual é o seu WhatsApp com DDD para enviarmos o acesso?"
                        : "Qual é o seu melhor e-mail para enviarmos o material completo?",
                  })
                }
                options={[
                  { value: "email", label: "Capturar E-mail (salva no CRM)" },
                  { value: "phone_whatsapp", label: "Capturar WhatsApp (salva no CRM)" },
                  { value: "text", label: "Resposta livre de qualificação" },
                ]}
              />
              <textarea
                rows={2}
                value={draft.collect_prompt_text}
                onFocus={focusDm}
                onChange={(e) => onChange({ collect_prompt_text: e.target.value })}
                className="w-full resize-none rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
              />
              <input
                value={draft.collect_crm_tags.join(", ")}
                onChange={(e) =>
                  onChange({
                    collect_crm_tags: e.target.value
                      .split(",")
                      .map((t) => t.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Tags CRM (ex.: lead_instagram, interessado)"
                className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-1.5 text-[11px] text-studio-primary"
              />
            </div>
          )}
        </div>
      </section>

      {/* ETAPA 4: E então, eles vão receber */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-bold tracking-tight text-studio-primary">
          E então, eles vão receber
        </h2>

        {/* DM contendo um link */}
        <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3">
          <span className="block text-xs font-semibold text-studio-primary">
            uma DM contendo um link
          </span>

          <div>
            <textarea
              rows={3}
              value={draft.link_dm_text}
              onFocus={focusDm}
              onChange={(e) => onChange({ link_dm_text: e.target.value })}
              placeholder="Escreva uma mensagem que acompanha seu link..."
              className="w-full resize-none rounded-xl border border-studio-strong bg-studio-inset px-3 py-2.5 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
            />
            <span
              className={`block text-right text-[10px] font-mono ${
                linkDmRemaining < 0 ? "text-studio-danger font-bold" : "text-studio-muted"
              }`}
            >
              {linkDmRemaining}
            </span>
          </div>

          {draft.link_buttons.length > 0 && (
            <div className="space-y-1.5">
              {draft.link_buttons.map((btn, idx) => (
                <div
                  key={btn.id || idx}
                  className="flex items-center justify-between gap-2 rounded-xl border border-studio-strong bg-studio-surface px-3 py-2"
                >
                  <button
                    type="button"
                    onClick={() => openEditLink(idx)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-semibold text-studio-primary">{btn.label}</p>
                    <p className="truncate text-[10px] text-studio-muted">{btn.url || btn.payload}</p>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditLink(idx)}
                      className="rounded-lg p-1 text-studio-info hover:bg-studio-control-hover"
                      aria-label="Editar link"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeLink(idx)}
                      className="rounded-lg p-1 text-studio-muted hover:bg-studio-danger/10 hover:text-studio-danger"
                      aria-label="Remover link"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {draft.link_buttons.length < 3 ? (
            <button
              type="button"
              onClick={openAddLink}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-studio-strong bg-studio-surface px-3 py-2.5 text-xs font-semibold text-studio-primary hover:border-studio-info hover:text-studio-info transition-colors"
            >
              <Plus className="h-3.5 w-3.5" /> Adicionar Um Link
            </button>
          ) : (
            <p className="flex items-center gap-1 text-[11px] text-studio-muted">
              <Link2 className="h-3 w-3" /> Limite oficial Meta de 3 botões atingido.
            </p>
          )}
        </div>

        {/* DM de lembrete (Follow-up) */}
        <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="h-3.5 w-3.5 shrink-0 text-studio-warning" />
              <span className="text-xs font-semibold text-studio-primary">
                uma DM de lembrete, caso o link não tenha sido acessado
              </span>
            </div>
            <ToggleSwitch
              checked={draft.followup_enabled}
              onToggle={() => onChange({ followup_enabled: !draft.followup_enabled })}
              label="Ativar DM de lembrete"
            />
          </div>

          {draft.followup_enabled && (
            <div className="space-y-2.5 pt-1">
              <CommentDmSelect
                value={String(draft.followup_delay_minutes)}
                onChange={(v) => onChange({ followup_delay_minutes: Number(v) || 60 })}
                options={[
                  { value: "15", label: "Enviar após 15 minutos sem clique" },
                  { value: "60", label: "Enviar após 1 hora sem clique" },
                  { value: "360", label: "Enviar após 6 horas sem clique" },
                  { value: "720", label: "Enviar após 12 horas sem clique (janela 24h)" },
                ]}
              />
              <textarea
                rows={2}
                value={draft.followup_text}
                onFocus={focusDm}
                onChange={(e) => onChange({ followup_text: e.target.value })}
                placeholder="Oi! Vi que você ainda não abriu o link..."
                className="w-full resize-none rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
              />
              <p className="text-[10px] text-studio-muted">
                Cancelado automaticamente se o seguidor clicar no link ou responder antes do prazo.
              </p>
            </div>
          )}
        </div>
      </section>

      <AddDmLinkModal
        open={linkModalOpen}
        initialButton={editingBtnIndex !== null ? draft.link_buttons[editingBtnIndex] ?? null : null}
        deliverables={deliverables}
        onClose={() => setLinkModalOpen(false)}
        onSave={handleSaveLink}
      />
    </div>
  );
};
