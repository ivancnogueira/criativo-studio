import type {
  LicenseActivationStatus,
  LicenseCertificate,
  LicenseDeviceRecord,
  LicenseMigrationNotice,
  LicensePlanTier,
  LicenseStatusCode,
  LicenseUpgradeSlug,
} from "@criativo/contracts";
import { DEFAULT_LICENSE_PUBLIC_KEY_PEM } from "@criativo/contracts";
import { verifyLicenseCertificate } from "@criativo/contracts/license-crypto-node";
import type { CriativoDatabase } from "../database/client.ts";
import type { VaultService } from "../vault/vault-service.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import {
  buildLicenseStatusSnapshot,
  defaultBypassMode,
  detectLicenseSyncChanges,
  QUOTA_SYNC_COOLDOWN_MS,
  readPackageVersion,
  resolveHeartbeatIntervalMs,
} from "./license-sync-helpers.ts";
import { resolveMachineFingerprint, type MachineFingerprint } from "./machine-id.ts";

const VAULT_KEY_CERTIFICATE = "license_certificate_json";
const VAULT_KEY_DEVICES_CACHE = "license_devices_cache_json";
const VAULT_KEY_PEER_DELEGATED = "license_peer_delegated";
const DEFAULT_HUB_URL = "https://painel.criativoaistudio.com.br";

export class LicenseValidationError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 403,
    code = "license_error",
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "LicenseValidationError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface LicenseClientServiceOptions {
  db: CriativoDatabase;
  vault: VaultService;
  wsHub?: WebSocketHub;
  hubBaseUrl?: string;
  publicKeyPem?: string;
  fetchImpl?: FetchLike;
  machineSeedOverride?: string;
  appVersion?: string;
  productRoot?: string;
  /**
   * Quando true, impõe verificação estrita de licença mesmo em suítes de teste.
   * Quando undefined em testes antigos (NODE_ENV=test / node:test), habilita bypass
   * para manter compatibilidade com as Fases 1–15 sem abrir brecha em produção.
   */
  enforceLicense?: boolean;
  bypassForTests?: boolean;
}

export class LicenseClientService {
  readonly #db: CriativoDatabase;
  readonly #vault: VaultService;
  readonly #wsHub?: WebSocketHub;
  readonly #hubBaseUrl: string;
  readonly #publicKeyPem: string;
  readonly #fetchImpl: FetchLike;
  readonly #fingerprint: MachineFingerprint;
  readonly #appVersion: string;
  readonly #bypassForTests: boolean;

  #heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  #initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
  #remoteRevokeCode: LicenseStatusCode | null = null;
  #remoteRevokeMessage: string | null = null;
  #lastQuotaSyncAtMs = 0;
  #lastSyncedAt: string | null = null;
  #lastMigration: LicenseMigrationNotice | null = null;
  #peerSyncHandler: ((certBase64: string) => Promise<void> | void) | null = null;
  #inflightSync: Promise<{
    status: LicenseActivationStatus;
    migrated: boolean;
    last_migration: LicenseMigrationNotice | null;
  }> | null = null;

  constructor(options: LicenseClientServiceOptions) {
    this.#db = options.db;
    this.#vault = options.vault;
    this.#wsHub = options.wsHub;
    this.#hubBaseUrl = (
      options.hubBaseUrl ??
      process.env.CRIATIVO_LICENSE_HUB_URL ??
      DEFAULT_HUB_URL
    ).replace(/\/+$/, "");
    const allowEnvPubKey = process.env.CRIATIVO_PACKAGED !== "1";
    this.#publicKeyPem = (
      options.publicKeyPem ??
      (allowEnvPubKey ? process.env.CRIATIVO_LICENSE_PUBLIC_KEY_PEM : undefined) ??
      DEFAULT_LICENSE_PUBLIC_KEY_PEM
    ).replace(/\\n/g, "\n");
    this.#fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.#fingerprint = resolveMachineFingerprint(options.machineSeedOverride);
    this.#appVersion = options.appVersion ?? readPackageVersion(options.productRoot);
    this.#bypassForTests = defaultBypassMode(options);
  }

  get hubBaseUrl(): string {
    return this.#hubBaseUrl;
  }

  get fingerprint(): MachineFingerprint {
    return this.#fingerprint;
  }

  get fetchImpl(): FetchLike {
    return this.#fetchImpl;
  }

  setPeerSyncHandler(handler: ((certBase64: string) => Promise<void> | void) | null): void {
    this.#peerSyncHandler = handler;
  }

  isBypassedForTests(): boolean {
    return this.#bypassForTests;
  }

  private readStoredCertificate(): LicenseCertificate | null {
    const raw = this.#vault.tryGetSecret(VAULT_KEY_CERTIFICATE);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as LicenseCertificate;
    } catch {
      return null;
    }
  }

  private readStoredDevices(): LicenseDeviceRecord[] {
    const raw = this.#vault.tryGetSecret(VAULT_KEY_DEVICES_CACHE);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as LicenseDeviceRecord[]) : [];
    } catch {
      return [];
    }
  }

  private countConnectedServers(): number {
    try {
      const row = this.#db.connection
        .prepare(
          `SELECT COUNT(*) AS total FROM projecao_servidores_conectados
           WHERE kind != 'joined' AND COALESCE(is_paused, 0) = 0;`,
        )
        .get() as { total: number } | undefined;
      return Math.max(1, Number(row?.total ?? 1));
    } catch {
      try {
        const row = this.#db.connection
          .prepare(`SELECT COUNT(*) AS total FROM projecao_servidores_conectados WHERE kind != 'joined';`)
          .get() as { total: number } | undefined;
        return Math.max(1, Number(row?.total ?? 1));
      } catch {
        return 1;
      }
    }
  }

  private countPausedServers(): number {
    try {
      const row = this.#db.connection
        .prepare(
          `SELECT COUNT(*) AS total FROM projecao_servidores_conectados
           WHERE kind != 'joined' AND COALESCE(is_paused, 0) = 1;`,
        )
        .get() as { total: number } | undefined;
      return Math.max(0, Number(row?.total ?? 0));
    } catch {
      return 0;
    }
  }

  /** Retorna o status completo da licença validando assinatura Ed25519 e grace period. */
  getStatus(serversUsedOverride?: number): LicenseActivationStatus {
    return buildLicenseStatusSnapshot({
      cert: this.readStoredCertificate(),
      devices: this.readStoredDevices(),
      serversUsed: serversUsedOverride ?? this.countConnectedServers(),
      pausedServersCount: serversUsedOverride !== undefined ? 0 : this.countPausedServers(),
      remoteRevokeCode: this.#remoteRevokeCode,
      remoteRevokeMessage: this.#remoteRevokeMessage,
      bypassForTests: this.#bypassForTests,
      isPeerDelegated: this.#vault.tryGetSecret(VAULT_KEY_PEER_DELEGATED) === "1",
      publicKeyPem: this.#publicKeyPem,
      fingerprint: this.#fingerprint,
      appVersion: this.#appVersion,
      hubBaseUrl: this.#hubBaseUrl,
      lastSyncedAt: this.#lastSyncedAt,
      lastMigration: this.#lastMigration,
    });
  }

  /** Checagem síncrona de operação em memória/Cofre (< 1ms). */
  assertOperational(): { ok: true; status: LicenseActivationStatus } | { ok: false; status: LicenseActivationStatus } {
    const status = this.getStatus();
    return status.valid ? { ok: true, status } : { ok: false, status };
  }

  /** Exporta o certificado Ed25519 ativo em Base64 para sincronizar automaticamente com servidores locais/VPS do mesmo proprietário. */
  exportCertificateForPeerSync(): string | null {
    const cert = this.readStoredCertificate();
    if (!cert) return null;
    const status = this.getStatus();
    if (!status.valid) return null;
    try {
      return Buffer.from(JSON.stringify(cert), "utf8").toString("base64");
    } catch {
      return null;
    }
  }

  /** Importa um certificado Ed25519 sincronizado pelo Desktop proprietário no Cofre do servidor remoto/filho. */
  importPeerSyncedCertificateBase64(encoded: string): boolean {
    const clean = String(encoded || "").trim();
    if (!clean) return false;
    try {
      const jsonStr = Buffer.from(clean, "base64").toString("utf8");
      const cert = JSON.parse(jsonStr) as LicenseCertificate;
      if (!cert?.payload || !cert?.signature) return false;

      const check = verifyLicenseCertificate(cert, this.#publicKeyPem);
      if (!check.valid) return false;

      const existingRaw = this.#vault.tryGetSecret(VAULT_KEY_CERTIFICATE);
      const isAlreadyDelegated = this.#vault.tryGetSecret(VAULT_KEY_PEER_DELEGATED) === "1";
      if (existingRaw === jsonStr && isAlreadyDelegated) {
        return true;
      }

      this.#remoteRevokeCode = null;
      this.#remoteRevokeMessage = null;
      this.#vault.setSecret(VAULT_KEY_CERTIFICATE, jsonStr);
      this.#vault.setSecret(VAULT_KEY_PEER_DELEGATED, "1");
      this.#wsHub?.broadcast("license:updated", this.getStatus());
      return true;
    } catch {
      return false;
    }
  }

  /** Retorna a chave bruta e machineId exclusivamente para chamadas autenticadas do sistema (claims/updates). */
  getCredentialHeaders(): Record<string, string> | null {
    const cert = this.readStoredCertificate();
    if (!cert) return null;
    return {
      "X-Criativo-License-Key": cert.payload.license_key,
      "X-Criativo-Machine-Id": this.#fingerprint.machineId,
    };
  }

  /** Retorna o plano ativo e limites reais do certificado validado. */
  getActivePlanTier(): LicensePlanTier | null {
    const status = this.getStatus();
    return status.valid ? status.plan_tier : null;
  }

  /** Verifica se o pacote opcional consta no certificado Ed25519 válido. */
  hasSignedUpgradeEntitlement(pacote: "base" | LicenseUpgradeSlug): boolean {
    if (pacote === "base") return true;
    const status = this.getStatus();
    if (!status.valid) return false;
    if (this.#bypassForTests && !this.readStoredCertificate()) {
      return false;
    }
    return status.upgrades.includes(pacote);
  }

  /** Ativa a chave de licença contra o Hub da Landing Page e salva o certificado Ed25519 cifrado. */
  async activate(input: { license_key: string; email: string }): Promise<LicenseActivationStatus> {
    const licenseKey = String(input.license_key || "").trim();
    const email = String(input.email || "").trim().toLowerCase();
    if (!licenseKey || !email) {
      throw new LicenseValidationError("Informe a chave de licença e o e-mail de compra.", 400, "missing_fields");
    }

    const res = await this.#fetchImpl(`${this.#hubBaseUrl}/api/licenses/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        license_key: licenseKey,
        email,
        machine_id: this.#fingerprint.machineId,
        hostname: this.#fingerprint.hostname,
        os_platform: this.#fingerprint.osPlatform,
        app_version: this.#appVersion,
      }),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      message?: string;
      certificate?: LicenseCertificate;
      devices?: LicenseDeviceRecord[];
      active_machines?: LicenseDeviceRecord[];
      max_machines?: number;
    };

    if (!res.ok) {
      const code = data.error || "activation_failed";
      if (code === "machine_limit") {
        throw new LicenseValidationError(
          data.message || "Limite de computadores atingido para esta licença.",
          403,
          "machine_limit",
          {
            max_machines: data.max_machines ?? 0,
            devices: data.active_machines ?? [],
          },
        );
      }
      throw new LicenseValidationError(
        data.message || "Não foi possível ativar esta licença.",
        res.status || 400,
        code,
      );
    }

    if (!data.certificate) {
      throw new LicenseValidationError("Resposta inválida do servidor de licenças.", 502, "invalid_response");
    }

    const verification = verifyLicenseCertificate(data.certificate, this.#publicKeyPem, {
      expectedMachineId: this.#fingerprint.machineId,
    });
    if (!verification.valid) {
      throw new LicenseValidationError(
        verification.reason || "Assinatura do certificado de licença inválida.",
        403,
        verification.status_code,
      );
    }

    this.#remoteRevokeCode = null;
    this.#remoteRevokeMessage = null;
    this.#lastMigration = null;
    this.#lastQuotaSyncAtMs = 0;
    this.#lastSyncedAt = new Date().toISOString();
    this.#vault.deleteSecret(VAULT_KEY_PEER_DELEGATED);
    this.#vault.setSecret(VAULT_KEY_CERTIFICATE, JSON.stringify(data.certificate));
    this.#vault.setSecret(VAULT_KEY_DEVICES_CACHE, JSON.stringify(data.devices ?? []));

    const status = this.getStatus();
    this.#wsHub?.broadcast("license:updated", status);
    return status;
  }

  /** Executa sincronização completa contra o Hub, aplicando rotações de chave, limites efetivos e propagação para peers. */
  async syncNow(reason: "heartbeat" | "manual" | "quota_check" = "manual"): Promise<{
    status: LicenseActivationStatus;
    migrated: boolean;
    last_migration: LicenseMigrationNotice | null;
  }> {
    if (this.#inflightSync) {
      return this.#inflightSync;
    }
    const runner = this.performSync(reason).finally(() => {
      this.#inflightSync = null;
    });
    this.#inflightSync = runner;
    return runner;
  }

  private async performSync(
    reason: "heartbeat" | "manual" | "quota_check",
  ): Promise<{
    status: LicenseActivationStatus;
    migrated: boolean;
    last_migration: LicenseMigrationNotice | null;
  }> {
    const cert = this.readStoredCertificate();
    if (!cert || this.#vault.tryGetSecret(VAULT_KEY_PEER_DELEGATED) === "1") {
      return { status: this.getStatus(), migrated: false, last_migration: this.#lastMigration };
    }

    let migrated = false;

    try {
      const res = await this.#fetchImpl(`${this.#hubBaseUrl}/api/licenses/heartbeat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          license_key: cert.payload.license_key,
          machine_id: this.#fingerprint.machineId,
          app_version: this.#appVersion,
          reason,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        current_license_key?: string;
        migrated_from_key?: string | null;
        certificate?: LicenseCertificate;
        devices?: LicenseDeviceRecord[];
      };

      if (!res.ok) {
        if (res.status === 403 || res.status === 404) {
          const mappedCode: LicenseStatusCode =
            data.error === "expired"
              ? "expired"
              : data.error === "machine_unlinked"
                ? "machine_limit"
                : "revoked";
          this.#remoteRevokeCode = mappedCode;
          this.#remoteRevokeMessage =
            data.message || "Sua licença foi revogada ou este dispositivo foi desvinculado.";
          if (mappedCode === "machine_limit") {
            this.#vault.deleteSecret(VAULT_KEY_CERTIFICATE);
          }
          const blockedStatus = this.getStatus();
          this.#wsHub?.broadcast("license:updated", blockedStatus);
          return { status: blockedStatus, migrated: false, last_migration: this.#lastMigration };
        }
        return { status: this.getStatus(), migrated: false, last_migration: this.#lastMigration };
      }

      if (data.certificate) {
        const check = verifyLicenseCertificate(data.certificate, this.#publicKeyPem, {
          expectedMachineId: this.#fingerprint.machineId,
        });
        if (check.valid) {
          this.#remoteRevokeCode = null;
          this.#remoteRevokeMessage = null;
          const serializedCert = JSON.stringify(data.certificate);
          this.#vault.setSecret(VAULT_KEY_CERTIFICATE, serializedCert);
          if (Array.isArray(data.devices)) {
            this.#vault.setSecret(VAULT_KEY_DEVICES_CACHE, JSON.stringify(data.devices));
          }
          this.#lastSyncedAt = new Date().toISOString();

          const diff = detectLicenseSyncChanges({
            prevPayload: cert.payload,
            nextPayload: data.certificate.payload,
            currentLicenseKeyResp: data.current_license_key,
            migratedFromKeyResp: data.migrated_from_key,
            syncedAtIso: this.#lastSyncedAt,
          });
          if (diff.migrated && diff.migrationNotice) {
            migrated = true;
            this.#lastMigration = diff.migrationNotice;
          }
          if (diff.shouldSyncPeers) {
            const b64 = Buffer.from(serializedCert, "utf8").toString("base64");
            void Promise.resolve(this.#peerSyncHandler?.(b64)).catch(() => {
              // Falha em peers individuais é ignorada
            });
          }
        }
      }
    } catch {
      // Falha de rede: mantém operação pelo grace period de 7 dias
    }

    const current = this.getStatus();
    this.#wsHub?.broadcast("license:updated", current);
    return { status: current, migrated, last_migration: this.#lastMigration };
  }

  /** Revalida silenciosamente contra o Hub ao bater em cota local em cache (cooldown curto de 15s). */
  async syncIfQuotaBlocked(): Promise<boolean> {
    const cert = this.readStoredCertificate();
    if (!cert || this.#vault.tryGetSecret(VAULT_KEY_PEER_DELEGATED) === "1") {
      return false;
    }
    if (Date.now() - this.#lastQuotaSyncAtMs < QUOTA_SYNC_COOLDOWN_MS) {
      return false;
    }
    this.#lastQuotaSyncAtMs = Date.now();
    const prevKey = cert.payload.license_key;
    const prevPlan = cert.payload.plan_tier;
    const prevMaxServers = cert.payload.max_servers;
    try {
      const { status, migrated } = await this.syncNow("quota_check");
      return (
        migrated ||
        status.plan_tier !== prevPlan ||
        status.max_servers !== prevMaxServers ||
        Boolean(status.migrated_from_key && status.migrated_from_key === prevKey)
      );
    } catch {
      return false;
    }
  }

  /** Renova o certificado offline ou aplica revogação imediata se o servidor central indicar reembolso/bloqueio. */
  async heartbeat(): Promise<LicenseActivationStatus> {
    const { status } = await this.syncNow("heartbeat");
    return status;
  }

  /** Desvincula um dispositivo antigo ou o próprio dispositivo atual na API central. */
  async deactivateDevice(input: {
    target_machine_id: string;
    license_key?: string;
    email?: string;
  }): Promise<{ ok: boolean; devices: LicenseDeviceRecord[]; status: LicenseActivationStatus }> {
    const cert = this.readStoredCertificate();
    const licenseKey = String(input.license_key || cert?.payload.license_key || "").trim();
    const email = String(input.email || cert?.payload.customer_email || "").trim().toLowerCase();
    const targetMachineId = String(input.target_machine_id || "").trim();

    if (!licenseKey || !email || !targetMachineId) {
      throw new LicenseValidationError(
        "Chave de licença, e-mail e identificador do dispositivo são obrigatórios.",
        400,
        "missing_fields",
      );
    }

    const res = await this.#fetchImpl(`${this.#hubBaseUrl}/api/licenses/deactivate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        license_key: licenseKey,
        email,
        target_machine_id: targetMachineId,
      }),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      message?: string;
      devices?: LicenseDeviceRecord[];
    };

    if (!res.ok) {
      throw new LicenseValidationError(
        data.message || "Falha ao desvincular dispositivo.",
        res.status || 400,
        data.error || "deactivate_failed",
      );
    }

    if (targetMachineId === this.#fingerprint.machineId) {
      this.#vault.deleteSecret(VAULT_KEY_CERTIFICATE);
      this.#vault.deleteSecret(VAULT_KEY_DEVICES_CACHE);
      this.#remoteRevokeCode = null;
      this.#remoteRevokeMessage = null;
    } else if (Array.isArray(data.devices)) {
      this.#vault.setSecret(VAULT_KEY_DEVICES_CACHE, JSON.stringify(data.devices));
    }

    const status = this.getStatus();
    this.#wsHub?.broadcast("license:updated", status);
    return {
      ok: true,
      devices: data.devices ?? [],
      status,
    };
  }

  startHeartbeatTimer(): void {
    if (this.#bypassForTests) return;
    if (!this.#initialCheckTimer) {
      this.#initialCheckTimer = setTimeout(() => {
        void this.heartbeat();
      }, 15_000);
      this.#initialCheckTimer.unref?.();
    }
    if (!this.#heartbeatTimer) {
      this.#heartbeatTimer = setInterval(() => {
        void this.heartbeat();
      }, resolveHeartbeatIntervalMs());
      this.#heartbeatTimer.unref?.();
    }
  }

  stopHeartbeatTimer(): void {
    if (this.#initialCheckTimer) {
      clearTimeout(this.#initialCheckTimer);
      this.#initialCheckTimer = null;
    }
    if (this.#heartbeatTimer) {
      clearInterval(this.#heartbeatTimer);
      this.#heartbeatTimer = null;
    }
  }
}
