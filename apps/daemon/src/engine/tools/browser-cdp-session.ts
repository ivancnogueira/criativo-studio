/**
 * Pool de BrowserContext persistentes com proxy, auto-unload seletivo de abas ociosas sob pressão de RAM
 * e delegação de screencast/input humano via CDPSession (BRWS-01, BRWS-02, SCALE41-01).
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import type { BrowserTabSummary } from "@criativo/contracts";
import {
  assertLoopbackCdpEndpoint,
  NativeCdpBrowserSession,
} from "./browser-native-cdp.ts";
import {
  type BrowserMemoryHostReader,
  type MemoryPressureLevel,
  closeContextIfNoLoadedPages,
  executeNonDestructiveTabUnload,
  rehydrateUnloadedTabEntry,
  runMemoryPressureUnloadSweep,
} from "./browser/browser-tab-unload.ts";
import { BrowserFileChooserManager, type BrowserFileChooserEvent } from "./browser/browser-file-chooser.ts";
import {
  MIN_SCREENCAST_FRAME_INTERVAL_MS,
  buildSafeChromiumLaunchArgs,
  captureTabScreenshotFrame,
  detectChromiumExecutable,
  dispatchHumanCdpInputEvent,
  startTabScreencastLoop,
  stopTabScreencastLoop,
  type ChromiumDetectionResult,
  type HumanCdpInputEvent,
  type ManagedTabEntry,
  type ScreencastFrameCallback,
} from "./browser/browser-cdp-input-screencast.ts";

export { MIN_SCREENCAST_FRAME_INTERVAL_MS, detectChromiumExecutable };
export type { ChromiumDetectionResult, HumanCdpInputEvent, ManagedTabEntry };

export const CONTEXT_IDLE_TTL_MS = 15 * 60_000;

export interface LaunchProfileContextOptions {
  perfilId: string;
  userDataDir: string;
  cdpUrl?: string | null;
  headless?: boolean;
  proxy?: {
    server: string;
    username?: string;
    password?: string;
  } | null;
}

export class BrowserCdpSessionManager {
  private readonly workspaceRoot: string;
  private readonly contexts = new Map<
    string,
    { context: BrowserContext; proxySignature: string; lastUsedAt: number }
  >();
  private readonly tabs = new Map<string, ManagedTabEntry>();
  private readonly idleSweepTimer: ReturnType<typeof setInterval>;
  private memoryReader?: BrowserMemoryHostReader;
  private onTabUnloadedCb?: (
    tab: ManagedTabEntry,
    pressureLevel: "elevated" | "critical" | "manual",
  ) => void;
  public readonly fileChooser = new BrowserFileChooserManager();
  private onFileChooserCb?: (evt: BrowserFileChooserEvent) => void;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = resolve(workspaceRoot);
    this.idleSweepTimer = setInterval(() => {
      void this.sweepIdleContexts();
      void this.sweepMemoryPressureTabs();
    }, 60_000);
    this.idleSweepTimer.unref?.();
  }

  public setMemoryPressureReader(reader: BrowserMemoryHostReader): void {
    this.memoryReader = reader;
  }

  public getMemoryPressureLevel(): MemoryPressureLevel {
    return this.memoryReader ? this.memoryReader().level : "normal";
  }

  public setOnTabUnloaded(
    cb: (tab: ManagedTabEntry, pressureLevel: "elevated" | "critical" | "manual") => void,
  ): void {
    this.onTabUnloadedCb = cb;
  }

  public setOnFileChooser(cb: (evt: BrowserFileChooserEvent) => void): void {
    this.onFileChooserCb = cb;
  }

  public detectBinary(): ChromiumDetectionResult {
    return detectChromiumExecutable(this.workspaceRoot);
  }

  public getActiveContextCount(): number {
    return this.contexts.size;
  }

  public listTabSummaries(filterAgentId?: string): BrowserTabSummary[] {
    const out: BrowserTabSummary[] = [];
    for (const entry of this.tabs.values()) {
      if (filterAgentId && entry.agenteId !== filterAgentId) continue;
      out.push({
        tabId: entry.tabId,
        perfilId: entry.perfilId,
        agenteId: entry.agenteId,
        url: entry.page ? entry.page.url() : entry.virtualUrl,
        title: entry.virtualTitle,
        revision: entry.revision,
        userControl: entry.userControl,
        screencastActive: entry.screencastActive,
        lastActivityAt: new Date(entry.lastActivityAt).toISOString(),
        unloaded: entry.unloaded || undefined,
        unloadedAt: entry.unloadedAt ? new Date(entry.unloadedAt).toISOString() : undefined,
        unloadReason: entry.unloadReason ?? undefined,
      });
    }
    return out;
  }

  public getTab(tabId: string): ManagedTabEntry | null {
    return this.tabs.get(tabId) ?? null;
  }

  public countProfileTabs(perfilId: string): number {
    let count = 0;
    for (const t of this.tabs.values()) {
      if (t.perfilId === perfilId) count += 1;
    }
    return count;
  }

  public async ensurePersistentContext(opts: LaunchProfileContextOptions): Promise<BrowserContext> {
    const wantsHeadless =
      opts.headless ?? (process.env.CRIATIVO_BROWSER_HEADLESS !== "0");
    const cdpSig = opts.cdpUrl ? `cdp:${opts.cdpUrl}` : "spawn";
    const proxySig = `${cdpSig}|${wantsHeadless ? "headless" : "headed"}|${
      opts.proxy ? `${opts.proxy.server}|${opts.proxy.username ?? ""}` : "direct"
    }`;

    const existing = this.contexts.get(opts.perfilId);
    if (existing && existing.proxySignature === proxySig) {
      existing.lastUsedAt = Date.now();
      return existing.context;
    }

    if (existing) {
      await this.closeProfileContext(opts.perfilId);
    }

    if (opts.cdpUrl && opts.cdpUrl.trim()) {
      const safeEndpoint = assertLoopbackCdpEndpoint(opts.cdpUrl);
      const nativeExisting = await NativeCdpBrowserSession.connectExisting(safeEndpoint);
      const context = nativeExisting as unknown as BrowserContext;
      this.contexts.set(opts.perfilId, {
        context,
        proxySignature: proxySig,
        lastUsedAt: Date.now(),
      });
      return context;
    }

    const detected = this.detectBinary();
    if (!detected.available || !detected.executablePath) {
      throw new Error(
        detected.reason ?? "Chromium não disponível neste host para iniciar contexto CDP.",
      );
    }

    mkdirSync(opts.userDataDir, { recursive: true });

    const preferNative = process.env.CRIATIVO_BROWSER_DRIVER !== "playwright";
    const pw = preferNative ? null : await import("playwright-core").catch(() => null);

    let context: BrowserContext;
    if (pw) {
      context = await pw.chromium.launchPersistentContext(opts.userDataDir, {
        executablePath: detected.executablePath,
        headless: wantsHeadless,
        args: buildSafeChromiumLaunchArgs(),
        viewport: { width: 1280, height: 800 },
        ...(opts.proxy?.server
          ? {
              proxy: {
                server: opts.proxy.server,
                ...(opts.proxy.username ? { username: opts.proxy.username } : {}),
                ...(opts.proxy.password ? { password: opts.proxy.password } : {}),
              },
            }
          : {}),
      });
    } else {
      const nativeSession = await NativeCdpBrowserSession.launch({
        executablePath: detected.executablePath,
        userDataDir: opts.userDataDir,
        headless: wantsHeadless,
        args: buildSafeChromiumLaunchArgs(),
        proxy: opts.proxy ?? null,
      });
      context = nativeSession as unknown as BrowserContext;
    }

    this.contexts.set(opts.perfilId, {
      context,
      proxySignature: proxySig,
      lastUsedAt: Date.now(),
    });
    return context;
  }

  public async openTab(params: {
    perfilId: string;
    userDataDir: string;
    agenteId: string | null;
    url: string;
    cdpUrl?: string | null;
    headless?: boolean;
    proxy?: LaunchProfileContextOptions["proxy"];
    onPageNavigated?: (tab: ManagedTabEntry, url: string, title: string) => void;
  }): Promise<ManagedTabEntry> {
    const context = await this.ensurePersistentContext({
      perfilId: params.perfilId,
      userDataDir: params.userDataDir,
      cdpUrl: params.cdpUrl,
      headless: params.headless,
      proxy: params.proxy,
    });

    const page = await context.newPage();
    const cdpSession = await context.newCDPSession(page);
    const tabId = `tab-${randomUUID().slice(0, 8)}`;

    const entry: ManagedTabEntry = {
      tabId,
      perfilId: params.perfilId,
      agenteId: params.agenteId,
      page,
      cdpSession,
      revision: 1,
      snapshotRefs: new Map(),
      lastDialog: null,
      pendingDialogObj: null,
      userControl: false,
      screencastActive: false,
      screencastTimer: null,
      lastFrameSentAt: 0,
      teachRecording: false,
      teachStartedAt: null,
      lastActivityAt: Date.now(),
      virtualUrl: params.url,
      virtualTitle: "",
      userDataDir: params.userDataDir,
      unloaded: false,
      unloadedAt: null,
      unloadReason: null,
      onPageNavigated: params.onPageNavigated,
    };

    this.attachPageListeners(entry, page);
    this.fileChooser.attachSession(tabId, cdpSession, (evt) => this.onFileChooserCb?.(evt));
    this.tabs.set(tabId, entry);
    await page.goto(params.url, { waitUntil: "domcontentloaded", timeout: 25_000 });
    entry.virtualUrl = page.url();
    entry.virtualTitle = await page.title().catch(() => "");
    entry.lastActivityAt = Date.now();

    return entry;
  }

  private attachPageListeners(entry: ManagedTabEntry, page: Page): void {
    page.on("dialog", (dialog) => {
      entry.lastDialog = {
        type: dialog.type(),
        message: dialog.message(),
        defaultValue: dialog.defaultValue(),
      };
      entry.pendingDialogObj = dialog;
    });
    page.on("framenavigated", async (frame) => {
      if (frame === page.mainFrame()) {
        entry.revision += 1;
        entry.lastActivityAt = Date.now();
        entry.virtualUrl = frame.url();
        entry.virtualTitle = await page.title().catch(() => "");
        entry.onPageNavigated?.(entry, entry.virtualUrl, entry.virtualTitle);
      }
    });
    page.on("close", () => {
      if (entry.suppressCloseCleanup) return;
      if (entry.screencastTimer) clearInterval(entry.screencastTimer);
      this.tabs.delete(entry.tabId);
    });
  }

  /**
   * Cria uma aba virtual leve quando o host não possui binário Chromium instalado.
   */
  public createVirtualTab(params: {
    perfilId: string;
    agenteId: string | null;
    url: string;
    title?: string;
  }): ManagedTabEntry {
    const tabId = `tab-${randomUUID().slice(0, 8)}`;
    const entry: ManagedTabEntry = {
      tabId,
      perfilId: params.perfilId,
      agenteId: params.agenteId,
      page: null,
      cdpSession: null,
      revision: 1,
      snapshotRefs: new Map(),
      lastDialog: null,
      pendingDialogObj: null,
      userControl: false,
      screencastActive: false,
      screencastTimer: null,
      lastFrameSentAt: 0,
      teachRecording: false,
      teachStartedAt: null,
      lastActivityAt: Date.now(),
      virtualUrl: params.url,
      virtualTitle: params.title ?? "Sessão de Navegador",
      userDataDir: "",
      unloaded: false,
      unloadedAt: null,
      unloadReason: null,
    };
    this.tabs.set(tabId, entry);
    return entry;
  }

  public async captureAndEmitFrame(tabId: string, onFrame: ScreencastFrameCallback): Promise<void> {
    await captureTabScreenshotFrame(this.tabs.get(tabId), onFrame);
  }

  public async startScreencast(
    tabId: string,
    onFrame: ScreencastFrameCallback,
    fpsIntervalMs = MIN_SCREENCAST_FRAME_INTERVAL_MS,
  ): Promise<void> {
    await startTabScreencastLoop(this.tabs.get(tabId), onFrame, fpsIntervalMs);
  }

  public async stopScreencast(tabId: string): Promise<void> {
    await stopTabScreencastLoop(this.tabs.get(tabId));
  }

  public async dispatchHumanInput(tabId: string, event: HumanCdpInputEvent): Promise<void> {
    await dispatchHumanCdpInputEvent(this.tabs.get(tabId), tabId, event);
  }

  public async closeTab(tabId: string): Promise<boolean> {
    const entry = this.tabs.get(tabId);
    if (!entry) return false;
    await this.stopScreencast(tabId);
    this.fileChooser.clearTab(tabId);
    this.tabs.delete(tabId);
    if (entry.page) {
      await entry.page.close().catch(() => {});
    }
    return true;
  }

  public async closeProfileContext(perfilId: string): Promise<number> {
    let closedTabs = 0;
    for (const [id, tab] of this.tabs.entries()) {
      if (tab.perfilId === perfilId) {
        await this.closeTab(id);
        closedTabs += 1;
      }
    }
    const ctxEntry = this.contexts.get(perfilId);
    if (ctxEntry) {
      this.contexts.delete(perfilId);
      await ctxEntry.context.close().catch(() => {});
    }
    return closedTabs;
  }

  private async sweepIdleContexts(): Promise<void> {
    const now = Date.now();
    for (const [perfilId, ctxEntry] of this.contexts.entries()) {
      let latestTabActivity = ctxEntry.lastUsedAt;
      let hasActiveTakeover = false;
      for (const tab of this.tabs.values()) {
        if (tab.perfilId === perfilId) {
          latestTabActivity = Math.max(latestTabActivity, tab.lastActivityAt);
          if (tab.userControl || tab.screencastActive) {
            hasActiveTakeover = true;
          }
        }
      }
      if (!hasActiveTakeover && now - latestTabActivity > CONTEXT_IDLE_TTL_MS) {
        await this.closeProfileContext(perfilId);
      }
    }
  }

  public async unloadTab(
    tabId: string,
    reason = "Pressão de memória",
    pressureLevel: "elevated" | "critical" | "manual" = "manual",
  ): Promise<boolean> {
    const entry = this.tabs.get(tabId);
    if (!entry || entry.unloaded) return false;
    await executeNonDestructiveTabUnload(entry, reason, (id) => this.stopScreencast(id));
    await closeContextIfNoLoadedPages(entry.perfilId, Array.from(this.tabs.values()), this.contexts);
    this.onTabUnloadedCb?.(entry, pressureLevel);
    return true;
  }

  public async sweepMemoryPressureTabs(
    forceLevel?: "elevated" | "critical",
    options?: { elevatedIdleMs?: number; criticalIdleMs?: number; maxUnloadPerSweep?: number; nowMs?: number },
  ): Promise<string[]> {
    return await runMemoryPressureUnloadSweep({
      tabs: this.tabs,
      level: forceLevel ?? this.getMemoryPressureLevel(),
      options,
      unloadById: (id, reason, lvl) => this.unloadTab(id, reason, lvl),
    });
  }

  public async reloadUnloadedTab(
    tabId: string,
    resolveLaunchOpts: (entry: ManagedTabEntry) => LaunchProfileContextOptions,
  ): Promise<ManagedTabEntry> {
    const entry = this.tabs.get(tabId);
    if (!entry) throw new Error(`Aba '${tabId}' não encontrada para recarga.`);
    if (entry.page && !entry.unloaded) return entry;
    return await rehydrateUnloadedTabEntry(
      entry,
      async () => {
        const context = await this.ensurePersistentContext(resolveLaunchOpts(entry));
        const page = await context.newPage();
        const cdpSession = await context.newCDPSession(page);
        this.fileChooser.attachSession(tabId, cdpSession, (evt) => this.onFileChooserCb?.(evt));
        return { page, cdpSession };
      },
      (t, p) => this.attachPageListeners(t, p),
    );
  }

  public async closeAll(): Promise<void> {
    clearInterval(this.idleSweepTimer);
    for (const tabId of Array.from(this.tabs.keys())) {
      await this.closeTab(tabId);
    }
    for (const [perfilId, entry] of this.contexts.entries()) {
      this.contexts.delete(perfilId);
      await entry.context.close().catch(() => {});
    }
  }
}
