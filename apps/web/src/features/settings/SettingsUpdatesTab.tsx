import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { UpdateStatusSnapshot, WhatsNewReleaseInfo } from "@criativo/contracts";
import { daemonApi } from "../../services/websocket-client";
import { WhatsNewPanel } from "./StorageUsageBar";
import { buildChangelogAnchorUrl, openExternalChangelogUrl } from "../updates/VersionWhatsNewBanner";

function formatUpdateTelemetryLine(status: UpdateStatusSnapshot): string {
  const pct = Math.round(status.progress_percent ?? 0);
  const fmtMb = (b?: number | null) =>
    b && Number.isFinite(b) && b > 0 ? `${(b / (1024 * 1024)).toFixed(1).replace(".", ",")} MB` : null;
  const done = fmtMb(status.downloaded_bytes);
  const total = fmtMb(status.total_bytes);
  const speed =
    status.bytes_per_second && status.bytes_per_second > 0
      ? `${(status.bytes_per_second / (1024 * 1024)).toFixed(1).replace(".", ",")} MB/s`
      : null;

  if (status.state === "verifying") return `Validando SHA-256 (${pct}%)...`;
  if (status.state === "applying") return `Preparando instalador (${pct}%)...`;
  const parts = [`Baixando (${pct}%)`];
  if (done && total) parts.push(`${done} / ${total}`);
  else if (done) parts.push(done);
  if (speed) parts.push(speed);
  return parts.join(" · ");
}

export interface SettingsUpdatesTabProps {
  updateStatus: UpdateStatusSnapshot | null;
  whatsNew: WhatsNewReleaseInfo | null;
  activeServerName?: string;
  onCheckUpdates?: () => Promise<void>;
  onApplyUpdate?: () => Promise<void>;
  onRestartForUpdate?: () => Promise<void>;
  onInstallWhenIdle?: () => Promise<void>;
}

export const SettingsUpdatesTab: React.FC<SettingsUpdatesTabProps> = ({
  updateStatus,
  whatsNew,
  activeServerName = "Servidor Principal",
  onCheckUpdates,
  onApplyUpdate,
  onRestartForUpdate,
  onInstallWhenIdle,
}) => {
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [waitingIdleClick, setWaitingIdleClick] = useState(false);
  const [savingAutoDl, setSavingAutoDl] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const isDownloadingOrApplying =
    updateStatus?.state === "downloading" ||
    updateStatus?.state === "verifying" ||
    updateStatus?.state === "applying";

  const isLicenseBlocked = updateStatus?.state === "license_blocked";
  const isWaitingIdle = updateStatus?.state === "waiting_idle";
  const isReadyToRestart = updateStatus?.state === "ready_to_restart";
  const hasUpdate = Boolean(updateStatus?.update_available) && !isLicenseBlocked;
  const hasError =
    Boolean(erro || updateStatus?.error_message || updateStatus?.state === "error") &&
    !isLicenseBlocked;
  const autoDownloadEnabled = updateStatus?.auto_download_enabled !== false;

  const handleCheck = async () => {
    if (!onCheckUpdates || checking) return;
    setChecking(true);
    setErro(null);
    try {
      await onCheckUpdates();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao verificar atualizações.");
    } finally {
      setChecking(false);
    }
  };

  const handleApply = async () => {
    if ((isReadyToRestart || isWaitingIdle) && onRestartForUpdate) {
      if (applying) return;
      setApplying(true);
      setErro(null);
      try {
        await onRestartForUpdate();
      } catch (err) {
        setErro(err instanceof Error ? err.message : "Erro ao reiniciar aplicativo.");
        setApplying(false);
      }
      return;
    }
    if (!onApplyUpdate || applying) return;
    setApplying(true);
    setErro(null);
    try {
      await onApplyUpdate();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao aplicar atualização.");
    } finally {
      setApplying(false);
    }
  };

  const handleInstallIdle = async () => {
    if (!onInstallWhenIdle || waitingIdleClick) return;
    setWaitingIdleClick(true);
    setErro(null);
    try {
      await onInstallWhenIdle();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao agendar reinício.");
    } finally {
      setWaitingIdleClick(false);
    }
  };

  const handleToggleAutoDownload = async () => {
    if (savingAutoDl) return;
    setSavingAutoDl(true);
    setErro(null);
    try {
      await daemonApi.atualizarPreferenciasAtualizacao(!autoDownloadEnabled);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Falha ao salvar preferência de download.");
    } finally {
      setSavingAutoDl(false);
    }
  };

  const currentVersion = updateStatus?.current_version ?? whatsNew?.versao_atual ?? "1.0.0";
  const upcomingUpdate =
    updateStatus?.latest_version &&
    (hasUpdate || isReadyToRestart) &&
    updateStatus.latest_version !== currentVersion
      ? {
          version: updateStatus.latest_version,
          markdown: updateStatus.changelog_markdown ?? null,
          readyToRestart: isReadyToRestart,
        }
      : null;

  return (
    <div className="space-y-5 text-studio-primary">
      <div className="relative overflow-hidden rounded-2xl bg-studio-native-canvas border border-studio shadow-studio-card p-5 space-y-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 h-56 w-56 rounded-full bg-studio-accent/10 blur-[75px]"
        />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-studio-accent" />
              <h3 className="text-[15px] font-semibold text-studio-primary">
                Atualizações do CriativoOS
              </h3>
            </div>
            <p className="text-[12.5px] text-studio-muted flex items-center gap-1.5">
              <Server className="h-3.5 w-3.5 text-studio-dim" />
              <span>
                Alvo conectado: <strong className="text-studio-primary">{activeServerName}</strong> · Versão instalada{" "}
                <code className="rounded-md border border-studio-accent/35 bg-studio-accent/10 px-1.5 py-0.5 font-mono text-[11.5px] font-bold text-studio-accent">
                  v{currentVersion}
                </code>
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openExternalChangelogUrl(buildChangelogAnchorUrl(currentVersion))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-accent/35 bg-studio-accent/10 hover:bg-studio-accent/20 px-3.5 py-2 text-[12.5px] font-semibold text-studio-accent transition"
            >
              <span>Changelog</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              disabled={checking || isDownloadingOrApplying}
              onClick={() => void handleCheck()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface hover:bg-studio-control-hover px-3.5 py-2 text-[12.5px] font-medium text-studio-primary transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
              <span>{checking ? "Verificando..." : "Verificar atualizações"}</span>
            </button>

            {(hasUpdate || isDownloadingOrApplying || isReadyToRestart || isWaitingIdle) && (
              <button
                type="button"
                disabled={isDownloadingOrApplying || (applying && !isReadyToRestart)}
                onClick={() => void handleApply()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-accent hover:opacity-90 px-4 py-2 text-[12.5px] font-bold text-studio-on-accent shadow-studio-card transition disabled:opacity-60"
              >
                {isDownloadingOrApplying ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Baixando ({Math.round(updateStatus?.progress_percent ?? 0)}%)</span>
                  </>
                ) : isReadyToRestart || isWaitingIdle ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Reiniciar para atualizar</span>
                  </>
                ) : (
                  <>
                    <ArrowUpCircle className="h-3.5 w-3.5" />
                    <span>Atualizar agora (v{updateStatus?.latest_version})</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Estado e progresso */}
        {isLicenseBlocked ? (
          <div className="relative z-10 rounded-xl bg-studio-warning/10 border border-studio-warning/30 p-3.5 flex items-start gap-2.5 text-[12.5px] text-studio-secondary">
            <AlertTriangle className="h-4 w-4 text-studio-warning shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-studio-primary">Atualizações bloqueadas pela licença</p>
              <p className="mt-0.5">
                {updateStatus?.error_message ||
                  "É necessário manter uma licença ativa na aba Licença & Plano para baixar novas versões."}
              </p>
            </div>
          </div>
        ) : isReadyToRestart || isWaitingIdle ? (
          <div className="relative z-10 rounded-xl bg-studio-success/10 border border-studio-success/30 p-3.5 space-y-2.5 text-[12.5px] text-studio-secondary">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-studio-success shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-studio-primary">
                    CriativoOS v{updateStatus?.latest_version} está pronta. Reinicie para aplicar.
                  </p>
                  <p className="mt-0.5 text-[12px]">
                    {isWaitingIdle
                      ? "Aguardando ociosidade dos agentes para iniciar o instalador automaticamente."
                      : "O instalador nativo atualizará o app mantendo seus dados intactos e reabrirá em seguida."}
                  </p>
                </div>
              </div>
              {onInstallWhenIdle && !isWaitingIdle && (
                <button
                  type="button"
                  disabled={waitingIdleClick}
                  onClick={() => void handleInstallIdle()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-surface hover:bg-studio-control-hover px-3 py-1.5 text-[12px] font-medium text-studio-primary transition disabled:opacity-50"
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>{waitingIdleClick ? "Agendando..." : "Instalar quando ocioso"}</span>
                </button>
              )}
            </div>
          </div>
        ) : isDownloadingOrApplying && updateStatus ? (
          <div className="relative z-10 rounded-xl bg-studio-surface border border-studio p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="font-semibold text-studio-primary">
                Baixando CriativoOS v{updateStatus.latest_version}
              </span>
              <span className="font-mono text-[11.5px] text-studio-accent">
                {formatUpdateTelemetryLine(updateStatus)}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-studio-control overflow-hidden">
              <div
                className="h-full rounded-full bg-studio-accent transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(4, updateStatus.progress_percent ?? 4))}%` }}
              />
            </div>
          </div>
        ) : hasUpdate ? (
          <div className="relative z-10 rounded-xl bg-studio-surface border border-studio p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="font-semibold text-studio-primary">
                Atualização disponível: v{updateStatus?.latest_version}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-studio-accent/15 text-studio-accent font-medium">
                Verificação SHA-256 obrigatória
              </span>
            </div>
            {updateStatus?.changelog_markdown && (
              <pre className="whitespace-pre-wrap text-[12px] text-studio-secondary font-sans leading-relaxed">
                {updateStatus.changelog_markdown}
              </pre>
            )}
          </div>
        ) : hasError ? (
          <div className="relative z-10 rounded-xl bg-studio-danger/10 border border-studio-danger/30 p-3.5 flex items-start gap-2.5 text-[12px] text-studio-danger">
            <AlertTriangle className="h-4 w-4 text-studio-danger shrink-0 mt-0.5" />
            <span>{erro || updateStatus?.error_message || "Falha ao consultar servidor de atualizações."}</span>
          </div>
        ) : (
          <div className="relative z-10 rounded-xl bg-studio-surface border border-studio p-3 text-[12.5px] text-studio-secondary flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-studio-success shrink-0" />
            <span>
              Você já está usando a versão mais recente (v{currentVersion}).
            </span>
          </div>
        )}

        <div className="relative z-10 flex items-center justify-between gap-3 rounded-xl bg-studio-surface border border-studio px-3.5 py-2.5">
          <div>
            <p className="text-[12.5px] font-medium text-studio-primary">
              Baixar atualizações automaticamente
            </p>
            <p className="text-[11px] text-studio-muted">
              Baixa novas versões em segundo plano assim que estiverem disponíveis.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoDownloadEnabled}
            aria-label="Baixar atualizações automaticamente"
            disabled={savingAutoDl}
            onClick={() => void handleToggleAutoDownload()}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              autoDownloadEnabled ? "bg-studio-info" : "bg-studio-control-active"
            } disabled:opacity-60`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                autoDownloadEnabled ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        <div className="relative z-10 rounded-xl bg-studio-inset border border-studio p-3 text-[11.5px] text-studio-muted flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-studio-accent shrink-0" />
          <span>
            Blindagem de dados: atualizações substituem apenas os binários do CriativoOS, preservando 100% dos arquivos da marca, `.env`, banco SQLite e servidores conectados.
          </span>
        </div>
      </div>

      <WhatsNewPanel
        whatsNew={whatsNew}
        hideSummaryHeader
        currentVersionOverride={currentVersion}
        upcomingUpdate={upcomingUpdate}
        onCheckUpdates={handleCheck}
      />
    </div>
  );
};
