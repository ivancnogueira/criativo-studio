import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, safeStorage, screen, session, shell, type Tray } from "electron";
import {
  resolveDesktopProductRoot,
  resolveSafeUpdateArtifactPath,
  startEmbeddedDaemon,
  type EmbeddedDaemonHandle,
  type UpdateRestartPayload,
} from "./daemon-launcher.ts";
import { BrowserPipWindowController } from "./browser-pip-window.ts";
import { DetachedBrowserWindowController } from "./browser-window-detached.ts";
import { installDesktopCsp } from "./desktop-security.ts";
import { registerDesktopIpcHandlers } from "./main-ipc-handlers.ts";
import {
  cleanupOldUpdateArtifacts,
  launchNativeUpdateAndRelaunch,
} from "./update-relauncher.ts";
import { loadOrCreateSafeVaultMasterKey } from "./safe-vault-key.ts";
import { FloatingDockController } from "./floating-dock.ts";
import { createStudioTray } from "./tray-manager.ts";
import { startCuaDesktopRuntime, type CuaDesktopRuntimeHandle } from "./cua-driver-runtime.ts";
import { extractCriativoDeepLinkFromArgv, parseCriativoDeepLink } from "./deep-link-router.ts";
import type { DeepLinkRoute } from "@criativo/contracts";

const __dirname = dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;
let floatingDock: FloatingDockController | null = null;
let daemonHandle: EmbeddedDaemonHandle | null = null;
let trayHandle: Tray | null = null;
let cuaRuntime: CuaDesktopRuntimeHandle | null = null;
const browserPipController = new BrowserPipWindowController();
const detachedBrowserController = new DetachedBrowserWindowController();
let activeGlobalPaletteShortcut = "CommandOrControl+Shift+Space";

function registerCommandPaletteGlobalShortcut(accelerator: string): boolean {
  try {
    if (activeGlobalPaletteShortcut && globalShortcut.isRegistered(activeGlobalPaletteShortcut)) {
      globalShortcut.unregister(activeGlobalPaletteShortcut);
    }
    const clean = accelerator.trim() || "CommandOrControl+Shift+Space";
    const ok = globalShortcut.register(clean, () => {
      focusOrShowMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("criativo:open-command-palette");
      }
    });
    if (ok) {
      activeGlobalPaletteShortcut = clean;
    }
    return ok;
  } catch {
    return false;
  }
}
let pendingDeepLink: DeepLinkRoute | null = extractCriativoDeepLinkFromArgv(process.argv)
  ? (() => { try { return parseCriativoDeepLink(extractCriativoDeepLinkFromArgv(process.argv)!); } catch { return null; } })()
  : null;
let isQuitting = false;
let updateRestartInProgress = false;

function resolveWindowIconPath(productRoot: string): string | undefined {
  const candidates =
    process.platform === "win32"
      ? [
          join(productRoot, "apps", "desktop", "build", "icon.ico"),
          join(productRoot, "build", "icon.ico"),
          join(__dirname, "..", "build", "icon.ico"),
          join(productRoot, "apps", "desktop", "build", "icon.png"),
          join(productRoot, "build", "icon.png"),
          join(__dirname, "..", "build", "icon.png"),
        ]
      : [
          join(productRoot, "apps", "desktop", "build", "icon.png"),
          join(productRoot, "build", "icon.png"),
          join(__dirname, "..", "build", "icon.png"),
        ];
  return candidates.find((p) => existsSync(p));
}

function buildSplashDataUrl(_iconPath?: string): string {
  const html = `<!doctype html>
  <html lang="pt-BR">
    <head>
      <meta charset="utf-8" />
      <title>CriativoOS</title>
      <style>
        html,body{margin:0;height:100%;overflow:hidden;user-select:none;background:radial-gradient(circle at 50% 54%,#181615 0%,#0D0D0D 76%);display:flex;align-items:center;justify-content:center}
        .stage{position:relative;flex-shrink:0;width:960px;height:380px;transform-origin:center center}
        .glow{position:absolute;left:50%;top:250px;width:900px;height:210px;transform:translate(-50%,-45%);background:radial-gradient(ellipse at center,rgba(185,252,1,.20) 0%,rgba(0,49,204,.10) 48%,transparent 74%);filter:blur(36px);pointer-events:none;animation:pulse 1.8s ease-in-out infinite}
        .line{position:absolute;left:50%;top:250px;width:320px;height:2px;transform:translateX(-50%);border-radius:999px;background:linear-gradient(90deg,transparent,rgba(185,252,1,.58),rgba(255,255,255,.34),rgba(185,252,1,.58),transparent);box-shadow:0 0 22px rgba(185,252,1,.38);pointer-events:none;animation:pulse 1.8s ease-in-out infinite}
        @keyframes pulse{0%,100%{opacity:.65}50%{opacity:1}}
        @media (prefers-reduced-motion: reduce){.glow,.line{animation:none;opacity:1}}
      </style>
    </head>
    <body>
      <div class="stage" id="stage">
        <div class="glow"></div>
        <div class="line"></div>
      </div>
      <script>
        (function(){
          function applyStageScale(){
            var w=window.innerWidth||1380,h=window.innerHeight||880;
            var sc=Math.max(0.35,Math.min(1.85,Math.min((w*0.72)/960,(h*0.62)/380)));
            var st=document.getElementById("stage");
            if(st)st.style.transform="scale("+sc.toFixed(4)+")";
          }
          applyStageScale();
          window.addEventListener("resize",applyStageScale);
        })();
      </script>
    </body>
  </html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function isLocalDaemonOrigin(rawUrl: string, daemonPort: number): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:") return false;
    const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    return isLoopback && Number(parsed.port || 80) === daemonPort;
  } catch {
    return false;
  }
}

function openExternalValidated(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    void shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
}

function focusOrShowMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (daemonHandle) {
    const activeDaemon = daemonHandle;
    void activeDaemon
      .ensureRunning()
      .then((res) => {
        if (res.restarted && mainWindow && !mainWindow.isDestroyed()) {
          writeDesktopLog(`[Watchdog] Recarregando janela principal após recuperação do Daemon na porta ${res.port}.`);
          void mainWindow.loadURL(`${activeDaemon.baseUrl}/?fromSplash=1`);
        }
      })
      .catch((err) => {
        writeDesktopLog(
          `[Watchdog] Falha ao recuperar Daemon ao reabrir janela: ${err instanceof Error ? err.message : String(err)}`
        );
      });
  }
}

let allowSplashDataNavigation = true;

function createWindow(getDaemonPort: () => number, iconPath?: string): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.max(1024, workArea?.width || 1380),
    height: Math.max(680, workArea?.height || 880),
    minWidth: 1024,
    minHeight: 680,
    fullscreenable: true,
    title: "CriativoOS",
    backgroundColor: "#0D0D0D",
    ...(iconPath ? { icon: iconPath } : {}),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Fronteira rígida dinâmica contra navegação arbitrária: sempre consulta a porta ativa do daemon
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isLocalDaemonOrigin(url, getDaemonPort())) {
      openExternalValidated(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  win.webContents.on("will-navigate", (event: { preventDefault: () => void }, url: string) => {
    if (allowSplashDataNavigation && url.startsWith("data:text/html")) return;
    if (!isLocalDaemonOrigin(url, getDaemonPort())) {
      event.preventDefault();
      openExternalValidated(url);
    }
  });

  win.on("close", (event: { preventDefault: () => void }) => {
    if (!isQuitting && trayHandle) {
      // Mantém Daemon, WhatsApp e Rotinas 24/7 ativos na bandeja
      event.preventDefault();
      win.hide();
    }
  });

  win.once("ready-to-show", () => {
    win.maximize();
    win.show();
  });

  return win;
}

function registerIpcHandlers(userDataDir: string): void {
  registerDesktopIpcHandlers({
    userDataDir,
    preloadPath: join(__dirname, "preload.cjs"),
    getDaemonHandle: () => daemonHandle,
    getMainWindow: () => mainWindow,
    getFloatingDock: () => floatingDock,
    browserPipController,
    detachedBrowserController,
    registerCommandPaletteShortcut: registerCommandPaletteGlobalShortcut,
    resolveIconPath: resolveWindowIconPath,
    isLocalDaemonOrigin,
    openExternalValidated,
    focusOrShowMainWindow,
    onLog: writeDesktopLog,
  });
}

async function handleUpdateRestart(userDataDir: string, payload: UpdateRestartPayload): Promise<void> {
  if (updateRestartInProgress) return;
  let safeArtifactPath: string | null = null;

  if (payload.mode === "native_installer") {
    safeArtifactPath = resolveSafeUpdateArtifactPath(userDataDir, payload.stagedArtifactPath);
    if (!safeArtifactPath || !existsSync(safeArtifactPath)) {
      writeDesktopLog(
        `[AutoUpdate] Reinício com instalador abortado por caminho inválido/ausente: '${String(payload.stagedArtifactPath)}'`,
      );
      return;
    }
  }

  updateRestartInProgress = true;
  writeDesktopLog(
    `[AutoUpdate] Iniciando reinício de atualização (mode=${payload.mode}, version=${payload.version ?? "n/d"}, artifact=${safeArtifactPath ?? "hot_bundle"})`,
  );

  const handle = daemonHandle;
  daemonHandle = null;
  try {
    if (handle) {
      await handle.stop();
    }
  } catch {
    // prossegue mesmo que o daemon já tenha fechado
  }

  trayHandle?.destroy();
  trayHandle = null;
  floatingDock?.destroy();
  floatingDock = null;
  try {
    await cuaRuntime?.dispose?.();
  } catch {
    // ignora erro ao encerrar runtime CUA
  }
  cuaRuntime = null;
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.destroy();
    } catch {
      // ignora erro ao destruir janelas auxiliares
    }
  }
  mainWindow = null;
  isQuitting = true;

  if (payload.mode === "native_installer" && safeArtifactPath) {
    cleanupOldUpdateArtifacts(join(userDataDir, "updates"), [basename(safeArtifactPath)]);
    const launchRes = launchNativeUpdateAndRelaunch({
      platform: process.platform,
      currentPid: process.pid,
      currentExePath: process.execPath,
      artifactPath: safeArtifactPath,
      version: payload.version ?? null,
      appImagePath: process.env.APPIMAGE ?? null,
      logFilePath: join(userDataDir, "logs", "updater.log"),
      scriptDir: join(userDataDir, "updates"),
      openPathFallback: (p) => {
        void shell.openPath(p);
      },
    });
    writeDesktopLog(
      `[AutoUpdate] Launcher disparado (strategy=${launchRes.strategy}, pid=${launchRes.pid ?? "n/d"})`,
    );
    await new Promise((r) => setTimeout(r, 250));
    app.exit(0);
    return;
  }

  app.relaunch();
  app.exit(0);
}

let activeBootLogPath: string | null = null;

function writeDesktopLog(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  if (!activeBootLogPath) return;
  try {
    mkdirSync(dirname(activeBootLogPath), { recursive: true });
    appendFileSync(activeBootLogPath, line, "utf8");
  } catch {
    // ignora falha de escrita de log
  }
}

function isAllowedLoopbackOrigin(originUrl: string): boolean {
  if (!originUrl) return false;
  if (daemonHandle) {
    return isLocalDaemonOrigin(originUrl, daemonHandle.port);
  }
  try {
    const parsed = new URL(originUrl);
    return parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  } catch {
    return false;
  }
}

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (e) => {
    e.preventDefault();
  });
});

async function openNativeFolderDialogForeground(): Promise<{ canceled: boolean; path: string | null }> {
  const opts: Electron.OpenDialogOptions = {
    title: "Selecionar Pasta Autorizada",
    properties: ["openDirectory", "createDirectory"],
  };
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    const result = await dialog.showOpenDialog(mainWindow, opts);
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true, path: null };
    }
    return { canceled: false, path: result.filePaths[0]! };
  }

  // Sem janela principal visível (ex.: Cockpit aberto no navegador local ou app minimizado na bandeja):
  // cria janela host mínima alwaysOnTop para garantir que o diálogo nativo abra em primeiro plano.
  const workArea = screen.getPrimaryDisplay().workArea;
  const hostWin = new BrowserWindow({
    width: 1,
    height: 1,
    x: Math.round(workArea.x + workArea.width / 2),
    y: Math.round(workArea.y + workArea.height / 2),
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: false,
    alwaysOnTop: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  try {
    hostWin.setAlwaysOnTop(true, "screen-saver");
    hostWin.show();
    hostWin.focus();
    const result = await dialog.showOpenDialog(hostWin, opts);
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true, path: null };
    }
    return { canceled: false, path: result.filePaths[0]! };
  } finally {
    if (!hostWin.isDestroyed()) {
      hostWin.destroy();
    }
  }
}

async function bootstrapDesktop(): Promise<void> {
  const userDataDir =
    process.env.CRIATIVO_USER_DATA_DIR || join(app.getPath("appData"), "CriativoOS");
  const daemonOnlyMode = process.env.CRIATIVO_DESKTOP_DAEMON_ONLY === "1";
  const parsedPort = Number(process.env.CRIATIVO_PREFERRED_PORT || "3000");
  const preferredPort = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const effectiveAppVersion = process.env.CRIATIVO_APP_VERSION?.trim() || app.getVersion();
  try {
    app.setName("CriativoOS");
    app.setPath("userData", userDataDir);
  } catch {
    // ignora caso já esteja bloqueado
  }

  if (daemonOnlyMode) {
    await app.whenReady();
    activeBootLogPath = join(userDataDir, "logs", "desktop-boot.log");
    const vaultKey = loadOrCreateSafeVaultMasterKey(userDataDir, safeStorage, writeDesktopLog);
    const productRoot = resolveDesktopProductRoot({
      isPackaged: app.isPackaged,
      resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
    });
    daemonHandle = await startEmbeddedDaemon({
      productRoot,
      userDataDir,
      preferredPort,
      isPackaged: false,
      appVersion: effectiveAppVersion,
      vaultKey,
      onPickFolderRequested: openNativeFolderDialogForeground,
    });
    const shutdownDaemonOnly = () => {
      const h = daemonHandle;
      daemonHandle = null;
      void (h ? h.stop() : Promise.resolve()).finally(() => app.exit(0));
    };
    process.once("SIGINT", shutdownDaemonOnly);
    process.once("SIGTERM", shutdownDaemonOnly);
    console.log(`[Criativo Daemon Local] Pronto em ${daemonHandle.baseUrl}`);
    return;
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  try {
    app.setAsDefaultProtocolClient("criativo");
  } catch {
    // ambiente pode não suportar registro em modo dev
  }

  const dispatchDeepLinkUrl = (rawUrl: string | null) => {
    if (!rawUrl) return;
    try {
      const route = parseCriativoDeepLink(rawUrl);
      if (mainWindow && !mainWindow.isDestroyed() && daemonHandle) {
        focusOrShowMainWindow();
        mainWindow.webContents.send("criativo:deep-link", route);
      } else {
        pendingDeepLink = route;
      }
    } catch {
      // ignora deep link inválido/não autorizado
    }
  };

  app.on("open-url", (event, url) => {
    event.preventDefault();
    dispatchDeepLinkUrl(url);
  });

  app.on("second-instance", (_event, argv) => {
    focusOrShowMainWindow();
    dispatchDeepLinkUrl(extractCriativoDeepLinkFromArgv(argv));
  });

  await app.whenReady();

  const allowedPermissions = new Set(["media", "audioCapture", "microphone", "notifications", "clipboard-read", "fullscreen"]);
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    return isAllowedLoopbackOrigin(requestingOrigin) && allowedPermissions.has(permission);
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    const origin = wc?.getURL?.() || "";
    callback(isAllowedLoopbackOrigin(origin) && allowedPermissions.has(permission));
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const frameUrl = request.frame?.url || "";
    if (!isAllowedLoopbackOrigin(frameUrl)) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
      if (sources.length > 0) {
        callback({ video: sources[0] });
        return;
      }
    } catch {
      // fallback seguro caso desktopCapturer falhe
    }
    callback({});
  });

  activeBootLogPath = join(userDataDir, "logs", "desktop-boot.log");
  writeDesktopLog(`Iniciando CriativoOS v${app.getVersion()} (packaged=${app.isPackaged})`);
  const cleanedStaleUpdates = cleanupOldUpdateArtifacts(join(userDataDir, "updates"), [], {
    currentVersion: effectiveAppVersion,
  });
  if (cleanedStaleUpdates > 0) {
    writeDesktopLog(`[AutoUpdate] Limpeza no boot removeu ${cleanedStaleUpdates} arquivo(s) antigo(s) de updates/.`);
  }

  installDesktopCsp(
    session.defaultSession,
    (rawUrl) => isAllowedLoopbackOrigin(rawUrl),
    () => daemonHandle?.port ?? null,
  );

  const vaultKey = loadOrCreateSafeVaultMasterKey(userDataDir, safeStorage, writeDesktopLog);

  const productRoot = resolveDesktopProductRoot({
    isPackaged: app.isPackaged,
    resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
  });
  writeDesktopLog(`productRoot=${productRoot} | userDataDir=${userDataDir}`);

  const iconPath = resolveWindowIconPath(productRoot);
  registerIpcHandlers(userDataDir);
  registerCommandPaletteGlobalShortcut(activeGlobalPaletteShortcut);

  // Inicia janela imediata com Splash enquanto Daemon sobe silenciosamente em background
  mainWindow = createWindow(() => daemonHandle?.port ?? preferredPort, iconPath);
  const splashStartedAt = Date.now();
  await mainWindow.loadURL(buildSplashDataUrl(iconPath));

  daemonHandle = await startEmbeddedDaemon({
    productRoot,
    userDataDir,
    preferredPort,
    isPackaged: app.isPackaged,
    appVersion: effectiveAppVersion,
    vaultKey,
    onPickFolderRequested: openNativeFolderDialogForeground,
    onUpdateRestartRequested: (payload) => {
      void handleUpdateRestart(userDataDir, payload);
    },
    onDaemonCrashed: (code, signal) => {
      writeDesktopLog(`[Watchdog] Daemon caiu inesperadamente (code=${code ?? "null"}, signal=${signal ?? "null"})`);
    },
    onDaemonRestarted: (port, attempt) => {
      writeDesktopLog(`[Watchdog] Daemon reiniciado na porta ${port} (tentativa #${attempt})`);
    },
  });
  writeDesktopLog(`Daemon embutido pronto em ${daemonHandle.baseUrl}`);

  trayHandle = createStudioTray({
    port: daemonHandle.port,
    productRoot,
    userDataDir,
    onShowWindow: () => focusOrShowMainWindow(),
    onToggleFloatingDock: () => {
      void floatingDock?.toggleVisible();
    },
    onToggleFloatingDockAutoHide: () => {
      if (!floatingDock) return false;
      const nextPinned = !floatingDock.getState().pinned;
      floatingDock.setPinned(nextPinned);
      return !nextPinned;
    },
    onCheckUpdates: () => {
      const token = process.env.CRIATIVO_SERVER_ACCESS_TOKEN?.trim();
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      void fetch(`${daemonHandle?.baseUrl}/api/studio/updates/check`, { method: "POST", headers }).catch(() => {});
    },
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
  });

  const splashElapsedMs = Math.max(0, Date.now() - splashStartedAt);
  allowSplashDataNavigation = false;
  await mainWindow.loadURL(`${daemonHandle.baseUrl}/?fromSplash=1&splashElapsed=${splashElapsedMs}`);
  if (pendingDeepLink) {
    mainWindow.webContents.send("criativo:deep-link", pendingDeepLink);
    pendingDeepLink = null;
  }

  cuaRuntime = await startCuaDesktopRuntime({
    getDaemonBaseUrl: () => daemonHandle?.baseUrl ?? "",
    getDaemonPort: () => daemonHandle?.port ?? null,
    getServerToken: () => process.env.CRIATIVO_SERVER_ACCESS_TOKEN ?? null,
    onLog: writeDesktopLog,
  }).catch(() => null);

  floatingDock = new FloatingDockController({
    daemonBaseUrl: daemonHandle.baseUrl,
    userDataDir,
    isAllowedOrigin: (rawUrl) => isLocalDaemonOrigin(rawUrl, daemonHandle?.port ?? 3000),
    onOpenExternal: (rawUrl) => openExternalValidated(rawUrl),
    onLog: writeDesktopLog,
  });
  await floatingDock.init();
}

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("will-quit", (event: { preventDefault: () => void }) => {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore
  }
  browserPipController.close();
  detachedBrowserController.close();
  void cuaRuntime?.dispose();
  cuaRuntime = null;
  floatingDock?.destroy();
  floatingDock = null;
  if (!daemonHandle) return;
  const handle = daemonHandle;
  daemonHandle = null;
  event.preventDefault();
  void handle.stop().finally(() => {
    trayHandle?.destroy();
    trayHandle = null;
    app.quit();
  });
});

app.on("window-all-closed", () => {
  // Mantém executando na bandeja do sistema mesmo sem janela visível até Quit explícito
  if (isQuitting) {
    app.quit();
  }
});

bootstrapDesktop().catch((err) => {
  const errMsg = err instanceof Error ? err.stack || err.message : String(err);
  writeDesktopLog(`ERRO FATAL: ${errMsg}`);
  console.error("[Criativo Desktop] Falha ao iniciar aplicativo:", err);
  try {
    dialog.showErrorBox(
      "CriativoOS — Falha ao iniciar",
      `Não foi possível iniciar o motor local do aplicativo.\n\nDetalhes: ${
        err instanceof Error ? err.message : String(err)
      }${activeBootLogPath ? `\n\nLog salvo em:\n${activeBootLogPath}` : ""}`,
    );
  } catch {
    // ignora se dialog falhar antes de app ready
  }
  isQuitting = true;
  app.quit();
});
