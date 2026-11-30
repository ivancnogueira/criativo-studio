import React, { useEffect, useRef, useState } from "react";
import type { AgenteRegistro, MarketplaceAgentPackage, ProvedorStatusInfo } from "@criativo/contracts";
import { ArrowRight, Bot, FolderKanban, RefreshCw, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import { AgentConversationView } from "../chat/AgentConversationView";
import type { AgentConversationViewProps } from "../chat/chat-types";
import { NewAgentScreen, type NewAgentPayload } from "./NewAgentScreen";

export type NewAgentCreationMode = "ai" | "manual";

export interface NewAgentModeContainerProps {
  provedores: ProvedorStatusInfo[];
  agentes?: AgenteRegistro[];
  initialCatalogAgents?: MarketplaceAgentPackage[];
  onCreateAgent: (payload: NewAgentPayload) => Promise<void>;
  onOpenConnectors?: () => void;
  onRefreshStudio?: () => Promise<void> | void;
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
  if (icon === "folder") return <FolderKanban className="h-4 w-4 text-studio-info shrink-0" />;
  if (icon === "team") return <Users className="h-4 w-4 text-studio-success shrink-0" />;
  return <Sparkles className="h-4 w-4 text-studio-accent shrink-0" />;
}

/**
 * Container híbrido de '+ Novo Criativo': alterna entre criação conversacional
 * com IA (`arquiteto_criativos`) e o formulário manual completo.
 */
export const NewAgentModeContainer: React.FC<NewAgentModeContainerProps> = ({
  provedores,
  agentes = [],
  initialCatalogAgents,
  onCreateAgent,
  onOpenConnectors,
  onRefreshStudio,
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
    <div className="flex-1 min-w-[360px] h-full bg-studio-canvas flex flex-col overflow-hidden">
      {/* Barra superior segmentada Carbon Dark */}
      <div className="shrink-0 h-[50px] px-4 border-b border-studio bg-studio-native-canvas flex items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Modo de criação de Criativo"
          className="inline-flex items-center gap-1 rounded-xl bg-studio-frame border border-studio p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "ai"}
            onClick={() => setMode("ai")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition-colors ${
              mode === "ai"
                ? "bg-studio-control-active text-studio-primary border border-studio-strong shadow-sm"
                : "text-studio-muted hover:text-studio-primary border border-transparent"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-studio-info" />
            <span>Criar com IA</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "manual"}
            onClick={() => setMode("manual")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition-colors ${
              mode === "manual"
                ? "bg-studio-control-active text-studio-primary border border-studio-strong shadow-sm"
                : "text-studio-muted hover:text-studio-primary border border-transparent"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-studio-muted" />
            <span>Formulário Manual</span>
          </button>
        </div>

        <span className="hidden md:block text-[11.5px] text-studio-muted truncate">
          {mode === "ai"
            ? "Descreva 1 Criativo ou uma equipe completa em linguagem natural"
            : "Configure manualmente nome, avatar, instruções e modelo"}
        </span>
      </div>

      {mode === "manual" ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <NewAgentScreen
            provedores={provedores}
            agentes={agentes}
            initialCatalogAgents={initialCatalogAgents}
            onCreateAgent={onCreateAgent}
            onOpenConnectors={onOpenConnectors}
            onRefreshStudio={onRefreshStudio}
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
                <p className="text-[11px] font-semibold uppercase tracking-wider text-studio-muted mb-2.5 text-center">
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
                      className="group rounded-xl bg-studio-surface hover:bg-studio-control-hover border border-studio hover:border-studio-strong p-3.5 text-left flex flex-col justify-between gap-2 transition-colors disabled:opacity-50"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <QuickPromptIcon icon={item.icon} />
                          <span className="text-[12.5px] font-semibold text-studio-primary leading-tight">
                            {item.titulo}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-studio-muted leading-snug">
                          {item.subtitulo}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-studio-info group-hover:text-studio-primary transition-colors">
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
          <div className="w-full max-w-md rounded-2xl bg-studio-surface border border-studio-strong p-6 text-center space-y-4 shadow-studio-dialog">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-studio-info/15 border border-studio-info/30 flex items-center justify-center">
              <Bot className="h-6 w-6 text-studio-info" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-[15.5px] font-semibold text-studio-primary">
                Criador de Criativos ainda não carregado
              </h3>
              <p className="text-[12.5px] text-studio-muted leading-relaxed">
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-control-active hover:bg-studio-control-hover px-3.5 py-2 text-[12.5px] font-medium text-studio-secondary transition-colors"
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
