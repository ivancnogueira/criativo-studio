import React, { useEffect, useMemo, useState } from "react";
import type { ModeloProvedorInfo, NivelEsforco, ProvedorStatusInfo, ProviderName } from "@criativo/contracts";
import { Plus, Search } from "lucide-react";
import { ProviderLogo } from "./ProviderLogo";

export const EFFORT_ORDER: readonly NivelEsforco[] = ["baixo", "medio", "alto", "extra_alto"];

export const EFFORT_LABELS_MAP: Record<NivelEsforco, string> = {
  baixo: "Baixo",
  medio: "Médio",
  alto: "Alto",
  extra_alto: "Extra Alto",
};

export function findProviderModelInfo(
  provedores: ProvedorStatusInfo[],
  modelId?: string | null
): ModeloProvedorInfo | undefined {
  if (!modelId) return undefined;
  for (const prov of provedores) {
    const match = prov.modelos.find((m) => m.id === modelId);
    if (match) return match;
  }
  return undefined;
}

export function resolveModelSupportedEfforts(
  model?: { esforcos_suportados?: NivelEsforco[] } | null
): NivelEsforco[] {
  if (model && Array.isArray(model.esforcos_suportados)) {
    const valid = new Set(model.esforcos_suportados);
    return EFFORT_ORDER.filter((eff) => valid.has(eff));
  }
  return ["baixo", "medio", "alto"];
}

export function pickCompatibleEffort(
  model: { esforcos_suportados?: NivelEsforco[] } | null | undefined,
  current: NivelEsforco
): NivelEsforco {
  const supported = resolveModelSupportedEfforts(model);
  if (supported.length === 0) return current;
  if (supported.includes(current)) return current;
  if (current === "extra_alto" && supported.includes("alto")) return "alto";
  if (supported.includes("alto")) return "alto";
  if (supported.includes("medio")) return "medio";
  return supported[0]!;
}

interface ModelProviderPopoverProps {
  open: boolean;
  onClose: () => void;
  provedores: ProvedorStatusInfo[];
  selectedModel: string;
  selectedEffort: NivelEsforco;
  onSelectModelAndEffort: (modelId: string, effort: NivelEsforco) => void;
  onOpenConnectors?: () => void;
}

const PROVIDER_ORDER: ProviderName[] = ["claude", "openai", "grok", "opencode", "ollama", "gemini"];
const DEFAULT_FALLBACK_FREE_MODEL = "opencode/glm-5.3-flash-free";
const PREFERRED_ACCOUNT_PROVIDERS: ProviderName[] = ["openai", "gemini", "claude", "grok"];
const LEGACY_DEFAULT_MODEL_IDS = new Set([
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-image",
  "claude-3-7-sonnet-latest",
  "gpt-4o",
  "grok-4.6",
]);

function isMediaOnlyModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (!id) return true;
  return (
    id.includes("-image") ||
    id.startsWith("imagen-") ||
    id.startsWith("veo-") ||
    id.startsWith("gpt-image") ||
    id.startsWith("dall-e") ||
    id.startsWith("tts-") ||
    id.startsWith("whisper")
  );
}

/**
 * Escolhe o melhor modelo disponível a partir dos provedores conectados no Frontend.
 */
export function pickDefaultModelFromProviders(
  provedores: ProvedorStatusInfo[] = [],
  preferredProvider?: ProviderName
): string {
  const safeProviders = Array.isArray(provedores) ? provedores : [];
  const pickFromProvider = (provId: ProviderName): string | null => {
    const prov = safeProviders.find((p) => p.provedor === provId);
    if (!prov || !prov.conectado) return null;
    const valid = prov.modelos.filter(
      (m) =>
        Boolean(m?.id) &&
        !m.oculto &&
        !isMediaOnlyModelId(m.id) &&
        !LEGACY_DEFAULT_MODEL_IDS.has(m.id.trim())
    );
    if (valid.length === 0) return null;
    const padrao = valid.find((m) => m.padrao);
    if (padrao) return padrao.id;
    if (provId === "opencode") {
      const exact = valid.find((m) => m.id === DEFAULT_FALLBACK_FREE_MODEL);
      if (exact) return exact.id;
      const freeOne = valid.find((m) => m.id.endsWith("-free") || m.id.includes("big-pickle"));
      if (freeOne) return freeOne.id;
    }
    return valid[0]!.id;
  };

  if (preferredProvider) {
    const pref = pickFromProvider(preferredProvider);
    if (pref) return pref;
  }
  for (const provId of PREFERRED_ACCOUNT_PROVIDERS) {
    const chosen = pickFromProvider(provId);
    if (chosen) return chosen;
  }
  for (const fallbackId of ["opencode", "ollama"] as const) {
    const chosen = pickFromProvider(fallbackId);
    if (chosen) return chosen;
  }
  return DEFAULT_FALLBACK_FREE_MODEL;
}

export function inferProviderFromModelId(modelId?: string | null): ProviderName {
  const m = (modelId ?? "").toLowerCase();
  if (m.startsWith("opencode/") || m.endsWith("-free") || m.includes("big-pickle")) return "opencode";
  if (m.includes("claude")) return "claude";
  if (m.includes("grok")) return "grok";
  if (m.includes("ollama") || m.includes("llama") || m.includes("qwen")) return "ollama";
  if (m.includes("gpt") || m.startsWith("o1") || m.startsWith("o3")) return "openai";
  return "gemini";
}

function quotaTextColor(pct: number): string {
  if (pct >= 50) return "text-studio-success";
  if (pct >= 20) return "text-studio-warning";
  return "text-studio-danger";
}

/**
 * Popover unificado Provedor + Modelo + Esforço idêntico ao CriativoOS Desktop,
 * mostrando contas conectadas, modelos reais descobertos e % restante ao vivo.
 */
export const ModelProviderPopover: React.FC<ModelProviderPopoverProps> = ({
  open,
  onClose,
  provedores,
  selectedModel,
  selectedEffort,
  onSelectModelAndEffort,
  onOpenConnectors,
}) => {
  const [activeProvider, setActiveProvider] = useState<ProviderName>(() =>
    inferProviderFromModelId(selectedModel)
  );
  const [query, setQuery] = useState("");

  const connectedProviderOrder = useMemo(
    () =>
      PROVIDER_ORDER.filter(
        (id) => provedores.find((p) => p.provedor === id)?.conectado
      ),
    [provedores]
  );

  useEffect(() => {
    if (!open || connectedProviderOrder.length === 0) return;
    if (!connectedProviderOrder.includes(activeProvider)) {
      const inferred = inferProviderFromModelId(selectedModel);
      if (connectedProviderOrder.includes(inferred)) {
        setActiveProvider(inferred);
      } else {
        setActiveProvider(connectedProviderOrder[0]!);
      }
      setQuery("");
    }
  }, [open, connectedProviderOrder, activeProvider, selectedModel]);

  const currentProviderInfo = useMemo(() => {
    if (connectedProviderOrder.length === 0) return undefined;
    return (
      provedores.find((p) => p.provedor === activeProvider && p.conectado) ??
      provedores.find((p) => p.provedor === connectedProviderOrder[0])
    );
  }, [provedores, activeProvider, connectedProviderOrder]);

  const filteredModels = useMemo(() => {
    const models = (currentProviderInfo?.modelos ?? []).filter((m) => !m.oculto);
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) => m.rotulo.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
    );
  }, [currentProviderInfo, query]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const selectedModelInfo = useMemo(
    () => findProviderModelInfo(provedores, selectedModel),
    [provedores, selectedModel]
  );
  const supportedEfforts = useMemo(
    () => resolveModelSupportedEfforts(selectedModelInfo),
    [selectedModelInfo]
  );
  const compatibleSelectedEffort = useMemo(
    () => pickCompatibleEffort(selectedModelInfo, selectedEffort),
    [selectedModelInfo, selectedEffort]
  );

  if (!open) return null;

  const connectedAccounts = currentProviderInfo?.contas ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4 bg-studio-overlay/40"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Selecionar provedor, modelo e esforço"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] max-h-[82vh] rounded-2xl bg-studio-surface border border-studio-strong shadow-studio-dialog flex overflow-hidden"
      >
        {/* Rail vertical à esquerda apenas com provedores conectados */}
        <div className="w-[50px] shrink-0 bg-studio-canvas border-r border-studio py-2.5 flex flex-col items-center justify-between gap-2">
          <div className="flex flex-col items-center gap-1.5">
            {connectedProviderOrder.map((provId) => {
              const active = provId === activeProvider;
              const info = provedores.find((p) => p.provedor === provId);
              return (
                <button
                  key={provId}
                  type="button"
                  onClick={() => {
                    setActiveProvider(provId);
                    setQuery("");
                  }}
                  title={info?.rotulo ?? provId.toUpperCase()}
                  aria-label={`Provedor ${provId}`}
                  className={`relative h-9 w-9 rounded-xl flex items-center justify-center transition-colors ${
                    active
                      ? "bg-studio-control-active text-studio-primary ring-1 ring-studio-strong"
                      : "text-studio-muted hover:bg-studio-control hover:text-studio-primary"
                  }`}
                >
                  <ProviderLogo provider={provId} size={17} />
                  {info?.conectado && (
                    <span className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-studio-success" />
                  )}
                </button>
              );
            })}
          </div>

          {onOpenConnectors && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenConnectors();
              }}
              title="Conectar mais provedores ou contas"
              aria-label="Conectar provedor"
              className="h-8 w-8 rounded-lg flex items-center justify-center text-studio-muted hover:text-studio-primary hover:bg-studio-control"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Painel direito: status conta/CLI + busca + modelos reais + esforço */}
        <div className="flex-1 p-3.5 flex flex-col gap-3 min-w-0">
          {connectedProviderOrder.length === 0 ? (
            <div className="py-8 px-3 text-center space-y-3">
              <p className="text-[13px] font-semibold text-studio-primary">
                Nenhum provedor de IA conectado
              </p>
              <p className="text-[12px] text-studio-muted">
                Conecte uma conta (Google Antigravity, Claude, ChatGPT, OpenCode, Ollama ou API Key) para listar os modelos reais disponíveis.
              </p>
              {onOpenConnectors && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenConnectors();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-studio-info px-3.5 py-2 text-[12px] font-semibold text-white hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Conectar provedor</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[14px] font-semibold text-studio-primary truncate">
                    {currentProviderInfo?.rotulo ?? activeProvider}
                  </h4>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-studio-control text-studio-secondary tabular-nums">
                      {filteredModels.length} {filteredModels.length === 1 ? "modelo" : "modelos"}
                    </span>
                    <span
                      className={`text-[10.5px] font-medium px-2 py-0.5 rounded-full ${
                        currentProviderInfo?.conectado
                          ? "bg-studio-success/15 text-studio-success"
                          : "bg-studio-control text-studio-muted"
                      }`}
                    >
                      {currentProviderInfo?.conectado ? "Conectado" : "Disponível"}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-studio-muted mt-0.5 truncate">
                  {connectedAccounts.length > 0
                    ? `${connectedAccounts.length} conta(s): ${connectedAccounts.map((a) => a.email ?? a.rotulo ?? a.id).join(", ")}`
                    : currentProviderInfo?.cli_versao
                      ? `${currentProviderInfo.cli_versao} (CLI local)`
                      : currentProviderInfo?.vault_configurado
                        ? "API Key segura no Cofre AES-256-GCM"
                        : currentProviderInfo?.subtitulo}
                </p>
              </div>

              <div className="relative">
                <Search className="h-3.5 w-3.5 text-studio-dim absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="popover-search-models"
                  name="buscar_modelos"
                  aria-label="Buscar modelos"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar modelos"
                  className="w-full h-[32px] rounded-xl bg-studio-control-active border border-studio pl-8 pr-3 text-[12px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-strong"
                />
              </div>

              <div className="space-y-1 max-h-[420px] sm:max-h-[60vh] overflow-y-auto pr-1">
            {filteredModels.map((model) => {
              const isSelected = selectedModel === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => {
                    onSelectModelAndEffort(model.id, pickCompatibleEffort(model, selectedEffort));
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors ${
                    isSelected ? "bg-studio-control-active" : "hover:bg-studio-control"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? "bg-studio-light border-studio-light text-studio-on-light"
                          : "border-studio-strong"
                      }`}
                    >
                      {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-studio-on-light" />}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-studio-primary truncate">
                        {model.rotulo}
                      </div>
                      {model.suporta_imagem && (
                        <div className="text-[10px] text-studio-info">
                          {/(?:gpt-image|dall-e|chatgpt-image|nano-banana|imagen|-image(?:-|$))/i.test(model.id)
                            ? "Geração de imagem"
                            : "Suporta imagem"}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {model.gratuito && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-studio-success/15 text-studio-success">
                        Grátis
                      </span>
                    )}
                    {typeof model.restante_percentual === "number" && (
                      <span
                        className={`text-[10.5px] font-semibold tabular-nums ${quotaTextColor(
                          model.restante_percentual
                        )}`}
                      >
                        {model.restante_percentual}%
                      </span>
                    )}
                    {model.padrao && (
                      <span className="text-[10.5px] text-studio-dim">padrão</span>
                    )}
                  </div>
                </button>
              );
            })}
            {filteredModels.length === 0 && (
              <div className="py-5 text-center text-[11.5px] text-studio-muted">
                Nenhum modelo visível para este provedor. Ajuste em Provedores de IA.
              </div>
            )}
          </div>

          {/* Seletor Esforço dinâmico conforme suporte real do modelo */}
              {supportedEfforts.length > 1 ? (
                <div className="pt-2.5 border-t border-studio flex items-center justify-between gap-3">
                  <span className="text-[12px] text-studio-secondary">Esforço</span>
                  <div className="inline-flex items-center rounded-lg bg-studio-canvas border border-studio-strong p-0.5">
                    {supportedEfforts.map((eff) => (
                      <button
                        key={eff}
                        type="button"
                        onClick={() => onSelectModelAndEffort(selectedModel, eff)}
                        className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors ${
                          compatibleSelectedEffort === eff
                            ? "bg-studio-control-active text-studio-primary"
                            : "text-studio-muted hover:text-studio-primary"
                        }`}
                      >
                        {EFFORT_LABELS_MAP[eff]}
                      </button>
                    ))}
                  </div>
                </div>
              ) : supportedEfforts.length === 1 ? (
                <div className="pt-2.5 border-t border-studio flex items-center justify-between gap-3">
                  <span className="text-[12px] text-studio-secondary">Esforço</span>
                  <span className="text-[11.5px] text-studio-muted">
                    {EFFORT_LABELS_MAP[supportedEfforts[0]!]} (padrão do modelo)
                  </span>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
