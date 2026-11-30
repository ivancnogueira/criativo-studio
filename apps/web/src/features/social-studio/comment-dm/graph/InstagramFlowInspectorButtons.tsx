import React from "react";
import type { CommentDmButton, PublicDeliverableRecord } from "@criativo/contracts";
import { AlertTriangle, Package, Plus, Trash2 } from "lucide-react";
import { isSafeHttpsUrl } from "../builder/guided-flow-serializer";
import { CommentDmSelect } from "../CommentDmSelect";

export interface InstagramFlowInspectorButtonsProps {
  buttons: CommentDmButton[];
  defaultIsBranch: boolean;
  allowTargetSelect: boolean;
  targetOptions: Array<{ value: string; label: string }>;
  deliverables?: PublicDeliverableRecord[];
  onChange: (next: CommentDmButton[]) => void;
}

export const InstagramFlowInspectorButtons: React.FC<InstagramFlowInspectorButtonsProps> = ({
  buttons,
  defaultIsBranch,
  allowTargetSelect,
  targetOptions,
  deliverables = [],
  onChange,
}) => {
  const publishedDeliverables = deliverables.filter(
    (d) => d.ativo && isSafeHttpsUrl(d.public_https_url),
  );
  const addButton = () => {
    if (buttons.length >= 3) return;
    onChange([
      ...buttons,
      {
        id: `b_${Date.now().toString(36)}`,
        label: defaultIsBranch ? `Opção ${buttons.length + 1}` : "Acessar link",
        kind: defaultIsBranch ? "postback" : "web_url",
        url: defaultIsBranch ? undefined : "https://seusite.com/material",
        target_node_id: null,
      },
    ]);
  };

  const updateButton = (idx: number, patch: Partial<CommentDmButton>) => {
    onChange(buttons.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  };

  const removeButton = (idx: number) => {
    onChange(buttons.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="font-semibold text-studio-primary">Botões (máx. 3 · limite Meta)</label>
        {buttons.length < 3 && (
          <button
            type="button"
            onClick={addButton}
            className="inline-flex items-center gap-1 rounded-lg bg-studio-info/15 px-2 py-1 text-[11px] font-semibold text-studio-info hover:opacity-90"
          >
            <Plus className="h-3 w-3" /> Botão
          </button>
        )}
      </div>

      {buttons.length === 0 ? (
        <p className="rounded-xl border border-dashed border-studio p-2.5 text-[11px] text-studio-muted">
          Nenhum botão configurado neste bloco.
        </p>
      ) : (
        buttons.map((btn, idx) => {
          const labelLen = btn.label.length;
          const labelTooLong = btn.label.trim().length > 20;
          const labelEmpty = btn.label.trim().length === 0;
          const labelAtLimit = labelLen === 20 && !labelTooLong;

          const urlTrim = (btn.url ?? "").trim();
          const urlInvalid = btn.kind === "web_url" && !isSafeHttpsUrl(urlTrim);
          const isHttpOnly = btn.kind === "web_url" && /^http:\/\//i.test(urlTrim);

          return (
            <div
              key={btn.id || idx}
              className={`space-y-2 rounded-xl border p-2.5 ${
                labelTooLong || labelEmpty || urlInvalid
                  ? "border-studio-danger/60 bg-studio-danger/5"
                  : "border-studio bg-studio-frame"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wider ${
                    labelTooLong || labelEmpty
                      ? "text-studio-danger"
                      : labelAtLimit
                        ? "text-studio-warning"
                        : "text-studio-muted"
                  }`}
                >
                  Botão #{idx + 1} ({labelLen}/20)
                </span>
                <button
                  type="button"
                  onClick={() => removeButton(idx)}
                  className="rounded p-1 text-studio-muted hover:text-studio-danger"
                  aria-label="Remover botão"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="space-y-1">
                <input
                  value={btn.label}
                  maxLength={32}
                  onChange={(e) => updateButton(idx, { label: e.target.value })}
                  placeholder="Texto do botão (até 20 caracteres)"
                  className={`w-full rounded-lg border bg-studio-inset px-2.5 py-1.5 text-xs text-studio-primary focus:outline-none ${
                    labelTooLong || labelEmpty
                      ? "border-studio-danger focus:border-studio-danger"
                      : labelAtLimit
                        ? "border-studio-warning/70 focus:border-studio-warning"
                        : "border-studio-strong focus:border-studio-info"
                  }`}
                />
                {labelEmpty && (
                  <p className="flex items-center gap-1 text-[10px] font-medium text-studio-danger">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    Informe o texto do botão.
                  </p>
                )}
                {labelTooLong && (
                  <p className="flex items-center gap-1 text-[10px] font-medium text-studio-danger">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    A Meta aceita no máximo 20 caracteres no botão ({btn.label.trim().length}/20).
                  </p>
                )}
                {labelAtLimit && (
                  <p className="text-[10px] font-medium text-studio-warning">
                    Limite oficial da Meta atingido (20/20 caracteres).
                  </p>
                )}
              </div>

              <CommentDmSelect
                value={btn.kind}
                onChange={(v) =>
                  updateButton(idx, {
                    kind: v === "web_url" ? "web_url" : "postback",
                    url: v === "web_url" ? btn.url || "https://seusite.com/link" : undefined,
                  })
                }
                options={[
                  { value: "postback", label: "Ação interna (ir para outro bloco)" },
                  { value: "web_url", label: "Link externo HTTPS (web_url)" },
                ]}
              />

              {btn.kind === "web_url" ? (
                <div className="space-y-1.5">
                  <input
                    value={btn.url ?? ""}
                    onChange={(e) => updateButton(idx, { url: e.target.value })}
                    placeholder="https://seusite.com/oferta"
                    className={`w-full rounded-lg border bg-studio-inset px-2.5 py-1.5 text-xs text-studio-primary focus:outline-none ${
                      urlInvalid
                        ? "border-studio-danger focus:border-studio-danger"
                        : "border-studio-strong focus:border-studio-info"
                    }`}
                  />
                  {publishedDeliverables.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-studio bg-studio-native-canvas p-2">
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-studio-secondary">
                        <Package className="h-3 w-3 text-studio-info" />
                        Ou escolher do Catálogo de Entregáveis
                      </span>
                      <CommentDmSelect
                        value={
                          publishedDeliverables.find((d) => d.public_https_url === urlTrim)?.deliverable_id ?? ""
                        }
                        onChange={(delivId) => {
                          const found = publishedDeliverables.find((d) => d.deliverable_id === delivId);
                          if (!found) return;
                          const isDefaultLabel =
                            !btn.label.trim() || btn.label.trim().toLowerCase() === "acessar link";
                          updateButton(idx, {
                            url: found.public_https_url,
                            ...(isDefaultLabel ? { label: found.titulo.slice(0, 20) } : {}),
                          });
                        }}
                        placeholder="Selecionar entregável HTTPS..."
                        options={publishedDeliverables.map((d) => ({
                          value: d.deliverable_id,
                          label: d.titulo,
                        }))}
                      />
                    </div>
                  )}
                  {urlInvalid && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-medium text-studio-danger">
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {isHttpOnly
                          ? "A Meta bloqueia links http://. Use https://."
                          : "Use uma URL pública HTTPS válida (sem IP ou localhost)."}
                      </span>
                      {isHttpOnly && (
                        <button
                          type="button"
                          onClick={() => updateButton(idx, { url: urlTrim.replace(/^http:\/\//i, "https://") })}
                          className="rounded-md border border-studio-danger/40 bg-studio-frame px-1.5 py-0.5 text-[10px] font-semibold text-studio-info hover:underline"
                        >
                          Corrigir para https://
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                allowTargetSelect && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-studio-muted">
                      Bloco de destino ao clicar
                    </label>
                    <CommentDmSelect
                      value={btn.target_node_id ?? ""}
                      onChange={(v) => updateButton(idx, { target_node_id: v || null })}
                      options={targetOptions}
                    />
                  </div>
                )
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
