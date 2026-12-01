import type {
  LicenseCertificate,
  LicenseLimitsConfig,
  LicensePayload,
  LicensePlanTier,
  LicenseStatusCode,
  OfficialLicensePlanTier,
} from "./index.ts";

/** Matriz comercial oficial padrão dos 3 planos base do CriativoOS (fallback quando certificado v1 não traz limites explícitos). */
export const LICENSE_PLAN_MATRIX: Record<OfficialLicensePlanTier, LicenseLimitsConfig> &
  Record<string, LicenseLimitsConfig> = {
  individual: {
    plan_tier: "individual",
    nome_exibicao: "Licença Individual",
    max_servers: 2,
    base_max_servers: 2,
    extra_servers: 0,
    max_local_servers: 2,
    max_remote_servers: 2,
    max_machines: 2,
    permite_multimarca: true,
  },
  agencia_10: {
    plan_tier: "agencia_10",
    nome_exibicao: "Licença Agência 10",
    max_servers: 10,
    base_max_servers: 10,
    extra_servers: 0,
    max_local_servers: 10,
    max_remote_servers: 10,
    max_machines: 3,
    permite_multimarca: true,
  },
  agencia_ilimitada: {
    plan_tier: "agencia_ilimitada",
    nome_exibicao: "Licença Agência Ilimitada",
    max_servers: -1,
    base_max_servers: -1,
    extra_servers: 0,
    max_local_servers: -1,
    max_remote_servers: -1,
    max_machines: 5,
    permite_multimarca: true,
  },
};

/** Chave pública Ed25519 padrão (material público; pode ser sobrescrita via CRIATIVO_LICENSE_PUBLIC_KEY_PEM). */
export const DEFAULT_LICENSE_PUBLIC_KEY_PEM = [
  "-----BEGIN PUBLIC KEY-----",
  "MCowBQYDK2VwAyEAbEYLkt47VtYTHqy6BdaIIwBlHb8XOPDnZZcfl1JbtaY=",
  "-----END PUBLIC KEY-----",
  "",
].join("\n");

export const LICENSE_GRACE_DAYS = 7;

function sortValueRecursively(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortValueRecursively(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const prop = (value as Record<string, unknown>)[key];
      if (prop !== undefined) {
        out[key] = sortValueRecursively(prop);
      }
    }
    return out;
  }
  return value;
}

/**
 * Serializa o payload de licença com chaves ordenadas deterministicamente
 * para assinatura/verificação idêntica entre Hub da Landing e Daemon.
 */
export function canonicalizeLicensePayload(payload: LicensePayload): string {
  return JSON.stringify(sortValueRecursively(payload));
}

export function formatMaskedLicenseKey(key: string): string {
  const clean = String(key || "").trim();
  if (!clean) return "";
  const parts = clean.split("-");
  if (parts.length >= 4) {
    return `${parts[0]}-${parts[1]}-••••-${parts[parts.length - 1]}`;
  }
  if (clean.length <= 8) return "••••";
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function getPlanLimits(
  planTier: LicensePlanTier,
  payloadOrStatus?: {
    plan_label?: string | null;
    max_servers?: number | null;
    base_max_servers?: number | null;
    extra_servers?: number | null;
    max_machines?: number | null;
  } | null,
): LicenseLimitsConfig {
  const key = String(planTier || "individual").trim().toLowerCase();
  const base = LICENSE_PLAN_MATRIX[key] ?? {
    plan_tier: key,
    nome_exibicao: payloadOrStatus?.plan_label?.trim() || key,
    max_servers: 2,
    base_max_servers: 2,
    extra_servers: 0,
    max_local_servers: 2,
    max_remote_servers: 2,
    max_machines: 2,
    permite_multimarca: true,
  };

  const explicitMaxServers =
    typeof payloadOrStatus?.max_servers === "number" &&
    Number.isFinite(payloadOrStatus.max_servers) &&
    (payloadOrStatus.max_servers === -1 || payloadOrStatus.max_servers >= 1)
      ? payloadOrStatus.max_servers
      : base.max_servers;

  const explicitMaxMachines =
    typeof payloadOrStatus?.max_machines === "number" &&
    Number.isFinite(payloadOrStatus.max_machines) &&
    payloadOrStatus.max_machines >= 1
      ? payloadOrStatus.max_machines
      : base.max_machines;

  const baseServers =
    typeof payloadOrStatus?.base_max_servers === "number" && Number.isFinite(payloadOrStatus.base_max_servers)
      ? payloadOrStatus.base_max_servers
      : base.base_max_servers ?? base.max_servers;

  const extraServers =
    typeof payloadOrStatus?.extra_servers === "number" && Number.isFinite(payloadOrStatus.extra_servers)
      ? Math.max(0, payloadOrStatus.extra_servers)
      : 0;

  return {
    plan_tier: planTier || base.plan_tier,
    nome_exibicao: payloadOrStatus?.plan_label?.trim() || base.nome_exibicao,
    max_servers: explicitMaxServers,
    base_max_servers: baseServers,
    extra_servers: extraServers,
    max_local_servers: explicitMaxServers,
    max_remote_servers: explicitMaxServers,
    max_machines: explicitMaxMachines,
    permite_multimarca: explicitMaxServers < 0 || explicitMaxServers > 1,
  };
}

/**
 * Avalia regras temporais e de máquina do certificado após verificação criptográfica da assinatura.
 */
export function evaluateLicenseTemporalState(
  cert: LicenseCertificate,
  options?: { expectedMachineId?: string; now?: Date },
): {
  valid: boolean;
  status_code: LicenseStatusCode;
  offline_days_remaining: number;
  reason?: string;
} {
  const nowMs = (options?.now ?? new Date()).getTime();
  const payload = cert.payload;

  if (options?.expectedMachineId && payload.machine_id !== options.expectedMachineId) {
    return {
      valid: false,
      status_code: "machine_limit",
      offline_days_remaining: 0,
      reason: "Certificado emitido para outro dispositivo (machine_id divergente).",
    };
  }

  if (payload.status === "revoked" || payload.status === "suspended") {
    return {
      valid: false,
      status_code: "revoked",
      offline_days_remaining: 0,
      reason: "Licença revogada ou suspensa (reembolso/cancelamento).",
    };
  }

  if (payload.status === "expired") {
    return {
      valid: false,
      status_code: "expired",
      offline_days_remaining: 0,
      reason: "Licença expirada.",
    };
  }

  if (payload.expires_at) {
    const expMs = Date.parse(payload.expires_at);
    if (Number.isFinite(expMs) && nowMs > expMs) {
      return {
        valid: false,
        status_code: "expired",
        offline_days_remaining: 0,
        reason: "Vigência do plano expirada.",
      };
    }
  }

  const graceMs = Date.parse(payload.grace_until);
  if (!Number.isFinite(graceMs)) {
    return {
      valid: false,
      status_code: "invalid_signature",
      offline_days_remaining: 0,
      reason: "Campo grace_until inválido no certificado.",
    };
  }

  const msRemaining = graceMs - nowMs;
  if (msRemaining < 0) {
    return {
      valid: false,
      status_code: "grace_exceeded",
      offline_days_remaining: 0,
      reason: "Prazo de tolerância offline de 7 dias excedido. Conecte-se à internet para validar.",
    };
  }

  const daysRemaining = Math.max(0, Math.ceil(msRemaining / (24 * 60 * 60 * 1000)));
  return {
    valid: true,
    status_code: "active",
    offline_days_remaining: daysRemaining,
  };
}
