import React, { useEffect, useState } from "react";
import { GitBranch, Instagram, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";
import { WorkflowsCanvasPage, type WorkflowsCanvasPageProps } from "../workflows/WorkflowsCanvasPage";
import { CommentDmAutomationPage } from "../social-studio/comment-dm/CommentDmAutomationPage";

export type AutomationsHubTabId = "creative_flows" | "instagram_dm";

const SUBNAV_COLLAPSED_KEY = "criativo_automations_subnav_collapsed";

export interface AutomationsHubPageProps extends WorkflowsCanvasPageProps {
  initialTab?: AutomationsHubTabId;
  tabSignal?: { tab: AutomationsHubTabId; nonce: number } | null;
  onOpenInstagramConfig?: () => void;
}

/**
 * Hub unificado de Automações (Fase 47):
 * Sub-sidebar recolhível alternando entre `Fluxos Criativos` (workflows IA)
 * e `Fluxos Instagram` com badge `BETA` (Comentário -> Direct).
 */
export const AutomationsHubPage: React.FC<AutomationsHubPageProps> = ({
  initialTab = "creative_flows",
  tabSignal,
  onOpenInstagramConfig,
  ...workflowProps
}) => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<AutomationsHubTabId>(initialTab);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SUBNAV_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (tabSignal?.tab) {
      setActiveTab(tabSignal.tab);
    }
  }, [tabSignal]);

  useEffect(() => {
    const onSwitchEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<{ tab?: AutomationsHubTabId }>).detail;
      if (detail?.tab) setActiveTab(detail.tab);
    };
    window.addEventListener("criativo:open-automations-tab", onSwitchEvent);
    return () => window.removeEventListener("criativo:open-automations-tab", onSwitchEvent);
  }, []);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SUBNAV_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // ignora falha de storage
      }
      return next;
    });
  };

  return (
    <div className="flex h-full w-full min-h-0 bg-studio-native-canvas text-studio-primary overflow-hidden">
      <aside
        className={`shrink-0 border-r border-studio bg-studio-frame flex flex-col transition-all duration-200 ${
          collapsed ? "w-[54px]" : "w-[228px]"
        }`}
      >
        <div className="flex items-center justify-between px-3 py-3 border-b border-studio">
          {!collapsed && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-studio-muted">
              {t("nav.automations")}
            </span>
          )}
          <button
            type="button"
            onClick={toggleCollapse}
            title={collapsed ? t("automations.expandSubnav") : t("automations.collapseSubnav")}
            aria-label={collapsed ? t("automations.expandSubnav") : t("automations.collapseSubnav")}
            className="rounded-md p-1.5 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1">
          <button
            type="button"
            onClick={() => setActiveTab("creative_flows")}
            className={`relative w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              activeTab === "creative_flows"
                ? "bg-studio-info/15 text-studio-info font-semibold border border-studio-info/30 shadow-sm"
                : "text-studio-secondary hover:bg-studio-control-hover border border-transparent"
            }`}
          >
            {activeTab === "creative_flows" && (
              <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-studio-info" />
            )}
            <GitBranch className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">{t("automations.creativeFlows")}</span>}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("instagram_dm")}
            className={`relative w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              activeTab === "instagram_dm"
                ? "bg-studio-warning/15 text-studio-warning font-semibold border border-studio-warning/35 shadow-sm"
                : "text-studio-secondary hover:bg-studio-control-hover border border-transparent"
            }`}
          >
            {activeTab === "instagram_dm" && (
              <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-studio-warning" />
            )}
            <div className="flex items-center gap-2.5 min-w-0">
              <Instagram className="h-4 w-4 shrink-0 text-studio-warning" />
              {!collapsed && <span className="truncate">{t("automations.instagramFlows")}</span>}
            </div>
            {!collapsed && (
              <span className="shrink-0 rounded bg-studio-warning/15 border border-studio-warning/35 px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider text-studio-warning">
                {t("automations.betaBadge")}
              </span>
            )}
          </button>
        </nav>
      </aside>

      <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
        {activeTab === "creative_flows" ? (
          <WorkflowsCanvasPage {...workflowProps} />
        ) : (
          <CommentDmAutomationPage
            agentes={workflowProps.agentes}
            workflows={workflowProps.workflows}
            onOpenInstagramConfig={onOpenInstagramConfig}
          />
        )}
      </div>
    </div>
  );
};
