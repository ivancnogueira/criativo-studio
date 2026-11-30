import React from "react";
import type { AutomationTriggerType, CommentDmRule } from "@criativo/contracts";
import {
  AtSign,
  Copy,
  Instagram,
  MessageSquareText,
  Pencil,
  Power,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { resolveActiveServerUrl } from "../../../services/http-client";

export interface AutomationRowCardProps {
  rule: CommentDmRule;
  viewMode: "list" | "grid";
  selected: boolean;
  inTrash: boolean;
  onToggleSelect: (ruleId: string) => void;
  onEdit: (rule: CommentDmRule) => void;
  onToggleActive: (rule: CommentDmRule) => void;
  onDuplicate: (ruleId: string) => void;
  onTrashOrPurge: (ruleId: string, purge: boolean) => void;
  onRestore: (ruleId: string) => void;
}

function formatRelativeTimePtBr(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (!Number.isFinite(diffSec) || diffSec < 60) return "agora há pouco";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `há ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days} d`;
  return new Date(iso).toLocaleDateString("pt-BR");
}

function describeTriggerSummary(rule: CommentDmRule): {
  label: string;
  triggerType: AutomationTriggerType;
} {
  const t = rule.trigger_type ?? "comment";
  if (t === "story_mention") return { triggerType: t, label: "Menção em Story · dispara DM automática" };
  if (t === "story_reply") {
    const kw = rule.match_mode === "any" ? "qualquer resposta" : rule.keywords.slice(0, 3).join(", ");
    return { triggerType: t, label: `Resposta em Story · ${kw || "qualquer resposta"}` };
  }
  if (t === "dm_keyword") {
    const kw = rule.keywords.slice(0, 3).join(", ") || "qualquer palavra";
    return { triggerType: t, label: `Palavra-chave na DM · ${kw}` };
  }
  if (t === "default_reply") {
    return { triggerType: t, label: "Resposta Padrão da DM · fora de fluxos ativos" };
  }
  const scopeLabel =
    rule.post_scope === "specific_posts"
      ? rule.target_media_ids.length > 1
        ? `${rule.target_media_ids.length} publicações selecionadas`
        : "Publicação ou Reel específico"
      : rule.post_scope === "future_posts_only"
        ? "Próxima publicação ou Reel"
        : "Qualquer publicação ou Reel";
  const kwLabel =
    rule.match_mode === "any"
      ? "qualquer comentário"
      : `comentários com "${rule.keywords.slice(0, 3).join('", "')}"`;
  return { triggerType: t, label: `${scopeLabel} · ${kwLabel}` };
}

function TriggerBadgeIcon({ type }: { type: AutomationTriggerType }) {
  if (type === "story_mention" || type === "story_reply") {
    return <AtSign className="h-3.5 w-3.5 text-studio-warning shrink-0" />;
  }
  if (type === "dm_keyword") {
    return <MessageSquareText className="h-3.5 w-3.5 text-studio-info shrink-0" />;
  }
  if (type === "default_reply") {
    return <Sparkles className="h-3.5 w-3.5 text-studio-muted shrink-0" />;
  }
  return <Instagram className="h-3.5 w-3.5 text-studio-danger shrink-0" />;
}

export const AutomationRowCard: React.FC<AutomationRowCardProps> = ({
  rule,
  viewMode,
  selected,
  inTrash,
  onToggleSelect,
  onEdit,
  onToggleActive,
  onDuplicate,
  onTrashOrPurge,
  onRestore,
}) => {
  const summary = describeTriggerSummary(rule);
  const execs = rule.metrics?.executions ?? 0;
  const opened24h = rule.metrics?.opened_24h ?? 0;
  const ctrText = execs > 0 ? `${rule.metrics?.ctr_pct ?? 0}%` : "N/A";
  const coverSrc = rule.cover_thumbnail_url ? resolveActiveServerUrl(rule.cover_thumbnail_url) : null;

  const statusPill = rule.ativo ? (
    <span className="inline-flex items-center gap-1 rounded-md border border-studio-success/35 bg-studio-success/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-studio-success">
      <span className="h-1.5 w-1.5 rounded-full bg-studio-success" />
      LIVE
    </span>
  ) : (
    <span className="inline-flex items-center rounded-md border border-studio bg-studio-control px-2 py-0.5 text-[10px] font-semibold tracking-wider text-studio-muted">
      PAUSADA
    </span>
  );

  if (viewMode === "grid") {
    return (
      <div className="flex flex-col justify-between rounded-2xl border border-studio bg-studio-native-canvas p-4 hover:border-studio-strong transition-colors shadow-sm">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect(rule.rule_id)}
                aria-label={`Selecionar ${rule.nome}`}
                className="rounded border-studio-strong"
              />
              {statusPill}
            </div>
            <span className="text-[11px] text-studio-dim shrink-0">
              {formatRelativeTimePtBr(rule.atualizado_em)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => !inTrash && onEdit(rule)}
            className="block w-full text-left space-y-2"
          >
            <h3 className="text-sm font-semibold text-studio-primary truncate hover:text-studio-info">
              {rule.nome}
            </h3>
            <div className="flex items-center gap-2 text-xs text-studio-muted">
              <TriggerBadgeIcon type={summary.triggerType} />
              {coverSrc && (
                <img
                  src={coverSrc}
                  alt="Miniatura da publicação"
                  className="h-6 w-6 rounded object-cover border border-studio shrink-0"
                />
              )}
              <span className="truncate">{summary.label}</span>
            </div>
          </button>

          <div className="grid grid-cols-3 gap-2 rounded-xl border border-studio bg-studio-frame p-2.5 text-center">
            <div>
              <div className="text-[10px] text-studio-dim">Execuções</div>
              <div className="text-xs font-semibold text-studio-primary">{execs}</div>
            </div>
            <div>
              <div className="text-[10px] text-studio-dim">Abertura 24h</div>
              <div className="text-xs font-semibold text-studio-info">{opened24h}</div>
            </div>
            <div>
              <div className="text-[10px] text-studio-dim">CTR</div>
              <div className="text-xs font-semibold text-studio-success">{ctrText}</div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-studio pt-3">
          {inTrash ? (
            <>
              <button
                type="button"
                onClick={() => onRestore(rule.rule_id)}
                className="inline-flex items-center gap-1 rounded-lg border border-studio-success/35 bg-studio-success/10 px-2.5 py-1 text-xs font-medium text-studio-success"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Restaurar
              </button>
              <button
                type="button"
                onClick={() => onTrashOrPurge(rule.rule_id, true)}
                className="inline-flex items-center gap-1 rounded-lg border border-studio-danger/30 bg-studio-danger/10 px-2.5 py-1 text-xs text-studio-danger"
              >
                <Trash2 className="h-3.5 w-3.5" /> Excluir
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onToggleActive(rule)}
                className="inline-flex items-center gap-1 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1 text-xs text-studio-secondary hover:bg-studio-control-hover"
              >
                <Power className="h-3.5 w-3.5" />
                {rule.ativo ? "Pausar" : "Ativar"}
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onEdit(rule)}
                  className="rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1 text-xs font-medium text-studio-primary hover:bg-studio-control-hover"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={() => onDuplicate(rule.rule_id)}
                  title="Duplicar automação"
                  className="rounded-lg border border-studio bg-studio-surface p-1.5 text-studio-muted hover:text-studio-primary"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onTrashOrPurge(rule.rule_id, false)}
                  title="Mover para Lixeira"
                  className="rounded-lg border border-studio bg-studio-surface p-1.5 text-studio-muted hover:text-studio-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-12 items-center gap-3 rounded-2xl border border-studio bg-studio-native-canvas px-4 py-3.5 hover:border-studio-strong transition-colors shadow-sm">
      <div className="col-span-12 lg:col-span-6 flex items-start gap-3 min-w-0">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(rule.rule_id)}
          aria-label={`Selecionar ${rule.nome}`}
          className="mt-1 rounded border-studio-strong shrink-0"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {statusPill}
            <button
              type="button"
              onClick={() => !inTrash && onEdit(rule)}
              className="text-sm font-semibold text-studio-primary hover:text-studio-info truncate text-left"
            >
              {rule.nome}
            </button>
            {rule.builder_mode === "graph" && (
              <span className="rounded bg-studio-info/12 px-1.5 py-0.5 text-[10px] font-medium text-studio-info">
                Grafo
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-studio-muted min-w-0">
            <TriggerBadgeIcon type={summary.triggerType} />
            {coverSrc && (
              <img
                src={coverSrc}
                alt="Miniatura do post"
                className="h-5 w-5 rounded object-cover border border-studio shrink-0"
              />
            )}
            <span className="truncate">{summary.label}</span>
          </div>
        </div>
      </div>

      <div className="col-span-3 lg:col-span-1 text-right">
        <div className="text-xs font-semibold text-studio-primary">{execs}</div>
        <div className="text-[10px] text-studio-dim">
          {opened24h > 0 ? `${opened24h} abertas` : "execuções"}
        </div>
      </div>

      <div className="col-span-3 lg:col-span-1 text-right">
        <div className="text-xs font-semibold text-studio-primary">{ctrText}</div>
        <div className="text-[10px] text-studio-dim">
          {(rule.metrics?.clicks ?? 0) > 0 ? `${rule.metrics?.clicks} cliques` : "CTR"}
        </div>
      </div>

      <div className="col-span-3 lg:col-span-2 text-right text-xs text-studio-muted">
        {formatRelativeTimePtBr(rule.atualizado_em)}
      </div>

      <div className="col-span-3 lg:col-span-2 flex items-center justify-end gap-1.5">
        {inTrash ? (
          <>
            <button
              type="button"
              onClick={() => onRestore(rule.rule_id)}
              title="Restaurar automação"
              className="inline-flex items-center gap-1 rounded-lg border border-studio-success/35 bg-studio-success/10 px-2.5 py-1.5 text-xs font-medium text-studio-success"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Restaurar
            </button>
            <button
              type="button"
              onClick={() => onTrashOrPurge(rule.rule_id, true)}
              title="Excluir definitivamente"
              className="rounded-lg border border-studio-danger/30 bg-studio-danger/10 p-1.5 text-studio-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onToggleActive(rule)}
              title={rule.ativo ? "Pausar automação" : "Ativar automação"}
              className={`rounded-lg border p-1.5 transition-colors ${
                rule.ativo
                  ? "border-studio-success/35 bg-studio-success/10 text-studio-success hover:bg-studio-success/20"
                  : "border-studio-strong bg-studio-surface text-studio-muted hover:text-studio-primary"
              }`}
            >
              <Power className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onEdit(rule)}
              title="Editar no construtor"
              className="inline-flex items-center gap-1 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-xs font-medium text-studio-primary hover:bg-studio-control-hover"
            >
              <Pencil className="h-3.5 w-3.5" /> Editar
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(rule.rule_id)}
              title="Duplicar automação"
              className="rounded-lg border border-studio bg-studio-surface p-1.5 text-studio-muted hover:text-studio-primary"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onTrashOrPurge(rule.rule_id, false)}
              title="Enviar para Lixeira"
              className="rounded-lg border border-studio bg-studio-surface p-1.5 text-studio-muted hover:text-studio-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
