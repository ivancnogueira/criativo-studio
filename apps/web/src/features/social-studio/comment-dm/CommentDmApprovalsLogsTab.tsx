import React, { useEffect, useState } from "react";
import type { CommentDmActionLog, CommentDmApprovalItem } from "@criativo/contracts";
import { CheckCircle2, ChevronLeft, ChevronRight, ShieldAlert, XCircle } from "lucide-react";
import { CarbonSelect } from "../../../components/ui/CarbonControls";
import { commentDmApi } from "../../../lib/comment-dm-api";

type LogFilterKind = "all" | "dms" | "issues" | "system";

const PAGE_SIZE_OPTIONS = [
  { value: "25", label: "25 / pág." },
  { value: "50", label: "50 / pág." },
  { value: "100", label: "100 / pág." },
  { value: "200", label: "200 / pág." },
];

export interface CommentDmApprovalsLogsTabProps {
  approvals: CommentDmApprovalItem[];
  refreshTick: number;
  onDecideApproval: (approvalId: string, approve: boolean) => Promise<void>;
}

export const CommentDmApprovalsLogsTab: React.FC<CommentDmApprovalsLogsTabProps> = ({
  approvals,
  refreshTick,
  onDecideApproval,
}) => {
  const [logFilter, setLogFilter] = useState<LogFilterKind>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [logs, setLogs] = useState<CommentDmActionLog[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingLogs(true);
    void commentDmApi
      .listLogsPage({ page, pageSize, filter: logFilter })
      .then((res) => {
        if (!active) return;
        setLogs(res.logs);
        setTotal(res.total);
        setTotalPages(res.total_pages);
        if (res.page !== page) setPage(res.page);
      })
      .catch(() => {
        if (!active) return;
        setLogs([]);
        setTotal(0);
        setTotalPages(1);
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => {
      active = false;
    };
  }, [page, pageSize, logFilter, refreshTick]);

  const startIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(total, (page - 1) * pageSize + logs.length);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-studio-warning" />
          Fila de Aprovação Humana ({approvals.length})
        </h2>
        {approvals.length === 0 ? (
          <p className="text-xs text-studio-dim">Nenhuma resposta aguardando aprovação.</p>
        ) : (
          approvals.map((apr) => (
            <div
              key={apr.approval_id}
              className="rounded-xl border border-studio bg-studio-frame p-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1 text-xs">
                <div className="font-medium text-studio-primary">
                  {apr.sender_username || apr.sender_ig_id}: “{apr.comment_text}”
                </div>
                <div className="text-studio-muted">Proposta DM: {apr.proposed_dm_text}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onDecideApproval(apr.approval_id, true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-studio-success/15 border border-studio-success/35 px-3 py-1.5 text-xs text-studio-success"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Aprovar &amp; Enviar
                </button>
                <button
                  type="button"
                  onClick={() => void onDecideApproval(apr.approval_id, false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-studio-danger/15 border border-studio-danger/30 px-3 py-1.5 text-xs text-studio-danger"
                >
                  <XCircle className="h-3.5 w-3.5" /> Rejeitar
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            Logs Auditados ({total})
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              {(
                [
                  ["all", "Todos"],
                  ["dms", "DMs enviadas"],
                  ["issues", "Ignorados / Erros"],
                  ["system", "Webhooks & Sistema"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setLogFilter(key);
                    setPage(1);
                  }}
                  className={`rounded-full px-2.5 py-1 font-medium transition-colors ${
                    logFilter === key
                      ? "bg-studio-info/15 text-studio-info border border-studio-info/40"
                      : "bg-studio-control text-studio-secondary hover:bg-studio-control-hover border border-transparent"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="w-[108px]">
              <CarbonSelect
                value={String(pageSize)}
                onChange={(val) => {
                  setPageSize(Number(val) || 25);
                  setPage(1);
                }}
                options={PAGE_SIZE_OPTIONS}
              />
            </div>
          </div>
        </div>

        <div className="min-h-[420px] max-h-[calc(100vh-340px)] overflow-y-auto divide-y divide-studio text-xs">
          {loadingLogs && logs.length === 0 ? (
            <p className="py-6 text-center text-studio-muted">Carregando registros...</p>
          ) : logs.length === 0 ? (
            <p className="py-6 text-center text-studio-muted">Nenhum evento neste filtro.</p>
          ) : (
            logs.map((l) => (
              <div key={l.log_id} className="py-2 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="font-mono text-[10.5px] text-studio-dim mr-2">{l.event_kind}</span>
                  <span className="text-studio-secondary">{l.outcome}</span>
                  {l.reason && <span className="text-studio-warning ml-2">({l.reason})</span>}
                </div>
                <span className="text-[11px] text-studio-dim shrink-0">
                  {new Date(l.criado_em).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-studio pt-2.5 text-[11px] text-studio-muted">
          <span>
            {total === 0
              ? "0 registros"
              : `Exibindo ${startIdx}–${endIdx} de ${total} registro(s)`}
          </span>
          <div className="flex items-center gap-2">
            <span>
              Página {page} de {totalPages}
            </span>
            <button
              type="button"
              disabled={page <= 1 || loadingLogs}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-studio bg-studio-control px-2.5 py-1 text-studio-primary hover:bg-studio-control-hover disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Anterior
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loadingLogs}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-studio bg-studio-control px-2.5 py-1 text-studio-primary hover:bg-studio-control-hover disabled:opacity-40"
            >
              Próxima <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
