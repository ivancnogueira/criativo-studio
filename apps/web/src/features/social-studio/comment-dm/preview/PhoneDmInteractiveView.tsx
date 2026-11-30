import React, { useState } from "react";
import type { MetaProfileSnapshot } from "@criativo/contracts";
import {
  Camera,
  ChevronLeft,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  Mic,
  Phone,
  RotateCcw,
  Video,
} from "lucide-react";
import { resolveActiveServerUrl } from "../../../../services/http-client";
import type { GuidedFlowDraftState } from "../builder/guided-flow-serializer";

export interface PhoneDmInteractiveViewProps {
  draft: GuidedFlowDraftState;
  profile: MetaProfileSnapshot | null;
}

export const PhoneDmInteractiveView: React.FC<PhoneDmInteractiveViewProps> = ({
  draft,
  profile,
}) => {
  const [welcomeClicked, setWelcomeClicked] = useState(false);
  const [followConfirmed, setFollowConfirmed] = useState(false);
  const [contactSubmitted, setContactSubmitted] = useState(false);

  const username = profile?.username || "seu_perfil";
  const avatarSrc = profile?.proxy_avatar_url
    ? resolveActiveServerUrl(profile.proxy_avatar_url)
    : null;

  const avatarEl = avatarSrc ? (
    <img
      src={avatarSrc}
      alt="Avatar"
      className="h-6 w-6 shrink-0 rounded-full object-cover border border-neutral-700"
    />
  ) : (
    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-violet-600 text-[9px] font-bold text-white">
      IG
    </div>
  );

  const passedWelcome = !draft.welcome_enabled || welcomeClicked;
  const passedFollow = passedWelcome && (!draft.follow_gate_enabled || followConfirmed);
  const passedCollect = passedFollow && (!draft.collect_input_enabled || contactSubmitted);

  const canReset = welcomeClicked || followConfirmed || contactSubmitted;

  const handleReset = () => {
    setWelcomeClicked(false);
    setFollowConfirmed(false);
    setContactSubmitted(false);
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-neutral-950 text-neutral-100">
      {/* Cabeçalho da Direct */}
      <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <ChevronLeft className="h-4 w-4 text-neutral-300 shrink-0" />
          {avatarEl}
          <span className="truncate text-[11px] font-semibold text-neutral-100">{username}</span>
        </div>
        <div className="flex items-center gap-2.5 text-neutral-300">
          {canReset && (
            <button
              type="button"
              onClick={handleReset}
              title="Reiniciar simulação interativa"
              className="rounded p-0.5 text-blue-400 hover:bg-neutral-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <Phone className="h-3.5 w-3.5" />
          <Video className="h-4 w-4" />
        </div>
      </div>

      {/* Área de mensagens clicáveis */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3 text-[11px]">
        {/* Contexto visual para gatilhos Stories / DM Keyword / Default Reply */}
        {(draft.trigger_type === "story_mention" || draft.trigger_type === "story_reply") && (
          <div className="flex flex-col items-end gap-1">
            <span className="text-[9px] text-neutral-400">
              {draft.trigger_type === "story_mention"
                ? "Mencionou você no story"
                : "Respondeu ao seu story"}
            </span>
            <div className="rounded-2xl border border-neutral-700 bg-neutral-900 px-3 py-2 text-[10px] text-neutral-300">
              {draft.trigger_type === "story_mention"
                ? `@${username} · Menção em Story`
                : draft.keywords[0] || "Adorei esse Story!"}
            </div>
          </div>
        )}

        {(draft.trigger_type === "dm_keyword" || draft.trigger_type === "default_reply") && (
          <div className="flex justify-end">
            <span className="rounded-2xl rounded-br-sm bg-violet-600 px-3 py-1.5 text-[11px] font-medium text-white">
              {draft.trigger_type === "dm_keyword"
                ? draft.keywords[0] || "Qual o preço?"
                : "Olá! Tudo bem?"}
            </span>
          </div>
        )}

        {/* 1. Boas-vindas */}
        {draft.welcome_enabled && (
          <>
            <div className="flex items-end gap-1.5">
              {avatarEl}
              <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-neutral-800 p-2.5 space-y-2">
                <p className="whitespace-pre-line leading-snug text-neutral-100">
                  {draft.opening_text || "Escreva sua mensagem de boas-vindas..."}
                </p>
                <button
                  type="button"
                  onClick={() => setWelcomeClicked(true)}
                  className="w-full rounded-xl bg-neutral-700 px-2.5 py-1.5 text-center text-[11px] font-semibold text-neutral-100 hover:bg-neutral-600 transition-colors"
                >
                  {draft.opening_button_label || "Me envie o link"}
                </button>
              </div>
            </div>

            {welcomeClicked && (
              <div className="flex justify-end">
                <span className="rounded-2xl rounded-br-sm bg-violet-600 px-3 py-1.5 text-[11px] font-medium text-white">
                  {draft.opening_button_label || "Me envie o link"}
                </span>
              </div>
            )}
          </>
        )}

        {/* 2. Follow-Gate */}
        {passedWelcome && draft.follow_gate_enabled && (
          <>
            <div className="flex items-end gap-1.5">
              {avatarEl}
              <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-neutral-800 p-2.5 space-y-2">
                <p className="whitespace-pre-line leading-snug text-neutral-100">
                  {draft.follow_prompt_text || "Siga nosso perfil antes de receber o link!"}
                </p>
                <button
                  type="button"
                  onClick={() => setFollowConfirmed(true)}
                  className="w-full rounded-xl bg-neutral-700 px-2.5 py-1.5 text-center text-[11px] font-semibold text-neutral-100 hover:bg-neutral-600 transition-colors"
                >
                  {draft.follow_button_label || "Já estou seguindo"}
                </button>
              </div>
            </div>
            {followConfirmed && (
              <div className="flex justify-end">
                <span className="rounded-2xl rounded-br-sm bg-violet-600 px-3 py-1.5 text-[11px] font-medium text-white">
                  {draft.follow_button_label || "Já estou seguindo"}
                </span>
              </div>
            )}
          </>
        )}

        {/* 3. Captura de E-mail ou WhatsApp */}
        {passedFollow && draft.collect_input_enabled && (
          <>
            <div className="flex items-end gap-1.5">
              {avatarEl}
              <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-neutral-800 p-2.5 space-y-2">
                <p className="whitespace-pre-line leading-snug text-neutral-100">
                  {draft.collect_prompt_text || "Qual o seu melhor contato?"}
                </p>
                {!contactSubmitted && (
                  <button
                    type="button"
                    onClick={() => setContactSubmitted(true)}
                    className="w-full rounded-xl border border-dashed border-neutral-600 px-2 py-1 text-[10px] font-medium text-blue-400 hover:bg-neutral-700/50"
                  >
                    Simular resposta do seguidor
                  </button>
                )}
              </div>
            </div>
            {contactSubmitted && (
              <div className="flex justify-end">
                <span className="rounded-2xl rounded-br-sm bg-violet-600 px-3 py-1.5 text-[11px] font-medium text-white">
                  {draft.collect_input_kind === "phone_whatsapp"
                    ? "(11) 99999-0000"
                    : "contato@exemplo.com"}
                </span>
              </div>
            )}
          </>
        )}

        {/* 4. DM com Links */}
        {passedCollect && (
          <div className="flex items-end gap-1.5">
            {avatarEl}
            <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-neutral-800 p-2.5 space-y-2">
              <p className="whitespace-pre-line leading-snug text-neutral-100">
                {draft.link_dm_text || "Escreva uma mensagem com seu link..."}
              </p>
              {draft.link_buttons.map((btn, idx) => (
                <div
                  key={btn.id || idx}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-neutral-700 px-2.5 py-1.5 text-[11px] font-semibold text-neutral-100"
                >
                  <span className="truncate">{btn.label}</span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-neutral-300" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 5. DM de Lembrete (Follow-up) */}
        {passedCollect && draft.followup_enabled && (
          <>
            <div className="flex items-center justify-center gap-1 py-1 text-[9px] text-neutral-500">
              <Clock className="h-2.5 w-2.5" />
              <span>Após {draft.followup_delay_minutes} min sem clique</span>
            </div>
            <div className="flex items-end gap-1.5">
              {avatarEl}
              <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-neutral-800 p-2.5">
                <p className="whitespace-pre-line leading-snug text-neutral-200">
                  {draft.followup_text || "Oi! Ainda dá tempo de acessar o material."}
                </p>
              </div>
            </div>
          </>
        )}

        {!passedWelcome && (
          <p className="pt-2 text-center text-[10px] text-neutral-500">
            Toque no botão acima para simular a jornada na DM
          </p>
        )}
      </div>

      {/* Campo de mensagem simulado */}
      <div className="border-t border-neutral-800 px-2.5 py-2">
        <div className="flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-900 px-2 py-1.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-white">
            <Camera className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 text-[11px] text-neutral-500">Mensagem...</span>
          <Mic className="h-3.5 w-3.5 text-neutral-400" />
          <ImageIcon className="h-3.5 w-3.5 text-neutral-400" />
        </div>
      </div>
    </div>
  );
};
