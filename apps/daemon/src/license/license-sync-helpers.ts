import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  LicenseActivationStatus,
  LicenseCertificate,
  LicenseDeviceRecord,
  LicenseMigrationNotice,
  LicensePayload,
  LicenseStatusCode,
} from "@criativo/contracts";
import { formatMaskedLicenseKey, getPlanLimits } from "@criativo/contracts";
import { verifyLicenseCertificate } from "@criativo/contracts/license-crypto-node";
import type { MachineFingerprint } from "./machine-id.ts";

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;
export const QUOTA_SYNC_COOLDOWN_MS = 15_000;

export function resolveHeartbeatIntervalMs(): number {
  const raw = Number(process.env.CRIATIVO_LICENSE_SYNC_INTERVAL_MS);
  if (Number.isFinite(raw) && raw >= 1000) {
    return Math.round(raw);
  }
  return DEFAULT_HEARTBEAT_INTERVAL_MS;
}

export function readPackageVersion(productRoot?: string): string {
  const candidates = [
    productRoot ? join(productRoot, "produto.json") : null,
    process.env.CRIATIVO_PRODUCT_ROOT ? join(process.env.CRIATIVO_PRODUCT_ROOT, "produto.json") : null,
    join(process.cwd(), "produto.json"),
  ].filter((p): p is string => Boolean(p));

  for (const file of candidates) {
    try {
      const raw = readFileSync(file, "utf8");
      const parsed = JSON.parse(raw) as { versao?: string };
      if (parsed.versao) return parsed.versao;
    } catch {
      // tenta próximo candidato
    }
  }
  return "1.0.0";
}

export function defaultBypassMode(options: { enforceLicense?: boolean; bypassForTests?: boolean }): boolean {
  if (options.enforceLicense === true) return false;
  if (typeof options.bypassForTests === "boolean") return options.bypassForTests;
  if (process.env.CRIATIVO_ENFORCE_LICENSE === "1") return false;
  const isPackagedProd =
    process.env.CRIATIVO_PACKAGED === "1" ||
    (process.env.NODE_ENV === "production" && !process.env.NODE_TEST_CONTEXT);
  if (isPackagedProd) return false;
  if (process.env.CRIATIVO_LICENSE_BYPASS_TEST === "1") return true;
  const isNodeTestRunner =
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.argv.some((arg) => arg.includes("--test"));
  return isNodeTestRunner || process.env.NODE_ENV === "test";
}

export interface BuildLicenseStatusInput {
  cert: LicenseCertificate | null;
  devices: LicenseDeviceRecord[];
  serversUsed: number;
  pausedServersCount: number;
  remoteRevokeCode: LicenseStatusCode | null;
  remoteRevokeMessage: string | null;
  bypassForTests: boolean;
  isPeerDelegated: boolean;
  publicKeyPem: string;
  fingerprint: MachineFingerprint;
  appVersion: string;
  hubBaseUrl: string;
  lastSyncedAt: string | null;
  lastMigration: LicenseMigrationNotice | null;
}

export function buildLicenseStatusSnapshot(input: BuildLicenseStatusInput): LicenseActivationStatus {
  const {
    cert,
    devices,
    serversUsed,
    pausedServersCount,
    remoteRevokeCode,
    remoteRevokeMessage,
    bypassForTests,
    isPeerDelegated,
    publicKeyPem,
    fingerprint,
    appVersion,
    hubBaseUrl,
    lastSyncedAt,
    lastMigration,
  } = input;

  if (remoteRevokeCode) {
    const limitsRev = cert ? getPlanLimits(cert.payload.plan_tier, cert.payload) : null;
    return {
      valid: false,
      status_code: remoteRevokeCode,
      plan_tier: cert?.payload.plan_tier ?? null,
      plan_label: limitsRev ? limitsRev.nome_exibicao : "Licença Revogada / Bloqueada",
      customer_email: cert?.payload.customer_email,
      masked_key: cert ? formatMaskedLicenseKey(cert.payload.license_key) : undefined,
      max_servers: limitsRev?.max_servers ?? cert?.payload.max_servers ?? 0,
      base_max_servers: limitsRev?.base_max_servers,
      extra_servers: limitsRev?.extra_servers,
      servers_used: serversUsed,
      paused_servers_count: pausedServersCount,
      quota_exceeded: false,
      excess_servers_count: 0,
      max_machines: limitsRev?.max_machines ?? cert?.payload.max_machines ?? 0,
      machines_used: devices.length,
      upgrades: [],
      last_synced_at: lastSyncedAt ?? undefined,
      devices,
      message:
        remoteRevokeMessage ??
        "Sua licença foi revogada ou desconectada pelo servidor central.",
      hub_url: hubBaseUrl,
    };
  }

  if (!cert) {
    if (bypassForTests) {
      const limits = getPlanLimits("agencia_ilimitada");
      return {
        valid: true,
        status_code: "active",
        plan_tier: "agencia_ilimitada",
        plan_label: "Modo Teste Integrado",
        max_servers: limits.max_servers,
        base_max_servers: limits.base_max_servers,
        extra_servers: 0,
        servers_used: serversUsed,
        paused_servers_count: pausedServersCount,
        quota_exceeded: false,
        excess_servers_count: 0,
        max_machines: limits.max_machines,
        machines_used: 1,
        upgrades: [],
        offline_days_remaining: 7,
        devices: [
          {
            machine_id: fingerprint.machineId,
            hostname: fingerprint.hostname,
            os_platform: fingerprint.osPlatform,
            app_version: appVersion,
            first_activated_at: new Date().toISOString(),
            last_heartbeat_at: new Date().toISOString(),
            is_current_machine: true,
          },
        ],
        hub_url: hubBaseUrl,
      };
    }

    return {
      valid: false,
      status_code: "missing",
      plan_tier: null,
      plan_label: "Nenhuma licença ativada",
      max_servers: 0,
      base_max_servers: 0,
      extra_servers: 0,
      servers_used: serversUsed,
      paused_servers_count: pausedServersCount,
      quota_exceeded: false,
      excess_servers_count: 0,
      max_machines: 0,
      machines_used: 0,
      upgrades: [],
      devices: [],
      message: "Informe seu e-mail de compra e chave de licença para ativar o CriativoOS.",
      hub_url: hubBaseUrl,
    };
  }

  const check = verifyLicenseCertificate(
    cert,
    publicKeyPem,
    isPeerDelegated ? undefined : { expectedMachineId: fingerprint.machineId },
  );
  const limits = getPlanLimits(cert.payload.plan_tier, cert.payload);
  const quotaExceeded = check.valid && limits.max_servers >= 0 && serversUsed > limits.max_servers;
  const excessCount =
    check.valid && limits.max_servers >= 0 ? Math.max(0, serversUsed - limits.max_servers) : 0;

  return {
    valid: check.valid,
    status_code: check.status_code,
    plan_tier: cert.payload.plan_tier,
    plan_label: limits.nome_exibicao,
    customer_email: cert.payload.customer_email,
    masked_key: formatMaskedLicenseKey(cert.payload.license_key),
    max_servers: limits.max_servers,
    base_max_servers: limits.base_max_servers,
    extra_servers: limits.extra_servers,
    servers_used: serversUsed,
    paused_servers_count: pausedServersCount,
    quota_exceeded: quotaExceeded,
    excess_servers_count: excessCount,
    max_machines: limits.max_machines,
    machines_used: Math.max(1, devices.length),
    upgrades: check.valid ? cert.payload.upgrades : [],
    last_verified_at: cert.payload.last_verified_at,
    last_synced_at: lastSyncedAt ?? undefined,
    grace_until: cert.payload.grace_until,
    offline_days_remaining: check.offline_days_remaining,
    migrated_from_key: cert.payload.migrated_from_key ?? lastMigration?.old_key ?? null,
    last_migration: lastMigration,
    devices,
    message: check.reason,
    hub_url: hubBaseUrl,
  };
}

export function detectLicenseSyncChanges(options: {
  prevPayload: LicensePayload;
  nextPayload: LicensePayload;
  currentLicenseKeyResp?: string;
  migratedFromKeyResp?: string | null;
  syncedAtIso: string;
}): {
  migrated: boolean;
  shouldSyncPeers: boolean;
  migrationNotice: LicenseMigrationNotice | null;
} {
  const { prevPayload, nextPayload, currentLicenseKeyResp, migratedFromKeyResp, syncedAtIso } = options;
  const keyChanged =
    nextPayload.license_key !== prevPayload.license_key ||
    (typeof currentLicenseKeyResp === "string" && currentLicenseKeyResp !== prevPayload.license_key);
  const planChanged = nextPayload.plan_tier !== prevPayload.plan_tier;
  const limitsChanged =
    nextPayload.max_servers !== prevPayload.max_servers ||
    (nextPayload.extra_servers ?? 0) !== (prevPayload.extra_servers ?? 0) ||
    nextPayload.max_machines !== prevPayload.max_machines;
  const upgradesChanged =
    JSON.stringify(nextPayload.upgrades) !== JSON.stringify(prevPayload.upgrades);

  const migrated = keyChanged || planChanged || Boolean(migratedFromKeyResp);
  const limits = getPlanLimits(nextPayload.plan_tier, nextPayload);
  const migrationNotice = migrated
    ? {
        old_key: formatMaskedLicenseKey(migratedFromKeyResp || prevPayload.license_key),
        new_key: formatMaskedLicenseKey(nextPayload.license_key),
        old_plan: prevPayload.plan_tier,
        new_plan: nextPayload.plan_tier,
        new_plan_label: limits.nome_exibicao,
        migrated_at: syncedAtIso,
      }
    : null;

  return {
    migrated,
    shouldSyncPeers: keyChanged || planChanged || limitsChanged || upgradesChanged,
    migrationNotice,
  };
}
