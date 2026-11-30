import React from "react";
import { AlertTriangle } from "lucide-react";

export interface MetaWebhookPermissionAlertProps {
  rawError: string;
  onOpenInstagramConfig?: () => void;
}

/**
 * Traduz erros técnicos de inscrição de Webhook da Meta (`subscribed_apps` / #200)
 * em um alerta visual âmbar acionável com passo a passo claro em pt-BR.
 */
export const MetaWebhookPermissionAlert: React.FC<MetaWebhookPermissionAlertProps> = ({
  rawError,
  onOpenInstagramConfig,
}) => {
  const lower = rawError.toLowerCase();
  const missingPagesMessaging = lower.includes("pages_messaging");
  const missingPagesMetadata = lower.includes("pages_manage_metadata");
  const missingPerms: string[] = [];
  if (missingPagesMetadata) missingPerms.push("pages_manage_metadata");
  if (missingPagesMessaging) missingPerms.push("pages_messaging");

  const isPermissionError =
    missingPerms.length > 0 || lower.includes("(#200)") || lower.includes("permission");

  return (
    <div className="rounded-xl border border-studio-warning/45 bg-studio-warning/10 p-3.5 space-y-2 text-xs text-studio-primary">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-studio-warning" />
        <div className="space-y-1.5 min-w-0 flex-1">
          <p className="font-semibold text-studio-warning">
            {isPermissionError
              ? "Ação necessária na Meta: faltam permissões no seu Token para Webhooks em Tempo Real"
              : "Atenção: não foi possível inscrever sua Página nos Webhooks da Meta automaticamente"}
          </p>

          {isPermissionError ? (
            <div className="space-y-1.5 text-[11px] leading-relaxed text-studio-secondary">
              <p>
                O canal Relay foi criado normalmente no Painel, mas a Meta recusou a inscrição da sua
                Página nos Webhooks porque o token atual não inclui{" "}
                {missingPerms.length > 0 ? (
                  <>
                    as permissões{" "}
                    {missingPerms.map((p, idx) => (
                      <React.Fragment key={p}>
                        {idx > 0 && " e "}
                        <code className="rounded bg-studio-frame px-1 py-0.5 font-mono text-[10px] text-studio-primary">
                          {p}
                        </code>
                      </React.Fragment>
                    ))}
                  </>
                ) : (
                  "as permissões exigidas pela Meta para Webhooks"
                )}
                . Sem essa inscrição, a Meta não envia comentários/DMs para a URL de Webhook.
              </p>
              <ol className="list-decimal pl-4 space-y-1">
                <li>
                  <strong>Com Token de Usuário do Sistema (EAA…):</strong> no Meta App Dashboard,
                  adicione o caso de uso de <em>Página / Mensagens</em> (para liberar{" "}
                  <strong>pages_manage_metadata</strong> e <strong>pages_messaging</strong>), gere
                  novo token, atualize em <strong>Credenciais Meta</strong> e clique em{" "}
                  <strong>Salvar Modo de Recepção</strong>.
                </li>
                <li>
                  <strong>Sem permissões de Facebook (Login direto do Instagram):</strong> no App
                  Meta, gere um token via <em>Configuração da API com login do Instagram</em> (token{" "}
                  <code>IG…</code>), que assina Webhooks direto na conta Instagram sem precisar de{" "}
                  <code>pages_*</code>.
                </li>
                <li>
                  <strong>Zero configuração extra:</strong> use o{" "}
                  <strong>Modo 1 (Polling Local)</strong>, que já funciona 100% com o seu token
                  atual de Usuário do Sistema.
                </li>
              </ol>
            </div>
          ) : (
            <p className="text-[11px] text-studio-secondary">
              O canal Relay foi criado no Painel, mas houve uma falha ao assinar automaticamente os
              eventos da Página na Meta. Verifique as permissões do token ou use o Modo 1 (Polling Local).
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {onOpenInstagramConfig && (
              <button
                type="button"
                onClick={onOpenInstagramConfig}
                className="rounded-lg border border-studio-warning/45 bg-studio-frame px-2.5 py-1 text-[11px] font-semibold text-studio-primary hover:bg-studio-control-hover"
              >
                Abrir Credenciais Meta
              </button>
            )}
            <details className="text-[10px] text-studio-muted">
              <summary className="cursor-pointer select-none hover:text-studio-primary">
                Ver resposta técnica da Meta
              </summary>
              <pre className="mt-1.5 whitespace-pre-wrap break-words rounded-lg border border-studio bg-studio-inset p-2 font-mono text-[10px] text-studio-secondary">
                {rawError}
              </pre>
            </details>
          </div>
        </div>
      </div>
    </div>
  );
};
