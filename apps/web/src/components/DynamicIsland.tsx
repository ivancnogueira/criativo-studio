import React from "react";
import type {
  AvatarShape,
  AvatarStyle,
  CuaStatusSnapshot,
  StatusMensageria,
  StudioNotificationItem,
} from "@criativo/contracts";
import {
  ChevronLeft,
  ChevronRight,
  GitFork,
  KeyRound,
  Maximize2,
  Minimize2,
  PanelLeft,
  Plus,
  Search,
  Smartphone,
  X,
} from "lucide-react";
import {
  MascoteAvatar,
  type AvatarTaskContext,
  type MascotEyeMood,
} from "./MascoteAvatar";
import { NotificationCenterPopover } from "./NotificationCenterPopover";
import { AnimatedThemeToggler, type StudioThemeMode } from "./ui/AnimatedThemeToggler";

export interface StudioTabItem {
  id: string;
  titulo: string;
  kind?: "agent" | "topic";
  closable?: boolean;
  working?: boolean;
  style?: AvatarStyle;
  shape?: AvatarShape;
  variant?: string;
  color?: string;
  imageUrl?: string | null;
  activity?: AvatarTaskContext | null;
  mood?: MascotEyeMood;
}

interface DynamicIslandProps {
  wsConnected: boolean;
  runningCount: number;
  pendingCount: number;
  awaitingApprovalCount: number;
  whatsappStatus: StatusMensageria;
  onOpenWhatsAppModal: () => void;
  onOpenVaultModal: () => void;
  // Extensões visuais estilo barra superior + abas criativo
  tabs?: StudioTabItem[];
  activeTabId?: string | null;
  onSelectTab?: (tabId: string) => void;
  onCloseTab?: (tabId: string) => void;
  onNewTab?: () => void;
  onNewTopic?: () => void;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  onNavigateBack?: () => void;
  onNavigateForward?: () => void;
  headerRightContent?: React.ReactNode;
  notifications?: StudioNotificationItem[];
  onMarkAllNotificationsRead?: () => void;
  onClearNotifications?: () => void;
  onSelectNotification?: (item: StudioNotificationItem) => void;
  cuaStatus?: CuaStatusSnapshot | null;
  onAbortCua?: () => void;
  onOpenCommandPalette?: () => void;
  studioTheme?: StudioThemeMode;
  onToggleTheme?: (nextTheme: "carbon_dark" | "light") => void;
}

/**
 * Barra superior com navegação em abas e Dynamic Island central do CriativoOS.
 */
export const DynamicIsland: React.FC<DynamicIslandProps> = ({
  wsConnected,
  runningCount,
  pendingCount,
  awaitingApprovalCount,
  whatsappStatus,
  onOpenWhatsAppModal,
  onOpenVaultModal,
  tabs = [],
  activeTabId = null,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onNewTopic,
  onToggleSidebar,
  focusMode = false,
  onToggleFocusMode,
  onNavigateBack,
  onNavigateForward,
  headerRightContent,
  notifications = [],
  onMarkAllNotificationsRead,
  onClearNotifications,
  onSelectNotification,
  cuaStatus = null,
  onAbortCua,
  onOpenCommandPalette,
  studioTheme = "carbon_dark",
  onToggleTheme,
}) => {
  const islandText = !wsConnected
    ? "Reconectando..."
    : runningCount > 0
      ? `Produzindo agora · ${runningCount} ativo(s)`
      : awaitingApprovalCount > 0
        ? `${awaitingApprovalCount} aguardando aprovação`
        : pendingCount > 0
          ? `${pendingCount} na fila FIFO`
          : "Pronto";

  return (
    <header className="relative h-[42px] shrink-0 bg-studio-frame border-b border-studio flex items-center justify-between px-2.5 gap-2 select-none">
      {/* Esquerda: controles de navegação + abas */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-0.5 text-studio-muted shrink-0 pr-1">
          <button
            type="button"
            onClick={onNavigateBack}
            aria-label="Aba anterior"
            className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-studio-surface hover:text-studio-primary transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onNavigateForward}
            aria-label="Próxima aba"
            className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-studio-surface hover:text-studio-primary transition-colors"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {onToggleSidebar && (
            <button
              type="button"
              onClick={onToggleSidebar}
              title="Alternar barra lateral"
              aria-label="Alternar barra lateral"
              className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-studio-surface hover:text-studio-primary transition-colors"
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>
          )}
          {onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              title={focusMode ? "Sair do Modo Foco (Ctrl+\\)" : "Modo Foco (Ctrl+\\)"}
              aria-label="Alternar modo foco"
              className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${
                focusMode
                  ? "bg-studio-info/20 text-studio-info"
                  : "hover:bg-studio-surface hover:text-studio-primary"
              }`}
            >
              {focusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 min-w-0">
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                className={`group flex items-center gap-1.5 h-[30px] pl-2.5 pr-1.5 rounded-lg text-[12px] max-w-[190px] transition-colors shrink-0 ${
                  active
                    ? "bg-studio-canvas text-studio-primary border border-studio-strong"
                    : "text-studio-muted hover:bg-studio-canvas/60 hover:text-studio-secondary"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab?.(tab.id)}
                  className="flex items-center gap-1.5 min-w-0 text-left"
                >
                  {tab.kind === "topic" ? (
                    <GitFork
                      className={`h-3.5 w-3.5 shrink-0 ${
                        tab.working ? "text-studio-success animate-pulse" : "text-studio-muted"
                      }`}
                    />
                  ) : (
                    <MascoteAvatar
                      style={tab.style ?? "classic"}
                      shape={tab.shape ?? "blob"}
                      variant={tab.variant}
                      color={tab.color ?? "#38bdf8"}
                      imageUrl={tab.imageUrl}
                      size={16}
                      animated={Boolean(tab.working)}
                      mood={tab.mood ?? (tab.working ? "working" : "idle")}
                      activity={tab.activity ?? null}
                    />
                  )}
                  <span className="truncate font-medium">{tab.titulo}</span>
                </button>
                {onCloseTab && (tab.kind === "topic" || tab.closable === true) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                    aria-label={`Fechar aba ${tab.titulo}`}
                    className="h-4 w-4 rounded flex items-center justify-center text-studio-dim hover:text-studio-primary hover:bg-studio-control-hover opacity-75 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

          {(onNewTopic || onNewTab) && (
            <button
              type="button"
              onClick={onNewTopic ?? onNewTab}
              title="Nova Subconversa"
              aria-label="Nova Subconversa"
              className="h-7 w-7 rounded-lg flex items-center justify-center text-studio-muted hover:bg-studio-surface hover:text-studio-primary transition-colors shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Centro: Barra de Pulso do CriativoOS */}
      <div
        aria-label="Barra de Pulso"
        className="hidden md:flex items-center gap-2.5 h-[30px] px-3.5 rounded-full bg-studio-notch border border-studio-strong shadow-studio-island shrink-0"
        title={wsConnected ? "Daemon Live" : "Reconectando"}
      >
        <MascoteAvatar
          shape="hex"
          color={runningCount > 0 ? "#31cf76" : "#8b5cf6"}
          size={16}
          animated={runningCount > 0}
        />
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            wsConnected ? "bg-studio-success" : "bg-studio-warning animate-pulse"
          }`}
          aria-label={wsConnected ? "Daemon Live" : "Reconectando"}
        />
        <span className="text-[11.5px] font-medium text-studio-secondary whitespace-nowrap">
          {islandText}
        </span>
        {cuaStatus?.running && (
          <button
            type="button"
            onClick={onAbortCua}
            className="inline-flex items-center gap-1 rounded-full bg-studio-danger/20 hover:bg-studio-danger/35 border border-studio-danger/45 px-2 py-0.5 text-[10.5px] font-semibold text-studio-danger transition-colors"
            title="Interromper controle CUA imediatamente (Ctrl+Shift+Esc)"
          >
            <span>Parar Controle</span>
          </button>
        )}
        {headerRightContent}
      </div>

      {/* Direita: Busca Ctrl+K, WhatsApp, Cofre, Toggle Claro/Escuro & Notificações */}
      <div className="flex items-center gap-1.5 shrink-0">
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Busca Global e Comandos (Ctrl+K)"
            className="inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-full bg-studio-surface hover:bg-studio-control-active border border-studio-strong text-[11.5px] font-medium text-studio-secondary transition-colors"
          >
            <Search className="h-3 w-3 text-studio-info" />
            <span className="hidden lg:inline">Buscar</span>
            <kbd className="hidden xl:inline rounded bg-studio-native-canvas px-1 py-0.5 font-mono text-[9.5px] text-studio-muted">
              Ctrl+K
            </kbd>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenWhatsAppModal}
          className={`inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-full text-[11.5px] font-medium border transition-colors ${
            whatsappStatus === "conectado"
              ? "bg-studio-success/10 border-studio-success/30 text-studio-success"
              : "bg-studio-surface border-studio-strong text-studio-secondary hover:bg-studio-control-active"
          }`}
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">
            {whatsappStatus === "conectado"
              ? "WhatsApp Conectado"
              : whatsappStatus === "aguardando_qrcode"
                ? "QR Pendente"
                : "WhatsApp"}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenVaultModal}
          title="Cofre AES-256-GCM e Chaves"
          className="inline-flex items-center gap-1 h-[28px] px-2.5 rounded-full bg-studio-surface hover:bg-studio-control-active border border-studio-strong text-[11.5px] font-medium text-studio-secondary transition-colors"
        >
          <KeyRound className="h-3 w-3 text-studio-info" />
          <span className="hidden lg:inline">Cofre</span>
        </button>

        <AnimatedThemeToggler
          theme={studioTheme}
          onToggle={(next) => onToggleTheme?.(next)}
        />

        <NotificationCenterPopover
          items={notifications}
          onMarkAllRead={() => onMarkAllNotificationsRead?.()}
          onClearAll={() => onClearNotifications?.()}
          onSelectNotification={onSelectNotification}
        />

        {/* Indicador acessível silencioso para leitores de tela / testes SSR */}
        <span className="sr-only">{wsConnected ? "Daemon Live" : "Reconectando"}</span>
      </div>
    </header>
  );
};
