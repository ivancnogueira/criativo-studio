import React, { useEffect, useState } from "react";
import type {
  CommentDmRule,
  MetaConnectionConfig,
  MetaConnectionHealth,
  MetaReceptionMode,
} from "@criativo/contracts";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Radio,
  RefreshCw,
  Server,
  Webhook,
} from "lucide-react";
import { commentDmApi, type SyncNowResult } from "../../../lib/comment-dm-api";
import { resolveActiveServerUrl } from "../../../services/http-client";
import { CommentDmSimulatorCard } from "./CommentDmSimulatorCard";
import { MetaRelayModePanel } from "./MetaRelayModePanel";
import { MetaWebhookPermissionAlert } from "./MetaWebhookPermissionAlert";

export interface CommentDmConnectionAndSimulatorProps {
  mode: "connection" | "simulator";
  config: MetaConnectionConfig | null;
  rules: CommentDmRule[];
  onSaved: () => Promise<void>;
  onOpenInstagramConfig?: () => void;
}

export const CommentDmConnectionAndSimulator: React.FC<CommentDmConnectionAndSimulatorProps> = ({
  mode,
  config,
  rules,
  onSaved,
  onOpenInstagramConfig,
}) => {
  const [receptionMode, setReceptionMode] = useState<MetaReceptionMode>(config?.reception_mode ?? "polling");
  const [pollSec, setPollSec] = useState<number>(config?.poll_interval_sec ?? 45);
  const [fallbackToPolling, setFallbackToPolling] = useState<boolean>(Boolean(config?.relay_fallback_to_polling));
  const [showAdvancedDirect, setShowAdvancedDirect] = useState<boolean>(config?.reception_mode === "direct_webhook");
  const [publicDomain, setPublicDomain] = useState<string>(config?.public_https_domain ?? "");
  const [painelUrl, setPainelUrl] = useState("");
  const [relaySseConnected, setRelaySseConnected] = useState(false);
  const [relayDiagNote, setRelayDiagNote] = useState<string | null>(null);
  const [relayInfo, setRelayInfo] = useState<{ webhook_url?: string; verify_token?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [metaSubWarning, setMetaSubWarning] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [health, setHealth] = useState<MetaConnectionHealth | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<SyncNowResult | null>(null);

  useEffect(() => {
    if (!config) return;
    setReceptionMode(config.reception_mode);
    setPollSec(config.poll_interval_sec);
    setFallbackToPolling(Boolean(config.relay_fallback_to_polling));
    if (config.reception_mode === "direct_webhook") setShowAdvancedDirect(true);
    setPublicDomain(config.public_https_domain ?? "");
  }, [config]);

  useEffect(() => {
    if (mode !== "connection") return;
    let active = true;
    const fetchHealth = () => {
      void commentDmApi
        .getHealth()
        .then((h) => {
          if (active) setHealth(h);
        })
        .catch(() => undefined);
      void commentDmApi
        .getConnectionModeDetails()
        .then((details) => {
          if (!active) return;
          if (details.default_painel_url) setPainelUrl(details.default_painel_url);
          setRelaySseConnected(details.relay_sse_connected);
          const st = details.relay_status;
          if (st?.last_sse_error && !details.relay_sse_connected) {
            setRelayDiagNote(`Diagnóstico SSE: ${st.last_sse_error}`);
          } else if (st?.last_pull_error) {
            setRelayDiagNote(`Diagnóstico Pull: ${st.last_pull_error}`);
          } else if (st?.last_event_at) {
            setRelayDiagNote(
              `Último evento recebido do Painel: ${new Date(st.last_event_at).toLocaleString("pt-BR")} (${st.total_received} total)`,
            );
          } else {
            setRelayDiagNote(null);
          }
        })
        .catch(() => undefined);
    };
    fetchHealth();
    const timer = window.setInterval(fetchHealth, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [mode]);

  const copyText = (key: string, txt: string) => {
    void navigator.clipboard?.writeText(txt);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleSyncNow = async () => {
    setSyncingNow(true);
    setSyncFeedback(null);
    try {
      const res = await commentDmApi.syncNow();
      setSyncFeedback(res);
      const nextHealth = await commentDmApi.getHealth().catch(() => null);
      if (nextHealth) setHealth(nextHealth);
      await onSaved();
    } finally {
      setSyncingNow(false);
    }
  };

  if (mode === "connection") {
    return (
      <div className="space-y-4 text-xs">
        <div className="rounded-2xl border border-studio bg-studio-native-canvas p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {health?.proxy_avatar_url ? (
                <img
                  src={resolveActiveServerUrl(health.proxy_avatar_url)}
                  alt="Avatar do perfil conectado"
                  className="h-10 w-10 rounded-full object-cover border border-studio"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-studio-strong bg-studio-frame font-bold text-studio-info">
                  IG
                </div>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-studio-primary">
                    Saúde da Conexão Instagram / Meta
                  </h2>
                  {health?.configured ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-studio-success/35 bg-studio-success/15 px-2 py-0.5 text-[10px] font-semibold text-studio-success">
                      <CheckCircle2 className="h-3 w-3" /> Conectado
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-studio-warning/35 bg-studio-warning/15 px-2 py-0.5 text-[10px] font-semibold text-studio-warning">
                      <AlertTriangle className="h-3 w-3" /> Token pendente
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-studio-muted">
                  {health?.username ? `@${health.username}` : "Conta não verificada"} ·{" "}
                  <strong>
                    {health?.login_mode === "facebook"
                      ? "Meta Graph API (Instagram Profissional)"
                      : "Instagram Login Direto"}
                  </strong>{" "}
                  · {health?.cached_media_count ?? 0} publicação(ões) em cache (Feed + Reels)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenInstagramConfig && (
                <button
                  type="button"
                  onClick={onOpenInstagramConfig}
                  className="rounded-xl border border-studio-strong bg-studio-surface px-3 py-2 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover"
                >
                  Credenciais Meta
                </button>
              )}
              <button
                type="button"
                disabled={syncingNow}
                onClick={() => void handleSyncNow()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingNow ? "animate-spin" : ""}`} />
                {syncingNow ? "Sincronizando..." : "Sincronizar Comentários Agora"}
              </button>
            </div>
          </div>

          {health?.last_poll_at && (
            <div className="text-[11px] text-studio-dim">
              Última varredura registrada: {new Date(health.last_poll_at).toLocaleString("pt-BR")}
            </div>
          )}

          {syncFeedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                syncFeedback.ok && !syncFeedback.dm_error
                  ? "border-studio-success/35 bg-studio-success/10 text-studio-success"
                  : "border-studio-warning/35 bg-studio-warning/10 text-studio-warning"
              }`}
            >
              {syncFeedback.media_synced} mídia(s) sincronizada(s) · {syncFeedback.media_scanned} varrida(s) ·{" "}
              {syncFeedback.processed} comentário(s) analisado(s) · {syncFeedback.recovered} disparado(s)
              {typeof syncFeedback.dm_advanced === "number" && syncFeedback.dm_advanced > 0
                ? ` · ${syncFeedback.dm_advanced} DM(s) avançada(s)`
                : ""}
              {syncFeedback.error ? ` — Aviso: ${syncFeedback.error}` : ""}
              {syncFeedback.dm_error ? ` — Aviso DM: ${syncFeedback.dm_error}` : ""}
            </div>
          )}

          {health && health.avisos.length > 0 && (
            <div className="space-y-1.5">
              {health.avisos.map((aviso, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-studio-warning/30 bg-studio-warning/10 px-3 py-2 text-[11px] text-studio-warning"
                >
                  {aviso}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-studio bg-studio-native-canvas p-5 space-y-4">
          <h2 className="text-sm font-semibold text-studio-primary">
            Modos de Recepção (BYO App Meta · Zero Tokens no Painel)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              {
                id: "polling" as const,
                title: "1. Polling Local (Sem configurar Webhook)",
                desc: "Padrão imediato para PC e VPS. Varre comentários direto na API da Meta a cada 30s–60s e recupera até 7 dias pós-offline.",
                Icon: Radio,
              },
              {
                id: "painel_relay" as const,
                title: "2. Webhook em Tempo Real · Relay SSE (PC e VPS)",
                desc: "Recomendado: resposta em <1s via SSE com URL HTTPS vitalícia para PC local ou VPS 24/7 — sem túnel, sem domínio próprio e zero tokens no Painel.",
                Icon: Webhook,
              },
            ].map(({ id, title, desc, Icon }) => {
              const active = receptionMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setReceptionMode(id)}
                  className={`text-left rounded-xl border p-3.5 space-y-1.5 transition-colors ${
                    active
                      ? "border-studio-success/50 bg-studio-success/10"
                      : "border-studio-strong bg-studio-frame hover:border-studio-grouped"
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-studio-primary">
                    <Icon className="h-4 w-4 text-studio-success" />
                    {title}
                  </div>
                  <p className="text-[11px] text-studio-muted">{desc}</p>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-studio bg-studio-frame/60">
            <button
              type="button"
              onClick={() => setShowAdvancedDirect((v) => !v)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-[11px] font-medium text-studio-secondary hover:text-studio-primary"
            >
              <span className="inline-flex items-center gap-1.5">
                {showAdvancedDirect ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Opções avançadas: Webhook Direto na própria VPS (Domínio HTTPS próprio)
              </span>
              {receptionMode === "direct_webhook" && (
                <span className="rounded-full bg-studio-success/15 px-2 py-0.5 text-[10px] font-semibold text-studio-success">
                  Ativo
                </span>
              )}
            </button>
            {showAdvancedDirect && (
              <div className="border-t border-studio p-3.5 space-y-2">
                <p className="text-[11px] text-studio-muted">
                  Apenas para operações self-hosted que já possuem VPS com domínio HTTPS próprio e proxy Nginx apontando diretamente para{" "}
                  <code className="text-studio-primary">GET/POST /api/instagram/webhook</code>. Para a maioria das VPS, o <strong>Modo 2 (Relay SSE)</strong> já funciona 24/7 sem precisar de domínio nem SSL.
                </p>
                <button
                  type="button"
                  onClick={() => setReceptionMode("direct_webhook")}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] font-semibold transition-colors ${
                    receptionMode === "direct_webhook"
                      ? "border-studio-success/50 bg-studio-success/15 text-studio-success"
                      : "border-studio-strong bg-studio-control text-studio-primary hover:bg-studio-control-hover"
                  }`}
                >
                  <Server className="h-3.5 w-3.5" />
                  {receptionMode === "direct_webhook"
                    ? "Webhook Direto Daemon selecionado"
                    : "Usar Webhook Direto Daemon (VPS HTTPS próprio)"}
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(receptionMode === "polling" || (receptionMode === "painel_relay" && fallbackToPolling)) && (
              <label className="block space-y-1">
                <span className="text-studio-secondary">
                  {receptionMode === "polling"
                    ? "Intervalo de varredura (segundos)"
                    : "Intervalo do Polling Local em caso de fallback (segundos)"}
                </span>
                <input
                  type="number"
                  min={15}
                  max={300}
                  value={pollSec}
                  onChange={(e) => setPollSec(Number(e.target.value) || 45)}
                  className="w-full rounded-lg border border-studio-strong bg-studio-inset px-3 py-2 text-studio-primary"
                />
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-studio-secondary">
                Domínio HTTPS público para Tracking CTR (opcional · nunca IP bruto)
              </span>
              <input
                value={publicDomain}
                onChange={(e) => setPublicDomain(e.target.value)}
                placeholder="https://studio.seudominio.com"
                className="w-full rounded-lg border border-studio-strong bg-studio-inset px-3 py-2 text-studio-primary"
              />
            </label>
          </div>

          {receptionMode === "painel_relay" && (
            <MetaRelayModePanel
              config={config}
              painelUrl={painelUrl}
              relaySseConnected={relaySseConnected}
              relayDiagNote={relayDiagNote}
              relayInfo={relayInfo}
              fallbackToPolling={fallbackToPolling}
              onChangeFallbackToPolling={setFallbackToPolling}
              copiedKey={copiedKey}
              onCopy={copyText}
              onProvisioned={async (res) => {
                setSaveError(null);
                setRelayInfo({ webhook_url: res.webhook_url, verify_token: res.verify_token });
                setStatusMsg(res.statusMsg);
                setMetaSubWarning(res.warning ?? null);
                await onSaved();
              }}
              onProvisionError={(msg) => {
                setStatusMsg(null);
                setSaveError(msg);
              }}
              onRefreshSse={setRelaySseConnected}
            />
          )}

          {statusMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-studio-success/35 bg-studio-success/10 px-3.5 py-2 text-xs font-medium text-studio-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {metaSubWarning && (
            <MetaWebhookPermissionAlert
              rawError={metaSubWarning}
              onOpenInstagramConfig={onOpenInstagramConfig}
            />
          )}
          {saveError && (
            <div className="flex items-center gap-2 rounded-xl border border-studio-danger/35 bg-studio-danger/10 px-3.5 py-2 text-xs font-medium text-studio-danger">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={savingConfig}
            onClick={async () => {
              setSavingConfig(true);
              setStatusMsg(null);
              setMetaSubWarning(null);
              setSaveError(null);
              try {
                const savedCfg = await commentDmApi.updateConnectionConfig({
                  reception_mode: receptionMode,
                  poll_interval_sec: pollSec,
                  relay_fallback_to_polling: fallbackToPolling,
                  public_https_domain: publicDomain.trim() || null,
                });
                const nextHealth = await commentDmApi.getHealth().catch(() => null);
                if (nextHealth) setHealth(nextHealth);
                await onSaved();
                setStatusMsg(
                  savedCfg.page_subscribed
                    ? "Configuração salva e Página/Instagram inscrita nos Webhooks da Meta com sucesso!"
                    : "Configuração de recepção salva com sucesso.",
                );
                if (savedCfg.page_subscribed === false && savedCfg.subscription_error) {
                  setMetaSubWarning(savedCfg.subscription_error);
                }
                if (receptionMode === "painel_relay") {
                  window.setTimeout(() => {
                    void commentDmApi
                      .getConnectionModeDetails()
                      .then((d) => setRelaySseConnected(d.relay_sse_connected))
                      .catch(() => undefined);
                  }, 1500);
                }
              } catch (err) {
                setSaveError(err instanceof Error ? err.message : "Falha ao salvar configuração de recepção.");
              } finally {
                setSavingConfig(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-studio-success px-4 py-2 font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {savingConfig ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            {savingConfig ? "Salvando..." : "Salvar Modo de Recepção"}
          </button>
        </div>
      </div>
    );
  }

  return <CommentDmSimulatorCard rules={rules} />;
};
