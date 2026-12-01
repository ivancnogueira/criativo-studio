import type {
  LicenseActivationStatus,
  ServerConnectionKind,
  ServerQuotaSummary,
  StudioServerRecord,
} from "@criativo/contracts";
import { getPlanLimits } from "@criativo/contracts";

export class ServerQuotaExceededError extends Error {
  readonly statusCode = 403;
  readonly code = "server_quota_exceeded";
  readonly quota: ServerQuotaSummary;

  constructor(message: string, quota: ServerQuotaSummary) {
    super(message);
    this.name = "ServerQuotaExceededError";
    this.quota = quota;
  }
}

function isPausedServer(server: StudioServerRecord): boolean {
  return server.is_paused === true || server.status === "paused";
}

export function evaluateServerQuota(
  licenseStatus: LicenseActivationStatus,
  servers: StudioServerRecord[],
  _requestedKind?: Exclude<ServerConnectionKind, "primary">,
): ServerQuotaSummary {
  const ownedServers = servers.filter((s) => s.kind !== "joined");
  const pausedServersCount = ownedServers.filter((s) => isPausedServer(s)).length;
  const activeOwned = ownedServers.filter((s) => !isPausedServer(s));
  const localUsed = activeOwned.filter((s) => s.kind === "primary" || s.kind === "local_child").length;
  const remoteUsed = activeOwned.filter((s) => s.kind === "remote_vps").length;
  const serversUsed = activeOwned.length;

  const planTier = licenseStatus.plan_tier;
  if (!licenseStatus.valid || !planTier) {
    return {
      allowed: false,
      plan_label: licenseStatus.plan_label || "Sem licença",
      servers_used: serversUsed,
      paused_servers_count: pausedServersCount,
      max_servers: 0,
      base_max_servers: 0,
      extra_servers: 0,
      quota_exceeded: false,
      excess_servers_count: 0,
      multimarca_allowed: false,
      local_used: localUsed,
      max_local_servers: 0,
      remote_used: remoteUsed,
      max_remote_servers: 0,
      reason: "Licença ativa necessária para gerenciar servidores.",
    };
  }

  const limits = getPlanLimits(planTier, licenseStatus);
  const isUnlimitedTotal = limits.max_servers < 0;
  const quotaExceeded = !isUnlimitedTotal && serversUsed > limits.max_servers;
  const excessServersCount = !isUnlimitedTotal ? Math.max(0, serversUsed - limits.max_servers) : 0;
  const withinTotal = isUnlimitedTotal || serversUsed < limits.max_servers;

  let reason: string | undefined;
  if (!withinTotal) {
    if (quotaExceeded) {
      reason = `Cota excedida: ${serversUsed} servidores ativos para o limite de ${limits.max_servers} no plano ${limits.nome_exibicao}. Pause ${excessServersCount} servidor(es) ou faça upgrade.`;
    } else {
      reason = `Limite unificado de ${limits.max_servers} servidores atingido no plano ${limits.nome_exibicao} (${serversUsed}/${limits.max_servers} em uso).`;
    }
  }

  return {
    allowed: withinTotal,
    plan_label: limits.nome_exibicao,
    servers_used: serversUsed,
    paused_servers_count: pausedServersCount,
    max_servers: limits.max_servers,
    base_max_servers: limits.base_max_servers,
    extra_servers: limits.extra_servers,
    quota_exceeded: quotaExceeded,
    excess_servers_count: excessServersCount,
    multimarca_allowed: limits.permite_multimarca,
    local_used: localUsed,
    max_local_servers: limits.max_servers,
    remote_used: remoteUsed,
    max_remote_servers: limits.max_servers,
    reason,
  };
}

export function assertServerCreationAllowed(
  licenseStatus: LicenseActivationStatus,
  servers: StudioServerRecord[],
  requestedKind: Exclude<ServerConnectionKind, "primary">,
): ServerQuotaSummary {
  const summary = evaluateServerQuota(licenseStatus, servers, requestedKind);
  if (!summary.allowed) {
    throw new ServerQuotaExceededError(
      summary.reason ?? "Limite de servidores do plano atingido.",
      summary,
    );
  }
  return summary;
}
