import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CDPSession, Dialog, Page } from "playwright-core";
import type { SnapshotRefMeta } from "../browser-snapshot.ts";

export const MIN_SCREENCAST_FRAME_INTERVAL_MS = 50; // ~20 fps para interação humana fluida

export interface ChromiumDetectionResult {
  available: boolean;
  executablePath: string | null;
  reason?: string;
}

export interface ManagedTabEntry {
  tabId: string;
  perfilId: string;
  agenteId: string | null;
  page: Page | null;
  cdpSession: CDPSession | null;
  revision: number;
  snapshotRefs: Map<string, SnapshotRefMeta>;
  lastDialog: { type: string; message: string; defaultValue: string } | null;
  pendingDialogObj: Dialog | null;
  userControl: boolean;
  screencastActive: boolean;
  screencastMinIntervalMs?: number;
  screencastTimer: ReturnType<typeof setInterval> | null;
  lastFrameSentAt: number;
  teachRecording: boolean;
  teachStartedAt: number | null;
  lastActivityAt: number;
  virtualUrl: string;
  virtualTitle: string;
  userDataDir: string;
  unloaded: boolean;
  unloadedAt: number | null;
  unloadReason: string | null;
  suppressCloseCleanup?: boolean;
  onPageNavigated?: (tab: ManagedTabEntry, url: string, title: string) => void;
}

export interface HumanCdpInputEvent {
  type:
    | "mousePressed"
    | "mouseReleased"
    | "mouseMoved"
    | "mouseWheel"
    | "wheel"
    | "keyDown"
    | "keyUp"
    | "insertText";
  x?: number;
  y?: number;
  button?: "left" | "middle" | "right" | "none";
  clickCount?: number;
  deltaX?: number;
  deltaY?: number;
  key?: string;
  code?: string;
  text?: string;
  modifiers?: number;
}

export type ScreencastFrameCallback = (frame: {
  tabId: string;
  dataUrl: string;
  width: number;
  height: number;
  url: string;
  title: string;
  userControl: boolean;
}) => void;

/**
 * Localiza um executável compatível com Chrome DevTools Protocol no host atual sem quebrar se ausente.
 */
export function detectChromiumExecutable(workspaceRoot: string): ChromiumDetectionResult {
  if (process.env.CRIATIVO_DISABLE_CHROMIUM === "1") {
    return {
      available: false,
      executablePath: null,
      reason: "Execução Chromium desativada explicitamente via CRIATIVO_DISABLE_CHROMIUM=1.",
    };
  }

  const envPath = process.env.CRIATIVO_CHROMIUM_PATH?.trim();
  if (envPath && existsSync(envPath)) {
    return { available: true, executablePath: envPath };
  }

  const managedDir = resolve(workspaceRoot, "dados", "browser-runtime");
  const candidates: string[] = [
    join(managedDir, "chrome-linux", "chrome"),
    join(managedDir, "chrome-win", "chrome.exe"),
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/microsoft-edge",
    "/snap/bin/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    ...(process.env.LOCALAPPDATA
      ? [
          join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
          join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
      : []),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ];

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return { available: true, executablePath: candidate };
    }
  }

  return {
    available: false,
    executablePath: null,
    reason:
      "Nenhum executável Chromium/Chrome/Edge foi encontrado no sistema. Defina CRIATIVO_CHROMIUM_PATH ou instale o pacote chromium no host.",
  };
}

export function buildSafeChromiumLaunchArgs(): string[] {
  const args = [
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-popup-blocking",
  ];
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    args.push("--no-sandbox", "--disable-setuid-sandbox");
  }
  return args;
}

export async function captureTabScreenshotFrame(
  entry: ManagedTabEntry | undefined,
  onFrame: ScreencastFrameCallback,
): Promise<void> {
  if (!entry || !entry.page) return;
  try {
    const buf = await entry.page.screenshot({ type: "jpeg", quality: 72 });
    const vp = entry.page.viewportSize() ?? { width: 1280, height: 800 };
    entry.virtualUrl = entry.page.url();
    entry.virtualTitle = await entry.page.title().catch(() => entry.virtualTitle);
    entry.lastFrameSentAt = Date.now();
    onFrame({
      tabId: entry.tabId,
      dataUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
      width: vp.width,
      height: vp.height,
      url: entry.virtualUrl,
      title: entry.virtualTitle,
      userControl: entry.userControl,
    });
  } catch {
    // Ignora falha transitória durante navegação inicial
  }
}

export async function startTabScreencastLoop(
  entry: ManagedTabEntry | undefined,
  onFrame: ScreencastFrameCallback,
  fpsIntervalMs = MIN_SCREENCAST_FRAME_INTERVAL_MS,
): Promise<void> {
  if (!entry) return;
  entry.screencastMinIntervalMs = Math.max(MIN_SCREENCAST_FRAME_INTERVAL_MS, fpsIntervalMs);
  if (entry.screencastActive) return;

  entry.screencastActive = true;
  entry.lastActivityAt = Date.now();

  const emitThrottled = (base64Jpeg: string, width = 1280, height = 800): void => {
    const now = Date.now();
    const activeInterval = entry.screencastMinIntervalMs ?? MIN_SCREENCAST_FRAME_INTERVAL_MS;
    if (now - entry.lastFrameSentAt < activeInterval) {
      return;
    }
    entry.lastFrameSentAt = now;
    onFrame({
      tabId: entry.tabId,
      dataUrl: `data:image/jpeg;base64,${base64Jpeg}`,
      width,
      height,
      url: entry.page ? entry.page.url() : entry.virtualUrl,
      title: entry.virtualTitle,
      userControl: entry.userControl,
    });
  };

  if (entry.cdpSession && entry.page) {
    await captureTabScreenshotFrame(entry, onFrame);

    try {
      entry.cdpSession.on("Page.screencastFrame", async (payload: {
        data: string;
        sessionId: number;
        metadata?: { deviceWidth?: number; deviceHeight?: number };
      }) => {
        if (!entry.screencastActive) return;
        await entry.cdpSession
          ?.send("Page.screencastFrameAck", { sessionId: payload.sessionId })
          .catch(() => {});
        emitThrottled(
          payload.data,
          payload.metadata?.deviceWidth ?? 1280,
          payload.metadata?.deviceHeight ?? 800,
        );
      });

      await entry.cdpSession.send("Page.startScreencast", {
        format: "jpeg",
        quality: 72,
        maxWidth: 1280,
        maxHeight: 800,
        everyNthFrame: 1,
      });
    } catch {
      // Segue com fallback de polling abaixo
    }

    entry.screencastTimer = setInterval(async () => {
      if (!entry.screencastActive || !entry.page) return;
      if (Date.now() - entry.lastFrameSentAt < 220) return;
      try {
        const buf = await entry.page.screenshot({ type: "jpeg", quality: 70 });
        const vp = entry.page.viewportSize() ?? { width: 1280, height: 800 };
        entry.virtualTitle = await entry.page.title().catch(() => entry.virtualTitle);
        emitThrottled(buf.toString("base64"), vp.width, vp.height);
      } catch {
        // Ignora falha transitória de captura
      }
    }, 250);
    entry.screencastTimer.unref?.();
  }
}

export async function stopTabScreencastLoop(entry: ManagedTabEntry | undefined): Promise<void> {
  if (!entry) return;
  entry.screencastActive = false;
  if (entry.screencastTimer) {
    clearInterval(entry.screencastTimer);
    entry.screencastTimer = null;
  }
  if (entry.cdpSession) {
    await entry.cdpSession.send("Page.stopScreencast").catch(() => {});
  }
}

export async function dispatchHumanCdpInputEvent(
  entry: ManagedTabEntry | undefined,
  tabId: string,
  event: HumanCdpInputEvent,
): Promise<void> {
  if (!entry) {
    throw new Error(`Aba '${tabId}' não encontrada.`);
  }
  entry.lastActivityAt = Date.now();

  if (!entry.cdpSession) {
    return;
  }

  if (
    event.type === "mousePressed" ||
    event.type === "mouseReleased" ||
    event.type === "mouseMoved"
  ) {
    await entry.cdpSession.send("Input.dispatchMouseEvent", {
      type: event.type,
      x: Math.max(0, Math.round(event.x ?? 0)),
      y: Math.max(0, Math.round(event.y ?? 0)),
      button: event.button ?? "left",
      clickCount: event.clickCount ?? 1,
      modifiers: event.modifiers ?? 0,
    });
    return;
  }

  if (event.type === "wheel" || event.type === "mouseWheel") {
    await entry.cdpSession.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: Math.max(0, Math.round(event.x ?? 0)),
      y: Math.max(0, Math.round(event.y ?? 0)),
      deltaX: Math.round(event.deltaX ?? 0),
      deltaY: Math.round(event.deltaY ?? 0),
    });
    return;
  }

  if (event.type === "insertText" && typeof event.text === "string") {
    await entry.cdpSession.send("Input.insertText", { text: event.text });
    return;
  }

  if (event.type === "keyDown" || event.type === "keyUp") {
    await entry.cdpSession.send("Input.dispatchKeyEvent", {
      type: event.type,
      key: event.key ?? "",
      code: event.code ?? "",
      text: event.type === "keyDown" && event.text ? event.text : undefined,
      modifiers: event.modifiers ?? 0,
    });
  }
}
