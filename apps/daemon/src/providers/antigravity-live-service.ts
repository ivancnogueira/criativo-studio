import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  ContaProvedorInfo,
  PoolEstrategiaContas,
} from "@criativo/contracts";
import {
  buildPoolSnapshotsForStudioRecords,
  executeSafeAccountRemoval,
  type SafeAccountRemovalResult,
} from "./provider-account-pool.ts";
import type { CriativoDatabase } from "../database/client.ts";
import type { McpGateway } from "../mcp/mcp-gateway.ts";
import {
  AntigravityAcpService,
  type AcpDiscoveredModel,
  type LabeledImageInput,
} from "./antigravity-acp-service.ts";
import {
  ACP_MODELS_CACHE_TTL_MS,
  isInternalHiddenModelId,
  type AcpModelsCacheState,
  type AntigravityLiveSnapshot,
  type CodeAssistGenerateInput,
  type CodeAssistGenerateOutput,
  type CodeAssistQuotaBucket,
  type CodeAssistQuotaGroup,
  type CodeAssistRetrieveQuotaResponse,
  type FetchAvailableModelEntry,
  type FetchAvailableModelQuotaSlot,
  type FetchAvailableModelsResponse,
  type SnapshotCacheEntry,
  type StudioAccountRecord,
  type TokenFilePayload,
} from "./antigravity/live-types.ts";
import {
  classifyQuotaWindowKind,
  extractQuotaBucketsFromResponse,
  extractQuotaGroupsFromResponse,
  extractRemainingPercentage,
  hydrateFallbackAccountsWithCachedQuotas,
  mergeAndSortQuotaGroups,
  normalizeWindowBucket,
  resolveQuotaGroupName,
  synthesizeQuotaGroupsFromModels,
} from "./antigravity/quota-helpers.ts";
import {
  filterHttpAvailableModels,
  safeReadJson,
} from "./antigravity/model-filter-helpers.ts";
import {
  deduplicateAntigravityModels,
  discoverAntigravityTokenEntries,
  loadDiscoveredAcpModelsFromDisk,
  persistDiscoveredAcpModelsToDisk,
  readAntigravityLastSnapshotCache,
  readAntigravityStudioRecords,
  writeAntigravityLastSnapshotCache,
  writeAntigravityPoolSettings,
  writeAntigravityStudioRecords,
  writeManualAntigravityTokenFile,
} from "./antigravity/account-storage-helpers.ts";
import { computeAntigravityLiveSnapshot } from "./antigravity/live-snapshot.ts";
import { executeAntigravityCodeAssistGenerate } from "./antigravity/codeassist-executor.ts";

export type {
  LabeledImageInput,
  CodeAssistQuotaBucket,
  CodeAssistQuotaGroup,
  CodeAssistRetrieveQuotaResponse,
  FetchAvailableModelQuotaSlot,
  FetchAvailableModelEntry,
  FetchAvailableModelsResponse,
  AntigravityLiveSnapshot,
  CodeAssistGenerateInput,
  CodeAssistGenerateOutput,
};

export {
  extractRemainingPercentage,
  classifyQuotaWindowKind,
  normalizeWindowBucket,
  resolveQuotaGroupName,
  extractQuotaGroupsFromResponse,
  extractQuotaBucketsFromResponse,
  mergeAndSortQuotaGroups,
  synthesizeQuotaGroupsFromModels,
  isInternalHiddenModelId,
  filterHttpAvailableModels,
};

export class AntigravityLiveService {
  private readonly db?: CriativoDatabase;
  private readonly accountsRootDir: string;
  private readonly workspaceCwd: string;
  private readonly appDataDir?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly acpService: AntigravityAcpService;
  private readonly allowAutoAcpDiscovery: boolean;
  private mcpGateway?: McpGateway;
  private extraMcpServersResolver?: (agentId?: string | null) => unknown[];
  private snapshotCache: SnapshotCacheEntry | null = null;
  private inFlightSnapshot: Promise<AntigravityLiveSnapshot> | null = null;
  private acpModelsCache: AcpModelsCacheState | null = null;

  constructor(options?: {
    db?: CriativoDatabase;
    accountsRootDir?: string;
    appDataDir?: string;
    workspaceCwd?: string;
    fetchImpl?: typeof fetch;
    acpService?: AntigravityAcpService;
    mcpGateway?: McpGateway;
  }) {
    this.db = options?.db;
    this.appDataDir = options?.appDataDir;
    this.workspaceCwd = resolve(options?.workspaceCwd ?? process.cwd());
    this.accountsRootDir = resolve(
      options?.accountsRootDir ?? join(this.workspaceCwd, "dados", "contas", "gemini")
    );
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.allowAutoAcpDiscovery = Boolean(options?.acpService || !options?.fetchImpl);
    this.mcpGateway = options?.mcpGateway;
    this.acpService =
      options?.acpService ??
      new AntigravityAcpService({
        appDataDir: options?.appDataDir,
        mcpServersResolver: (agentId) => this.resolveCombinedMcpServers(agentId),
      });
    if (options?.mcpGateway && options?.acpService) {
      this.acpService.setMcpServersResolver(
        (agentId) => this.resolveCombinedMcpServers(agentId)
      );
    }
  }

  private saveStudioRecords(accounts: StudioAccountRecord[]): void {
    writeAntigravityStudioRecords(this.db, accounts);
    this.snapshotCache = null;
    this.acpModelsCache = null;
  }

  private resolveCombinedMcpServers(agentId?: string | null): unknown[] {
    const extra = this.extraMcpServersResolver?.(agentId) ?? [];
    const ext = this.mcpGateway?.getAcpMcpServers(agentId) ?? [];
    return [...extra, ...ext];
  }

  public setMcpGateway(gateway: McpGateway): void {
    this.mcpGateway = gateway;
    this.acpService.setMcpServersResolver(
      (agentId) => this.resolveCombinedMcpServers(agentId)
    );
  }

  public setExtraMcpServersResolver(resolver: (agentId?: string | null) => unknown[]): void {
    this.extraMcpServersResolver = resolver;
    this.acpService.setMcpServersResolver(
      (agentId) => this.resolveCombinedMcpServers(agentId)
    );
  }

  public getCliExecutable(): string | null {
    return this.acpService.getCliExecutable();
  }

  public async getLiveSnapshot(forceRefresh = false): Promise<AntigravityLiveSnapshot> {
    const now = Date.now();
    if (!forceRefresh && this.snapshotCache && this.snapshotCache.expiresAt > now) {
      return this.snapshotCache.data;
    }
    if (!forceRefresh && this.inFlightSnapshot) {
      return await this.inFlightSnapshot;
    }

    const promise = this.computeLiveSnapshot(forceRefresh).finally(() => {
      if (this.inFlightSnapshot === promise) {
        this.inFlightSnapshot = null;
      }
    });
    this.inFlightSnapshot = promise;
    return await promise;
  }

  private async computeLiveSnapshot(forceRefresh = false): Promise<AntigravityLiveSnapshot> {
    return await computeAntigravityLiveSnapshot(
      {
        appDataDir: this.appDataDir,
        fetchImpl: this.fetchImpl,
        acpService: this.acpService,
        allowAutoAcpDiscovery: this.allowAutoAcpDiscovery,
        getAcpModelsCache: () => this.acpModelsCache,
        setAcpModelsCache: (val) => {
          this.acpModelsCache = val;
        },
        setSnapshotCache: (val) => {
          this.snapshotCache = val;
        },
        discoverStudioTokenEntries: () => discoverAntigravityTokenEntries(this.db),
        loadLastSnapshotCache: () => readAntigravityLastSnapshotCache(this.db),
        saveLastSnapshotCache: (data) => writeAntigravityLastSnapshotCache(this.db, data),
        persistDiscoveredAcpModels: (geminiDir, models, defaultModelId) =>
          persistDiscoveredAcpModelsToDisk(geminiDir, models, defaultModelId),
        loadDiscoveredAcpModels: (geminiDir) => loadDiscoveredAcpModelsFromDisk(geminiDir),
        deduplicateModels: (models) => deduplicateAntigravityModels(models),
      },
      forceRefresh
    );
  }

  public setPoolSettings(patch: {
    habilitado?: boolean;
    contas_excluidas?: string[];
    conta_em_uso?: string | null;
    estrategia?: PoolEstrategiaContas;
  }): void {
    writeAntigravityPoolSettings(this.db, patch);
    this.snapshotCache = null;
    this.acpModelsCache = null;
  }

  public cancelPendingSignIn(): boolean {
    return this.acpService.cancelPendingSignIn();
  }

  /**
   * Abre o fluxo oficial Google OAuth no navegador via `antigravity acp --gemini-dir=<pasta_isolada>`
   * e salva a conta exclusivamente no armazenamento local do CriativoOS.
   */
  public async connectGoogleViaBrowser(
    label?: string,
    onAuthUrl?: (url: string) => void
  ): Promise<ContaProvedorInfo> {
    const id = `ag-${randomUUID().slice(0, 8)}`;
    const geminiDir = resolve(this.accountsRootDir, id);

    try {
      const tokenSnap = await this.acpService.signInWithGoogleBrowser({
        geminiDir,
        onAuthUrl,
      });
      const email = tokenSnap.email;
      const { accounts } = readAntigravityStudioRecords(this.db);

      // Deduplica automaticamente se o usuário reautenticar com o mesmo e-mail Google
      const dupIdx = email
        ? accounts.findIndex((a) => a.email && a.email.toLowerCase() === email.toLowerCase())
        : -1;

      if (dupIdx >= 0) {
        const old = accounts[dupIdx];
        this.acpService.disposeAccount(old.id);
        if (old.geminiDir && resolve(old.geminiDir) !== geminiDir) {
          try {
            rmSync(resolve(old.geminiDir), { recursive: true, force: true });
          } catch {
            // ignora remoção da pasta antiga
          }
        }
        accounts.splice(dupIdx, 1);
      }

      const nextAccounts: StudioAccountRecord[] = [
        ...accounts,
        {
          id,
          geminiDir,
          label: label?.trim() || null,
          email,
        },
      ];
      this.saveStudioRecords(nextAccounts);

      const snapshot = await this.getLiveSnapshot(true);
      const found = snapshot.contas.find((c) => c.id === id);
      return (
        found ?? {
          id,
          provedor: "gemini",
          rotulo: label?.trim() || null,
          email,
          estado: "conectado",
          padrao: nextAccounts.length === 1,
          token_valido: true,
          token_expira_em: tokenSnap.expiryIso,
          grupos_cota: [],
          origem: "criativo",
        }
      );
    } catch (err) {
      try {
        rmSync(geminiDir, { recursive: true, force: true });
      } catch {
        // ignora limpeza em erro
      }
      throw err;
    }
  }

  /**
   * Executa login Google OAuth em pasta temporária isolada apenas para exportar os tokens
   * ao servidor remoto (VPS), sem gravar nem alterar contas no servidor principal do Desktop.
   */
  public async signInIsolatedForRemoteExport(
    label?: string,
    onAuthUrl?: (url: string) => void
  ): Promise<{
    email: string;
    accessToken: string;
    refreshToken: string;
    expiry: string;
    label?: string;
    acpModels?: AcpDiscoveredModel[];
    acpDefaultModelId?: string | null;
  }> {
    const tempId = `ag-remote-${randomUUID().slice(0, 8)}`;
    const tempDir = mkdtempSync(join(tmpdir(), "criativo-gemini-remote-"));

    try {
      const tokenSnap = await this.acpService.signInWithGoogleBrowser({
        geminiDir: tempDir,
        onAuthUrl,
      });
      const tokenPath = join(tempDir, "antigravity-acp", "antigravity-oauth-token");
      const raw = safeReadJson<TokenFilePayload>(tokenPath);
      const accessToken = tokenSnap.accessToken ?? raw?.token?.access_token?.trim() ?? "";
      const refreshToken = tokenSnap.refreshToken ?? raw?.token?.refresh_token?.trim() ?? "";
      const email = tokenSnap.email ?? raw?.id_token_email?.trim() ?? "";
      const expiry =
        tokenSnap.expiryIso ?? raw?.token?.expiry?.trim() ?? new Date(Date.now() + 55 * 60_000).toISOString();

      if (!accessToken || !email) {
        throw new Error(
          "Login Google concluído, porém o token OAuth ou e-mail da conta não puderam ser exportados."
        );
      }

      const acpCatalog = await this.acpService
        .listAvailableModels(tempId, tempDir)
        .catch(() => null);

      return {
        email,
        accessToken,
        refreshToken,
        expiry,
        ...(label?.trim() ? { label: label.trim() } : {}),
        ...(acpCatalog && acpCatalog.models.length > 0
          ? {
              acpModels: acpCatalog.models,
              acpDefaultModelId: acpCatalog.defaultModelId,
            }
          : {}),
      };
    } finally {
      this.acpService.disposeAccount(tempId);
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignora erro na limpeza temporária
      }
    }
  }

  public addManualTokenAccount(input: {
    email: string;
    label?: string;
    accessToken: string;
    refreshToken?: string;
    expiry?: string;
    acpModels?: AcpDiscoveredModel[];
    acpDefaultModelId?: string | null;
  }): ContaProvedorInfo {
    if (!this.db) throw new Error("Banco indisponível para salvar conta.");
    const id = `ag-${Date.now().toString(36)}`;
    const geminiDir = resolve(this.accountsRootDir, id);
    const expiry = input.expiry?.trim() || new Date(Date.now() + 55 * 60_000).toISOString();
    writeManualAntigravityTokenFile({
      geminiDir,
      email: input.email,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      expiry,
    });

    const { accounts } = readAntigravityStudioRecords(this.db);
    const filtered = accounts.filter(
      (a) => !a.email || a.email.toLowerCase() !== input.email.trim().toLowerCase()
    );
    const nextAccounts: StudioAccountRecord[] = [
      ...filtered,
      {
        id,
        geminiDir,
        label: input.label?.trim() || null,
        email: input.email.trim(),
      },
    ];
    this.saveStudioRecords(nextAccounts);

    if (Array.isArray(input.acpModels) && input.acpModels.length > 0) {
      const defaultId = input.acpDefaultModelId ?? null;
      persistDiscoveredAcpModelsToDisk(geminiDir, input.acpModels, defaultId);
      this.acpModelsCache = {
        accountId: id,
        expiresAt: Date.now() + ACP_MODELS_CACHE_TTL_MS,
        models: input.acpModels,
        defaultModelId: defaultId,
      };
    }

    return {
      id,
      provedor: "gemini",
      rotulo: input.label?.trim() || null,
      email: input.email.trim(),
      estado: "conectado",
      padrao: nextAccounts.length === 1,
      token_valido: true,
      token_expira_em: expiry,
      grupos_cota: [],
      origem: "criativo",
    };
  }

  public removeAccount(accountId: string): boolean {
    if (!this.db) return false;
    const { accounts } = readAntigravityStudioRecords(this.db);
    const target = accounts.find((a) => a.id === accountId);
    if (!target) return false;

    this.acpService.disposeAccount(accountId);
    try {
      rmSync(resolve(target.geminiDir), { recursive: true, force: true });
    } catch {
      // ignora erro ao apagar pasta da conta
    }

    const next = accounts.filter((a) => a.id !== accountId);
    this.saveStudioRecords(next);
    if (next.length === 0) {
      this.db.connection.prepare(`DELETE FROM projecao_studio_config WHERE chave = 'antigravity_last_snapshot';`).run();
    }
    return true;
  }

  public removeExtraAccount(accountId: string): boolean {
    return this.removeAccount(accountId);
  }

  public requestSafeRemoveAccount(accountId: string, onFinalized?: () => void, timeoutMs?: number): SafeAccountRemovalResult {
    const { accounts, poolOverride } = readAntigravityStudioRecords(this.db);
    const { contas, pool } = buildPoolSnapshotsForStudioRecords("gemini", accounts, poolOverride);
    const result = executeSafeAccountRemoval({
      provedor: "gemini",
      accountId,
      accounts: contas,
      pool,
      updatePoolAccountInUse: (nextId) => this.setPoolSettings({ conta_em_uso: nextId }),
      performPhysicalRemove: () => { this.removeAccount(accountId); },
      onFinalized: () => { this.snapshotCache = null; onFinalized?.(); },
      timeoutMs,
    });
    this.snapshotCache = null;
    return result;
  }

  public async executeCodeAssistGenerate(input: CodeAssistGenerateInput): Promise<CodeAssistGenerateOutput> {
    return await executeAntigravityCodeAssistGenerate(
      {
        workspaceCwd: this.workspaceCwd,
        fetchImpl: this.fetchImpl,
        acpService: this.acpService,
        getLiveSnapshot: (forceRefresh) => this.getLiveSnapshot(forceRefresh),
        discoverStudioTokenEntries: () => discoverAntigravityTokenEntries(this.db),
        clearSnapshotCache: () => {
          this.snapshotCache = null;
        },
      },
      input
    );
  }

  public getLocalFallbackSnapshot(): AntigravityLiveSnapshot {
    const { accounts, poolOverride } = readAntigravityStudioRecords(this.db);
    const { contas, pool } = buildPoolSnapshotsForStudioRecords("gemini", accounts, poolOverride);
    const cached = readAntigravityLastSnapshotCache(this.db);
    return {
      contas: hydrateFallbackAccountsWithCachedQuotas(contas, cached?.contas),
      pool,
      modelos: cached?.modelos ?? [],
      defaultModelId: cached?.defaultModelId ?? null,
      imageGenerationModelIds: cached?.imageGenerationModelIds ?? [],
      atualizado_em: new Date().toISOString(),
    };
  }

  public close(): void {
    this.acpService.closeAll();
  }
}
