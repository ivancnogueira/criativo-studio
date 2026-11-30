import React, { useMemo, useState } from "react";
import {
  ChevronRight,
} from "lucide-react";
import {
  MascoteAvatar,
} from "../../components/MascoteAvatar";
import {
  ProviderLogo,
} from "../../components/ProviderLogo";
export type OnboardingUploadCategoria = "logo" | "foto" | "referencia" | "ficha_pdf";
import type { OnboardingController } from "./useOnboardingController";
import { ARCH_MASCOTS } from "./OnboardingFlow";

export function OnboardingStep1({ ctrl }: { ctrl: OnboardingController }) {
  const {
    unlockedAgentsCount,
    marcaNome,
    setMarcaNome,
    perfilHandle,
    setPerfilHandle,
    submitting,
    handleChooseFree,
    opencodeFreeCount,
    setProviderModeChoice,
    setStep,
    telemetria,
    setTelemetria,
    setTermsModalOpen,
  } = ctrl;
  return (
        <div className="w-full max-w-[440px] flex flex-col items-center text-center">
          {/* Arco superior de 7 mascotes orgânicos */}
          <div className="flex items-end justify-center gap-2.5 mb-7 h-20">
            {ARCH_MASCOTS.map((m, idx) => (
              <div key={idx} style={{ transform: `translateY(${m.y}px)` }}>
                <MascoteAvatar
                  shape={m.shape}
                  color={m.color}
                  size={m.size}
                  trackCursor
                  animated={idx === 3}
                  label={`Mascote equipe ${idx + 1}`}
                />
              </div>
            ))}
          </div>

          <h1 className="text-[42px] leading-[1.08] font-bold tracking-tight text-studio-primary mb-3">
            Monte sua
            <br />
            equipe de Criativos.
          </h1>

          <p className="text-[13px] text-studio-muted mb-7 max-w-[360px]">
            {unlockedAgentsCount && unlockedAgentsCount > 0
              ? `Sua licença do CriativoOS está ativa. Escolha a IA que vai alimentar seus ${unlockedAgentsCount} Criativos liberados.`
              : "Sua licença do CriativoOS está ativa. Escolha a IA que vai alimentar sua equipe de Criativos."}
          </p>

          {/* Caixa agrupada Carbon Dark */}
          <div className="w-full rounded-2xl bg-studio-canvas border border-studio-strong overflow-hidden text-left shadow-studio-dialog">
            <div className="px-4 py-3 border-b border-studio grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="onboarding-brand-name" className="block text-[11px] text-studio-muted mb-1">
                  Nome da sua marca (opcional agora)
                </label>
                <input
                  id="onboarding-brand-name"
                  name="marca_nome"
                  type="text"
                  value={marcaNome}
                  onChange={(e) => setMarcaNome(e.target.value)}
                  placeholder="Ex.: Minha Marca"
                  className="w-full rounded-lg bg-studio-native-canvas border border-studio-strong px-2.5 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-accent"
                />
              </div>
              <div>
                <label htmlFor="onboarding-brand-handle" className="block text-[11px] text-studio-muted mb-1">
                  @ do Instagram (opcional agora)
                </label>
                <input
                  id="onboarding-brand-handle"
                  name="perfil_handle"
                  type="text"
                  value={perfilHandle}
                  onChange={(e) => setPerfilHandle(e.target.value)}
                  placeholder="Ex.: @seu_perfil"
                  className="w-full rounded-lg bg-studio-native-canvas border border-studio-strong px-2.5 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-accent"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={handleChooseFree}
              className="w-full text-left flex items-center justify-between px-4 py-3.5 hover:bg-studio-raised transition-colors border-b border-studio"
            >
              <div>
                <div className="text-[13.5px] font-medium text-studio-primary">Usar modelos gratuitos</div>
                <div className="text-[12px] text-studio-muted">
                  {opencodeFreeCount > 0
                    ? `Sem assinatura externa · OpenCode (${opencodeFreeCount} modelos gratuitos prontos).`
                    : "Sem assinatura externa · OpenCode (instalação automática gratuita)."}
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-studio-dim" />
            </button>

            <button
              type="button"
              onClick={() => {
                setProviderModeChoice("assinatura");
                setStep(2);
              }}
              className="w-full flex items-center justify-between px-4 py-3.5 text-left hover:bg-studio-raised transition-colors border-b border-studio"
            >
              <div>
                <div className="text-[13.5px] font-medium text-studio-primary">Usar minha assinatura de IA</div>
                <div className="text-[12px] text-studio-muted">ChatGPT, Claude, Gemini ou Grok</div>
              </div>
              <div className="flex items-center gap-2 text-studio-secondary">
                <ProviderLogo provider="openai" size={16} />
                <ProviderLogo provider="claude" size={16} />
                <ProviderLogo provider="gemini" size={16} />
                <ProviderLogo provider="grok" size={15} />
                <ChevronRight className="h-4 w-4 text-studio-dim ml-0.5" />
              </div>
            </button>

            <label
              htmlFor="onboarding-telemetry"
              className="flex items-start gap-3 px-4 py-3.5 cursor-pointer hover:bg-studio-surface transition-colors"
            >
              <input
                id="onboarding-telemetry"
                name="telemetria_anonima"
                aria-label="Ajude a melhorar o CriativoOS"
                type="checkbox"
                checked={telemetria}
                onChange={(e) => setTelemetria(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-studio-strong bg-studio-native-canvas accent-[var(--studio-accent)]"
              />
              <div>
                <div className="text-[13px] font-medium text-studio-secondary">
                  Ajude a melhorar o CriativoOS
                </div>
                <div className="text-[11.5px] text-studio-dim">
                  Métricas locais de fila. Nunca vaza chats, chaves do cofre ou arquivos.
                </div>
              </div>
            </label>
          </div>

          <p className="mt-5 text-[11px] text-studio-dim leading-relaxed">
            Ao continuar, você opera em sua máquina local com{" "}
            <button
              type="button"
              onClick={() => setTermsModalOpen(true)}
              className="underline text-studio-muted hover:text-studio-primary"
            >
              Aprovação Humana Meta Segura
            </button>{" "}
            e{" "}
            <button
              type="button"
              onClick={() => setTermsModalOpen(true)}
              className="underline text-studio-muted hover:text-studio-primary"
            >
              Cofre AES-256-GCM
            </button>
            .
          </p>
        </div>
  );
}
