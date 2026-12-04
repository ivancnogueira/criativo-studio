import React, { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, CheckCircle2, ExternalLink, Loader2, Sparkles } from "lucide-react";
import type { UpdateStatusSnapshot } from "@criativo/contracts";
import { triggerUpdateBeam } from "./update-beam-effect";
import { buildChangelogAnchorUrl, openExternalChangelogUrl } from "./VersionWhatsNewBanner";

function formatMbShort(bytes?: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function formatDownloadTelemetry(status: UpdateStatusSnapshot): string {
  const pct = Math.round(status.progress_percent ?? 0);
  const doneMb = formatMbShort(status.downloaded_bytes);
  const totalMb = formatMbShort(status.total_bytes);
  const speedMb =
    status.bytes_per_second && status.bytes_per_second > 0
      ? `${(status.bytes_per_second / (1024 * 1024)).toFixed(1).replace(".", ",")} MB/s`
      : null;

  const parts = [`Baixando (${pct}%)`];
  if (doneMb && totalMb) parts.push(`${doneMb} / ${totalMb}`);
  else if (doneMb) parts.push(doneMb);
  if (speedMb) parts.push(speedMb);
  return `${parts.join(" · ")}...`;
}

export interface UpdateNotificationBannerProps {
  status: UpdateStatusSnapshot | null;
  applying?: boolean;
  onApplyUpdate?: () => void;
  onForceRestart?: () => void;
  onOpenDetails?: () => void;
}

export const UpdateNotificationBanner: React.FC<UpdateNotificationBannerProps> = ({
  status,
  applying = false,
  onApplyUpdate,
  onForceRestart,
  onOpenDetails,
}) => {
  const actionBtnRef = useRef<HTMLButtonElement | null>(null);
  const downloadBeamVersionRef = useRef<string | null>(null);
  const [restarting, setRestarting] = useState(false);

  const isInProgress =
    applying ||
    status?.state === "downloading" ||
    status?.state === "verifying" ||
    status?.state === "applying";
  const isWaitingIdle = status?.state === "waiting_idle";
  const isReady = status?.state === "ready_to_restart";
  const show = Boolean(status) && (Boolean(status?.update_available) || isInProgress || isWaitingIdle || isReady);
  const targetVersion = status?.latest_version || status?.current_version || "";

  useEffect(() => {
    if (status?.state === "error" || status?.state === "up_to_date") {
      setRestarting(false);
    }
  }, [status?.state]);

  // Animação radial focada ao surgir atualização disponível/pronta ou iniciar download
  useEffect(() => {
    if (!show || !targetVersion) return;

    if (status?.update_available || isReady) {
      let seen = false;
      const seenKey = `criativo:update-beam-seen:${targetVersion}`;
      try {
        seen = sessionStorage.getItem(seenKey) === "1";
        if (!seen) sessionStorage.setItem(seenKey, "1");
      } catch {
        // ignora ambientes sem sessionStorage
      }
      if (!seen) {
        const raf = requestAnimationFrame(() => {
          void triggerUpdateBeam(actionBtnRef.current, "in");
        });
        return () => cancelAnimationFrame(raf);
      }
    }

    if (status?.state === "downloading" && downloadBeamVersionRef.current !== targetVersion) {
      downloadBeamVersionRef.current = targetVersion;
      const raf = requestAnimationFrame(() => {
        void triggerUpdateBeam(actionBtnRef.current, "in");
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [show, isReady, status?.update_available, status?.state, targetVersion]);

  if (!status || !show) return null;

  const handleActionClick = () => {
    const btn = actionBtnRef.current;
    if (isWaitingIdle && onForceRestart) {
      setRestarting(true);
      void triggerUpdateBeam(btn, "out");
      onForceRestart();
      return;
    }
    if (isReady && onApplyUpdate) {
      setRestarting(true);
      const beamPromise = triggerUpdateBeam(btn, "out");
      const hold = new Promise<void>((r) => setTimeout(r, 380));
      void Promise.race([beamPromise, hold]).then(() => {
        onApplyUpdate();
      });
      return;
    }
    void triggerUpdateBeam(btn, "out");
    onApplyUpdate?.();
  };

  return (
    <div
      role="status"
      aria-label="Atualização disponível"
      className={`mx-2.5 mb-2 rounded-xl bg-studio-surface border p-3 text-studio-primary transition-all duration-300 ${
        status.update_available || isReady
          ? "border-studio-accent/45 shadow-studio-popover"
          : "border-studio-success/35 shadow-studio-popover"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold text-studio-primary">
          {isReady ? (
            <CheckCircle2 className="h-4 w-4 text-studio-success shrink-0" />
          ) : (
            <Sparkles className="h-4 w-4 text-studio-success shrink-0" />
          )}
          <span>
            {restarting
              ? `Atualizando v${targetVersion}...`
              : isWaitingIdle
                ? `Atualização v${targetVersion} aguardando ociosidade`
                : isReady
                  ? `Nova versão v${targetVersion} pronta`
                  : `Nova versão v${targetVersion}`}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {targetVersion && (
            <button
              type="button"
              onClick={() => openExternalChangelogUrl(buildChangelogAnchorUrl(targetVersion))}
              className="inline-flex items-center gap-0.5 text-[11px] text-studio-accent hover:text-studio-primary underline underline-offset-2"
            >
              <span>Changelog</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </button>
          )}
          {onOpenDetails && (
            <button
              type="button"
              onClick={onOpenDetails}
              className="text-[11px] text-studio-muted hover:text-studio-primary underline underline-offset-2 shrink-0"
            >
              Notas
            </button>
          )}
        </div>
      </div>

      <p className="mt-1 text-[11px] text-studio-secondary leading-snug">
        {restarting
          ? "Abrindo instalador nativo, atualizando e reiniciando automaticamente..."
          : isWaitingIdle
            ? "Aguardando a conclusão da tarefa atual antes de reiniciar e atualizar."
            : isReady
              ? "Atualização baixada e validada. Clique abaixo para reiniciar e atualizar."
              : isInProgress
                ? status.state === "verifying"
                  ? "Validando assinatura SHA-256 do pacote..."
                  : status.state === "applying"
                    ? "Preparando instalação mantendo seus dados protegidos..."
                    : formatDownloadTelemetry(status)
                : "Clique para baixar, atualizar e reiniciar automaticamente mantendo seus dados seguros."}
      </p>

      {!restarting && !isInProgress && status.changelog_markdown && (
        <p className="mt-1.5 line-clamp-2 rounded-md border border-studio bg-studio-canvas px-2 py-1 text-[10.5px] text-studio-secondary leading-snug">
          {status.changelog_markdown}
        </p>
      )}

      {isInProgress && (
        <div className="mt-2 h-1.5 w-full rounded-full bg-studio-control overflow-hidden">
          <div
            className="h-full rounded-full bg-studio-success transition-all duration-200"
            style={{ width: `${Math.min(100, Math.max(4, status.progress_percent))}%` }}
          />
        </div>
      )}

      <button
        ref={actionBtnRef}
        type="button"
        disabled={isInProgress || restarting}
        onClick={handleActionClick}
        className="mt-2.5 w-full rounded-lg bg-studio-success hover:opacity-90 active:scale-[0.97] disabled:opacity-60 text-white dark:text-[#081A0F] py-1.5 px-2.5 text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all"
      >
        {restarting ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Reiniciando e atualizando...</span>
          </>
        ) : isWaitingIdle ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Reiniciar para atualizar (forçar)</span>
          </>
        ) : isInProgress ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Baixando ({Math.round(status.progress_percent ?? 0)}%)...</span>
          </>
        ) : isReady ? (
          <>
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Reiniciar para atualizar</span>
          </>
        ) : (
          <>
            <ArrowUpCircle className="h-3.5 w-3.5" />
            <span>Atualizar agora</span>
          </>
        )}
      </button>
    </div>
  );
};
