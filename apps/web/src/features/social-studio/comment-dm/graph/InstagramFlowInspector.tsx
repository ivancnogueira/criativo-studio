import React from "react";
import type {
  AgenteRegistro,
  CommentDmButton,
  CommentDmFlowNode,
  MetaMediaCatalogItem,
  PublicDeliverableRecord,
  WorkflowVisual,
} from "@criativo/contracts";
import { AlertTriangle, Copy, Trash2, X } from "lucide-react";
import { isSafeHttpsUrl, type GuidedFlowDraftState } from "../builder/guided-flow-serializer";
import { GuidedTriggerSettingsSection } from "../builder/GuidedTriggerSettingsSection";
import { CommentDmSelect } from "../CommentDmSelect";
import { GRAPH_OPENING_NODE_ID, GRAPH_TRIGGER_NODE_ID } from "./flow-graph-compiler";
import { InstagramFlowInspectorButtons } from "./InstagramFlowInspectorButtons";

export interface InstagramFlowInspectorProps {
  selectedNodeId: string | null;
  draft: GuidedFlowDraftState;
  mediaItems: MetaMediaCatalogItem[];
  loadingMedia: boolean;
  mediaError?: string | null;
  nodes: CommentDmFlowNode[];
  openingText: string;
  openingButtonLabel: string;
  openingNextNodeId: string | null;
  deliverables: PublicDeliverableRecord[];
  agentes: AgenteRegistro[];
  workflows: WorkflowVisual[];
  onClose: () => void;
  onPatchDraft: (patch: Partial<GuidedFlowDraftState>) => void;
  onRefreshMedia: () => Promise<void>;
  onOpenInstagramConfig?: () => void;
  onUpdateOpening: (patch: { text?: string; button_label?: string; next_node_id?: string | null }) => void;
  onUpdateNode: (nodeId: string, updater: (prev: CommentDmFlowNode) => CommentDmFlowNode) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

export const InstagramFlowInspector: React.FC<InstagramFlowInspectorProps> = ({
  selectedNodeId,
  draft,
  mediaItems,
  loadingMedia,
  mediaError,
  nodes,
  openingText,
  openingButtonLabel,
  openingNextNodeId,
  deliverables,
  agentes,
  workflows,
  onClose,
  onPatchDraft,
  onRefreshMedia,
  onOpenInstagramConfig,
  onUpdateOpening,
  onUpdateNode,
  onDuplicateNode,
  onDeleteNode,
}) => {
  if (!selectedNodeId) return null;

  const targetOptions = [
    { value: "", label: "(Fim do fluxo)" },
    ...nodes
      .filter((n) => n.node_id !== selectedNodeId)
      .map((n) => ({ value: n.node_id, label: n.label || `${n.type} (${n.node_id.slice(0, 6)})` })),
  ];

  // Edição completa do Gatilho direto no Fluxo Visual (mesma experiência do Modo Guiado)
  if (selectedNodeId === GRAPH_TRIGGER_NODE_ID) {
    return (
      <aside className="flex w-full lg:w-[390px] shrink-0 flex-col border-l border-studio bg-studio-native-canvas text-xs">
        <div className="flex items-center justify-between border-b border-studio px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-studio-primary">Configurar Gatilho</h3>
            <p className="text-[10px] text-studio-muted">Publicação alvo, palavras-chave e comentários</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-studio-muted hover:bg-studio-control-hover"
            aria-label="Fechar inspetor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 pb-10">
          <GuidedTriggerSettingsSection
            draft={draft}
            mediaItems={mediaItems}
            loadingMedia={loadingMedia}
            mediaError={mediaError}
            onChange={onPatchDraft}
            onRefreshMedia={onRefreshMedia}
            onOpenInstagramConfig={onOpenInstagramConfig}
          />
        </div>
      </aside>
    );
  }

  if (selectedNodeId === GRAPH_OPENING_NODE_ID) {
    const openBtnTooLong = openingButtonLabel.trim().length > 20;
    const openBtnAtLimit = openingButtonLabel.length === 20 && !openBtnTooLong;
    const openTextTooLong = openingText.length > 1000;
    return (
      <aside className="w-full lg:w-[350px] shrink-0 overflow-y-auto border-l border-studio bg-studio-native-canvas p-4 space-y-4 text-xs">
        <div className="flex items-center justify-between border-b border-studio pb-2.5">
          <h3 className="text-sm font-semibold text-studio-primary">Abertura DM (Private Reply 7d)</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-studio-muted hover:bg-studio-control-hover" aria-label="Fechar inspetor">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <label className="font-semibold text-studio-primary">Mensagem inicial</label>
            <span className={`font-mono text-[10px] ${openTextTooLong ? "text-studio-danger font-bold" : "text-studio-muted"}`}>
              {openingText.length}/1000
            </span>
          </div>
          <textarea
            rows={4}
            value={openingText}
            onChange={(e) => onUpdateOpening({ text: e.target.value })}
            className={`w-full rounded-xl border bg-studio-inset p-2.5 text-xs text-studio-primary ${
              openTextTooLong ? "border-studio-danger" : "border-studio-strong"
            }`}
          />
          {openTextTooLong && (
            <p className="flex items-center gap-1 text-[10px] font-medium text-studio-danger">
              <AlertTriangle className="h-3 w-3 shrink-0" /> Limite oficial Meta: máximo 1000 caracteres.
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <label className="font-semibold text-studio-primary">Botão CTA</label>
            <span
              className={`font-mono text-[10px] ${
                openBtnTooLong ? "text-studio-danger font-bold" : openBtnAtLimit ? "text-studio-warning font-semibold" : "text-studio-muted"
              }`}
            >
              {openingButtonLabel.length}/20
            </span>
          </div>
          <input
            value={openingButtonLabel}
            maxLength={32}
            onChange={(e) => onUpdateOpening({ button_label: e.target.value })}
            className={`w-full rounded-xl border bg-studio-inset px-3 py-2 text-xs text-studio-primary ${
              openBtnTooLong ? "border-studio-danger" : openBtnAtLimit ? "border-studio-warning/70" : "border-studio-strong"
            }`}
          />
          {openBtnTooLong && (
            <p className="flex items-center gap-1 text-[10px] font-medium text-studio-danger">
              <AlertTriangle className="h-3 w-3 shrink-0" /> A Meta aceita no máximo 20 caracteres no botão.
            </p>
          )}
          {openBtnAtLimit && (
            <p className="text-[10px] font-medium text-studio-warning">Limite oficial da Meta atingido (20/20).</p>
          )}
        </div>
        <div className="space-y-1.5">
          <label className="font-semibold text-studio-primary">Próximo bloco após clique</label>
          <CommentDmSelect value={openingNextNodeId ?? ""} onChange={(v) => onUpdateOpening({ next_node_id: v || null })} options={targetOptions} />
        </div>
      </aside>
    );
  }

  const node = nodes.find((n) => n.node_id === selectedNodeId);
  if (!node) return null;

  const patchNode = (patch: Partial<CommentDmFlowNode>) =>
    onUpdateNode(node.node_id, (prev) => ({ ...prev, ...patch }));

  const buttonsList = node.type === "delay_followup" ? (node.followup_buttons ?? []) : (node.buttons ?? []);
  const setButtonsList = (nextButtons: CommentDmButton[]) => {
    if (node.type === "delay_followup") {
      patchNode({ followup_buttons: nextButtons });
    } else {
      patchNode({ buttons: nextButtons });
    }
  };

  const renderButtonsEditor = (allowTargetSelect: boolean) => (
    <InstagramFlowInspectorButtons
      buttons={buttonsList}
      defaultIsBranch={node.type === "branch_buttons"}
      allowTargetSelect={allowTargetSelect}
      targetOptions={targetOptions}
      deliverables={deliverables}
      onChange={setButtonsList}
    />
  );

  const followBtnLen = (node.follow_button_label ?? "").length;
  const delivUrlTrim = (node.deliverable_url ?? "").trim();
  const delivUrlInvalid = Boolean(delivUrlTrim) && !isSafeHttpsUrl(delivUrlTrim);

  return (
    <aside className="flex w-full lg:w-[350px] shrink-0 flex-col border-l border-studio bg-studio-native-canvas text-xs">
      <div className="flex items-center justify-between border-b border-studio px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-studio-primary">Editar Bloco</h3>
          <p className="font-mono text-[10px] text-studio-muted">{node.type}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-studio-muted hover:bg-studio-control-hover" aria-label="Fechar inspetor">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="space-y-1">
          <label className="font-semibold text-studio-primary">Nome do bloco</label>
          <input
            value={node.label ?? ""}
            onChange={(e) => patchNode({ label: e.target.value })}
            placeholder="Nome descritivo do bloco"
            className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
          />
        </div>

        {node.type === "send_message" && (
          <>
            <div className="space-y-1">
              <div className="flex justify-between">
                <label className="font-semibold text-studio-primary">Texto da DM</label>
                <span className={`font-mono text-[10px] ${(node.messages?.[0]?.length ?? 0) > 1000 ? "text-studio-danger font-bold" : "text-studio-muted"}`}>
                  {(node.messages?.[0] ?? "").length}/1000
                </span>
              </div>
              <textarea
                rows={4}
                value={node.messages?.[0] ?? ""}
                onChange={(e) =>
                  patchNode({ messages: [e.target.value, ...(node.messages?.slice(1) ?? [])] })
                }
                className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary"
              />
            </div>
            {renderButtonsEditor(true)}
          </>
        )}

        {node.type === "branch_buttons" && (
          <>
            <div className="space-y-1">
              <div className="flex justify-between">
                <label className="font-semibold text-studio-primary">Pergunta de ramificação</label>
                <span className="font-mono text-[10px] text-studio-muted">{(node.branch_prompt ?? "").length}/1000</span>
              </div>
              <textarea
                rows={3}
                value={node.branch_prompt ?? ""}
                onChange={(e) => patchNode({ branch_prompt: e.target.value })}
                placeholder="Escolha uma opção abaixo:"
                className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary"
              />
            </div>
            {renderButtonsEditor(true)}
          </>
        )}

        {node.type === "follow_gate" && (
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="font-semibold text-studio-primary">Pedido para seguir</label>
              <textarea rows={3} value={node.follow_prompt_text ?? ""} onChange={(e) => patchNode({ follow_prompt_text: e.target.value })} className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary" />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between">
                <label className="font-semibold text-studio-primary">Texto do botão</label>
                <span className={`font-mono text-[10px] ${followBtnLen > 20 ? "text-studio-danger font-bold" : "text-studio-muted"}`}>{followBtnLen}/20</span>
              </div>
              <input value={node.follow_button_label ?? ""} maxLength={32} onChange={(e) => patchNode({ follow_button_label: e.target.value })} className={`w-full rounded-xl border bg-studio-inset px-3 py-2 text-xs text-studio-primary ${followBtnLen > 20 ? "border-studio-danger" : "border-studio-strong"}`} />
              {followBtnLen > 20 && <p className="text-[10px] text-studio-danger">A Meta aceita no máximo 20 caracteres no botão.</p>}
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-studio-primary">Se ainda não seguir</label>
              <textarea rows={2} value={node.follow_not_following_text ?? ""} onChange={(e) => patchNode({ follow_not_following_text: e.target.value })} className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary" />
            </div>
            <CommentDmSelect
              value={node.follow_check_mode ?? "api_with_fallback"}
              onChange={(v) => patchNode({ follow_check_mode: v === "button_confirm" ? "button_confirm" : "api_with_fallback" })}
              options={[
                { value: "api_with_fallback", label: "Checar via Meta API + fallback seguro" },
                { value: "button_confirm", label: "Confirmação direta pelo botão" },
              ]}
            />
          </div>
        )}

        {node.type === "collect_input" && (
          <div className="space-y-3">
            <CommentDmSelect
              value={node.input_kind ?? "email"}
              onChange={(v) => patchNode({ input_kind: v as CommentDmFlowNode["input_kind"] })}
              options={[
                { value: "email", label: "Capturar E-mail" },
                { value: "phone_whatsapp", label: "Capturar WhatsApp" },
                { value: "text", label: "Texto livre" },
              ]}
            />
            <textarea rows={3} value={node.prompt_text ?? ""} onChange={(e) => patchNode({ prompt_text: e.target.value })} placeholder="Pergunta enviada ao seguidor" className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary" />
            <input value={node.invalid_retry_text ?? ""} onChange={(e) => patchNode({ invalid_retry_text: e.target.value })} placeholder="Mensagem quando formato for inválido" className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary" />
            <input value={(node.crm_tags ?? []).join(", ")} onChange={(e) => patchNode({ crm_tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} placeholder="Tags CRM (separadas por vírgula)" className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary" />
          </div>
        )}

        {node.type === "delay" && (
          <div className="space-y-1">
            <label className="font-semibold text-studio-primary">Aguardar (segundos)</label>
            <input type="number" min={1} max={3600} value={node.delay_seconds ?? 10} onChange={(e) => patchNode({ delay_seconds: Math.max(1, Number(e.target.value) || 5) })} className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary" />
          </div>
        )}

        {node.type === "delay_followup" && (
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="font-semibold text-studio-primary">Esperar (minutos · máx 1380)</label>
              <input type="number" min={5} max={1380} value={node.followup_delay_minutes ?? 60} onChange={(e) => patchNode({ followup_delay_minutes: Math.max(5, Number(e.target.value) || 60) })} className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary" />
            </div>
            <textarea rows={3} value={node.followup_text ?? ""} onChange={(e) => patchNode({ followup_text: e.target.value })} placeholder="Mensagem de lembrete..." className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary" />
            <label className="flex items-center gap-2 text-studio-secondary">
              <input type="checkbox" checked={node.cancel_if_clicked !== false} onChange={(e) => patchNode({ cancel_if_clicked: e.target.checked })} />
              <span>Cancelar se já clicou no link</span>
            </label>
            <label className="flex items-center gap-2 text-studio-secondary">
              <input type="checkbox" checked={node.cancel_if_replied !== false} onChange={(e) => patchNode({ cancel_if_replied: e.target.checked })} />
              <span>Cancelar se o lead respondeu</span>
            </label>
            {renderButtonsEditor(false)}
          </div>
        )}

        {node.type === "send_deliverable_card" && (
          <div className="space-y-2.5">
            <CommentDmSelect
              value={node.deliverable_id ?? ""}
              onChange={(v) => {
                const d = deliverables.find((x) => x.deliverable_id === v);
                patchNode({ deliverable_id: v || null, deliverable_url: d?.public_https_url ?? node.deliverable_url, card_title: d?.titulo ?? node.card_title });
              }}
              placeholder="Escolher entregável publicado..."
              options={deliverables.map((d) => ({ value: d.deliverable_id, label: d.titulo }))}
            />
            <div className="space-y-1">
              <input value={node.deliverable_url ?? ""} onChange={(e) => patchNode({ deliverable_url: e.target.value })} placeholder="URL HTTPS pública" className={`w-full rounded-xl border bg-studio-inset px-3 py-2 text-xs text-studio-primary ${delivUrlInvalid ? "border-studio-danger" : "border-studio-strong"}`} />
              {delivUrlInvalid && (
                <p className="text-[10px] font-medium text-studio-danger">Use uma URL pública HTTPS válida (links http:// ou IP são bloqueados pela Meta).</p>
              )}
            </div>
            <input value={node.button_text ?? "Acessar Material"} maxLength={20} onChange={(e) => patchNode({ button_text: e.target.value })} placeholder="Texto do botão" className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary" />
          </div>
        )}

        {node.type === "trigger_workflow" && (
          <CommentDmSelect value={node.workflow_id ?? ""} onChange={(v) => patchNode({ workflow_id: v || null })} placeholder="Selecionar Fluxo Criativo..." options={workflows.map((w) => ({ value: w.workflow_id, label: w.nome }))} />
        )}

        {node.type === "handoff_agent" && (
          <div className="space-y-2.5">
            <CommentDmSelect value={node.handoff_agent_id ?? ""} onChange={(v) => patchNode({ handoff_agent_id: v || null })} placeholder="Selecionar Criativo Especialista..." options={agentes.map((a) => ({ value: a.agente_id, label: a.nome }))} />
            <textarea rows={2} value={node.handoff_greeting ?? ""} onChange={(e) => patchNode({ handoff_greeting: e.target.value })} placeholder="Saudação de transferência (opcional)" className="w-full rounded-xl border border-studio-strong bg-studio-inset p-2.5 text-xs text-studio-primary" />
          </div>
        )}

        {node.type !== "branch_buttons" && node.type !== "handoff_agent" && (
          <div className="space-y-1">
            <label className="font-semibold text-studio-primary">Próximo bloco</label>
            <CommentDmSelect value={node.next_node_id ?? ""} onChange={(v) => patchNode({ next_node_id: v || null })} options={targetOptions} />
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-studio bg-studio-frame px-4 py-3">
        <button type="button" onClick={() => onDuplicateNode(node.node_id)} className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover">
          <Copy className="h-3.5 w-3.5" /> Duplicar
        </button>
        <button type="button" onClick={() => onDeleteNode(node.node_id)} className="inline-flex items-center gap-1.5 rounded-xl border border-studio-danger/40 bg-studio-danger/10 px-3 py-1.5 text-xs font-semibold text-studio-danger hover:opacity-90">
          <Trash2 className="h-3.5 w-3.5" /> Remover Bloco
        </button>
      </div>
    </aside>
  );
};
