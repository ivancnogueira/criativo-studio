import React, { useState } from "react";
import { AlertTriangle, RefreshCw, Server } from "lucide-react";
import type {
  ProvedorStatusInfo,
  ServerQuotaSummary,
  UpdateStatusSnapshot,
  WhatsNewReleaseInfo,
} from "@criativo/contracts";
import { ProviderCliUpdateBanner } from "../updates/ProviderCliUpdateBanner";
import { VersionWhatsNewBanner } from "../updates/VersionWhatsNewBanner";

export interface ServerQuotaExceededBannerProps {
  quota: ServerQuotaSummary | null;
  onSyncLicense?: () => Promise<void> | void;
  onManageServers?: () => void;
}

/**
 * Banner não-destrutivo exibido após downgrade quando a quantidade de servidores
 * ativos ultrapassa a cota assinada na licença atual.
 */
export const ServerQuotaExceededBanner: React.FC<ServerQuotaExceededBannerProps> = ({
  quota,
  onSyncLicense,
  onManageServers,
}) => {
  const [syncing, setSyncing] = useState(false);

  if (!quota || !quota.quota_exceeded || (quota.excess_servers_count ?? 0) <= 0) {
    return null;
  }

  const excessCount = quota.excess_servers_count ?? Math.max(0, quota.servers_used - quota.max_servers);
  const handleSync = async () => {
    if (!onSyncLicense || syncing) return;
    setSyncing(true);
    try {
      await onSyncLicense();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="server-quota-exceeded-banner"
      className="shrink-0 border-b border-studio-warning/35 bg-studio-warning/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle className="h-4 w-4 text-studio-warning shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-studio-primary leading-snug">
            Cota de servidores excedida em {excessCount}{" "}
            {excessCount === 1 ? "servidor" : "servidores"} ({quota.servers_used} ativos de{" "}
            {quota.max_servers} permitidos em {quota.plan_label || "seu plano"}).
          </p>
          <p className="text-[11.5px] text-studio-secondary leading-snug">
            Nenhum dado, criativo ou arquivo foi apagado. Pause os servidores excedentes ou atualize seu plano para criar novos.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {onSyncLicense && (
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1.5 text-[11.5px] font-medium text-studio-primary hover:bg-studio-control-hover disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            <span>{syncing ? "Sincronizando..." : "Sincronizar licença"}</span>
          </button>
        )}
        {onManageServers && (
          <button
            type="button"
            onClick={onManageServers}
            className="inline-flex items-center gap-1.5 rounded-lg bg-studio-warning px-3 py-1.5 text-[11.5px] font-semibold text-studio-frame hover:opacity-90 transition-opacity"
          >
            <Server className="h-3.5 w-3.5" />
            <span>Gerenciar servidores</span>
          </button>
        )}
      </div>
    </div>
  );
};

export const LicenseNoticeToast: React.FC<{
  notice: { title: string; message: string; isError?: boolean } | null;
  onDismiss: () => void;
}> = ({ notice, onDismiss }) => {
  if (!notice) return null;
  return (
    <div
      aria-live="polite"
      className={`fixed bottom-4 left-16 z-50 w-80 rounded-xl bg-studio-surface border p-3.5 shadow-studio-dialog space-y-1.5 ${
        notice.isError ? "border-studio-danger/45" : "border-studio-info/45"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12.5px] font-semibold text-studio-primary leading-snug">{notice.title}</p>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[11px] text-studio-muted hover:text-studio-primary"
        >
          Fechar
        </button>
      </div>
      <p className="text-[11.5px] text-studio-secondary leading-snug">{notice.message}</p>
    </div>
  );
};

export const StudioTopBanners: React.FC<{
  quota: ServerQuotaSummary | null;
  whatsNew: WhatsNewReleaseInfo | null;
  updateStatus: UpdateStatusSnapshot | null;
  onProvidersUpdated: (list: ProvedorStatusInfo[]) => void;
  onOpenUpdatesSettings: () => void;
  onSyncLicense: () => Promise<void> | void;
  onManageServers: () => void;
}> = ({
  quota,
  whatsNew,
  updateStatus,
  onProvidersUpdated,
  onOpenUpdatesSettings,
  onSyncLicense,
  onManageServers,
}) => (
  <>
    <ProviderCliUpdateBanner onProvidersUpdated={onProvidersUpdated} />
    <VersionWhatsNewBanner
      whatsNew={whatsNew}
      currentVersion={updateStatus?.current_version ?? whatsNew?.versao_atual ?? null}
      onOpenUpdatesSettings={onOpenUpdatesSettings}
    />
    <ServerQuotaExceededBanner
      quota={quota}
      onSyncLicense={onSyncLicense}
      onManageServers={onManageServers}
    />
  </>
);
