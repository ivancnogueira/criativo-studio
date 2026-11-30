import React, { useEffect, useState } from "react";
import type { MetaGalleryPostItem } from "@criativo/contracts";
import { AlertTriangle, ExternalLink, Loader2, ShieldAlert, Trash2, X } from "lucide-react";
import {
  socialStudioApi,
  type MetaMediaDeletionApiResponse,
} from "../../services/api/social-studio-api";

export interface MetaMediaDeleteModalProps {
  post: MetaGalleryPostItem | null;
  onClose: () => void;
  onCompleted: (info: {
    mediaId: string;
    deletedRemote: boolean;
    removedLocalCache: boolean;
  }) => void;
}

/**
 * Modal de confirmação dupla para exclusão controlada de mídia publicada (META41-03).
 * Exige aprovação humana + digitação de "EXCLUIR" ou do media_id e trata limitações da Meta API.
 */
export const MetaMediaDeleteModal: React.FC<MetaMediaDeleteModalProps> = ({
  post,
  onClose,
  onCompleted,
}) => {
  const [approved, setApproved] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unsupportedResult, setUnsupportedResult] =
    useState<MetaMediaDeletionApiResponse | null>(null);

  useEffect(() => {
    setApproved(false);
    setConfirmText("");
    setReason("");
    setSubmitting(false);
    setErrorMsg(null);
    setUnsupportedResult(null);
  }, [post?.id]);

  if (!post) return null;

  const trimmedConfirm = confirmText.trim();
  const confirmValid =
    trimmedConfirm.toUpperCase() === "EXCLUIR" || trimmedConfirm === post.id;

  const executeDelete = async (removeFromLocalCache: boolean) => {
    if (!approved || !confirmValid) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await socialStudioApi.deleteInstagramMedia(post.id, {
        approved_by_human: true,
        confirm_text: trimmedConfirm,
        reason: reason.trim() || undefined,
        remove_from_local_cache: removeFromLocalCache,
      });

      if (res.deleted_remote || res.removed_local_cache) {
        onCompleted({
          mediaId: post.id,
          deletedRemote: res.deleted_remote,
          removedLocalCache: res.removed_local_cache,
        });
        onClose();
        return;
      }

      if (res.limitation_code === "META_DELETE_UNSUPPORTED") {
        setUnsupportedResult(res);
        return;
      }

      setErrorMsg(res.message || "Não foi possível excluir esta mídia.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao excluir publicação.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Excluir publicação do Instagram"
      className="fixed inset-0 z-50 flex items-center justify-center bg-studio-overlay p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg space-y-4 rounded-2xl border border-studio-strong bg-studio-native-canvas p-5 text-studio-primary shadow-studio-dialog">
        <header className="flex items-start justify-between gap-3 border-b border-studio pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-studio-danger/15 text-studio-danger">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-studio-primary">Exclusão Controlada Meta</h2>
              <p className="font-mono text-[11px] text-studio-muted">media_id: {post.id}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar modal de exclusão"
            onClick={onClose}
            className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-surface hover:text-studio-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="rounded-xl border border-studio bg-studio-canvas p-3 space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-studio-muted">
            Formato: {post.formato_normalizado}
          </p>
          <p className="line-clamp-3 text-xs leading-relaxed text-studio-secondary">
            {post.caption_resumo || "Publicação sem legenda resumida."}
          </p>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-studio-danger/30 bg-studio-danger/10 p-3 text-xs text-studio-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-studio-danger" />
          <p>
            Quando suportada pela Meta Graph API v27.0, a remoção na conta Instagram é{" "}
            <strong>irreversível</strong> e também limpa o espelho local e comentários pendentes na fila.
          </p>
        </div>

        <div className="space-y-3">
          <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-studio bg-studio-frame p-3 text-xs text-studio-secondary">
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-studio-strong bg-studio-native-canvas accent-[var(--studio-danger)]"
            />
            <span>
              Aprovo explicitamente a exclusão desta mídia e confirmo ciência de que a ação pode ser irreversível.
            </span>
          </label>

          <div>
            <label className="mb-1 block text-xs font-medium text-studio-secondary">
              Digite <code className="rounded bg-studio-surface px-1.5 py-0.5 text-studio-danger">EXCLUIR</code> ou o{" "}
              <code className="rounded bg-studio-surface px-1.5 py-0.5 text-studio-secondary">{post.id}</code>
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="EXCLUIR"
              className="w-full rounded-xl border border-studio-strong bg-studio-frame px-3 py-2 text-xs text-studio-primary placeholder:text-studio-dim focus:border-studio-danger focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-studio-secondary">
              Motivo da auditoria (opcional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: Conteúdo duplicado ou campanha encerrada"
              className="w-full rounded-xl border border-studio-strong bg-studio-frame px-3 py-2 text-xs text-studio-primary placeholder:text-studio-dim focus:border-studio-info focus:outline-none"
            />
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-studio-danger/35 bg-studio-danger/10 px-3 py-2 text-xs text-studio-danger">
            {errorMsg}
          </div>
        )}

        {unsupportedResult && (
          <div className="space-y-2.5 rounded-xl border border-studio-warning/40 bg-studio-warning/10 p-3 text-xs text-studio-warning">
            <p className="font-medium">{unsupportedResult.message}</p>
            <div className="flex flex-wrap items-center gap-2">
              {post.permalink && (
                <a
                  href={post.permalink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-native-canvas px-3 py-1.5 text-xs font-medium text-studio-primary hover:bg-studio-surface"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Abrir publicação no Instagram</span>
                </a>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void executeDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-studio-warning px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0D0D] hover:opacity-90 disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Remover apenas do cache local após excluir no app</span>
              </button>
            </div>
          </div>
        )}

        <footer className="flex justify-end gap-2 border-t border-studio pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-studio-strong bg-studio-surface px-4 py-2 text-xs font-medium text-studio-secondary hover:bg-studio-control-active"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!approved || !confirmValid || submitting}
            onClick={() => void executeDelete(false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-studio-danger px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            <span>Excluir publicação</span>
          </button>
        </footer>
      </div>
    </div>
  );
};
