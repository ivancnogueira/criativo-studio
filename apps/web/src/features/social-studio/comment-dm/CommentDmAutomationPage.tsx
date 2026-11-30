import React, { useCallback, useEffect, useState } from "react";
import type {
  AgenteRegistro,
  AutomationFolderRecord,
  CommentDmAnalyticsSummary,
  CommentDmApprovalItem,
  CommentDmRule,
  CreateCommentDmRuleInput,
  MetaConnectionConfig,
  PublicDeliverableRecord,
  WorkflowVisual,
} from "@criativo/contracts";
import {
  Activity,
  FlaskConical,
  Link2,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Workflow,
} from "lucide-react";
import { useI18n } from "../../../i18n/I18nContext";
import { commentDmApi } from "../../../lib/comment-dm-api";
import { subscribeWsEvent } from "../../../services/ws-transport";
import { AutomationsListSection } from "./AutomationsListSection";
import { InstagramAutomationEditorShell } from "./builder/InstagramAutomationEditorShell";
import { CommentDmApprovalsLogsTab } from "./CommentDmApprovalsLogsTab";
import { CommentDmConnectionAndSimulator } from "./CommentDmConnectionAndSimulator";
import { CommentDmDeliverablesPanel } from "./CommentDmDeliverablesPanel";
import { DefaultReplyBasicTab } from "./DefaultReplyBasicTab";
import { NewAutomationTemplateModal } from "./NewAutomationTemplateModal";

type InnerTab = "automations" | "basic" | "deliverables" | "connection" | "simulator" | "approvals";

export interface CommentDmAutomationPageProps {
  agentes: AgenteRegistro[];
  workflows: WorkflowVisual[];
  onOpenInstagramConfig?: () => void;
  onOpenGithubConfig?: () => void;
  onOpenDeliverablesAgent?: (prompt?: string) => void;
}

export const CommentDmAutomationPage: React.FC<CommentDmAutomationPageProps> = ({
  agentes,
  workflows,
  onOpenInstagramConfig,
  onOpenGithubConfig,
  onOpenDeliverablesAgent,
}) => {
  const { t } = useI18n();
  const [innerTab, setInnerTab] = useState<InnerTab>("automations");
  const [rules, setRules] = useState<CommentDmRule[]>([]);
  const [trashedRules, setTrashedRules] = useState<CommentDmRule[]>([]);
  const [folders, setFolders] = useState<AutomationFolderRecord[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [viewingTrash, setViewingTrash] = useState(false);
  const [deliverables, setDeliverables] = useState<PublicDeliverableRecord[]>([]);
  const [githubDeliverablesStatus, setGithubDeliverablesStatus] = useState<
    Awaited<ReturnType<typeof commentDmApi.listDeliverablesCatalog>>["github_status"]
  >(null);
  const [approvals, setApprovals] = useState<CommentDmApprovalItem[]>([]);
  const [logsRefreshTick, setLogsRefreshTick] = useState(0);
  const [analytics, setAnalytics] = useState<CommentDmAnalyticsSummary | null>(null);
  const [connConfig, setConnConfig] = useState<MetaConnectionConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<CommentDmRule | CreateCommentDmRuleInput | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [r, tr, f, dCat, a, an, cfg] = await Promise.all([
        commentDmApi.listRules().catch(() => []),
        commentDmApi.listRules({ trashed: true }).catch(() => []),
        commentDmApi.listFolders().catch(() => []),
        commentDmApi.listDeliverablesCatalog().catch(() => ({ deliverables: [], github_status: null })),
        commentDmApi.listApprovals("pending").catch(() => []),
        commentDmApi.getAnalytics().catch(() => null),
        commentDmApi.getConnectionConfig().catch(() => null),
      ]);
      setRules(r);
      setTrashedRules(tr);
      setFolders(f);
      setDeliverables(dCat.deliverables);
      setGithubDeliverablesStatus(dCat.github_status);
      setApprovals(a);
      setAnalytics(an);
      setConnConfig(cfg);
      setLogsRefreshTick((t) => t + 1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    let debounceTimer: number | null = null;
    const unsubscribe = subscribeWsEvent("comment_dm:updated", () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void loadAll();
      }, 450);
    });
    return () => {
      unsubscribe();
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
    };
  }, [loadAll]);

  const handleSaveRule = async (
    payload: CreateCommentDmRuleInput,
    ruleId?: string,
  ): Promise<CommentDmRule> => {
    const saved = ruleId
      ? await commentDmApi.updateRule(ruleId, payload)
      : await commentDmApi.createRule(payload);
    await loadAll();
    return saved;
  };

  const handleToggleRule = async (rule: CommentDmRule) => {
    await commentDmApi.updateRule(rule.rule_id, { ativo: !rule.ativo });
    await loadAll();
  };

  const handleDuplicateRule = async (ruleId: string) => {
    await commentDmApi.duplicateRule(ruleId);
    await loadAll();
  };

  const handleTrashOrPurgeRule = async (ruleId: string, purge: boolean) => {
    await commentDmApi.deleteRule(ruleId, { purge });
    await loadAll();
  };

  const handleRestoreRule = async (ruleId: string) => {
    await commentDmApi.restoreRule(ruleId);
    await loadAll();
  };

  const handleCreateFolder = async (nome: string) => {
    await commentDmApi.createFolder({ nome });
    await loadAll();
  };

  const handleRenameFolder = async (folderId: string, nome: string) => {
    await commentDmApi.renameFolder(folderId, { nome });
    await loadAll();
  };

  const handleDeleteFolder = async (folderId: string) => {
    await commentDmApi.deleteFolder(folderId);
    if (activeFolderId === folderId) setActiveFolderId(null);
    await loadAll();
  };

  const handleBulkMove = async (ruleIds: string[], folderId: string | null) => {
    await commentDmApi.bulkMoveRules(ruleIds, folderId);
    await loadAll();
  };

  const handleBulkTrash = async (ruleIds: string[]) => {
    await Promise.all(ruleIds.map((id) => commentDmApi.deleteRule(id)));
    await loadAll();
  };

  const handleDecideApproval = async (approvalId: string, approved: boolean) => {
    await commentDmApi.decideApproval(approvalId, approved);
    await loadAll();
  };

  const defaultReplyRule = rules.find((r) => r.trigger_type === "default_reply") ?? null;

  if (editingRule !== null) {
    return (
      <InstagramAutomationEditorShell
        initialRule={editingRule}
        deliverables={deliverables}
        agentes={agentes}
        workflows={workflows}
        onBack={() => {
          setEditingRule(null);
          void loadAll();
        }}
        onSave={handleSaveRule}
        onOpenInstagramConfig={onOpenInstagramConfig}
      />
    );
  }

  if (templateModalOpen) {
    return (
      <NewAutomationTemplateModal
        open={templateModalOpen}
        activeFolderId={activeFolderId}
        onClose={() => setTemplateModalOpen(false)}
        onSelectPayload={(payload) => {
          setTemplateModalOpen(false);
          setEditingRule(payload);
        }}
      />
    );
  }

  const navItems: Array<{
    id: InnerTab;
    label: string;
    Icon: React.FC<{ className?: string }>;
    badge?: string | null;
    badgeTone?: "warning" | "neutral";
    tooltip?: string;
  }> = [
    { id: "automations", label: t("commentDm.nav.myAutomations"), Icon: Workflow },
    { id: "basic", label: t("commentDm.nav.basic"), Icon: SlidersHorizontal },
    { id: "deliverables", label: t("commentDm.tab.deliverables"), Icon: Package },
    { id: "connection", label: t("commentDm.nav.connection"), Icon: Link2 },
    { id: "simulator", label: t("commentDm.tab.simulator"), Icon: FlaskConical },
    {
      id: "approvals",
      label: t("commentDm.tab.approvalsLogs"),
      Icon: Activity,
      badge: approvals.length > 0 ? `${approvals.length} pend.` : null,
      badgeTone: "warning",
      tooltip: `${approvals.length} aprovação(ões) pendente(s) · ${analytics?.total_logs ?? 0} evento(s) auditado(s)`,
    },
  ];

  return (
    <div className="h-full w-full flex flex-col lg:flex-row overflow-hidden bg-studio-inset text-studio-primary">
      <aside className="w-full lg:w-[216px] shrink-0 border-b lg:border-b-0 lg:border-r border-studio bg-studio-frame p-3 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="px-2 pt-1">
            <h1 className="text-sm font-semibold tracking-tight text-studio-primary">
              {t("automations.instagramFlows")}
            </h1>
            <p className="mt-0.5 text-[11px] text-studio-muted">
              Comentários, Stories &amp; Direct
            </p>
          </div>
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
            {navItems.map(({ id, label, Icon, badge, badgeTone, tooltip }) => {
              const active = innerTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={tooltip}
                  onClick={() => setInnerTab(id)}
                  className={`inline-flex items-center justify-between gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-studio-control-active text-studio-primary font-semibold border border-studio-strong"
                      : "text-studio-secondary hover:bg-studio-control-hover border border-transparent"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </span>
                  {badge && (
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        badgeTone === "warning"
                          ? "bg-studio-warning/20 text-studio-warning"
                          : "bg-studio-control text-studio-muted"
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block space-y-2 border-t border-studio pt-3">
          <div className="rounded-xl border border-studio bg-studio-native-canvas p-2.5 text-[11px] space-y-1">
            <div className="flex items-center justify-between text-studio-muted">
              <span>Cota Meta/h</span>
              <span className="font-semibold text-studio-primary">
                {analytics?.hourly_requests_used ?? 0}/{analytics?.hourly_requests_limit ?? 200}
              </span>
            </div>
            <div className="flex items-center justify-between text-studio-muted">
              <span>CTR Global</span>
              <span className="font-semibold text-studio-success">
                {analytics?.overall_ctr_pct ?? 0}%
              </span>
            </div>
          </div>
          {onOpenInstagramConfig && (
            <button
              type="button"
              onClick={onOpenInstagramConfig}
              className="w-full rounded-lg border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover"
            >
              Credenciais Meta
            </button>
          )}
        </div>
      </aside>

      <main className="flex-1 min-w-0 h-full overflow-y-auto p-5 lg:p-6">
        <div className="w-full space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-studio bg-studio-native-canvas p-3.5">
              <div className="text-[11px] text-studio-muted">DMs Enviadas</div>
              <div className="mt-1 text-xl font-semibold text-studio-success">
                {analytics?.total_sent ?? 0}
              </div>
              <div className="text-[10px] text-studio-dim">Abertura + janela 24h</div>
            </div>
            <div className="rounded-xl border border-studio bg-studio-native-canvas p-3.5">
              <div className="text-[11px] text-studio-muted">Abertura Janela 24h</div>
              <div className="mt-1 text-xl font-semibold text-studio-info">
                {analytics?.window_24h_open_rate_pct ?? 0}% ({analytics?.window_24h_opened ?? 0})
              </div>
            </div>
            <div className="rounded-xl border border-studio bg-studio-native-canvas p-3.5">
              <div className="text-[11px] text-studio-muted">Cliques / CTR Global</div>
              <div className="mt-1 text-xl font-semibold text-studio-primary">
                {analytics?.total_clicks ?? 0} ({analytics?.overall_ctr_pct ?? 0}%)
              </div>
            </div>
            <div className="rounded-xl border border-studio bg-studio-native-canvas p-3.5 flex items-center justify-between">
              <div>
                <div className="text-[11px] text-studio-muted">Ativas / Aprovações</div>
                <div className="mt-1 text-xl font-semibold text-studio-warning">
                  {analytics?.active_rules ?? 0} / {approvals.length} pend.
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                title="Atualizar dados"
                className="rounded-lg border border-studio-strong bg-studio-surface p-2 text-studio-secondary hover:bg-studio-control-hover"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {innerTab === "automations" && (
            <AutomationsListSection
              rules={rules}
              trashedRules={trashedRules}
              folders={folders}
              activeFolderId={activeFolderId}
              viewingTrash={viewingTrash}
              onSelectFolder={setActiveFolderId}
              onToggleTrash={setViewingTrash}
              onOpenNewModal={() => setTemplateModalOpen(true)}
              onEditRule={(rule) => setEditingRule(rule)}
              onToggleRule={handleToggleRule}
              onDuplicateRule={handleDuplicateRule}
              onTrashOrPurgeRule={handleTrashOrPurgeRule}
              onRestoreRule={handleRestoreRule}
              onCreateFolder={handleCreateFolder}
              onRenameFolder={handleRenameFolder}
              onDeleteFolder={handleDeleteFolder}
              onBulkMove={handleBulkMove}
              onBulkTrash={handleBulkTrash}
            />
          )}

          {innerTab === "basic" && (
            <DefaultReplyBasicTab
              defaultReplyRule={defaultReplyRule}
              onEditRule={(rule) => setEditingRule(rule)}
              onToggleRule={handleToggleRule}
              onUpdateCooldown={async (ruleId, cooldownSec) => {
                await commentDmApi.updateRule(ruleId, { cooldown_sec: cooldownSec });
                await loadAll();
              }}
            />
          )}

          {innerTab === "deliverables" && (
            <CommentDmDeliverablesPanel
              deliverables={deliverables}
              githubStatus={githubDeliverablesStatus}
              onChanged={loadAll}
              onOpenGithubConfig={onOpenGithubConfig}
              onOpenDeliverablesAgent={onOpenDeliverablesAgent}
            />
          )}

          {(innerTab === "connection" || innerTab === "simulator") && (
            <CommentDmConnectionAndSimulator
              mode={innerTab === "connection" ? "connection" : "simulator"}
              config={connConfig}
              rules={rules}
              onSaved={loadAll}
              onOpenInstagramConfig={onOpenInstagramConfig}
            />
          )}

          {innerTab === "approvals" && (
            <CommentDmApprovalsLogsTab
              approvals={approvals}
              refreshTick={logsRefreshTick}
              onDecideApproval={handleDecideApproval}
            />
          )}
        </div>
      </main>
    </div>
  );
};
