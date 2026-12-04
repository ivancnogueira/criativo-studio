import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatMaskedLicenseKey,
  type LicenseActivationStatus,
  type ServerQuotaSummary,
  type StudioServerRecord,
} from "@criativo/contracts";
import { daemonApi } from "../services/websocket-client";

const AUTO_SYNC_COOLDOWN_MS = 60_000;

export interface LicenseAutoSyncNotice {
  id: string;
  title: string;
  message: string;
}

export interface UseLicenseAutoSyncOptions {
  enabled: boolean;
  licenseStatus: LicenseActivationStatus | null;
  onLicenseApplied: (next: LicenseActivationStatus) => void;
  onServersApplied?: (servers: StudioServerRecord[], quota: ServerQuotaSummary | null) => void;
  onHydrate?: () => Promise<void>;
}

/**
 * Sincroniza silenciosamente a licença ao retornar foco à janela (cooldown 60s),
 * atualizando UI/módulos e exibindo aviso discreto em caso de migração/upgrade/extras.
 */
export function useLicenseAutoSync(options: UseLicenseAutoSyncOptions) {
  const { enabled, licenseStatus, onLicenseApplied, onServersApplied, onHydrate } = options;
  const [notice, setNotice] = useState<LicenseAutoSyncNotice | null>(null);
  const lastAttemptRef = useRef<number>(0);
  const inflightRef = useRef<boolean>(false);
  const statusRef = useRef<LicenseActivationStatus | null>(licenseStatus);
  statusRef.current = licenseStatus;
  const onLicenseAppliedRef = useRef(onLicenseApplied);
  onLicenseAppliedRef.current = onLicenseApplied;
  const onServersAppliedRef = useRef(onServersApplied);
  onServersAppliedRef.current = onServersApplied;
  const onHydrateRef = useRef(onHydrate);
  onHydrateRef.current = onHydrate;

  const triggerSync = useCallback(
    async (force = false) => {
      if (!enabled || inflightRef.current) return;
      const now = Date.now();
      if (!force && now - lastAttemptRef.current < AUTO_SYNC_COOLDOWN_MS) return;

      lastAttemptRef.current = now;
      inflightRef.current = true;
      const prev = statusRef.current;

      try {
        const res = await daemonApi.syncLicenseNow();
        const next = res.license;
        if (!next) return;

        onLicenseAppliedRef.current(next);

        const changed =
          !prev ||
          prev.plan_tier !== next.plan_tier ||
          prev.max_servers !== next.max_servers ||
          (prev.extra_servers ?? 0) !== (next.extra_servers ?? 0) ||
          prev.masked_key !== next.masked_key ||
          prev.upgrades.join(",") !== next.upgrades.join(",") ||
          prev.valid !== next.valid;

        if (changed) {
          const srvSnap = await daemonApi.listarServidores().catch(() => null);
          if (srvSnap) {
            onServersAppliedRef.current?.(srvSnap.servers, srvSnap.quota);
          }
          await onHydrateRef.current?.();

          if (prev) {
            const title = res.migrated
              ? `Licença atualizada: ${next.plan_label}`
              : "Limites de licença atualizados";
            const srvLabel = next.max_servers < 0 ? "Ilimitado" : `${next.max_servers} servidores`;
            const message = res.last_migration
              ? `Plano ${next.plan_label} ativo (${srvLabel}). Chave atual: ${next.masked_key ?? formatMaskedLicenseKey(res.last_migration.new_key)}.`
              : `Cota atualizada para ${next.plan_label} (${srvLabel}).`;
            setNotice({ id: `lic-sync-${now}`, title, message });
          }
        }
      } catch {
        // Silencioso se offline ou Daemon ocupado
      } finally {
        inflightRef.current = false;
      }
    },
    [enabled],
  );

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void triggerSync(false);
      }
    };
    const handleFocus = () => {
      void triggerSync(false);
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, triggerSync]);

  useEffect(() => {
    if (!notice || typeof window === "undefined") return;
    const t = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(t);
  }, [notice]);

  return {
    notice,
    dismissNotice: () => setNotice(null),
    triggerSync,
  };
}
