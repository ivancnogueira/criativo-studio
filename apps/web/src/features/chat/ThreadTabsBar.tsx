import React from "react";
import type { AgenteThreadRegistro } from "@criativo/contracts";
import { Loader2, Plus, X } from "lucide-react";

export interface ThreadTabsBarProps {
  threads: AgenteThreadRegistro[];
  activeThreadId: string | null;
  onSelectThread: (threadId: string | null) => void;
  onStartNewTaskTab: () => void;
  onDismissThreadTab?: (threadId: string) => void;
}

/**
 * Faixa horizontal de abas abaixo da barra principal permitindo navegar entre
 * a Conversa principal e as sub-threads paralelas abertas do agente.
 */
export const ThreadTabsBar: React.FC<ThreadTabsBarProps> = ({
  threads,
  activeThreadId,
  onSelectThread,
  onStartNewTaskTab,
  onDismissThreadTab,
}) => {
  const openThreads = threads.filter((t) => !t.arquivada_em);

  return (
    <nav
      aria-label="Subconversas do Criativo"
      className="flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-studio bg-studio-frame px-4"
    >
      <button
        type="button"
        onClick={() => onSelectThread(null)}
        className={`shrink-0 rounded-lg border px-4 py-1 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info ${
          activeThreadId === null
            ? "border-studio-info bg-studio-canvas text-studio-primary"
            : "border-studio bg-studio-surface text-studio-secondary hover:bg-studio-control"
        }`}
      >
        Conversa principal
      </button>

      {openThreads.map((th) => {
        const isActive = activeThreadId === th.thread_id;
        const isRunning = th.estado === "executando" || th.turno_ativo_id !== null;
        const isUnread = th.desfecho !== null && !th.ultima_mensagem_lida_id;

        return (
          <div
            key={th.thread_id}
            className={`group flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 transition ${
              isActive
                ? "border-studio-info bg-studio-canvas text-studio-primary"
                : "border-studio bg-studio-surface text-studio-secondary hover:bg-studio-control"
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectThread(th.thread_id)}
              className="flex max-w-[180px] items-center gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
            >
              {isRunning ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-studio-info" />
              ) : (
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    isUnread
                      ? "bg-studio-info"
                      : th.desfecho === "falha"
                        ? "bg-studio-danger"
                        : th.desfecho === "concluida"
                          ? "bg-studio-success"
                          : "bg-studio-muted"
                  }`}
                />
              )}
              <span className="truncate text-[12px] font-semibold">{th.titulo}</span>
            </button>

            {onDismissThreadTab && (
              <button
                type="button"
                aria-label={`Recolher aba ${th.titulo}`}
                onClick={() => onDismissThreadTab(th.thread_id)}
                className="rounded p-1 text-studio-muted opacity-80 hover:bg-studio-control-active hover:text-studio-primary group-hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={onStartNewTaskTab}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dashed border-studio bg-transparent px-2 py-1 text-[12px] font-semibold text-studio-secondary transition hover:bg-studio-surface hover:text-studio-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
      >
        <Plus className="h-3 w-3" />
        <span>Nova Subconversa</span>
      </button>
    </nav>
  );
};
