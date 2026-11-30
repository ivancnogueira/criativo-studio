import React from "react";
import type { CommentDmFlowNode, DmFlowNodeType } from "@criativo/contracts";
import {
  BellRing,
  Bot,
  Clock,
  Copy,
  ExternalLink,
  GitFork,
  Instagram,
  Mail,
  MessageSquareText,
  Package,
  Sparkles,
  Trash2,
  UserPlus,
  Workflow,
} from "lucide-react";
import type { CompiledNodeOutput } from "./flow-graph-compiler";

export interface VisualGraphNodeDescriptor {
  id: string;
  kind: "trigger" | "opening" | DmFlowNodeType;
  title: string;
  subtitle: string;
  previewText: string;
  buttons?: Array<{ id: string; label: string; kind: "postback" | "web_url" }>;
  outputs: CompiledNodeOutput[];
  allowInput: boolean;
  rawNode?: CommentDmFlowNode;
}

export interface InstagramFlowNodeCardProps {
  descriptor: VisualGraphNodeDescriptor;
  x: number;
  y: number;
  selected: boolean;
  hasError: boolean;
  isDropTargetActive: boolean;
  isDropHovered: boolean;
  connectingFromHandle: { nodeId: string; handleId: string } | null;
  connectedHandles?: Set<string>;
  onMouseDownCard: (e: React.MouseEvent, nodeId: string) => void;
  onSelect: (nodeId: string) => void;
  onStartDragConnect: (
    e: React.MouseEvent<HTMLButtonElement>,
    nodeId: string,
    handleId: string,
    handleIdx: number,
  ) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

function getCategoryStyle(kind: VisualGraphNodeDescriptor["kind"]): {
  badgeClass: string;
  accentBar: string;
  Icon: React.FC<{ className?: string }>;
} {
  switch (kind) {
    case "trigger":
      return { badgeClass: "bg-studio-danger/15 text-studio-danger", accentBar: "bg-studio-danger", Icon: Instagram };
    case "opening":
      return { badgeClass: "bg-studio-info/15 text-studio-info", accentBar: "bg-studio-info", Icon: Sparkles };
    case "branch_buttons":
      return { badgeClass: "bg-studio-warning/15 text-studio-warning", accentBar: "bg-studio-warning", Icon: GitFork };
    case "follow_gate":
      return { badgeClass: "bg-studio-info/15 text-studio-info", accentBar: "bg-studio-info", Icon: UserPlus };
    case "collect_input":
      return { badgeClass: "bg-studio-success/15 text-studio-success", accentBar: "bg-studio-success", Icon: Mail };
    case "delay":
      return { badgeClass: "bg-studio-control text-studio-secondary", accentBar: "bg-studio-muted", Icon: Clock };
    case "delay_followup":
      return { badgeClass: "bg-studio-warning/15 text-studio-warning", accentBar: "bg-studio-warning", Icon: BellRing };
    case "send_deliverable_card":
      return { badgeClass: "bg-studio-success/15 text-studio-success", accentBar: "bg-studio-success", Icon: Package };
    case "trigger_workflow":
      return { badgeClass: "bg-studio-info/15 text-studio-info", accentBar: "bg-studio-info", Icon: Workflow };
    case "handoff_agent":
      return { badgeClass: "bg-studio-warning/15 text-studio-warning", accentBar: "bg-studio-warning", Icon: Bot };
    default:
      return { badgeClass: "bg-studio-info/15 text-studio-info", accentBar: "bg-studio-info", Icon: MessageSquareText };
  }
}

export const InstagramFlowNodeCard: React.FC<InstagramFlowNodeCardProps> = ({
  descriptor,
  x,
  y,
  selected,
  hasError,
  isDropTargetActive,
  isDropHovered,
  connectingFromHandle,
  connectedHandles,
  onMouseDownCard,
  onSelect,
  onStartDragConnect,
  onDuplicateNode,
  onDeleteNode,
}) => {
  const { badgeClass, accentBar, Icon } = getCategoryStyle(descriptor.kind);
  const canMutate = descriptor.kind !== "trigger" && descriptor.kind !== "opening";
  const buttonOutputs = descriptor.outputs.filter((o) => o.style === "button" || o.style === "url_button");
  const nextOutputs = descriptor.outputs.filter((o) => o.style !== "button" && o.style !== "url_button");

  return (
    <div
      data-flow-node-id={descriptor.id}
      data-flow-allow-input={descriptor.allowInput ? "1" : "0"}
      style={{ transform: `translate(${x}px, ${y}px)` }}
      onMouseDown={(e) => onMouseDownCard(e, descriptor.id)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(descriptor.id);
      }}
      className={`absolute left-0 top-0 w-[264px] select-none rounded-2xl border bg-studio-native-canvas shadow-md transition-shadow cursor-grab active:cursor-grabbing ${
        isDropHovered
          ? "border-studio-success ring-2 ring-studio-success/60 shadow-xl"
          : hasError
            ? "border-studio-danger ring-2 ring-studio-danger/45"
            : selected
              ? "border-studio-info ring-2 ring-studio-info/45 shadow-lg"
              : "border-studio hover:border-studio-strong"
      }`}
    >
      {/* Barra flutuante de ações rápidas no topo do bloco selecionado (Duplicar / Excluir) */}
      {selected && canMutate && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute -top-11 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-studio-strong bg-studio-frame p-1 shadow-lg"
        >
          <button
            type="button"
            title="Duplicar bloco"
            aria-label="Duplicar bloco"
            onClick={() => onDuplicateNode(descriptor.id)}
            className="rounded-lg p-1.5 text-studio-secondary transition-colors hover:bg-studio-control-hover hover:text-studio-primary"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <span className="h-4 w-px bg-studio-strong/60" aria-hidden="true" />
          <button
            type="button"
            title="Excluir bloco"
            aria-label="Excluir bloco"
            onClick={() => onDeleteNode(descriptor.id)}
            className="rounded-lg p-1.5 text-studio-danger transition-colors hover:bg-studio-danger/15"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Ponto de entrada (esquerda) */}
      {descriptor.allowInput && (
        <span
          data-input-node-id={descriptor.id}
          aria-label={`Entrada do bloco ${descriptor.title}`}
          className={`pointer-events-none absolute -left-2.5 top-8 z-10 h-5 w-5 rounded-full border-2 transition-transform ${
            isDropHovered
              ? "scale-125 border-studio-success bg-studio-success"
              : isDropTargetActive
                ? "scale-115 border-studio-success bg-studio-success/30 animate-pulse"
                : "border-studio-strong bg-studio-frame"
          }`}
        />
      )}

      {/* Faixa superior de cor */}
      <div className={`h-1.5 w-full rounded-t-2xl ${accentBar}`} />

      <div className="p-3.5 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${badgeClass}`}>
            <Icon className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-studio-primary">{descriptor.title}</p>
            <p className="truncate text-[10px] text-studio-muted">{descriptor.subtitle}</p>
          </div>
        </div>

        {/* Caixa de mensagem + botões acoplados estilo ManyChat */}
        <div className="rounded-xl border border-studio bg-studio-frame p-2 space-y-2">
          <p className="line-clamp-3 px-1 py-0.5 text-[11px] leading-snug text-studio-secondary">
            {descriptor.previewText || "(Sem texto definido)"}
          </p>

          {buttonOutputs.length > 0 && (
            <div className="space-y-1.5">
              {buttonOutputs.map((out, outIdx) => {
                const isUrlBtn = out.style === "url_button";
                const canConnect = out.connectable !== false;
                const handleKey = `${descriptor.id}::${out.handleId}`;
                const isStarting =
                  connectingFromHandle?.nodeId === descriptor.id &&
                  connectingFromHandle?.handleId === out.handleId;
                const isConnected = connectedHandles?.has(handleKey) ?? false;

                return (
                  <div
                    key={out.handleId}
                    className={`relative flex items-center justify-center rounded-lg border px-3 py-1.5 text-[11px] font-semibold shadow-xs ${
                      isUrlBtn
                        ? "border-studio-info/35 bg-studio-surface text-studio-info"
                        : "border-studio-strong/80 bg-studio-surface text-studio-primary"
                    }`}
                  >
                    <span className="inline-flex max-w-[180px] items-center gap-1.5 truncate">
                      {isUrlBtn && <ExternalLink className="h-3 w-3 shrink-0" />}
                      <span className="truncate">{out.label}</span>
                    </span>

                    {canConnect && (
                      <button
                        type="button"
                        data-handle-key={handleKey}
                        title="Arraste para conectar a próxima etapa a partir deste botão"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          onStartDragConnect(e, descriptor.id, out.handleId, outIdx);
                        }}
                        className={`absolute -right-2 top-1/2 flex h-4 w-4 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border-2 transition-transform hover:scale-125 ${
                          isStarting || isConnected
                            ? "border-studio-info bg-studio-info"
                            : "border-studio-info bg-studio-frame"
                        }`}
                        aria-label={`Conectar ação do botão ${out.label}`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Rodapé discreto "Próximo passo ○" alinhado à direita (estilo ManyChat) */}
        {nextOutputs.length > 0 && (
          <div className="space-y-1 pt-0.5">
            {nextOutputs.map((out, idx) => {
              const handleKey = `${descriptor.id}::${out.handleId}`;
              const isStarting =
                connectingFromHandle?.nodeId === descriptor.id &&
                connectingFromHandle?.handleId === out.handleId;
              const isConnected = connectedHandles?.has(handleKey) ?? false;
              return (
                <div
                  key={out.handleId}
                  className="relative flex items-center justify-end gap-2 pr-3 text-[11px] font-medium text-studio-muted"
                >
                  <span className="truncate">{out.label}</span>
                  <button
                    type="button"
                    data-handle-key={handleKey}
                    title="Arraste para conectar ao próximo bloco ou solte no vazio para criar um novo"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      onStartDragConnect(e, descriptor.id, out.handleId, buttonOutputs.length + idx);
                    }}
                    className={`absolute -right-5.5 top-1/2 flex h-4 w-4 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border-2 transition-transform hover:scale-125 ${
                      isStarting || isConnected
                        ? "border-studio-info bg-studio-info"
                        : "border-studio-strong bg-studio-frame hover:border-studio-info"
                    }`}
                    aria-label={`Conectar saída ${out.label}`}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
