export interface CdpFileChooserOpenedPayload {
  backendNodeId?: number;
  mode?: string;
  frameId?: string;
}

export interface CdpSessionLike {
  send(method: "Page.setInterceptFileChooserDialog", params?: { enabled: boolean }): Promise<unknown>;
  send(method: "DOM.setFileInputFiles", params?: { backendNodeId?: number; files: string[] }): Promise<unknown>;
  on?(event: "Page.fileChooserOpened", listener: (payload: CdpFileChooserOpenedPayload) => void): unknown;
}

export interface BrowserFileChooserEvent {
  tabId: string;
  mode: "selectSingle" | "selectMultiple";
  multiple: boolean;
}

export interface PendingFileChooserEntry {
  tabId: string;
  backendNodeId: number;
  mode: "selectSingle" | "selectMultiple";
  frameId: string | null;
  openedAt: number;
}

interface FileChooserWaiter {
  resolve: (entry: PendingFileChooserEntry) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Intercepta eventos CDP `Page.fileChooserOpened` por aba para permitir envio de arquivos
 * tanto por ferramentas autônomas (`upload_files`) quanto pelo usuário via navegador integrado.
 */
export class BrowserFileChooserManager {
  private readonly attachedSessions = new WeakSet<object>();
  private readonly pendingByTab = new Map<string, PendingFileChooserEntry>();
  private readonly waitersByTab = new Map<string, FileChooserWaiter>();

  public attachSession(
    tabId: string,
    cdpSession: CdpSessionLike | null | undefined,
    onHumanPrompt?: (evt: BrowserFileChooserEvent) => void,
  ): void {
    if (!cdpSession) return;
    if (!this.attachedSessions.has(cdpSession)) {
      this.attachedSessions.add(cdpSession);
      void cdpSession
        .send("Page.setInterceptFileChooserDialog", { enabled: true })
        .catch(() => {});

      cdpSession.on?.("Page.fileChooserOpened", (payload) => {
        const backendNodeId =
          typeof payload.backendNodeId === "number" ? payload.backendNodeId : null;
        if (backendNodeId === null) return;
        const mode: "selectSingle" | "selectMultiple" =
          payload.mode === "selectMultiple" ? "selectMultiple" : "selectSingle";
        const frameId = typeof payload.frameId === "string" ? payload.frameId : null;
        const entry: PendingFileChooserEntry = {
          tabId,
          backendNodeId,
          mode,
          frameId,
          openedAt: Date.now(),
        };
        this.pendingByTab.set(tabId, entry);

        const waiter = this.waitersByTab.get(tabId);
        if (waiter) {
          this.waitersByTab.delete(tabId);
          clearTimeout(waiter.timer);
          waiter.resolve(entry);
          return;
        }

        onHumanPrompt?.({
          tabId,
          mode,
          multiple: mode === "selectMultiple",
        });
      });
    }
  }

  public waitForFileChooser(tabId: string, timeoutMs = 4500): Promise<PendingFileChooserEntry> {
    const existing = this.pendingByTab.get(tabId);
    if (existing && Date.now() - existing.openedAt < 2000) {
      return Promise.resolve(existing);
    }

    const prevWaiter = this.waitersByTab.get(tabId);
    if (prevWaiter) {
      this.waitersByTab.delete(tabId);
      clearTimeout(prevWaiter.timer);
      prevWaiter.reject(new Error("Substituído por nova espera de seletor de arquivos."));
    }

    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.waitersByTab.delete(tabId);
        rejectPromise(
          new Error(
            "Timeout aguardando abertura do seletor de arquivos nativo (Page.fileChooserOpened).",
          ),
        );
      }, Math.max(500, timeoutMs));
      timer.unref?.();

      this.waitersByTab.set(tabId, {
        resolve: resolvePromise,
        reject: rejectPromise,
        timer,
      });
    });
  }

  public async applyFilesToPendingChooser(
    tabId: string,
    cdpSession: CdpSessionLike | null | undefined,
    files: string[],
  ): Promise<{ ok: boolean; count: number }> {
    if (!cdpSession) {
      throw new Error(`Sessão CDP indisponível para concluir upload na aba '${tabId}'.`);
    }
    const pending = this.pendingByTab.get(tabId);
    if (!pending) {
      throw new Error(
        `Nenhum seletor de arquivos pendente para a aba '${tabId}'. Clique novamente no botão de upload antes de enviar.`,
      );
    }
    await cdpSession.send("DOM.setFileInputFiles", {
      backendNodeId: pending.backendNodeId,
      files,
    });
    this.pendingByTab.delete(tabId);
    return { ok: true, count: files.length };
  }

  public clearTab(tabId: string): void {
    this.pendingByTab.delete(tabId);
    const waiter = this.waitersByTab.get(tabId);
    if (waiter) {
      this.waitersByTab.delete(tabId);
      clearTimeout(waiter.timer);
      waiter.reject(new Error(`Aba '${tabId}' encerrada antes de concluir o upload.`));
    }
  }
}
