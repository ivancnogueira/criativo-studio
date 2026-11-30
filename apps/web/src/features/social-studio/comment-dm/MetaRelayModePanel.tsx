import React from "react";
import type { MetaConnectionConfig } from "@criativo/contracts";
import { Check, Copy, Lock, ShieldCheck } from "lucide-react";
import { commentDmApi } from "../../../lib/comment-dm-api";
import { MetaWebhookAuditBox } from "./MetaWebhookAuditBox";

export interface MetaRelayModePanelProps {
  config: MetaConnectionConfig | null;
  painelUrl: string;
  relaySseConnected: boolean;
  relayDiagNote: string | null;
  relayInfo: { webhook_url?: string; verify_token?: string } | null;
  fallbackToPolling: boolean;
  onChangeFallbackToPolling: (next: boolean) => void;
  copiedKey: string | null;
  onCopy: (key: string, txt: string) => void;
  onProvisioned: (res: {
    webhook_url?: string;
    verify_token?: string;
    statusMsg: string;
    warning?: string | null;
  }) => Promise<void>;
  onProvisionError: (msg: string) => void;
  onRefreshSse: (connected: boolean) => void;
}

export const MetaRelayModePanel: React.FC<MetaRelayModePanelProps> = ({
  config,
  painelUrl,
  relaySseConnected,
  relayDiagNote,
  relayInfo,
  fallbackToPolling,
  onChangeFallbackToPolling,
  copiedKey,
  onCopy,
  onProvisioned,
  onProvisionError,
  onRefreshSse,
}) => {
  const callbackUrl =
    relayInfo?.webhook_url ||
    (config?.relay_channel_id
      ? `${painelUrl ? painelUrl.replace(/\/+$/, "") : ""}/api/webhooks/meta-relay/${config.relay_channel_id}`
      : "");
  const verifyToken = relayInfo?.verify_token || config?.relay_verify_token || "";

  return (
    <div className="rounded-lg border border-studio-strong bg-studio-frame p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-studio-secondary">
          <Lock className="h-3.5 w-3.5 text-studio-muted" />
          Servidor oficial do Painel (PC local ou VPS 24/7 via SSE)
        </span>
        {config?.relay_channel_id && (
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              relaySseConnected
                ? "border-studio-success/35 bg-studio-success/15 text-studio-success"
                : "border-studio-warning/35 bg-studio-warning/15 text-studio-warning"
            }`}
          >
            {relaySseConnected ? "Tempo real (SSE) conectado" : "Aguardando conexão SSE"}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          value={painelUrl}
          readOnly
          aria-readonly="true"
          title="URL oficial do Painel configurada automaticamente pelo sistema"
          placeholder="Carregando servidor oficial do Painel..."
          className="flex-1 min-w-[240px] cursor-not-allowed rounded-lg border border-studio bg-studio-canvas px-3 py-2 text-studio-muted select-all focus:outline-none"
        />
        <button
          type="button"
          onClick={async () => {
            const res = await commentDmApi.provisionPainelRelay({
              ...(painelUrl ? { painel_base_url: painelUrl } : {}),
            });
            if (res.ok) {
              await onProvisioned({
                webhook_url: res.webhook_url,
                verify_token: res.verify_token,
                statusMsg: res.page_subscribed
                  ? "Canal Relay provisionado, Página/Instagram inscrita na Meta e stream tempo real (SSE) iniciado!"
                  : "Canal Relay criado no Painel com sucesso (URL Callback e Verify Token prontos).",
                warning: !res.page_subscribed ? (res.subscription_error ?? null) : null,
              });
              window.setTimeout(() => {
                void commentDmApi
                  .getConnectionModeDetails()
                  .then((d) => onRefreshSse(d.relay_sse_connected))
                  .catch(() => undefined);
              }, 1500);
            } else {
              onProvisionError(res.erro ?? "Falha ao provisionar Relay.");
            }
          }}
          className="rounded-lg bg-studio-info px-3.5 py-2 font-semibold text-white hover:opacity-90"
        >
          Gerar URL Vitalícia Relay
        </button>
      </div>

      <label className="flex items-start gap-2.5 rounded-lg border border-studio bg-studio-canvas p-3 cursor-pointer">
        <input
          type="checkbox"
          checked={fallbackToPolling}
          onChange={(e) => onChangeFallbackToPolling(e.target.checked)}
          className="mt-0.5"
        />
        <div className="space-y-0.5 text-[11px]">
          <div className="flex items-center gap-1.5 font-semibold text-studio-primary">
            <ShieldCheck className="h-3.5 w-3.5 text-studio-info" />
            Ativar fallback automático para Polling Local (Modo 1) se o Relay ficar fora do ar
          </div>
          <p className="text-studio-muted">
            Opcional. Enquanto o SSE estiver online, nenhum polling é executado (zero carga extra). Se o Relay ficar desconectado por mais de 1 minuto, o app passa a consultar direto a API da Meta até a reconexão automática com backoff.
          </p>
        </div>
      </label>

      {callbackUrl && (
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between rounded bg-studio-canvas px-3 py-2">
            <span className="truncate text-studio-secondary">URL Callback: {callbackUrl}</span>
            <button type="button" onClick={() => onCopy("url", callbackUrl)} className="text-studio-info">
              {copiedKey === "url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
          {verifyToken && (
            <div className="flex items-center justify-between rounded bg-studio-canvas px-3 py-2">
              <span className="truncate text-studio-secondary">Verify Token: {verifyToken}</span>
              <button type="button" onClick={() => onCopy("tok", verifyToken)} className="text-studio-info">
                {copiedKey === "tok" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          )}
          {relayDiagNote && (
            <div className="rounded bg-studio-canvas px-3 py-1.5 text-[10px] text-studio-muted">
              {relayDiagNote}
            </div>
          )}
          <MetaWebhookAuditBox />
        </div>
      )}
    </div>
  );
};
