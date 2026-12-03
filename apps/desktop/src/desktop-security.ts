import { ipcMain, type IpcMainInvokeEvent, type Session } from "electron";

/**
 * Monta política CSP restritiva para o Cockpit servido pelo daemon loopback.
 * Quando `expectedPort` é informada, trava todas as diretivas à porta exata do daemon.
 */
export function buildDesktopCspHeader(expectedPort?: number | null): string {
  const portSpec =
    typeof expectedPort === "number" && Number.isInteger(expectedPort) && expectedPort > 0
      ? String(expectedPort)
      : "*";
  return [
    `default-src 'self' http://127.0.0.1:${portSpec}`,
    `connect-src 'self' http://127.0.0.1:${portSpec} ws://127.0.0.1:${portSpec} http://localhost:${portSpec} ws://localhost:${portSpec}`,
    `img-src 'self' data: blob: http://127.0.0.1:${portSpec} http://localhost:${portSpec}`,
    `media-src 'self' data: blob: http://127.0.0.1:${portSpec} http://localhost:${portSpec}`,
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Verifica se a URL do frame que originou o IPC pertence ao loopback local confiável.
 */
export function isTrustedIpcSenderFrame(
  frameUrl: string | undefined | null,
  expectedPort?: number | null
): boolean {
  if (!frameUrl || typeof frameUrl !== "string") return false;
  try {
    const parsed = new URL(frameUrl);
    if (parsed.protocol !== "http:") return false;
    const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    if (!isLoopback) return false;
    if (expectedPort && expectedPort > 0) {
      return Number(parsed.port || 80) === expectedPort;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Registra handler `ipcMain.handle` exigindo origem `event.senderFrame?.url` confiável do daemon local.
 */
export function registerTrustedIpcHandle<TArgs extends unknown[], TResult>(
  channel: string,
  getDaemonPort: () => number | null | undefined,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => TResult | Promise<TResult>,
  onRejected?: (channel: string, frameUrl: string | undefined) => void
): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    const frameUrl = event.senderFrame?.url;
    if (!isTrustedIpcSenderFrame(frameUrl, getDaemonPort())) {
      onRejected?.(channel, frameUrl);
      throw new Error(
        `[CRV-AUTH-002] Invocação IPC bloqueada para '${channel}': origem '${frameUrl ?? "desconhecida"}' não confiável.`
      );
    }
    return await handler(event, ...(args as TArgs));
  });
}

/**
 * Aplica Content-Security-Policy restritiva em todas as respostas HTTP servidas para janelas do estúdio.
 */
export function installDesktopCsp(
  targetSession: Session,
  isAllowedOrigin: (url: string) => boolean,
  getDaemonPort?: () => number | null | undefined,
): void {
  targetSession.webRequest.onHeadersReceived((details, callback) => {
    const url = details.url || "";
    if (!isAllowedOrigin(url)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const cspHeader = buildDesktopCspHeader(getDaemonPort?.() ?? null);
    const headers: Record<string, string | string[]> = {
      ...(details.responseHeaders ?? {}),
    };
    delete headers["content-security-policy"];
    delete headers["Content-Security-Policy"];
    headers["Content-Security-Policy"] = [cspHeader];
    callback({ responseHeaders: headers });
  });
}
