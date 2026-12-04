import { useEffect, useState } from "react";
import type { TaskAsyncOperationState, TarefaRegistro } from "@criativo/contracts";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { daemonApi } from "../../services/websocket-client";
import {
  isLikelyNonCaptionText,
  isStoryTask,
  resolveValidatedPreviewCaption,
  taskHasPublishableMedia,
} from "./caption-validation";

export interface ApproveTaskOutcome {
  accepted?: boolean;
  tarefa?: TarefaRegistro;
  published?: boolean;
  permalink?: string | null;
  media_id?: string | null;
  note?: string | null;
}

interface ApprovalBridgeProps {
  tarefa: TarefaRegistro | null;
  onApprove: (
    tarefaId: string,
    opts?: { caption?: string; async?: boolean },
  ) => Promise<ApproveTaskOutcome | void>;
  onRequestRevision: (tarefa: TarefaRegistro) => Promise<void>;
  onTaskUpdated?: (tarefa: TarefaRegistro) => void;
}

function readTaskActiveOp(tarefa: TarefaRegistro | null): TaskAsyncOperationState | null {
  if (!tarefa?.resultado || typeof tarefa.resultado !== "object") return null;
  const raw = (tarefa.resultado as Record<string, unknown>).operacao_ativa;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const op = raw as Partial<TaskAsyncOperationState>;
  if (
    typeof op.tipo === "string" &&
    typeof op.status === "string" &&
    typeof op.etapa === "string" &&
    typeof op.mensagem === "string"
  ) {
    return op as TaskAsyncOperationState;
  }
  return null;
}

export function ApprovalBridge({
  tarefa,
  onApprove,
  onRequestRevision,
  onTaskUpdated,
}: ApprovalBridgeProps) {
  const [submittingAction, setSubmittingAction] = useState<"publish" | "caption" | "revision" | null>(
    null,
  );
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const [captionNote, setCaptionNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    message: string;
    permalink?: string | null;
    taskId: string;
  } | null>(null);

  const { caption: validatedCaption } = tarefa
    ? resolveValidatedPreviewCaption(tarefa)
    : { caption: null };

  useEffect(() => {
    setErrorMsg(null);
    setCaptionNote(null);
    setEditingCaption(false);
    setSubmittingAction(null);
    setCaptionDraft(validatedCaption ?? "");
    if (tarefa && successInfo && successInfo.taskId !== tarefa.tarefa_id) {
      setSuccessInfo(null);
    }
  }, [tarefa?.tarefa_id]);

  useEffect(() => {
    if (!editingCaption && validatedCaption) {
      setCaptionDraft(validatedCaption);
    }
  }, [validatedCaption, editingCaption]);

  if (!tarefa || tarefa.tarefa_id.startsWith("chat-preview:")) return null;

  const opAtiva = readTaskActiveOp(tarefa);
  const resultado = (tarefa.resultado ?? {}) as Record<string, unknown>;
  const persistedPermalink =
    typeof resultado.permalink === "string" && resultado.permalink.trim().length > 0
      ? resultado.permalink.trim()
      : null;

  const isBgPublishDone =
    tarefa.status === "concluido" &&
    opAtiva?.tipo === "publicar_instagram" &&
    opAtiva.status === "concluido";

  if (
    (successInfo && successInfo.taskId === tarefa.tarefa_id && tarefa.status === "concluido") ||
    isBgPublishDone
  ) {
    const link = successInfo?.permalink ?? persistedPermalink;
    const msg =
      successInfo?.message ??
      (link
        ? "Arte aprovada e publicada no Instagram com sucesso!"
        : opAtiva?.mensagem || "Entrega aprovada e marcada como concluída.");
    return (
      <div className="mt-3 space-y-2 rounded-2xl border border-studio-success/40 bg-studio-success/10 p-3 text-[12px] text-studio-success">
        <div className="flex items-start gap-2 font-medium">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{msg}</span>
        </div>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
          >
            <span>Abrir publicação no Instagram</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    );
  }

  if (tarefa.status === "concluido" || tarefa.status === "cancelado") {
    return null;
  }

  const generatingCaption =
    submittingAction === "caption" ||
    (opAtiva?.tipo === "gerar_legenda" && opAtiva.status === "executando");
  const publishingNow =
    submittingAction === "publish" ||
    (opAtiva?.tipo === "publicar_instagram" && opAtiva.status === "executando");
  const busy = generatingCaption || publishingNow || submittingAction === "revision";

  const persistedOpError =
    opAtiva?.status === "falha" ? (opAtiva.erro ?? opAtiva.mensagem) : null;
  const displayError = errorMsg ?? persistedOpError;

  const activeBannerMsg =
    opAtiva?.status === "executando"
      ? opAtiva.mensagem
      : generatingCaption
        ? "Iniciando geração de legenda com o Copywriter..."
        : publishingNow
          ? "Iniciando publicação no Instagram..."
          : null;

  const requiresCaption = taskHasPublishableMedia(tarefa) && !isStoryTask(tarefa);
  const payload = (tarefa.payload ?? {}) as Record<string, unknown>;
  const captionCtx = {
    titulo: tarefa.titulo,
    tema:
      typeof payload.tema === "string"
        ? payload.tema
        : typeof payload.prompt === "string"
          ? payload.prompt
          : null,
  };
  const effectiveCaption = (captionDraft.trim() || validatedCaption || "").trim();
  const isDraftValid = Boolean(
    effectiveCaption && !isLikelyNonCaptionText(effectiveCaption, captionCtx),
  );
  const canPublishNow = !requiresCaption || isDraftValid;
  const isCopywriterCaption = resultado.legenda_origem === "copywriter" && !editingCaption;

  const handleGenerateCaption = async () => {
    setSubmittingAction("caption");
    setErrorMsg(null);
    setCaptionNote(null);
    try {
      const res = await daemonApi.generateTaskCaption(tarefa.tarefa_id, { async: true });
      if (res.legenda) {
        setCaptionDraft(res.legenda);
        setEditingCaption(false);
        setCaptionNote("Legenda criada pelo Copywriter. Revise ou edite antes de publicar.");
      }
      onTaskUpdated?.(res.tarefa);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Não foi possível gerar a legenda com o Copywriter.",
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleApprove = async () => {
    if (requiresCaption && !isDraftValid) {
      setErrorMsg(
        "Esta arte está sem legenda pronta para o Instagram. Clique em 'Gerar Legenda com Copywriter' ou escreva manualmente antes de publicar.",
      );
      return;
    }

    setSubmittingAction("publish");
    setErrorMsg(null);
    try {
      const outcome = await onApprove(
        tarefa.tarefa_id,
        requiresCaption ? { caption: effectiveCaption, async: true } : { async: true },
      );
      if (outcome?.tarefa) {
        onTaskUpdated?.(outcome.tarefa);
      }
      const opAfter = readTaskActiveOp(outcome?.tarefa ?? null);
      if (outcome?.accepted || opAfter?.status === "executando") {
        return;
      }
      const permalink =
        outcome && typeof outcome === "object" ? (outcome.permalink ?? null) : null;
      const published =
        outcome && typeof outcome === "object" ? Boolean(outcome.published) : false;
      const note = outcome && typeof outcome === "object" ? (outcome.note ?? null) : null;
      setSuccessInfo({
        taskId: tarefa.tarefa_id,
        permalink,
        message: published
          ? "Arte aprovada e publicada no Instagram com sucesso!"
          : note || "Entrega aprovada e marcada como concluída.",
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Não foi possível publicar na Meta Graph API. Verifique as credenciais.",
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleRevision = async () => {
    setSubmittingAction("revision");
    setErrorMsg(null);
    try {
      await onRequestRevision(tarefa);
      setSuccessInfo({
        taskId: tarefa.tarefa_id,
        message: "Solicitação de ajuste enviada aos Criativos.",
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Falha ao solicitar ajuste aos Criativos.",
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-2xl border border-studio-strong bg-studio-surface p-3">
      {displayError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-studio-danger/40 bg-studio-danger/10 px-3 py-2 text-[11.5px] text-studio-danger leading-snug"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{displayError}</span>
        </div>
      )}

      {activeBannerMsg && (
        <div
          role="status"
          className="space-y-0.5 rounded-xl border border-studio-info/40 bg-studio-info/10 px-3 py-2 text-[11.5px] text-studio-info leading-snug"
        >
          <div className="flex items-center gap-2 font-semibold">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            <span>{activeBannerMsg}</span>
          </div>
          <p className="pl-5 text-[10.5px] text-studio-secondary">
            Continua em segundo plano mesmo se você mudar de tela.
          </p>
        </div>
      )}

      {!activeBannerMsg && opAtiva?.tipo === "gerar_legenda" && opAtiva.status === "concluido" && (
        <div className="flex items-start gap-2 rounded-xl border border-studio-info/40 bg-studio-info/10 px-3 py-2 text-[11.5px] text-studio-info leading-snug">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{captionNote ?? "Legenda criada pelo Copywriter. Revise ou edite antes de publicar."}</span>
        </div>
      )}

      {captionNote && !(opAtiva?.tipo === "gerar_legenda" && opAtiva.status === "concluido") && (
        <div className="flex items-start gap-2 rounded-xl border border-studio-info/40 bg-studio-info/10 px-3 py-2 text-[11.5px] text-studio-info leading-snug">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{captionNote}</span>
        </div>
      )}

      {successInfo && successInfo.taskId === tarefa.tarefa_id && (
        <div className="flex items-start gap-2 rounded-xl border border-studio-success/40 bg-studio-success/10 px-3 py-2 text-[11.5px] text-studio-success leading-snug">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{successInfo.message}</span>
        </div>
      )}

      {requiresCaption && !isDraftValid && (
        <div className="space-y-2 rounded-xl border border-studio-warning/40 bg-studio-warning/10 p-2.5">
          <p className="text-[11.5px] leading-snug text-studio-warning">
            Esta arte está sem legenda para o Instagram (o texto do seu pedido não será publicado).
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerateCaption()}
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-studio-info px-3.5 py-2 text-[12px] font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {generatingCaption ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {generatingCaption ? "Copywriter escrevendo em segundo plano..." : "Gerar Legenda com Copywriter"}
            </span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditingCaption((prev) => !prev)}
            className="flex w-full items-center justify-center gap-1 text-[11px] font-medium text-studio-secondary hover:text-studio-primary"
          >
            <Edit3 className="h-3 w-3" />
            <span>{editingCaption ? "Ocultar campo manual" : "Escrever legenda manualmente"}</span>
          </button>
        </div>
      )}

      {requiresCaption && isDraftValid && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-studio bg-studio-canvas px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-studio-success">
            {isCopywriterCaption ? "Legenda do Copywriter pronta" : "Legenda pronta"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditingCaption((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-studio-secondary hover:text-studio-primary disabled:opacity-50"
            >
              <Edit3 className="h-3 w-3" />
              <span>{editingCaption ? "Concluir edição" : "Editar"}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerateCaption()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-studio-info hover:underline disabled:opacity-50"
            >
              {generatingCaption ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              <span>{generatingCaption ? "Gerando..." : "Regenerar"}</span>
            </button>
          </div>
        </div>
      )}

      {requiresCaption && editingCaption && (
        <div className="space-y-1">
          <textarea
            rows={4}
            value={captionDraft}
            onChange={(e) => setCaptionDraft(e.target.value)}
            placeholder="Escreva ou ajuste aqui a legenda que vai para o Instagram..."
            className="w-full rounded-xl border border-studio-strong bg-studio-canvas px-2.5 py-2 text-[12px] text-studio-primary outline-none focus:border-studio-info"
          />
          {captionDraft.trim().length > 0 && !isDraftValid && (
            <p className="text-[10.5px] text-studio-warning">
              Escreva uma legenda real para o público (mínimo 8 caracteres, diferente do seu pedido/comando).
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        disabled={busy || !canPublishNow}
        onClick={() => void handleApprove()}
        title={!canPublishNow ? "Gere ou escreva uma legenda antes de publicar" : undefined}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-studio-success px-4 py-2.5 text-[13px] font-semibold text-white dark:text-[#0D0D0D] shadow-studio-popover transition hover:opacity-90 disabled:opacity-50"
      >
        {publishingNow ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        {publishingNow
          ? opAtiva?.mensagem ?? "Publicando no Instagram em segundo plano..."
          : "Aprovar e Publicar Agora"}
      </button>

      <button
        type="button"
        disabled={busy}
        onClick={() => void handleRevision()}
        className="flex w-full items-center justify-center gap-1.5 rounded-full border border-studio-strong bg-studio-canvas px-3 py-2 text-[12px] font-medium text-studio-secondary transition hover:bg-studio-control-hover disabled:opacity-50"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Solicitar Ajuste aos Criativos
      </button>
    </div>
  );
}
