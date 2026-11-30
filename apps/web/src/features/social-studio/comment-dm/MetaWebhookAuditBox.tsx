import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck } from "lucide-react";
import { commentDmApi } from "../../../lib/comment-dm-api";

type WebhookAuditState = Awaited<ReturnType<typeof commentDmApi.getWebhookAudit>>;

export const MetaWebhookAuditBox: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [audit, setAudit] = useState<WebhookAuditState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAudit = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await commentDmApi.getWebhookAudit();
      setAudit(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao consultar assinaturas na Meta.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-studio bg-studio-canvas/70 p-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-studio-secondary">
          <ShieldCheck className="h-3.5 w-3.5 text-studio-info" />
          Auditoria real de webhooks na Meta (`GET /subscribed_apps`)
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={() => void runAudit()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-studio bg-studio-surface px-2.5 py-1 text-[11px] font-semibold text-studio-primary hover:border-studio-info disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Consultando Meta..." : "Verificar Campos Assinados"}
        </button>
      </div>

      {error && (
        <div className="mt-2 rounded border border-studio-danger/35 bg-studio-danger/10 px-2.5 py-1.5 text-studio-danger">
          {error}
        </div>
      )}

      {audit && (
        <div className="mt-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                audit.comments_subscribed
                  ? "bg-studio-success/15 text-studio-success"
                  : "bg-studio-warning/15 text-studio-warning"
              }`}
            >
              {audit.comments_subscribed ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <AlertTriangle className="h-3 w-3" />
              )}
              comments: {audit.comments_subscribed ? "ASSINADO" : "AUSENTE NA CONTA"}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                audit.messages_subscribed
                  ? "bg-studio-success/15 text-studio-success"
                  : "bg-studio-warning/15 text-studio-warning"
              }`}
            >
              messages: {audit.messages_subscribed ? "ASSINADO" : "AUSENTE"}
            </span>
          </div>

          <div className="rounded bg-studio-surface px-2.5 py-1.5 text-[10px] text-studio-secondary">
            <div>
              <strong>Instagram ({audit.ig_account_id ?? "—"}):</strong>{" "}
              {audit.ig_apps.length > 0
                ? audit.ig_apps
                    .map((a) => `${a.name} [${a.subscribed_fields.join(", ") || "nenhum campo"}]`)
                    .join(" · ")
                : audit.ig_error
                  ? `Erro: ${audit.ig_error}`
                  : "Nenhum app inscrito neste nó"}
            </div>
            {audit.page_id && (
              <div className="mt-0.5">
                <strong>Página ({audit.page_id}):</strong>{" "}
                {audit.page_apps.length > 0
                  ? audit.page_apps
                      .map((a) => `${a.name} [${a.subscribed_fields.join(", ") || "nenhum campo"}]`)
                      .join(" · ")
                  : audit.page_error
                    ? `Erro: ${audit.page_error}`
                    : "Nenhum app inscrito nesta Página"}
              </div>
            )}
          </div>

          {!audit.comments_subscribed && (
            <p className="text-[10px] leading-relaxed text-studio-warning">
              A conta não retornou o campo <code>comments</code> em <code>/subscribed_apps</code>. Clique em{" "}
              <strong>Salvar Modo de Recepção</strong> para reenviar a inscrição com{" "}
              <code>subscribed_fields=comments,live_comments,messages,messaging_postbacks</code> ou conclua o{" "}
              <strong>Passo 2 (Gerar tokens de acesso / configurar assinaturas de webhook)</strong> no painel do App Meta.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
