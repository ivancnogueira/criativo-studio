import React, { useState } from "react";
import type { FilaChatEntrega } from "@criativo/contracts";
import { ListOrdered, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";

export interface QueuePanelProps {
  entregas: FilaChatEntrega[];
  suportaSteerNativo: boolean;
  onBeginEdit: (entrega: FilaChatEntrega) => Promise<void>;
  onCancelOrDelete: (entregaId: string, deleteAfter?: boolean) => Promise<void>;
  onReorder: (orderedIds: string[]) => Promise<void>;
  onSteer: (entregaId: string) => Promise<void>;
  onMoveToTask: (entregaId: string) => Promise<void>;
  initialConfirmRemoveId?: string | null;
}

/**
 * Painel interativo de fila granular exibido acima do composer quando há entregas aguardando turno,
 * com suporte a drag-and-drop, reordenação por teclado (`Alt+ArrowUp`/`ArrowDown`), `steer`, edição e mover para tarefa.
 */
export const QueuePanel: React.FC<QueuePanelProps> = ({
  entregas,
  suportaSteerNativo,
  onBeginEdit,
  onCancelOrDelete,
  onReorder,
  onSteer,
  onMoveToTask,
  initialConfirmRemoveId = null,
}) => {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(initialConfirmRemoveId);
  const [announcement, setAnnouncement] = useState("");

  const activeItems = entregas.filter(
    (e) => e.status === "enfileirada" || e.status === "iniciando"
  );

  if (activeItems.length === 0) {
    return null;
  }

  const moveIndex = async (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= activeItems.length) return;
    const nextOrder = activeItems.map((item) => item.entrega_id);
    const [moved] = nextOrder.splice(index, 1);
    if (!moved) return;
    nextOrder.splice(nextIndex, 0, moved);
    setAnnouncement(
      `Mensagem movida para a posição ${nextIndex + 1} de ${activeItems.length}`
    );
    await onReorder(nextOrder);
  };

  return (
    <div className="mb-2 space-y-1 rounded-xl border border-studio bg-studio-surface p-2">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      {activeItems.map((item, idx) => (
        <div
          key={item.entrega_id}
          draggable={item.status === "enfileirada"}
          tabIndex={0}
          onDragStart={() => setDraggedId(item.entrega_id)}
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDrop={async (e) => {
            e.preventDefault();
            if (!draggedId || draggedId === item.entrega_id) return;
            const ids = activeItems.map((it) => it.entrega_id);
            const fromIdx = ids.indexOf(draggedId);
            const toIdx = ids.indexOf(item.entrega_id);
            if (fromIdx < 0 || toIdx < 0) return;
            const [moved] = ids.splice(fromIdx, 1);
            if (moved) ids.splice(toIdx, 0, moved);
            setDraggedId(null);
            setAnnouncement(`Mensagem movida para a posição ${toIdx + 1} de ${activeItems.length}`);
            await onReorder(ids);
          }}
          onKeyDown={(e) => {
            if (e.altKey && e.key === "ArrowUp") {
              e.preventDefault();
              void moveIndex(idx, -1);
            } else if (e.altKey && e.key === "ArrowDown") {
              e.preventDefault();
              void moveIndex(idx, 1);
            }
          }}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-studio-control p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ListOrdered className="h-4 w-4 shrink-0 text-studio-muted" />
            {item.anexos.length > 0 && (
              <Paperclip className="h-3 w-3 shrink-0 text-studio-muted" />
            )}
            <span className="truncate text-[12px] font-normal text-studio-secondary">
              {item.conteudo_markdown}
            </span>
            {item.editando && (
              <span className="shrink-0 rounded bg-studio-info/20 px-2 py-1 text-[12px] font-semibold text-studio-info">
                Editando na caixa
              </span>
            )}
            {item.steer_fallback && (
              <span className="shrink-0 rounded bg-studio-warning/15 px-2 py-1 text-[12px] font-semibold text-studio-warning">
                Não direcionado
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {confirmRemoveId === item.entrega_id ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRemoveId(null);
                    void onCancelOrDelete(item.entrega_id, true);
                  }}
                  className="rounded-lg bg-studio-danger/15 px-2 py-1 text-[12px] font-semibold text-studio-danger hover:bg-studio-danger/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  Confirmar remoção
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveId(null)}
                  className="rounded-lg bg-studio-native-canvas px-2 py-1 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  Manter na fila
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void onSteer(item.entrega_id)}
                  className="rounded-lg px-2 py-1 text-[12px] font-semibold text-studio-info transition hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  {suportaSteerNativo ? "Direcionar agora" : "Enviar agora"}
                </button>

                <button
                  type="button"
                  aria-label="Mover para tarefa"
                  onClick={() => void onMoveToTask(item.entrega_id)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-studio-secondary transition hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  <Plus className="h-3 w-3" />
                  <span>Mover para tarefa</span>
                </button>

                <button
                  type="button"
                  aria-label="Editar mensagem"
                  onClick={() => void onBeginEdit(item)}
                  className="rounded-lg p-1 text-studio-secondary transition hover:bg-studio-control-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  <Pencil className="h-3 w-3" />
                  <span className="sr-only">Editar mensagem</span>
                </button>

                <button
                  type="button"
                  aria-label="Remover da fila"
                  onClick={() => {
                    if (item.editando) {
                      setConfirmRemoveId(item.entrega_id);
                    } else {
                      void onCancelOrDelete(item.entrega_id, false);
                    }
                  }}
                  className="rounded-lg p-1 text-studio-muted transition hover:bg-studio-control-active hover:text-studio-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                >
                  <Trash2 className="h-3 w-3" />
                  <span className="sr-only">Remover da fila</span>
                </button>
              </>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
