import React, { useCallback, useEffect, useState } from "react";
import type { CustomOpenAIEndpointConfig, DetectedLocalProvider } from "@criativo/contracts";
import {
  CheckCircle2,
  Cpu,
  Globe,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { daemonApi } from "../../services/websocket-client";

export interface CustomAndLocalProvidersSectionProps {
  onShowToast?: (msg: string) => void;
}

export const CustomAndLocalProvidersSection: React.FC<CustomAndLocalProvidersSectionProps> = ({
  onShowToast,
}) => {
  const [customs, setCustoms] = useState<CustomOpenAIEndpointConfig[]>([]);
  const [locals, setLocals] = useState<DetectedLocalProvider[]>([]);
  const [loadingLocals, setLoadingLocals] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modelsText, setModelsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refreshCustoms = useCallback(async () => {
    try {
      const list = await daemonApi.listCustomProviders();
      setCustoms(list);
    } catch {
      // ignora em SSR ou offline inicial
    }
  }, []);

  const scanLocals = useCallback(async (refresh: boolean) => {
    setLoadingLocals(true);
    try {
      const detected = await daemonApi.detectLocalProviders(refresh);
      setLocals(detected);
    } catch {
      setLocals([]);
    } finally {
      setLoadingLocals(false);
    }
  }, []);

  useEffect(() => {
    void refreshCustoms();
    void scanLocals(false);
  }, [refreshCustoms, scanLocals]);

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const models = modelsText
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean);
      const saved = await daemonApi.saveCustomProvider({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        models,
        apiKey: apiKey.trim() || undefined,
      });
      setCustoms((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
      setName("");
      setBaseUrl("");
      setApiKey("");
      setModelsText("");
      setFormOpen(false);
      onShowToast?.(`Provedor customizado "${saved.name}" salvo com chave no Cofre.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Erro ao salvar provedor customizado.");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    setFeedback(null);
    try {
      const res = await daemonApi.testCustomProvider(id);
      if (res.ok) {
        onShowToast?.(`Conexão validada (${res.models.length} modelo(s) descoberto(s)).`);
      } else {
        setFeedback(res.erro ?? "Falha ao testar conexão com provedor customizado.");
      }
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    await daemonApi.deleteCustomProvider(id);
    setCustoms((prev) => prev.filter((c) => c.id !== id));
    onShowToast?.("Provedor customizado removido.");
  };

  const handleActivateLocal = async (local: DetectedLocalProvider) => {
    const saved = await daemonApi.saveCustomProvider({
      id: local.kind,
      name: local.label,
      baseUrl: local.kind === "ollama" ? `${local.baseUrl}/v1` : local.baseUrl,
      models: local.models,
    });
    setCustoms((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    onShowToast?.(`${local.label} ativado com ${local.models.length} modelo(s) disponível(is).`);
  };

  return (
    <div className="space-y-6 pt-2">
      {/* Seção: Servidores Locais Detectados */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-studio-info" />
            <h3 className="text-[13px] font-medium text-studio-primary">Servidores Locais Detectados</h3>
          </div>
          <button
            type="button"
            disabled={loadingLocals}
            onClick={() => void scanLocals(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-2.5 py-1 text-[11.5px] text-studio-secondary hover:bg-studio-control-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loadingLocals ? "animate-spin" : ""}`} />
            <span>Re-escanear portas locais</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {locals.map((loc) => (
            <div
              key={loc.kind}
              className="rounded-2xl border border-studio bg-studio-surface p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[13px] font-medium text-studio-primary">{loc.label}</p>
                  <p className="font-mono text-[10.5px] text-studio-muted">{loc.baseUrl}</p>
                </div>
                {loc.online ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-studio-success/15 px-2 py-0.5 text-[10.5px] font-medium text-studio-success">
                    <CheckCircle2 className="h-3 w-3" />
                    Online ({loc.latencyMs ?? 0}ms)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md bg-studio-control px-2 py-0.5 text-[10.5px] text-studio-muted">
                    <XCircle className="h-3 w-3" />
                    Offline
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="truncate text-[11px] text-studio-muted">
                  {loc.models.length > 0
                    ? `${loc.models.length} modelo(s): ${loc.models.slice(0, 2).join(", ")}`
                    : "Nenhum modelo detectado"}
                </span>
                {loc.online && (
                  <button
                    type="button"
                    onClick={() => void handleActivateLocal(loc)}
                    className="shrink-0 rounded-lg bg-studio-success/20 px-2.5 py-1 text-[11px] font-medium text-studio-success hover:bg-studio-success/30"
                  >
                    Ativar em 1 clique
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Seção: Provedores Customizados OpenAI-Compatíveis */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-studio-success" />
            <h3 className="text-[13px] font-medium text-studio-primary">
              Provedores Customizados (OpenAI-Compatível)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setFormOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-studio-control border border-studio-strong px-3 py-1.5 text-[11.5px] font-medium text-studio-primary hover:bg-studio-control-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{formOpen ? "Fechar formulário" : "Adicionar endpoint"}</span>
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl border border-studio-danger/30 bg-studio-danger/10 px-3 py-2 text-[11.5px] text-studio-danger">
            {feedback}
          </div>
        )}

        {formOpen && (
          <form
            onSubmit={handleSaveCustom}
            className="rounded-2xl border border-studio-strong bg-studio-surface p-4 space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-studio-secondary">Nome do provedor</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: OpenRouter, DeepSeek, Groq, vLLM"
                  className="w-full rounded-xl border border-studio-strong bg-studio-frame px-3 py-1.5 text-xs text-studio-primary"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-studio-secondary">URL Base (OpenAI /v1)</label>
                <input
                  type="url"
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://openrouter.ai/api/v1"
                  className="w-full rounded-xl border border-studio-strong bg-studio-frame px-3 py-1.5 text-xs text-studio-primary"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-studio-secondary">
                  API Key (armazenada no Cofre AES-256-GCM)
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Opcional para endpoints locais"
                  className="w-full rounded-xl border border-studio-strong bg-studio-frame px-3 py-1.5 text-xs text-studio-primary"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-studio-secondary">
                  Modelos (separados por vírgula)
                </label>
                <input
                  type="text"
                  value={modelsText}
                  onChange={(e) => setModelsText(e.target.value)}
                  placeholder="deepseek/deepseek-r1, qwen-2.5-72b"
                  className="w-full rounded-xl border border-studio-strong bg-studio-frame px-3 py-1.5 text-xs text-studio-primary"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-success px-4 py-1.5 text-xs font-semibold text-white dark:text-[#0D0D0D] hover:opacity-90 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Salvar endpoint</span>
              </button>
            </div>
          </form>
        )}

        <div className="rounded-2xl border border-studio bg-studio-surface divide-y divide-studio">
          {customs.map((ep) => (
            <div key={ep.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-studio-primary">{ep.name}</span>
                  <span className="rounded bg-studio-control px-1.5 py-0.5 font-mono text-[10px] text-studio-muted">
                    custom/{ep.id}/*
                  </span>
                  {ep.hasApiKey && (
                    <span className="rounded bg-studio-success/15 px-1.5 py-0.5 text-[10px] text-studio-success">
                      Chave no Cofre
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-studio-muted">{ep.baseUrl}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={testingId === ep.id}
                  onClick={() => void handleTest(ep.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-studio-strong bg-studio-control px-2.5 py-1 text-[11px] text-studio-primary hover:bg-studio-control-hover"
                >
                  {testingId === ep.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <PlugZap className="h-3 w-3 text-studio-info" />
                  )}
                  <span>Testar Conexão</span>
                </button>
                <button
                  type="button"
                  aria-label={`Remover ${ep.name}`}
                  onClick={() => void handleDelete(ep.id)}
                  className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-danger/15 hover:text-studio-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
          {customs.length === 0 && (
            <div className="px-4 py-4 text-[12px] text-studio-dim">
              Nenhum provedor OpenAI-compatível cadastrado. Adicione OpenRouter, DeepSeek, Groq ou vLLM acima.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
