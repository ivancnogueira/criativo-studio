import React, { useEffect, useState } from "react";
import type {
  AgenteRegistro,
  BrowserProfileInfo,
  BrowserProfileProxyPayload,
  BrowserProxyConfig,
  BrowserStatusReport,
  CanalEquipe,
  DeletedNativeAgentInfo,
  LicenseActivationStatus,
  LicenseDeviceRecord,
  StorageUsageSnapshot,
  StudioUserSettings,
  UpdateStatusSnapshot,
  WhatsNewReleaseInfo,
} from "@criativo/contracts";
import {
  ArrowLeft,
  Bell,
  Globe,
  HardDrive,
  KeyRound,
  Mic,
  Palette,
  PanelRight,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Sparkles,
  Zap,
  X,
} from "lucide-react";
import { getCriativoDesktopBridge } from "../../types/desktop-bridge";
import { ServerBrowserProfilesPanel } from "../browser/ServerBrowserProfilesPanel";
import {
  DEFAULT_FRONTEND_DOCK_SETTINGS,
  SettingsAppearanceTab,
  SettingsBehaviorTab,
  SettingsDockTab,
  SettingsGeneralTab,
} from "./SettingsGeneralTabs";
import { SettingsDiagnosticsTab } from "./SettingsDiagnosticsTab";
import { SettingsLicenseTab } from "./SettingsLicenseTab";
import { SettingsUpdatesTab } from "./SettingsUpdatesTab";
import {
  SettingsNotificationsTab,
  SettingsVoiceTab,
} from "./SettingsNotificationsVoiceTabs";
import { SettingsStorageTab } from "./StorageUsageBar";
import { useI18n } from "../../i18n/I18nContext";
import type { I18nMessageKey } from "@criativo/i18n";
import { applyStudioBackdrop, clearExternalThemeTokens } from "../../theme/theme-palette";

export type SettingsModalTabId =
  | "geral"
  | "aparencia"
  | "comportamento"
  | "dock"
  | "navegador"
  | "notificacoes"
  | "voz"
  | "armazenamento"
  | "licenca"
  | "atualizacoes"
  | "diagnostico";

const ALLOWED_THEMES = new Set(["carbon_dark", "midnight_contrast", "light"]);
const ALLOWED_SCALES = new Set([80, 90, 100, 110, 120]);
const ALLOWED_LANGS = new Set(["pt-BR", "en", "es"]);
const UI_FONT_WHITELIST: Record<string, string> = {
  Inter: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  "System UI": 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  "Plus Jakarta Sans": '"Plus Jakarta Sans", "Inter", system-ui, sans-serif',
};
const MONO_FONT_WHITELIST: Record<string, string> = {
  "JetBrains Mono": '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  "Fira Code": '"Fira Code", "JetBrains Mono", ui-monospace, monospace',
  Monospace: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};

export const DEFAULT_FRONTEND_USER_SETTINGS: StudioUserSettings = {
  geral: {
    atalho_envio: "enter",
    ordenacao_sidebar: "secoes",
    exibir_passos_agente: true,
    acoes_compactas: false,
  },
  aparencia: {
    tema: "carbon_dark",
    cor_acento: "#B9FC01",
    cor_balao_usuario: "#2A2A2A",
    baloes_solidos: true,
    escala: 100,
    fonte_interface: "Inter",
    fonte_codigo: "JetBrains Mono",
    idioma: "pt-BR",
  },
  comportamento: {
    restaurar_ultima_aba: true,
    exibir_dynamic_island: true,
    detalhe_dynamic_island: "detalhado",
    habilitar_drawer_rapido: true,
  },
  dock: { ...DEFAULT_FRONTEND_DOCK_SETTINGS },
  notificacoes: {
    web_habilitadas: false,
    mostrar_preview: true,
    som_tarefa: "cristal",
    som_feedback: "suave",
    matriz: {},
  },
  voz: {
    provedor_ditado: "web_speech",
    modelo_tts: "edge_tts",
    velocidade: 1,
    leitura_automatica: false,
    live_voice_habilitada: false,
  },
  atualizado_em: new Date(0).toISOString(),
};

/**
 * Aplica tema, cor de destaque validada, escala, tipografia e idioma no DOM com whitelist estrita (T-15-16).
 */
export function applyUserSettingsToDocument(settings: StudioUserSettings): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  const root = document.documentElement;
  const aparencia = settings?.aparencia ?? DEFAULT_FRONTEND_USER_SETTINGS.aparencia;

  const theme = ALLOWED_THEMES.has(aparencia.tema) ? aparencia.tema : "carbon_dark";
  const isLight = theme === "light";
  root.setAttribute("data-studio-theme", theme);
  root.style.colorScheme = isLight ? "light" : "dark";
  root.classList.toggle("dark", !isLight);
  root.classList.toggle("light", isLight);
  void getCriativoDesktopBridge()?.setWindowTheme?.(theme)?.catch(() => {});

  if (!aparencia.tema_externo_id) {
    clearExternalThemeTokens();
    root.style.removeProperty("--studio-bg-canvas");
    root.style.removeProperty("--studio-bg-surface");
  }

  const defaultAccent = isLight ? "#0031CC" : "#B9FC01";
  const rawAccent = aparencia.cor_acento?.trim() ?? "";
  const isValidHex = /^#[0-9a-fA-F]{6}$/.test(rawAccent);
  const accentHex =
    isValidHex && !(isLight && rawAccent.toUpperCase() === "#B9FC01")
      ? rawAccent
      : defaultAccent;
  const textOnAccent = accentHex.toUpperCase() === "#B9FC01" ? "#0D0D0D" : "#FFFFFF";
  root.style.setProperty("--studio-accent", accentHex);
  root.style.setProperty("--studio-accent-text", accentHex);
  root.style.setProperty("--studio-text-on-accent", textOnAccent);

  const scale = ALLOWED_SCALES.has(Number(aparencia.escala))
    ? Number(aparencia.escala)
    : 100;
  root.style.fontSize = `${((scale / 100) * 16).toFixed(2)}px`;

  const sansStack =
    UI_FONT_WHITELIST[aparencia.fonte_interface] ?? UI_FONT_WHITELIST.Inter;
  const monoStack =
    MONO_FONT_WHITELIST[aparencia.fonte_codigo] ?? MONO_FONT_WHITELIST["JetBrains Mono"];
  root.style.setProperty("--studio-font-sans", sansStack);
  root.style.setProperty("--studio-font-mono", monoStack);

  const lang = ALLOWED_LANGS.has(aparencia.idioma) ? aparencia.idioma : "pt-BR";
  root.setAttribute("lang", lang);

  applyStudioBackdrop(aparencia.backdrop_id);
}

const NAV_GROUPS: Array<{
  grupo: string;
  items: Array<{
    id: SettingsModalTabId;
    label: string;
    labelKey?: I18nMessageKey;
    Icon: React.FC<{ className?: string }>;
  }>;
}> = [
  {
    grupo: "Estúdio",
    items: [
      { id: "geral", label: "Geral", labelKey: "settings.tab.geral", Icon: Sliders },
      { id: "aparencia", label: "Aparência", labelKey: "settings.tab.aparencia", Icon: Palette },
      { id: "comportamento", label: "Comportamento", labelKey: "settings.tab.comportamento", Icon: Zap },
      { id: "dock", label: "Dock de Criativos", labelKey: "settings.tab.dock", Icon: PanelRight },
      { id: "navegador", label: "Navegador & Proxies", labelKey: "settings.tab.navegador", Icon: Globe },
    ],
  },
  {
    grupo: "Comunicação",
    items: [
      { id: "notificacoes", label: "Notificações & Sons", labelKey: "settings.tab.notificacoes", Icon: Bell },
      { id: "voz", label: "Voz & Live Voice", labelKey: "settings.tab.voz", Icon: Mic },
    ],
  },
  {
    grupo: "Sistema",
    items: [
      { id: "licenca", label: "Licença & Plano", labelKey: "settings.tab.licenca", Icon: KeyRound },
      { id: "armazenamento", label: "Armazenamento", labelKey: "settings.tab.armazenamento", Icon: HardDrive },
      { id: "atualizacoes", label: "Atualizações & Novidades", labelKey: "settings.tab.atualizacoes", Icon: Sparkles },
      { id: "diagnostico", label: "Diagnóstico & Logs", Icon: ShieldAlert },
    ],
  },
];

export interface SettingsModalProps {
  open: boolean;
  variant?: "modal" | "page";
  initialTab?: SettingsModalTabId;
  settings: StudioUserSettings;
  storageUsage: StorageUsageSnapshot | null;
  whatsNew: WhatsNewReleaseInfo | null;
  browserProfiles: BrowserProfileInfo[];
  browserProxies: BrowserProxyConfig[];
  browserStatus?: BrowserStatusReport | null;
  agentes: AgenteRegistro[];
  canais: CanalEquipe[];
  onClose: () => void;
  onSaveSettings: (next: StudioUserSettings) => Promise<void>;
  onRefreshStorage?: () => Promise<void>;
  onClearStorage?: (category: "browser_cache" | "temp_previews") => Promise<void>;
  onDeleteStorageFile?: (arquivoId: string) => Promise<void>;
  onCheckUpdates?: () => Promise<void>;
  updateStatus?: UpdateStatusSnapshot | null;
  activeServerName?: string;
  onApplyUpdate?: () => Promise<void>;
  onRestartForUpdate?: () => Promise<void>;
  onInstallWhenIdle?: () => Promise<void>;
  onResetLayoutWidths?: () => void;
  onReopenSetupAssistant?: () => Promise<void>;
  pinnedAgentIds?: string[];
  deletedNativeAgents?: DeletedNativeAgentInfo[];
  onRestoreDeletedAgent?: (agenteId: string) => Promise<void>;
  onRestoreAllDeletedAgents?: () => Promise<void>;
  licenseStatus?: LicenseActivationStatus | null;
  onRefreshLicense?: () => Promise<void>;
  onDeactivateLicenseDevice?: (payload: {
    target_machine_id: string;
    license_key?: string;
    email?: string;
  }) => Promise<{ ok: boolean; devices: LicenseDeviceRecord[]; status?: LicenseActivationStatus }>;
  onCreateBrowserProfile: (input: { nome: string; cor_hex?: string }) => Promise<void>;
  onUpdateBrowserProfile: (
    perfilId: string,
    patch: {
      nome?: string;
      cor_hex?: string;
      cdp_porta?: number | null;
      proxy_json?: BrowserProfileProxyPayload | null;
    }
  ) => Promise<void>;
  onOpenBrowserProfile?: (perfilId: string) => Promise<void>;
  onClearBrowserProfile: (perfilId: string) => Promise<void>;
  onDeleteBrowserProfile: (perfilId: string) => Promise<void>;
  onSaveBrowserProxy: (input: {
    nome: string;
    servidor: string;
    usuario?: string | null;
    senha?: string | null;
  }) => Promise<BrowserProxyConfig>;
  onDeleteBrowserProxy: (proxyId: string) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  variant = "modal",
  initialTab = "geral",
  settings,
  storageUsage,
  whatsNew,
  browserProfiles,
  browserProxies,
  browserStatus = null,
  agentes,
  canais,
  onClose,
  onSaveSettings,
  onRefreshStorage,
  onClearStorage,
  onDeleteStorageFile,
  onCheckUpdates,
  updateStatus = null,
  activeServerName = "Servidor Principal",
  onApplyUpdate,
  onRestartForUpdate,
  onInstallWhenIdle,
  onResetLayoutWidths,
  onReopenSetupAssistant,
  pinnedAgentIds = [],
  deletedNativeAgents = [],
  onRestoreDeletedAgent,
  onRestoreAllDeletedAgents,
  licenseStatus = null,
  onRefreshLicense,
  onDeactivateLicenseDevice,
  onCreateBrowserProfile,
  onUpdateBrowserProfile,
  onOpenBrowserProfile,
  onClearBrowserProfile,
  onDeleteBrowserProfile,
  onSaveBrowserProxy,
  onDeleteBrowserProxy,
}) => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsModalTabId>(initialTab);
  const [draft, setDraft] = useState<StudioUserSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string>("Sincronizado com SQLite local");

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [initialTab, open]);

  useEffect(() => {
    if (!open || variant !== "page" || typeof window === "undefined") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, variant, onClose]);

  if (!open) return null;

  const activeMeta = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === activeTab);

  const handleApply = async () => {
    setSaving(true);
    setSyncMessage("Sincronizando preferências...");
    try {
      applyUserSettingsToDocument(draft);
      if (draft.dock) {
        void getCriativoDesktopBridge()?.dockConfigure?.({
          visible: draft.dock.mostrar_dock,
          side: draft.dock.borda,
          pinned: !draft.dock.ocultar_quando_inativo,
          scalePercent: draft.dock.tamanho_percentual,
          alwaysOnTop: draft.dock.posicao === "sobre_outros_apps",
          displayId: draft.dock.tela,
        });
      }
      await onSaveSettings({
        ...draft,
        atualizado_em: new Date().toISOString(),
      });
      setSyncMessage("Preferências salvas no SQLite local");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    const resetCopy: StudioUserSettings = {
      ...DEFAULT_FRONTEND_USER_SETTINGS,
      atualizado_em: new Date().toISOString(),
    };
    setDraft(resetCopy);
    applyUserSettingsToDocument(resetCopy);
    setSaving(true);
    try {
      await onSaveSettings(resetCopy);
      setSyncMessage("Padrões restaurados");
    } finally {
      setSaving(false);
    }
  };

  const isPageVariant = variant === "page";

  const sidebarNavContent = (
    <aside
      className={
        isPageVariant
          ? "w-[252px] shrink-0 bg-studio-canvas border-r border-studio flex flex-col overflow-hidden"
          : "w-[220px] shrink-0 bg-studio-canvas border-r border-studio p-[16px] flex flex-col gap-4 overflow-y-auto"
      }
    >
      {isPageVariant && (
        <div className="px-4 pt-4 pb-3 border-b border-studio space-y-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Voltar</span>
          </button>
          <div>
            <h1 className="text-[16px] font-semibold text-studio-primary">{t("settings.title")}</h1>
            <p className="text-[11px] text-studio-muted">{t("settings.subtitle")}</p>
          </div>
        </div>
      )}
      <div className={isPageVariant ? "p-4 space-y-4 flex-1 overflow-y-auto" : "space-y-4"}>
        {NAV_GROUPS.map((group) => (
          <div key={group.grupo} className="space-y-1">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-studio-dim">
              {group.grupo}
            </div>
            {group.items.map(({ id, label, labelKey, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-semibold border-l-2 transition-colors ${
                    active
                      ? "bg-studio-control-active border-studio-info text-studio-primary"
                      : "border-transparent text-studio-muted hover:bg-studio-surface hover:text-studio-primary"
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? "text-studio-info" : ""}`} />
                  <span className="truncate">{labelKey ? t(labelKey) : label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </aside>
  );

  const mainColumnContent = (
    <div className={isPageVariant ? "flex-1 min-w-0 bg-studio-native-canvas flex flex-col" : "flex-1 min-w-0 bg-studio-canvas flex flex-col"}>
      <header className="h-[52px] shrink-0 px-[24px] border-b border-studio flex items-center justify-between gap-3 bg-studio-native-canvas/60">
        <h2 className="text-[20px] font-semibold text-studio-primary truncate">
          {activeMeta ? (activeMeta.labelKey ? t(activeMeta.labelKey) : activeMeta.label) : t("settings.title")}
        </h2>
        {!isPageVariant && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active hover:text-studio-primary"
          >
            <X className="h-3.5 w-3.5" />
            <span>Fechar painel</span>
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-[24px]">
        <div className="w-full">
          {activeTab === "geral" && (
            <SettingsGeneralTab
              geral={draft.geral}
              onChange={(geral) => setDraft((prev) => ({ ...prev, geral }))}
              onReopenSetupAssistant={onReopenSetupAssistant}
              onResetLayoutWidths={onResetLayoutWidths}
              deletedNativeAgents={deletedNativeAgents}
              onRestoreDeletedAgent={onRestoreDeletedAgent}
              onRestoreAllDeletedAgents={onRestoreAllDeletedAgents}
            />
          )}

          {activeTab === "aparencia" && (
            <SettingsAppearanceTab
              aparencia={draft.aparencia}
              onChange={(aparencia) => setDraft((prev) => ({ ...prev, aparencia }))}
            />
          )}

          {activeTab === "comportamento" && (
            <SettingsBehaviorTab
              comportamento={draft.comportamento}
              onChange={(comportamento) => setDraft((prev) => ({ ...prev, comportamento }))}
            />
          )}

          {activeTab === "dock" && (
            <SettingsDockTab
              dock={draft.dock ?? DEFAULT_FRONTEND_DOCK_SETTINGS}
              agentes={agentes}
              pinnedIds={pinnedAgentIds}
              activeServerName={activeServerName}
              onChange={(dock) =>
                setDraft((prev) => ({
                  ...prev,
                  dock,
                  comportamento: {
                    ...prev.comportamento,
                    habilitar_drawer_rapido: dock.mostrar_dock,
                  },
                }))
              }
            />
          )}

          {activeTab === "navegador" && (
            <div className="space-y-4">
              {browserStatus && (
                <div className="rounded-xl border border-studio bg-studio-surface px-4 py-3 flex items-center justify-between gap-3 text-[12px]">
                  <span className="text-studio-secondary">
                    Chromium CDP:{" "}
                    <strong className={browserStatus.available ? "text-studio-success" : "text-studio-warning"}>
                      {browserStatus.available ? "Disponível" : "Aguardando navegador"}
                    </strong>
                  </span>
                  <span className="font-mono text-[11px] text-studio-muted">
                    {browserStatus.activeContexts} contexto(s) · {browserStatus.activeTabs} aba(s)
                  </span>
                </div>
              )}
              <ServerBrowserProfilesPanel
                profiles={browserProfiles}
                proxies={browserProxies}
                onCreateProfile={onCreateBrowserProfile}
                onUpdateProfile={onUpdateBrowserProfile}
                onOpenProfileBrowser={onOpenBrowserProfile}
                onClearProfile={onClearBrowserProfile}
                onDeleteProfile={onDeleteBrowserProfile}
                onSaveProxy={onSaveBrowserProxy}
                onDeleteProxy={onDeleteBrowserProxy}
              />
            </div>
          )}

          {activeTab === "notificacoes" && (
            <SettingsNotificationsTab
              notificacoes={draft.notificacoes}
              agentes={agentes}
              canais={canais}
              onChange={(notificacoes) => setDraft((prev) => ({ ...prev, notificacoes }))}
            />
          )}

          {activeTab === "voz" && (
            <SettingsVoiceTab
              voz={draft.voz}
              onChange={(voz) => setDraft((prev) => ({ ...prev, voz }))}
            />
          )}

          {activeTab === "armazenamento" && (
            <SettingsStorageTab
              snapshot={storageUsage}
              onRefresh={onRefreshStorage}
              onClearCategory={onClearStorage}
              onDeleteFile={onDeleteStorageFile}
            />
          )}

          {activeTab === "licenca" && (
            <SettingsLicenseTab
              status={licenseStatus}
              onRefreshLicense={onRefreshLicense}
              onDeactivateDevice={onDeactivateLicenseDevice}
            />
          )}

          {activeTab === "atualizacoes" && (
            <SettingsUpdatesTab
              updateStatus={updateStatus}
              whatsNew={whatsNew}
              activeServerName={activeServerName}
              onCheckUpdates={onCheckUpdates}
              onApplyUpdate={onApplyUpdate}
              onRestartForUpdate={onRestartForUpdate}
              onInstallWhenIdle={onInstallWhenIdle}
            />
          )}

          {activeTab === "diagnostico" && <SettingsDiagnosticsTab />}
        </div>
      </div>

      <footer className="shrink-0 border-t border-studio bg-studio-native-canvas px-[24px] py-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11.5px] text-studio-muted">{syncMessage}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-3 py-1.5 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restaurar padrão</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleApply()}
            className="rounded-lg bg-studio-light px-4 py-1.5 text-[12px] font-semibold text-studio-on-light hover:bg-studio-light-hover disabled:opacity-50"
          >
            {saving ? "Aplicando..." : "Aplicar preferências"}
          </button>
        </div>
      </footer>
    </div>
  );

  if (isPageVariant) {
    return (
      <div
        role="region"
        aria-label="Configurações do Estúdio"
        className="flex-1 min-h-0 flex bg-studio-native-canvas overflow-hidden"
      >
        {sidebarNavContent}
        {mainColumnContent}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Central de Configurações do Estúdio"
      className="fixed inset-0 z-50 bg-studio-overlay backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[920px] h-[640px] max-h-[90vh] rounded-2xl bg-studio-surface border border-studio-strong shadow-studio-dialog flex overflow-hidden">
        {sidebarNavContent}
        {mainColumnContent}
      </div>
    </div>
  );
};
