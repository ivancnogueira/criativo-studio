import React, { useEffect, useState } from "react";
import type { CommentDmButton, PublicDeliverableRecord } from "@criativo/contracts";
import { AlertCircle, Link2, Package, X } from "lucide-react";
import { CommentDmSelect } from "../CommentDmSelect";
import { isSafeHttpsUrl } from "./guided-flow-serializer";

export interface AddDmLinkModalProps {
  open: boolean;
  initialButton?: CommentDmButton | null;
  deliverables: PublicDeliverableRecord[];
  onClose: () => void;
  onSave: (button: CommentDmButton) => void;
}

export const AddDmLinkModal: React.FC<AddDmLinkModalProps> = ({
  open,
  initialButton,
  deliverables,
  onClose,
  onSave,
}) => {
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [selectedDeliverableId, setSelectedDeliverableId] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLabel(initialButton?.label ?? "");
    setUrl(initialButton?.url ?? "");
    setSelectedDeliverableId("");
    setError(null);
  }, [open, initialButton]);

  if (!open) return null;

  const publishedDeliverables = deliverables.filter((d) => d.ativo && isSafeHttpsUrl(d.public_https_url));

  const handleChooseDeliverable = (deliverableId: string) => {
    setSelectedDeliverableId(deliverableId);
    const found = publishedDeliverables.find((d) => d.deliverable_id === deliverableId);
    if (!found) return;
    setUrl(found.public_https_url);
    if (!label.trim()) {
      setLabel(found.titulo.slice(0, 20));
    }
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    const cleanUrl = url.trim();
    if (!cleanLabel) {
      setError("Informe o texto exibido no botão.");
      return;
    }
    if (cleanLabel.length > 20) {
      setError("A Meta limita o texto do botão a no máximo 20 caracteres.");
      return;
    }
    if (!isSafeHttpsUrl(cleanUrl)) {
      setError("Informe uma URL pública HTTPS válida (endereços IP locais ou HTTP são bloqueados).");
      return;
    }
    onSave({
      id: initialButton?.id ?? `btn_${Date.now().toString(36)}`,
      label: cleanLabel,
      kind: "web_url",
      url: cleanUrl,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Adicionar um link"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-studio-strong bg-studio-frame shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-studio px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-studio-info" />
            <h3 className="text-sm font-semibold text-studio-primary">
              {initialButton ? "Editar link" : "Adicionar um link"}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
            aria-label="Fechar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="font-semibold text-studio-primary">Texto do botão</label>
              <span
                className={`text-[10px] font-mono ${
                  label.length > 20 ? "text-studio-danger font-bold" : "text-studio-muted"
                }`}
              >
                {label.length}/20
              </span>
            </div>
            <input
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                setError(null);
              }}
              maxLength={24}
              placeholder="Ex.: ACESSAR MATERIAL"
              className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-studio-primary">Link</label>
            <input
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setError(null);
              }}
              placeholder="https://seusite.com/oferta"
              className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
            />
          </div>

          {publishedDeliverables.length > 0 && (
            <div className="rounded-xl border border-studio bg-studio-native-canvas p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-studio-secondary">
                <Package className="h-3.5 w-3.5 text-studio-info" />
                Ou usar um Entregável Público já publicado
              </div>
              <CommentDmSelect
                value={selectedDeliverableId}
                onChange={handleChooseDeliverable}
                placeholder="Selecionar entregável HTTPS..."
                options={publishedDeliverables.map((d) => ({
                  value: d.deliverable_id,
                  label: d.titulo,
                }))}
              />
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-studio-danger/40 bg-studio-danger/10 p-2.5 text-[11px] text-studio-danger">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-studio bg-studio-native-canvas px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-studio-strong bg-studio-surface px-4 py-2 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            Salvar
          </button>
        </div>
      </form>
    </div>
  );
};
