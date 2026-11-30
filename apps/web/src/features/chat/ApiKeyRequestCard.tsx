import React, { useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound } from "lucide-react";
import type {
  ConversationUiBlock,
  RequestApiKeyBlockSpec,
  UiBlockSubmitPayload,
} from "@criativo/contracts";

export interface ApiKeyRequestCardProps {
  bloco: ConversationUiBlock;
  onSubmit: (payload: UiBlockSubmitPayload) => Promise<void> | void;
}

/**
 * Cartao seguro para captura de API key diretamente para o Cofre AES-256-GCM (CHAT-02).
 * Nunca expoe o segredo no historico persistido e remove o input da arvore DOM apos gravacao.
 */
export function ApiKeyRequestCard({
  bloco,
  onSubmit,
}: ApiKeyRequestCardProps): React.ReactElement {
  const spec = bloco.spec as unknown as Partial<RequestApiKeyBlockSpec> & Record<string, unknown>;
  const keyName = typeof spec.name === "string" ? spec.name : "CHAVE_INTEGRACAO_EXEMPLO";
  const label = typeof spec.label === "string" ? spec.label : `Configurar ${keyName}`;
  const description = typeof spec.description === "string" ? spec.description : "";
  const placeholder =
    typeof spec.placeholder === "string" ? spec.placeholder : "Cole o segredo de API aqui...";

  const [scope, setScope] = useState<"todos_agentes" | "agente_especifico">(
    spec.defaultScope === "agente_especifico" ? "agente_especifico" : "todos_agentes",
  );
  const [secretValue, setSecretValue] = useState<string>("");
  const [showSecret, setShowSecret] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSaveToVault = async (): Promise<void> => {
    const trimmed = secretValue.trim();
    if (!trimmed) {
      setErrorMsg("Digite o valor da chave antes de gravar no Cofre.");
      return;
    }
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onSubmit({
        bloco_id: bloco.bloco_id,
        canal_id: bloco.canal_id,
        acao: "answer",
        api_key_payload: {
          nome: keyName,
          valor: trimmed,
          escopo: scope,
        },
      });
      // Limpa imediatamente o valor em memoria React apos confirmacao
      setSecretValue("");
      setShowSecret(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Não foi possível gravar a chave no Cofre.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleIgnore = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    try {
      setSecretValue("");
      await onSubmit({
        bloco_id: bloco.bloco_id,
        canal_id: bloco.canal_id,
        acao: "skip",
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (bloco.status === "answered") {
    const savedScope =
      bloco.estado?.values &&
      typeof bloco.estado.values === "object" &&
      (bloco.estado.values as { scope?: string }).scope === "agente_especifico"
        ? "Exclusiva do Criativo"
        : "Cofre global";

    return (
      <div className="w-full rounded-[14px] bg-studio-surface border border-studio-strong p-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-studio-info shrink-0" />
          <span className="text-[14px] font-semibold font-terminal text-studio-primary">{keyName}</span>
          <span className="rounded-full bg-studio-control px-2 py-1 text-[12px] font-normal text-studio-muted">
            {savedScope}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-studio-inset px-4 py-1 text-[12px] font-semibold text-studio-success">
          <CheckCircle2 className="w-4 h-4" />
          Chave protegida no Cofre
        </span>
      </div>
    );
  }

  if (bloco.status !== "pending") {
    return (
      <div className="w-full rounded-[14px] bg-studio-canvas border border-studio p-4 flex items-center justify-between gap-2">
        <span className="text-[14px] font-semibold font-terminal text-studio-secondary">{keyName}</span>
        <span className="text-[12px] font-semibold text-studio-muted">Solicitação ignorada</span>
      </div>
    );
  }

  return (
    <div className="w-full rounded-[14px] bg-studio-surface border border-studio-strong border-l-4 border-l-studio-info p-4 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-studio-info shrink-0" />
          <span className="text-[14px] font-semibold font-terminal text-studio-primary">{keyName}</span>
        </div>
        <span className="rounded-full bg-studio-control px-2 py-1 text-[12px] font-normal text-studio-muted">
          {scope === "agente_especifico" ? "Exclusiva do Criativo" : "Cofre global"}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[14px] font-semibold text-studio-primary">{label}</span>
        {description && (
          <p className="text-[14px] font-normal text-studio-secondary">{description}</p>
        )}
      </div>

      <div
        role="radiogroup"
        aria-label="Escopo da chave no Cofre"
        className="grid grid-cols-1 sm:grid-cols-2 gap-2"
      >
        <button
          type="button"
          role="radio"
          aria-checked={scope === "todos_agentes"}
          onClick={() => setScope("todos_agentes")}
          className={`rounded-lg px-4 py-2 text-left text-[12px] font-semibold border ${
            scope === "todos_agentes"
              ? "bg-studio-info/15 text-studio-primary border-studio-info"
              : "bg-studio-control hover:bg-studio-control-active text-studio-secondary border-studio"
          }`}
        >
          Cofre global (todos os Criativos)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={scope === "agente_especifico"}
          onClick={() => setScope("agente_especifico")}
          className={`rounded-lg px-4 py-2 text-left text-[12px] font-semibold border ${
            scope === "agente_especifico"
              ? "bg-studio-info/15 text-studio-primary border-studio-info"
              : "bg-studio-control hover:bg-studio-control-active text-studio-secondary border-studio"
          }`}
        >
          Exclusiva deste Criativo
        </button>
      </div>

      <div className="flex items-center gap-2">
        <input
          type={showSecret ? "text" : "password"}
          value={secretValue}
          onChange={(e) => setSecretValue(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          className="flex-1 rounded-lg bg-studio-inset border border-studio-strong px-4 py-2 text-[14px] font-normal font-terminal text-studio-primary placeholder:text-studio-dim focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
        />
        <button
          type="button"
          onClick={() => setShowSecret((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[12px] font-semibold text-studio-secondary"
        >
          {showSecret ? (
            <>
              <EyeOff className="w-4 h-4" />
              Ocultar valor
            </>
          ) : (
            <>
              <Eye className="w-4 h-4" />
              Mostrar valor
            </>
          )}
        </button>
      </div>

      {errorMsg && <p className="text-[12px] font-semibold text-studio-danger">{errorMsg}</p>}

      <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-studio">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleSaveToVault()}
          className="studio-btn-primary rounded-lg bg-studio-light hover:bg-studio-light-hover px-4 py-2 text-[14px] font-semibold text-studio-on-light disabled:opacity-50"
        >
          Gravar chave no Cofre
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleIgnore()}
          className="rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[14px] font-semibold text-studio-secondary"
        >
          Ignorar solicitação
        </button>
      </div>
    </div>
  );
}
