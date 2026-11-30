import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Database,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { SharedTableDetail, SharedTableSummary } from "@criativo/contracts";
import { daemonApi } from "../../services/websocket-client";

export interface SharedTablesModalProps {
  open: boolean;
  onClose: () => void;
  refreshToken?: number;
  initialTables?: SharedTableSummary[];
  initialSelectedDetail?: SharedTableDetail | null;
  initialConfirmDelete?: boolean;
  initialReadError?: boolean;
}

/**
 * Modal de inspecao, filtragem read-only, exportacao CSV/JSON e exclusao segura
 * das Tabelas SQL Compartilhadas armazenadas em dados/shared-tables.db (LRN-03).
 */
export function SharedTablesModal({
  open,
  onClose,
  refreshToken = 0,
  initialTables,
  initialSelectedDetail,
  initialConfirmDelete = false,
  initialReadError = false,
}: SharedTablesModalProps): React.ReactElement | null {
  const [tables, setTables] = useState<SharedTableSummary[]>(initialTables ?? []);
  const [selectedName, setSelectedName] = useState<string | null>(
    initialSelectedDetail?.name ?? initialTables?.[0]?.name ?? null,
  );
  const [detail, setDetail] = useState<SharedTableDetail | null>(initialSelectedDetail ?? null);
  const [searchFilter, setSearchFilter] = useState<string>("");
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [readError, setReadError] = useState<boolean>(initialReadError);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState<boolean>(initialConfirmDelete);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const loadTablesList = useCallback(async () => {
    setLoadingList(true);
    try {
      const list = await daemonApi.listSharedTables();
      setTables(list);
      setSelectedName((prev) => {
        if (prev && list.some((t) => t.name === prev)) return prev;
        return list[0]?.name ?? null;
      });
    } catch {
      setReadError(true);
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadTableDetail = useCallback(
    async (tableName: string, busca = "") => {
      setLoadingDetail(true);
      setReadError(false);
      try {
        const inspected = await daemonApi.inspectSharedTable(tableName, {
          limit: 500,
          offset: 0,
          busca: busca.trim() || undefined,
        });
        setDetail(inspected);
      } catch {
        setReadError(true);
      } finally {
        setLoadingDetail(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || initialTables !== undefined) return;
    void loadTablesList();
  }, [initialTables, loadTablesList, open, refreshToken]);

  useEffect(() => {
    if (!open || !selectedName || initialSelectedDetail !== undefined) return;
    setConfirmDeleteOpen(false);
    void loadTableDetail(selectedName, searchFilter);
  }, [initialSelectedDetail, loadTableDetail, open, refreshToken, searchFilter, selectedName]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const handleConfirmDelete = async (): Promise<void> => {
    if (!selectedName || deleting) return;
    setDeleting(true);
    try {
      await daemonApi.deleteSharedTable(selectedName);
      setFeedbackMsg("Tabela removida");
      setConfirmDeleteOpen(false);
      setDetail(null);
      await loadTablesList();
    } catch {
      setReadError(true);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tabelas SQL Compartilhadas"
      className="fixed inset-0 z-50 flex items-center justify-center bg-studio-overlay p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-[1280px] max-h-[90vh] rounded-[14px] bg-studio-surface border border-studio-strong shadow-studio-dialog flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 border-b border-studio p-4">
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-studio-info" />
            <h2 className="text-[20px] font-semibold leading-[1.4] text-studio-primary">
              Tabelas SQL Compartilhadas
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {feedbackMsg && (
              <span className="text-[12px] font-semibold text-studio-success">{feedbackMsg}</span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-2 rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[14px] font-semibold text-studio-secondary"
            >
              <X className="w-4 h-4" />
              Fechar tabelas
            </button>
          </div>
        </div>

        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Coluna esquerda: lista de tabelas */}
          <aside className="w-full md:w-72 shrink-0 bg-studio-canvas border-b md:border-b-0 md:border-r border-studio p-4 flex flex-col gap-2 overflow-y-auto">
            {loadingList && tables.length === 0 ? (
              <span className="text-[12px] font-normal text-studio-muted">
                Consultando tabelas...
              </span>
            ) : tables.length === 0 ? (
              <span className="text-[12px] font-normal text-studio-muted">
                Sem tabelas registradas.
              </span>
            ) : (
              tables.map((tb) => {
                const isActive = tb.name === selectedName;
                return (
                  <button
                    key={tb.name}
                    type="button"
                    onClick={() => {
                      setSelectedName(tb.name);
                      setConfirmDeleteOpen(false);
                      if (initialSelectedDetail !== undefined) {
                        void loadTableDetail(tb.name, searchFilter);
                      }
                    }}
                    className={`w-full text-left rounded-lg p-2 border-l-4 transition-colors flex flex-col gap-1 ${
                      isActive
                        ? "bg-studio-control-active border-l-studio-info"
                        : "bg-transparent hover:bg-studio-control border-l-transparent"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14px] font-semibold font-terminal text-studio-primary truncate">
                        {tb.name}
                      </span>
                      <span className="text-[12px] font-normal text-studio-secondary shrink-0">
                        {tb.rowCount ?? 0} linhas
                      </span>
                    </div>
                    <span className="text-[12px] font-normal text-studio-muted truncate">
                      Criador: {tb.ownerAgentId ?? "sistema"}
                    </span>
                  </button>
                );
              })
            )}
          </aside>

          {/* Area principal: dados da tabela selecionada */}
          <main className="flex-1 bg-studio-surface p-6 flex flex-col gap-4 min-w-0 overflow-hidden">
            {tables.length === 0 && !loadingList && !readError ? (
              <div className="my-8 flex flex-col items-center justify-center text-center gap-2">
                <Database className="w-8 h-8 text-studio-dim" />
                <h3 className="text-[20px] font-semibold leading-[1.4] text-studio-primary">
                  Nenhuma tabela SQL compartilhada encontrada
                </h3>
                <p className="max-w-md text-[14px] font-normal leading-[1.43] text-studio-muted">
                  Peça ao Criativo para estruturar uma tabela de dados durante a conversa. Os registros aparecerão aqui para consulta e exportação.
                </p>
              </div>
            ) : readError ? (
              <div className="rounded-lg bg-studio-surface border border-studio-danger p-4 flex items-center justify-between gap-4 flex-wrap">
                <span className="text-[14px] font-normal text-studio-secondary">
                  Não foi possível consultar esta tabela agora. Verifique se a tabela ainda existe ou feche e reabra o painel.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedName) {
                      void loadTableDetail(selectedName, searchFilter);
                    } else {
                      void loadTablesList();
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[14px] font-semibold text-studio-primary"
                >
                  <RefreshCw className="w-4 h-4" />
                  Recarregar tabela
                </button>
              </div>
            ) : selectedName ? (
              <>
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-4 h-4 text-studio-dim absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      placeholder="Filtrar registros..."
                      className="w-full rounded-lg bg-studio-inset border border-studio-strong pl-9 pr-4 py-2 text-[14px] text-studio-primary placeholder:text-studio-dim focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {detail?.truncated && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-studio-control px-2 py-1 text-[12px] font-semibold text-studio-warning">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Exibindo teto de 500 linhas ({detail.totalRows} no total)
                      </span>
                    )}

                    <a
                      href={daemonApi.getSharedTableExportUrl(selectedName, "csv")}
                      download
                      onClick={() => setFeedbackMsg("Tabela exportada em CSV")}
                      className="studio-btn-primary inline-flex items-center gap-2 rounded-lg bg-studio-light hover:bg-studio-light-hover px-4 py-2 text-[14px] font-semibold text-studio-on-light"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      Exportar CSV
                    </a>

                    <a
                      href={daemonApi.getSharedTableExportUrl(selectedName, "json")}
                      download
                      className="inline-flex items-center gap-2 rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[14px] font-semibold text-studio-secondary"
                    >
                      <Download className="w-4 h-4" />
                      Exportar JSON
                    </a>

                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="inline-flex items-center gap-2 rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-danger px-4 py-2 text-[14px] font-semibold text-studio-danger"
                    >
                      <Trash2 className="w-4 h-4" />
                      Excluir tabela
                    </button>
                  </div>
                </div>

                {confirmDeleteOpen && (
                  <div className="rounded-lg bg-studio-control border border-studio-danger p-4 flex items-center justify-between gap-4 flex-wrap">
                    <span className="text-[14px] font-normal text-studio-primary">
                      Remover esta tabela apaga todos os registros estruturados.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleConfirmDelete()}
                        className="rounded-lg bg-studio-danger px-4 py-2 text-[14px] font-semibold text-white hover:opacity-90"
                      >
                        Concluir exclusão
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteOpen(false)}
                        className="rounded-lg bg-studio-canvas px-4 py-2 text-[14px] font-semibold text-studio-secondary hover:bg-studio-control-active"
                      >
                        Manter tabela
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-studio bg-studio-inset">
                  {loadingDetail && !detail ? (
                    <div className="p-4 text-[12px] text-studio-muted">Carregando linhas...</div>
                  ) : detail && detail.columns.length > 0 ? (
                    <table className="w-full border-collapse text-left">
                      <thead className="sticky top-0 bg-studio-control z-10">
                        <tr>
                          {detail.columns.map((col) => (
                            <th
                              key={col}
                              className="px-4 py-2 text-[12px] font-semibold font-terminal text-studio-primary border-b border-studio whitespace-nowrap"
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.rows.map((row, rIdx) => (
                          <tr
                            key={`r-${rIdx}`}
                            className="border-b border-studio hover:bg-studio-canvas"
                          >
                            {detail.columns.map((col, cIdx) => {
                              const cellVal = row[cIdx];
                              const textVal =
                                cellVal === null || cellVal === undefined
                                  ? "NULL"
                                  : typeof cellVal === "object"
                                    ? JSON.stringify(cellVal)
                                    : String(cellVal);
                              return (
                                <td
                                  key={`${rIdx}-${col}`}
                                  title={textVal}
                                  className="px-4 py-2 text-[12px] font-normal font-terminal text-studio-secondary max-w-[280px] truncate"
                                >
                                  {textVal}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="p-4 text-[12px] text-studio-muted">
                      Nenhum registro encontrado para esta seleção.
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </main>
        </div>
      </div>
    </div>
  );
}
