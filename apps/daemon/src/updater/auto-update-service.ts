import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type {
  ReleaseArtifactInfo,
  ReleaseManifest,
  ServerConnectionKind,
  UpdatePhaseState,
  UpdateStatusSnapshot,
} from "@criativo/contracts";
import type { StudioResolvedPaths } from "../config/app-paths.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { LicenseClientService } from "../license/license-service.ts";
import type { WebSocketHub } from "../server/websocket-hub.ts";
import type { IdleWaitCoordinator } from "./idle-wait-coordinator.ts";
import {
  compareSemver,
  readProductVersion,
  selectReleaseArtifactForRuntime,
  tryApplyStagedHotBundle,
} from "./update-helpers.ts";
import { downloadAndVerifyStagedArtifact } from "./update-download-helper.ts";

export { compareSemver } from "./update-helpers.ts";

export const DEFAULT_UPDATE_POLL_INTERVAL_MS = 15 * 60_000;
export const DEFAULT_UPDATE_INITIAL_DELAY_MS = 8_000;

export interface UpdateRestartContext {
  mode: "hot_bundle" | "native_installer";
  stagedArtifactPath: string | null;
  version: string;
}

export interface AutoUpdateServiceOptions {
  licenseService: LicenseClientService;
  paths: StudioResolvedPaths;
  wsHub?: WebSocketHub;
  fetchImpl?: FetchLike;
  currentVersion?: string;
  serverId?: string;
  serverKind?: ServerConnectionKind;
  idleWaitCoordinator?: IdleWaitCoordinator;
  autoDownload?: boolean;
  onRestartRequested?: (ctx?: UpdateRestartContext) => Promise<void> | void;
}

export class AutoUpdateService {
  readonly #licenseService: LicenseClientService;
  readonly #paths: StudioResolvedPaths;
  readonly #wsHub?: WebSocketHub;
  readonly #fetchImpl: FetchLike;
  readonly #serverId: string;
  readonly #serverKind: ServerConnectionKind;
  readonly #idleWaitCoordinator?: IdleWaitCoordinator;
  readonly #onRestartRequested?: (ctx?: UpdateRestartContext) => Promise<void> | void;

  #currentVersion: string;
  #stagedVersion: string | null = null;
  #latestManifest: ReleaseManifest | null = null;
  #state: UpdatePhaseState = "idle";
  #progressPercent = 0;
  #downloadedBytes = 0;
  #totalBytes = 0;
  #bytesPerSecond = 0;
  #lastCheckedAt: string | null = null;
  #errorMessage: string | null = null;
  #installMode: "hot_bundle" | "native_installer" | null = null;
  #stagedArtifactPath: string | null = null;
  #stagedArtifactName: string | null = null;
  #initialCheckTimer: NodeJS.Timeout | null = null;
  #periodicCheckTimer: NodeJS.Timeout | null = null;
  #autoDownloadEnabled: boolean;
  #inFlightDownload: Promise<UpdateStatusSnapshot> | null = null;
  #restartPendingAfterDownload = false;

  constructor(options: AutoUpdateServiceOptions) {
    this.#licenseService = options.licenseService;
    this.#paths = options.paths;
    this.#wsHub = options.wsHub;
    this.#fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.#serverId = options.serverId ?? "primary";
    this.#serverKind = options.serverKind ?? "primary";
    this.#idleWaitCoordinator = options.idleWaitCoordinator;
    this.#onRestartRequested = options.onRestartRequested;
    this.#currentVersion = options.currentVersion ?? readProductVersion(options.paths.productRoot);
    const isTestProc =
      process.env.NODE_ENV === "test" ||
      process.execArgv.includes("--test") ||
      process.argv.includes("--test");
    this.#autoDownloadEnabled = options.autoDownload ?? !isTestProc;
  }

  getStagedArtifactPath(): string | null {
    return this.#stagedArtifactPath;
  }

  #isBusyOrReady(): boolean {
    return (
      this.#state === "checking" ||
      this.#state === "downloading" ||
      this.#state === "verifying" ||
      this.#state === "applying" ||
      this.#state === "waiting_idle" ||
      this.#state === "ready_to_restart"
    );
  }

  /**
   * Inicia verificação automática no boot e polling periódico em background,
   * emitindo `update:status` via WebSocket sempre que houver nova release.
   */
  startPeriodicCheck(options?: {
    intervalMs?: number;
    initialDelayMs?: number;
    autoDownload?: boolean;
  }): void {
    this.stopPeriodicCheck();
    if (typeof options?.autoDownload === "boolean") {
      this.#autoDownloadEnabled = options.autoDownload;
    }

    const envInterval = Number(process.env.CRIATIVO_UPDATE_CHECK_INTERVAL_MS || "");
    const rawInterval =
      options?.intervalMs ??
      (Number.isFinite(envInterval) && envInterval > 0
        ? envInterval
        : DEFAULT_UPDATE_POLL_INTERVAL_MS);
    const intervalMs = Math.max(50, rawInterval);
    const initialDelayMs = Math.max(
      0,
      options?.initialDelayMs ?? DEFAULT_UPDATE_INITIAL_DELAY_MS
    );

    const runSilentCheck = () => {
      if (this.#isBusyOrReady()) return;
      void this.checkForUpdates().catch(() => {});
    };

    this.#initialCheckTimer = setTimeout(() => {
      this.#initialCheckTimer = null;
      runSilentCheck();
    }, initialDelayMs);
    this.#initialCheckTimer.unref?.();

    this.#periodicCheckTimer = setInterval(runSilentCheck, intervalMs);
    this.#periodicCheckTimer.unref?.();
  }

  stopPeriodicCheck(): void {
    if (this.#initialCheckTimer) {
      clearTimeout(this.#initialCheckTimer);
      this.#initialCheckTimer = null;
    }
    if (this.#periodicCheckTimer) {
      clearInterval(this.#periodicCheckTimer);
      this.#periodicCheckTimer = null;
    }
  }

  setAutoDownloadEnabled(enabled: boolean): UpdateStatusSnapshot {
    this.#autoDownloadEnabled = enabled;
    return this.emitStatus();
  }

  startBackgroundDownload(options?: {
    platform?: ReleaseArtifactInfo["platform"];
    targetProductDir?: string;
    restartAfterApply?: boolean;
    forceRestart?: boolean;
  }): UpdateStatusSnapshot {
    if (this.#inFlightDownload) {
      if (options?.restartAfterApply) {
        this.#restartPendingAfterDownload = true;
      }
      return this.getStatus();
    }
    if (this.#state !== "ready_to_restart") {
      this.#state = "downloading";
      this.#progressPercent = Math.max(2, this.#progressPercent || 2);
      this.#downloadedBytes = 0;
      this.#bytesPerSecond = 0;
      this.#errorMessage = null;
      this.emitStatus();
    }
    void this.downloadAndApplyUpdate(options).catch(() => {});
    return this.getStatus();
  }

  getStatus(): UpdateStatusSnapshot {
    const latestVersion = this.#latestManifest?.version ?? null;
    const updateAvailable =
      Boolean(latestVersion) &&
      compareSemver(latestVersion!, this.#currentVersion) > 0 &&
      this.#state !== "ready_to_restart";

    return {
      current_version: this.#currentVersion,
      latest_version: latestVersion,
      update_available: updateAvailable,
      state: this.#state,
      progress_percent: this.#progressPercent,
      downloaded_bytes: this.#downloadedBytes,
      total_bytes: this.#totalBytes,
      bytes_per_second: this.#bytesPerSecond,
      auto_download_enabled: this.#autoDownloadEnabled,
      changelog_markdown: this.#latestManifest?.changelog_markdown ?? null,
      requires_active_license: true,
      can_apply_in_app: true,
      is_desktop_packaged: this.#paths.isPackaged,
      install_mode: this.#installMode,
      staged_artifact_name: this.#stagedArtifactName,
      server_id: this.#serverId,
      server_kind: this.#serverKind,
      last_checked_at: this.#lastCheckedAt,
      error_message: this.#errorMessage,
    };
  }

  async triggerRestart(options: { force?: boolean; timeoutMs?: number } = {}): Promise<{
    ok: boolean;
    triggered: boolean;
    waiting_idle?: boolean;
    mode: "hot_bundle" | "native_installer";
    stagedArtifactPath: string | null;
    version: string;
  }> {
    if (this.#idleWaitCoordinator && !options.force) {
      const waitRes = await this.#idleWaitCoordinator.waitUntilIdle({
        timeoutMs: options.timeoutMs ?? 60_000,
        onWaiting: () => {
          this.#state = "waiting_idle";
          this.emitStatus();
        },
      });
      if (!waitRes.proceeded) {
        this.#state = "ready_to_restart";
        this.emitStatus();
        const mode = this.#installMode ?? (this.#stagedArtifactPath && !this.#stagedArtifactPath.endsWith(".json") ? "native_installer" : "hot_bundle");
        return {
          ok: false,
          triggered: false,
          waiting_idle: true,
          mode,
          stagedArtifactPath: this.#stagedArtifactPath,
          version: this.#currentVersion,
        };
      }
    }

    const mode = this.#installMode ?? (this.#stagedArtifactPath && !this.#stagedArtifactPath.endsWith(".json") ? "native_installer" : "hot_bundle");
    const ctx: UpdateRestartContext = {
      mode,
      stagedArtifactPath: this.#stagedArtifactPath,
      version: this.#stagedVersion ?? this.#latestManifest?.version ?? this.#currentVersion,
    };
    if (this.#onRestartRequested) {
      await this.#onRestartRequested(ctx);
      return { ok: true, triggered: true, ...ctx };
    }
    return { ok: true, triggered: false, ...ctx };
  }

  private emitStatus(): UpdateStatusSnapshot {
    const snap = this.getStatus();
    this.#wsHub?.broadcast("update:status", snap);
    return snap;
  }

  async checkForUpdates(): Promise<UpdateStatusSnapshot> {
    this.#state = "checking";
    this.#errorMessage = null;
    this.#progressPercent = 0;
    this.emitStatus();

    const licStatus = this.#licenseService.getStatus();
    const headers = this.#licenseService.getCredentialHeaders();

    if (!this.#licenseService.isBypassedForTests() && (!licStatus.valid || !headers)) {
      this.#state = "license_blocked";
      this.#latestManifest = null;
      this.#lastCheckedAt = new Date().toISOString();
      this.#errorMessage = "Licença ativa obrigatória para verificar ou instalar atualizações.";
      return this.emitStatus();
    }

    try {
      const res = await this.#fetchImpl(
        `${this.#licenseService.hubBaseUrl}/api/releases/latest`,
        {
          method: "GET",
          headers: headers ?? {},
        },
      );

      this.#lastCheckedAt = new Date().toISOString();

      if (res.status === 401 || res.status === 403) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        this.#state = "license_blocked";
        this.#latestManifest = null;
        this.#errorMessage = body.message || "Sua licença não está ativa para receber atualizações.";
        return this.emitStatus();
      }

      if (res.status === 404) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        if (errBody?.error === "no_release_published") {
          this.#state = "up_to_date";
          this.#latestManifest = null;
          this.#errorMessage = null;
          return this.emitStatus();
        }
        this.#state = "error";
        this.#errorMessage =
          "Servidor de atualizações respondeu 404 em /api/releases/latest. Atualize/reimplante o Painel na VPS ou publique a primeira release.";
        return this.emitStatus();
      }

      if (!res.ok) {
        this.#state = "error";
        this.#errorMessage = `Falha ao consultar servidor de atualizações (HTTP ${res.status}).`;
        return this.emitStatus();
      }

      const manifest = (await res.json()) as ReleaseManifest;
      this.#latestManifest = manifest;

      if (compareSemver(manifest.version, this.#currentVersion) > 0) {
        if (
          this.#stagedVersion === manifest.version &&
          this.#stagedArtifactPath &&
          existsSync(this.#stagedArtifactPath)
        ) {
          this.#state = "ready_to_restart";
          this.#progressPercent = 100;
        } else {
          this.#state = "available";
        }
      } else {
        this.#state = "up_to_date";
      }
      const snap = this.emitStatus();
      if (
        snap.update_available &&
        this.#autoDownloadEnabled &&
        this.selectArtifact(manifest) &&
        !this.#inFlightDownload
      ) {
        void this.downloadAndApplyUpdate({ restartAfterApply: false }).catch(() => {});
      }
      return snap;
    } catch (err) {
      this.#lastCheckedAt = new Date().toISOString();
      this.#state = "error";
      this.#errorMessage =
        err instanceof Error ? err.message : "Erro de rede ao consultar atualizações.";
      return this.emitStatus();
    }
  }

  private selectArtifact(
    manifest: ReleaseManifest,
    preferredPlatform?: ReleaseArtifactInfo["platform"],
  ): ReleaseArtifactInfo | null {
    return selectReleaseArtifactForRuntime(manifest, this.#paths.isPackaged, preferredPlatform);
  }

  async downloadAndApplyUpdate(options?: {
    platform?: ReleaseArtifactInfo["platform"];
    targetProductDir?: string;
    restartAfterApply?: boolean;
    forceRestart?: boolean;
  }): Promise<UpdateStatusSnapshot> {
    if (this.#inFlightDownload) {
      if (options?.restartAfterApply) {
        this.#restartPendingAfterDownload = true;
      }
      const snap = await this.#inFlightDownload;
      if (options?.restartAfterApply && snap.state === "ready_to_restart") {
        this.#restartPendingAfterDownload = false;
        await this.triggerRestart({ force: options?.forceRestart === true });
      }
      return snap;
    }

    const runDownload = async (): Promise<UpdateStatusSnapshot> => {
      if (!this.#latestManifest || this.#state === "error") {
        await this.checkForUpdates();
      }

      if (this.#state === "license_blocked") {
        const err = new Error(this.#errorMessage || "Licença bloqueada para atualizações.") as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 403;
        err.code = "license_not_active_for_updates";
        throw err;
      }

      const manifest = this.#latestManifest;
      if (!manifest || compareSemver(manifest.version, this.#currentVersion) <= 0) {
        this.#state = "up_to_date";
        this.emitStatus();
        return this.getStatus();
      }

      const artifact = this.selectArtifact(manifest, options?.platform);
      if (!artifact) {
        this.#state = "error";
        this.#errorMessage = "Nenhum artefato compatível publicado para esta plataforma.";
        this.emitStatus();
        const err = new Error(this.#errorMessage) as Error & { statusCode?: number };
        err.statusCode = 404;
        throw err;
      }

      mkdirSync(this.#paths.updatesDir, { recursive: true });
      const safeFileName = basename(artifact.filename).replace(/[^a-zA-Z0-9._-]/g, "_") || "update.pkg";
      const stagedPath = join(this.#paths.updatesDir, safeFileName);

      await downloadAndVerifyStagedArtifact({
        artifact,
        safeFileName,
        stagedPath,
        updatesDir: this.#paths.updatesDir,
        licenseService: this.#licenseService,
        fetchImpl: this.#fetchImpl,
        onProgress: (patch) => {
          this.#state = patch.state;
          this.#progressPercent = patch.progressPercent;
          this.#downloadedBytes = patch.downloadedBytes;
          this.#totalBytes = patch.totalBytes;
          this.#bytesPerSecond = patch.bytesPerSecond;
          this.#errorMessage = patch.errorMessage;
          this.emitStatus();
        },
      });

      this.#state = "applying";
      this.#progressPercent = 97;
      this.#bytesPerSecond = 0;
      this.emitStatus();

      const targetRoot = resolve(options?.targetProductDir ?? this.#paths.productRoot);
      const stagedSizeBytes = statSync(stagedPath).size;
      const shouldInspectHotBundle =
        safeFileName.toLowerCase().endsWith(".json") || stagedSizeBytes <= 10 * 1024 * 1024;
      const appliedHotBundle = shouldInspectHotBundle ? tryApplyStagedHotBundle(stagedPath, targetRoot) : false;

      this.#stagedVersion = manifest.version;
      this.#stagedArtifactPath = stagedPath;
      this.#stagedArtifactName = safeFileName;
      this.#installMode =
        appliedHotBundle || safeFileName.toLowerCase().endsWith(".json")
          ? "hot_bundle"
          : "native_installer";

      // Em native_installer a versão em execução só muda depois de reiniciar e instalar o binário.
      if (this.#installMode === "hot_bundle") {
        this.#currentVersion = manifest.version;
      }
      this.#state = "ready_to_restart";
      this.#progressPercent = 100;
      this.#errorMessage = null;
      return this.emitStatus();
    };

    const promise = runDownload();
    this.#inFlightDownload = promise;
    if (options?.restartAfterApply) {
      this.#restartPendingAfterDownload = true;
    }
    let finalSnapshot: UpdateStatusSnapshot;
    try {
      finalSnapshot = await promise;
    } finally {
      if (this.#inFlightDownload === promise) {
        this.#inFlightDownload = null;
      }
    }

    if ((options?.restartAfterApply || this.#restartPendingAfterDownload) && finalSnapshot.state === "ready_to_restart") {
      this.#restartPendingAfterDownload = false;
      await this.triggerRestart({ force: options?.forceRestart === true });
    }

    return finalSnapshot;
  }
}
