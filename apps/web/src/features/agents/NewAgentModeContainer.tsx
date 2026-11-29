import React, { useEffect, useRef, useState } from "react";
import type { AgenteRegistro, ProvedorStatusInfo } from "@criativo/contracts";
import { ArrowRight, Bot, FolderKanban, RefreshCw, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import { AgentConversationView } from "../chat/AgentConversationView";
import type { AgentConversationViewProps } from "../chat/chat-types";
import { NewAgentScreen, type NewAgentPayload } from "./NewAgentScreen";

export type NewAgentCreationMode = "ai" | "manual";

export interface NewAgentModeContainerProps {
  provedores: ProvedorStatusInfo[];
  onCreateAgent: (payload: NewAgentPayload) => Promise<void>;
  onOpenConnectors?: () => void;
  creatorAgent?: AgenteRegistro | null;
  conversationProps?: Omit<
    AgentConversationViewProps,
    "mode" | "agente" | "provedores" | "onOpenConnectors" | "emptyStateFooter" | "hideInspectorToggle"
  > | null;
  onEnsureCreatorHistory?: () => void;
  onRetryLoadAgents?: () => void;
  initialMode?: NewAgentCreationMode;
}

const CREATOR_QUICK_PROMPTS: ReadonlyArray<{
  id: string;
  titulo: string;
  subtitulo: string;
  prompt: string;
  icon: "folder" | "team" | "sparkles";
}> = [
  {
    id: "organizar-downloads",
    titulo: "Organizador de pasta Downloads",
    subtitulo: "Cria 1 Criativo focado em organizar arquivos por tipo com confirmação segura",
    prompt: "Criar Criativo para organizar minha pasta Downloads",
    icon: "folder",
  },
  {
    id: "equipe-completa",
    titulo: "Montar equipe + pasta + canal",
    subtitulo: "Cria 3 Criativos para [NOME_DA_MARCA], diretório na sidebar e canal compartilhado",
    prompt: "Montar equipe para [NOME_DA_MARCA] com 3 Criativos, pasta na sidebar e canal compartilhado",
    icon: "team",
  },
  {
    id: "revisor-legendas",
    titulo: "Especialista em legendas com IA",
    subtitulo: "Cria um Criativo para revisar legendas, ganchos e CTAs de [@SEU_PERFIL]",
    prompt: "Criar especialista em revisão de legendas com IA para [@SEU_PERFIL]",
    icon: "sparkles",
  },
];

function QuickPromptIcon({ icon }: { icon: "folder" | "team" | "sparkles" }) {
  if (icon === "folder") return <FolderKanban className="h-4 w-4 text-[#38bdf8] shrink-0" />;
  if (icon === "team") return <Users className="h-4 w-4 text-[#31CF76] shrink-0" />;
  return <Sparkles className="h-4 w-4 text-[#B9FC01] shrink-0" />;
}

/**
 * Container híbrido de '+ Novo Criativo': alterna entre criação conversacional
 * com IA (`arquiteto_criativos`) e o formulário manual completo.
 */
export const NewAgentModeContainer: React.FC<NewAgentModeContainerProps> = ({
  provedores,
  onCreateAgent,
  onOpenConnectors,
  creatorAgent = null,
  conversationProps = null,
  onEnsureCreatorHistory,
  onRetryLoadAgents,
  initialMode = "ai",
}) => {
  const [mode, setMode] = useState<NewAgentCreationMode>(initialMode);
  const loadedHistoryForIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (mode !== "ai" || !creatorAgent?.agente_id || !onEnsureCreatorHistory) return;
    if (loadedHistoryForIdRef.current === creatorAgent.agente_id) return;
    loadedHistoryForIdRef.current = creatorAgent.agente_id;
    onEnsureCreatorHistory();
  }, [mode, creatorAgent?.agente_id, onEnsureCreatorHistory]);

  const busy = Boolean(conversationProps?.sending || conversationProps?.liveRun);

  return (
    <div className="flex-1 min-w-[360px] h-full bg-[#1A1A1A] flex flex-col overflow-hidden">
      {/* Barra superior segmentada Carbon Dark */}
      <div className="shrink-0 h-[50px] px-4 border-b border-white/[0.06] bg-[#161618] flex items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Modo de criação de Criativo"
          className="inline-flex items-center gap-1 rounded-xl bg-[#111113] border border-white/[0.06] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "ai"}
            onClick={() => setMode("ai")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition-colors ${
              mode === "ai"
                ? "bg-[#26262B] text-white border border-white/10 shadow-sm"
                : "text-[#979797] hover:text-white border border-transparent"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span>Criar com IA</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "manual"}
            onClick={() => setMode("manual")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition-colors ${
              mode === "manual"
                ? "bg-[#26262B] text-white border border-white/10 shadow-sm"
                : "text-[#979797] hover:text-white border border-transparent"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#979797]" />
            <span>Formulário Manual</span>
          </button>
        </div>

        <span className="hidden md:block text-[11.5px] text-[#7E7E86] truncate">
          {mode === "ai"
            ? "Descreva 1 Criativo ou uma equipe completa em linguagem natural"
            : "Configure manualmente nome, avatar, instruções e modelo"}
        </span>
      </div>

      {mode === "manual" ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <NewAgentScreen
            provedores={provedores}
            onCreateAgent={onCreateAgent}
            onOpenConnectors={onOpenConnectors}
          />
        </div>
      ) : creatorAgent && conversationProps ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <AgentConversationView
            {...conversationProps}
            mode="agent"
            agente={creatorAgent}
            provedores={provedores}
            onOpenConnectors={onOpenConnectors}
            hideInspectorToggle={true}
            emptyStateFooter={
              <div className="mt-6 w-full text-left">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7A7A82] mb-2.5 text-center">
                  Comece com um pedido rápido
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {CREATOR_QUICK_PROMPTS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void conversationProps.onSendMessage(item.prompt, []);
                      }}
                      className="group rounded-xl bg-[#212121] hover:bg-[#27272C] border border-white/[0.07] hover:border-white/15 p-3.5 text-left flex flex-col justify-between gap-2 transition-colors disabled:opacity-50"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <QuickPromptIcon icon={item.icon} />
                          <span className="text-[12.5px] font-semibold text-white leading-tight">
                            {item.titulo}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[#979797] leading-snug">
                          {item.subtitulo}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#74B9FF] group-hover:text-white transition-colors">
                        <span>Enviar pedido</span>
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            }
          />
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl bg-[#212121] border border-white/[0.08] p-6 text-center space-y-4 shadow-xl">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-[#38bdf8]/15 border border-[#38bdf8]/30 flex items-center justify-center">
              <Bot className="h-6 w-6 text-[#38bdf8]" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-[15.5px] font-semibold text-white">
                Criador de Criativos ainda não carregado
              </h3>
              <p className="text-[12.5px] text-[#979797] leading-relaxed">
                O assistente conversacional ainda está sincronizando com o servidor local. Você pode preencher o formulário manualmente agora ou tentar recarregar.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setMode("manual")}
                className="studio-btn-primary px-4 py-2 text-[12.5px] font-semibold"
              >
                Ir para Formulário Manual
              </button>
              {onRetryLoadAgents && (
                <button
                  type="button"
                  onClick={onRetryLoadAgents}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#2A2A2E] hover:bg-[#323238] px-3.5 py-2 text-[12.5px] font-medium text-[#DCDCDC] transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Recarregar agentes</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
