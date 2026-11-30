import React, { useEffect, useRef, useState } from "react";
import type {
  AgenteRegistro,
  AvatarShape,
  AvatarStyle,
  MarketplaceAgentPackage,
  NivelEsforco,
  ProvedorStatusInfo,
  ProviderName,
} from "@criativo/contracts";
import { ChevronDown } from "lucide-react";
import { NewAgentTemplatesSection } from "./NewAgentTemplatesSection";
import {
  getDefaultVariantForStyle,
  MascoteAppearancePicker,
  MascoteAvatar,
} from "../../components/MascoteAvatar";
import {
  EFFORT_LABELS_MAP,
  findProviderModelInfo,
  inferProviderFromModelId,
  ModelProviderPopover,
  pickCompatibleEffort,
  pickDefaultModelFromProviders,
  resolveModelSupportedEfforts,
} from "../../components/ModelProviderPopover";
import { ProviderLogo } from "../../components/ProviderLogo";

export interface NewAgentPayload {
  nome: string;
  prompt_base: string;
  papel: string;
  modelo_padrao: string;
  avatar_shape: AvatarShape;
  avatar_color: string;
  avatar_style?: AvatarStyle;
  avatar_variant?: string;
  avatar_image_url?: string | null;
  effort: NivelEsforco;
}

interface NewAgentScreenProps {
  provedores: ProvedorStatusInfo[];
  agentes?: AgenteRegistro[];
  initialCatalogAgents?: MarketplaceAgentPackage[];
  onCreateAgent: (payload: NewAgentPayload) => Promise<void>;
  onOpenConnectors?: () => void;
  onRefreshStudio?: () => Promise<void> | void;
}

const AGENT_SUGGESTIONS: Array<{
  nome: string;
  descricao: string;
  prompt: string;
  shape: AvatarShape;
  color: string;
  preferredProvider?: ProviderName;
  effort: NivelEsforco;
}> = [
  {
    nome: "Curador de Ganchos Virais",
    descricao: "Cria aberturas magnéticas de 3s para Reels e carrosséis de [NOME_DA_MARCA].",
    prompt:
      "Atue como especialista em retenção nos 3 primeiros segundos. Gere 10 ganchos curtos de alta curiosidade sem promessas irreais para [@SEU_PERFIL].",
    shape: "blob",
    color: "#d946ef",
    preferredProvider: "claude",
    effort: "alto",
  },
  {
    nome: "Diretor de Oferta & Meta Ads",
    descricao: "Compara ângulos de anúncio A/B e valida legibilidade mobile.",
    prompt:
      "Estruture variações A/B de anúncios estáticos com título forte, prova e CTA direto usando generate_image 3:4.",
    shape: "triangle",
    color: "#38bdf8",
    preferredProvider: "openai",
    effort: "medio",
  },
  {
    nome: "Organizador de Calendário",
    descricao: "Transforma notas e áudios soltos em pautas da semana para a equipe.",
    prompt:
      "Converte ideias em uma tabela semanal pronta com pilar, formato (Carrossel/Reels/Stories) e objetivo de negócio.",
    shape: "hex",
    color: "#eab308",
    preferredProvider: "gemini",
    effort: "alto",
  },
  {
    nome: "Auditor de Consistência Visual",
    descricao: "Confere referências ImagePaths e enquadramento antes do render.",
    prompt:
      "Garanta que todas as lâminas respeitem margens seguras, tipografia contrastante e identidade visual de [NOME_DA_MARCA].",
    shape: "rounded_square",
    color: "#22c55e",
    preferredProvider: "gemini",
    effort: "medio",
  },
  {
    nome: "Parceiro de Legendas & CTA",
    descricao: "Escreve legendas naturais com narrativa escaneável e CTA de comentário.",
    prompt:
      "Produza legendas em português brasileiro claro com 1ª linha de impacto, bullets escaneáveis e fechamento focado em salvamentos.",
    shape: "cloud",
    color: "#f97316",
    preferredProvider: "claude",
    effort: "medio",
  },
  {
    nome: "Revisor de Métricas IG",
    descricao: "Sintetiza alcance e salvamentos para sugerir os próximos temas.",
    prompt:
      "Analise métricas em CSV ou tabela Markdown e destaque exatamente quais pilares repetir e quais otimizar na próxima semana.",
    shape: "octo",
    color: "#6366f1",
    preferredProvider: "grok",
    effort: "alto",
  },
];

const EFFORT_LABELS: Record<NivelEsforco, string> = EFFORT_LABELS_MAP;

/**
 * Construtor 'Novo agente' nativo do CriativoOS.
 */
export const NewAgentScreen: React.FC<NewAgentScreenProps> = ({
  provedores,
  agentes = [],
  initialCatalogAgents,
  onCreateAgent,
  onOpenConnectors,
  onRefreshStudio,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [nome, setNome] = useState("Novo Criativo");
  const [prompt, setPrompt] = useState("");
  const [color, setColor] = useState("#38bdf8");
  const [shape, setShape] = useState<AvatarShape>("rounded_square");
  const [style, setStyle] = useState<AvatarStyle>("classic");
  const [variant, setVariant] = useState<string>("rounded_square");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [userPickedModel, setUserPickedModel] = useState(false);
  const [modelo, setModelo] = useState(() => pickDefaultModelFromProviders(provedores));
  const [effort, setEffort] = useState<NivelEsforco>("alto");
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (userPickedModel) return;
    setModelo(pickDefaultModelFromProviders(provedores));
  }, [provedores, userPickedModel]);

  const activeProvider = inferProviderFromModelId(modelo);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreateAgent({
        nome: nome.trim(),
        prompt_base:
          prompt.trim() ||
          `Atue como ${nome.trim()} do CriativoOS auxiliando [NOME_DA_MARCA] em conteúdo estratégico.`,
        papel: prompt.trim().slice(0, 96) || "Especialista customizado do estúdio",
        modelo_padrao: modelo,
        avatar_shape: shape,
        avatar_color: color,
        avatar_style: style,
        avatar_variant: variant || getDefaultVariantForStyle(style, shape),
        avatar_image_url: style === "image" ? imageUrl : null,
        effort,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={scrollContainerRef} className="flex-1 h-full bg-studio-canvas flex flex-col justify-between overflow-y-auto px-6 py-8">
      <div className="my-auto mx-auto w-full max-w-[460px] flex flex-col items-center">
        {/* Mascote interativo no centro */}
        <div className="mb-4">
          <MascoteAvatar
            style={style}
            shape={shape}
            variant={variant}
            color={color}
            imageUrl={imageUrl}
            size={84}
            trackCursor
            animated
            label={`Preview do mascote ${nome}`}
          />
        </div>

        {/* Seletor completo: 8 estilos + 17 cores + 20 variações + Foto/IA */}
        <div className="mb-6 w-full">
          <MascoteAppearancePicker
            color={color}
            shape={shape}
            style={style}
            variant={variant}
            imageUrl={imageUrl}
            agentName={nome}
            onChangeColor={setColor}
            onChangeShape={setShape}
            onChangeStyle={setStyle}
            onChangeVariant={setVariant}
            onChangeImageUrl={setImageUrl}
          />
        </div>

        <form onSubmit={handleSubmit} className="w-full space-y-3.5">
          <div>
            <label
              htmlFor="new-agent-name"
              className="block text-[11.5px] font-medium text-studio-muted mb-1.5"
            >
              Nome <span className="text-studio-danger">*</span>
            </label>
            <input
              id="new-agent-name"
              name="agent_name"
              aria-label="Nome do Criativo"
              required
              type="text"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Novo Criativo"
              className="w-full rounded-xl bg-studio-surface border border-studio-strong px-3.5 py-2.5 text-[13px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info"
            />
          </div>

          <div>
            <label
              htmlFor="new-agent-prompt"
              className="block text-[11.5px] font-medium text-studio-muted mb-1.5"
            >
              Em que este Criativo deve ajudar?
            </label>
            <textarea
              id="new-agent-prompt"
              name="agent_prompt"
              aria-label="Objetivo e instruções do Criativo"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Planejar campanhas, revisar carrosséis ou criar variações para [@SEU_PERFIL]."
              className="w-full rounded-xl bg-studio-surface border border-studio-strong px-3.5 py-2.5 text-[13px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info resize-none"
            />
          </div>

          {/* Linha seletora de Modelo + Esforço idêntica à Screenshot 3 */}
          {(() => {
            const selectedModelInfo = findProviderModelInfo(provedores, modelo);
            const supportedEfforts = resolveModelSupportedEfforts(selectedModelInfo);
            const displayEffort = pickCompatibleEffort(selectedModelInfo, effort);
            return (
              <button
                type="button"
                onClick={() => setPopoverOpen(true)}
                className="w-full rounded-xl bg-studio-surface hover:bg-studio-raised border border-studio-strong px-3.5 py-2.5 flex items-center justify-between transition-colors"
              >
                <span className="text-[12.5px] text-studio-muted">Modelo</span>
                <span className="inline-flex items-center gap-2 text-[12.5px] font-medium text-studio-primary">
                  <ProviderLogo provider={activeProvider} size={15} />
                  <span>{modelo}</span>
                  {supportedEfforts.length > 1 && (
                    <>
                      <span className="text-studio-dim">·</span>
                      <span className="text-studio-muted">{EFFORT_LABELS[displayEffort]}</span>
                    </>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 text-studio-muted" />
                </span>
              </button>
            );
          })()}

          <div className="pt-2 flex justify-center">
            <button
              type="submit"
              disabled={submitting || !nome.trim()}
              className="studio-btn-primary px-6 py-2 text-[13px] shadow-md disabled:opacity-50"
            >
              {submitting ? "Criando..." : "Criar Criativo"}
            </button>
          </div>
        </form>
      </div>

      {/* Modelos Prontos unificados + Sugestões rápidas */}
      <NewAgentTemplatesSection
        quickIdeas={AGENT_SUGGESTIONS}
        agentes={agentes}
        initialCatalogAgents={initialCatalogAgents}
        onRefreshStudio={onRefreshStudio}
        onApplyIdea={(sug) => {
          setNome(sug.nome);
          setPrompt(sug.prompt);
          setStyle("classic");
          setShape(sug.shape);
          setVariant(sug.shape);
          setImageUrl(null);
          setColor(sug.color);
          setUserPickedModel(false);
          setModelo(pickDefaultModelFromProviders(provedores, sug.preferredProvider));
          setEffort(sug.effort);
          scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        }}
        onApplyCatalogTemplate={(pkg) => {
          setNome(pkg.name);
          setPrompt(pkg.promptBase || pkg.description || pkg.role);
          setStyle("classic");
          setShape(pkg.avatarShape);
          setVariant(pkg.avatarShape);
          setImageUrl(null);
          setColor(pkg.avatarColor);
          setUserPickedModel(false);
          setModelo(pickDefaultModelFromProviders(provedores));
          scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      <ModelProviderPopover
        open={popoverOpen}
        onClose={() => setPopoverOpen(false)}
        provedores={provedores}
        selectedModel={modelo}
        selectedEffort={effort}
        onSelectModelAndEffort={(nextModel, nextEffort) => {
          setUserPickedModel(true);
          setModelo(nextModel);
          setEffort(nextEffort);
        }}
        onOpenConnectors={onOpenConnectors}
      />
    </div>
  );
};
