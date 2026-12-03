import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import type { FolderGovernanceContext } from "../server/tools/phase15-governance.ts";
import { buildAcpAdditionalDirectories, evaluateAcpPermissionRequest, sendAcpSessionNewWithFallback } from "./acp-folder-governance.ts";
import { spawnProviderProcess } from "./provider-runtime-resolver.ts";
import { ACP_MAX_MESSAGE_BYTES, NdjsonBufferedLineReader } from "./acp-stream-framing.ts";
import { acpSessionCache, runWithAcpSessionCache } from "./acp-session-cache.ts";
import { createAcpStreamPresentation, createTurnStallWatchdog, detectAcpBackgroundTaskOutput, getLastMcpActivityAt, hasActiveMcpToolForAgent, type AcpToolStepEvent } from "./turn-stall-watchdog.ts";

export const OPENCODE_SESSION_NEW_TIMEOUT_MS = 60_000;

interface PendingRpc {
  method: string;
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
  touchActivity?: () => void;
  cleanup?: () => void;
}

interface OpenCodeConfigOption {
  id?: string;
  category?: string;
  currentValue?: string;
  options?: Array<{ value?: string; name?: string }>;
}

export class OpenCodeAcpConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly stdoutReader: NdjsonBufferedLineReader;
  private readonly pending = new Map<number, PendingRpc>();
  private readonly openToolCalls = new Set<string>();
  private readonly deferredCloseTimers = new Set<NodeJS.Timeout>();
  private readonly streamPresentation = createAcpStreamPresentation();
  private detectedBackgroundTaskInTurn = false;
  private nextId = 1;
  private closed = false;
  private initialized = false;
  private supportsImages = true;
  private stderrTail: string[] = [];
  private onChunk: ((txt: string) => void) | null = null;
  private onUsage: ((used: number) => void) | null = null;
  private activeFolderGovernance: FolderGovernanceContext | null = null;

  constructor(
    executable: string,
    cwd: string,
    extraEnv: Record<string, string | undefined>,
    options?: { maxMessageBytes?: number },
  ) {
    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      ...extraEnv,
    };
    for (const [k, v] of Object.entries(extraEnv)) {
      if (v === undefined) delete childEnv[k];
    }
    this.child = spawnProviderProcess(executable, ["acp"], {
      cwd,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.child.stdin.on("error", () => {
      this.closed = true;
    });

    this.child.stderr.on("data", (chunk) => {
      for (const wait of this.pending.values()) {
        wait.touchActivity?.();
      }
      const txt = chunk.toString("utf8").trim();
      if (!txt) return;
      this.stderrTail.push(txt.slice(-260));
      if (this.stderrTail.length > 6) this.stderrTail.shift();
    });

    this.stdoutReader = new NdjsonBufferedLineReader({
      stream: this.child.stdout,
      maxMessageBytes: options?.maxMessageBytes ?? ACP_MAX_MESSAGE_BYTES,
      onOversizedLine: (info) => {
        const err = new Error(
          `Payload ACP excedeu o limite seguro de 256 MB (${Math.round(info.byteLength / 1024)} KB) e foi descartado sem afetar outras sessões.`,
        );
        const target =
          Array.from(this.pending.entries()).find(([, w]) => w.method === "session/prompt") ??
          Array.from(this.pending.entries())[0];
        if (!target) return;
        const [id, wait] = target;
        this.pending.delete(id);
        if (wait.timer) clearTimeout(wait.timer);
        wait.cleanup?.();
        wait.reject(err);
      },
      onLine: (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof msg.method === "string" && msg.id !== undefined) {
        for (const wait of this.pending.values()) {
          wait.touchActivity?.();
        }
        try {
          if (msg.method === "session/request_permission") {
            const optionId = evaluateAcpPermissionRequest(msg.params, this.activeFolderGovernance);
            this.send({ id: msg.id, result: { outcome: { outcome: "selected", optionId } } });
          } else {
            this.send({ id: msg.id, error: { code: -32601, message: "Method not found" } });
          }
        } catch {
          // ignora
        }
        return;
      }

      if (msg.method === "session/update" && msg.params && typeof msg.params === "object") {
        const upd = (msg.params as {
          update?: {
            sessionUpdate?: string;
            toolCallId?: string;
            status?: string;
            title?: unknown;
            name?: unknown;
            kind?: unknown;
            rawOutput?: unknown;
            content?: { type?: string; text?: string };
            used?: number;
          };
        }).update;
        if (!upd) return;
        if (upd.sessionUpdate === "tool_call" && typeof upd.toolCallId === "string" && upd.toolCallId) {
          this.openToolCalls.add(upd.toolCallId);
        } else if (upd.sessionUpdate === "tool_call_update" && typeof upd.toolCallId === "string" && upd.toolCallId) {
          const st = String(upd.status ?? "").toLowerCase();
          if (st === "completed" || st === "failed" || st === "cancelled" || st === "error") {
            this.openToolCalls.delete(upd.toolCallId);
            if (detectAcpBackgroundTaskOutput(upd.rawOutput)) {
              this.detectedBackgroundTaskInTurn = true;
            }
          } else {
            this.openToolCalls.add(upd.toolCallId);
          }
        }
        for (const wait of this.pending.values()) {
          wait.touchActivity?.();
        }
        if (upd.sessionUpdate === "usage_update" && typeof upd.used === "number") {
          this.onUsage?.(upd.used);
        } else {
          this.streamPresentation.handleUpdate(upd, this.onChunk);
        }
        return;
      }

      if (typeof msg.id === "number") {
        const wait = this.pending.get(msg.id);
        if (!wait) return;
        this.pending.delete(msg.id);
        if (wait.timer) clearTimeout(wait.timer);
        wait.cleanup?.();
        if (msg.error !== undefined) {
          const rec = msg.error as { message?: string; data?: { details?: string } };
          wait.reject(new Error(rec.data?.details || rec.message || "Falha no servidor OpenCode ACP."));
        } else {
          wait.resolve(msg.result);
        }
      }
      },
    });

    this.child.on("exit", (code) => {
      this.closed = true;
      this.openToolCalls.clear();
      this.streamPresentation.reset(null);
      const errDetail = this.stderrTail.length > 0 ? this.stderrTail[this.stderrTail.length - 1] : "";
      const errMessage = errDetail
        ? `Servidor OpenCode ACP encerrou (código ${code ?? "null"}): ${errDetail}`
        : `Servidor OpenCode ACP encerrou (código ${code ?? "null"}).`;
      for (const [id, wait] of this.pending.entries()) {
        if (wait.timer) clearTimeout(wait.timer);
        wait.cleanup?.();
        wait.reject(new Error(errMessage));
        this.pending.delete(id);
      }
      this.stdoutReader.dispose();
    });
  }

  public isAlive(): boolean {
    return !this.closed && !this.child.killed;
  }

  private send(payload: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
  }

  private request<T = unknown>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    options?: {
      signal?: AbortSignal;
      resetOnActivity?: boolean;
      agentId?: string | null;
      onAbortSendCancelSessionId?: string;
    }
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error("Conexão OpenCode ACP fechada."));
    if (options?.signal?.aborted) {
      const abortErr = new Error("Turno interrompido.");
      abortErr.name = "AbortError";
      return Promise.reject(abortErr);
    }
    const id = this.nextId++;
    return new Promise<T>((resolvePromise, rejectPromise) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let watchdog: ReturnType<typeof createTurnStallWatchdog> | null = null;

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        watchdog?.stop();
        if (options?.signal && onSignalAbort) {
          options.signal.removeEventListener("abort", onSignalAbort);
        }
      };

      const failTimeout = (silentSeconds: number) => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        cleanup();
        if (options?.onAbortSendCancelSessionId && !this.closed) {
          try {
            this.send({
              method: "session/cancel",
              params: { sessionId: options.onAbortSendCancelSessionId },
            });
          } catch {
            // ignora
          }
        }
        const suffix = options?.resetOnActivity ? " de silêncio" : "";
        rejectPromise(new Error(`Timeout (${silentSeconds}s${suffix}) em OpenCode '${method}'.`));
      };

      if (options?.resetOnActivity) {
        watchdog = createTurnStallWatchdog({
          stallMs: timeoutMs,
          toolStallMs: null,
          isToolRunning: () => this.openToolCalls.size > 0 || hasActiveMcpToolForAgent(options.agentId),
          getExternalActivityAt: () => getLastMcpActivityAt(options.agentId),
          onStall: () => failTimeout(Math.round(timeoutMs / 1000)),
        });
      } else {
        timer = setTimeout(() => failTimeout(Math.round(timeoutMs / 1000)), timeoutMs);
        timer.unref?.();
      }

      const onSignalAbort = () => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        cleanup();
        if (options?.onAbortSendCancelSessionId && !this.closed) {
          try {
            this.send({
              method: "session/cancel",
              params: { sessionId: options.onAbortSendCancelSessionId },
            });
          } catch {
            // ignora
          }
        }
        const abortErr = new Error("Turno interrompido.");
        abortErr.name = "AbortError";
        rejectPromise(abortErr);
      };

      if (options?.signal) {
        options.signal.addEventListener("abort", onSignalAbort, { once: true });
      }

      this.pending.set(id, {
        method,
        resolve: (res) => {
          if (settled) return;
          settled = true;
          resolvePromise(res as T);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          rejectPromise(err);
        },
        timer,
        cleanup,
        ...(watchdog
          ? {
              touchActivity: () => {
                if (!settled) watchdog?.touch();
              },
            }
          : {}),
      });

      try {
        this.send({ id, method, params });
      } catch (err) {
        settled = true;
        cleanup();
        this.pending.delete(id);
        rejectPromise(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async runPrompt(input: {
    cwd: string;
    promptText: string;
    incrementalPromptText?: string;
    reuseKey?: string;
    configFingerprint?: string;
    modelId: string;
    effort?: string;
    turnMode?: "light" | "action";
    timeoutMs: number;
    signal?: AbortSignal;
    agentId?: string | null;
    mcpServers?: unknown[];
    folderGovernance?: FolderGovernanceContext | null;
    imagePaths?: string[];
    onDelta?: (chunk: string) => void;
    onToolStep?: (step: AcpToolStepEvent) => void;
  }): Promise<{
    text: string;
    modelUsed: string;
    usage: { uncachedInput: number; cachedInput: number; output: number };
  }> {
    if (!this.initialized) {
      const initRes = await this.request<{
        agentCapabilities?: { promptCapabilities?: { image?: boolean } };
      }>(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: "criativo-ai-studio", title: "CriativoOS", version: "1.0.0" },
        },
        20_000,
        { signal: input.signal }
      );
      this.supportsImages = initRes?.agentCapabilities?.promptCapabilities?.image !== false;
      this.initialized = true;
    }

    const resolvedMcpServers = Array.isArray(input.mcpServers) ? input.mcpServers : [];
    const additionalDirs = buildAcpAdditionalDirectories(input.folderGovernance, input.turnMode);
    const closeSession = (sid: string) => {
      if (!this.closed) {
        void this.request("session/close", { sessionId: sid }, 3_000).catch(() => {});
      }
    };

    this.activeFolderGovernance = input.folderGovernance ?? null;
    try {
    return await runWithAcpSessionCache({
      provider: "opencode",
      reuseKey: input.reuseKey,
      connectionRef: this,
      configFingerprint: input.configFingerprint,
      modelId: input.modelId,
      hasDeferredClose: () => Boolean(!input.reuseKey && this.detectedBackgroundTaskInTurn && !this.closed),
      createSession: async () => {
        const sess = await sendAcpSessionNewWithFallback<{ sessionId: string; configOptions?: OpenCodeConfigOption[] }>(
          (m, p, t) => this.request<{ sessionId: string; configOptions?: OpenCodeConfigOption[] }>(m, p, t, { signal: input.signal }),
          { cwd: input.cwd, mcpServers: resolvedMcpServers },
          additionalDirs,
          OPENCODE_SESSION_NEW_TIMEOUT_MS,
        );
        let modelUsed = input.modelId;
        if (Array.isArray(sess.configOptions)) {
          const modelOpt = sess.configOptions.find((o) => o.id === "model" || o.category === "model");
          if (modelOpt?.id) {
            try {
              await this.request(
                "session/set_config_option",
                { sessionId: sess.sessionId, configId: modelOpt.id, value: input.modelId },
                10_000,
                { signal: input.signal }
              );
            } catch {
              if (modelOpt.currentValue) modelUsed = modelOpt.currentValue;
            }
          }
          if (input.effort) {
            const effortOpt = sess.configOptions.find(
              (o) =>
                o.category === "thought_level" ||
                o.id === "thought_level" ||
                o.id === "reasoning_effort"
            );
            if (effortOpt?.id) {
              const clean = input.effort.trim().toLowerCase();
              const desired =
                clean === "baixo" || clean === "low"
                  ? "low"
                  : clean === "medio" || clean === "médio" || clean === "medium"
                    ? "medium"
                    : clean === "extra_alto" || clean === "extra-high" || clean === "extra_high" || clean === "xhigh" || clean === "max"
                      ? "xhigh"
                      : "high";
              const validValues = (effortOpt.options ?? []).map((o) => String(o.value ?? "").trim()).filter(Boolean);
              const pickedValue =
                validValues.length === 0
                  ? desired
                  : validValues.includes(desired)
                    ? desired
                    : desired === "xhigh" && validValues.includes("max")
                      ? "max"
                      : desired === "xhigh" && validValues.includes("high")
                        ? "high"
                        : null;
              if (pickedValue) {
                try {
                  await this.request(
                    "session/set_config_option",
                    { sessionId: sess.sessionId, configId: effortOpt.id, value: pickedValue },
                    10_000,
                    { signal: input.signal }
                  );
                } catch {
                  // ignora silenciosamente se o modelo OpenCode não aceitar variante de esforço
                }
              }
            }
          }
        }
        return { sessionId: sess.sessionId, modelUsed };
      },
      closeSession,
      executePrompt: async ({ sessionId, modelUsed, reused }) => {
        const effectivePromptText =
          reused && input.incrementalPromptText !== undefined
            ? input.incrementalPromptText
            : input.promptText;
        const chunks: string[] = [];
        let reportedUsed = 0;
        this.onChunk = (txt) => {
          chunks.push(txt);
          input.onDelta?.(txt);
        };
        this.onUsage = (u) => {
          reportedUsed = Math.max(reportedUsed, u);
        };

        this.openToolCalls.clear();
        this.detectedBackgroundTaskInTurn = false;
        this.streamPresentation.reset(input.onToolStep);

        const promptBlocks: Array<Record<string, unknown>> = [{ type: "text", text: effectivePromptText }];
        let attachedImages = 0;
        if (this.supportsImages && Array.isArray(input.imagePaths) && input.imagePaths.length > 0) {
          let totalBase64Bytes = 0;
          const MAX_OPENCODE_MEDIA_BASE64 = 8 * 1024 * 1024;
          for (const rawPath of input.imagePaths.slice(0, 4)) {
            try {
              if (!existsSync(rawPath)) continue;
              const ext = extname(rawPath).toLowerCase();
              const mimeType =
                ext === ".png"
                  ? "image/png"
                  : ext === ".webp"
                    ? "image/webp"
                    : ext === ".gif"
                      ? "image/gif"
                      : ext === ".jpg" || ext === ".jpeg"
                        ? "image/jpeg"
                        : null;
              if (!mimeType) continue;
              const data = readFileSync(rawPath).toString("base64");
              if (totalBase64Bytes + data.length > MAX_OPENCODE_MEDIA_BASE64) continue;
              totalBase64Bytes += data.length;
              attachedImages += 1;
              promptBlocks.push({ type: "image", data, mimeType });
            } catch {
              // Ignora anexo ilegível sem abortar o turno
            }
          }
        }

        const sendPromptReq = async (blocks: Array<Record<string, unknown>>) => {
          await this.request(
            "session/prompt",
            { sessionId, prompt: blocks },
            input.timeoutMs,
            {
              signal: input.signal,
              resetOnActivity: true,
              agentId: input.agentId,
              onAbortSendCancelSessionId: sessionId,
            }
          );
        };

        try {
          try {
            await sendPromptReq(promptBlocks);
          } catch (promptErr) {
            const isAbort = promptErr instanceof Error && promptErr.name === "AbortError";
            if (!isAbort && attachedImages > 0) {
              // Fallback text-only para modelos OpenCode sem suporte multimodal de imagem
              chunks.length = 0;
              await sendPromptReq([{ type: "text", text: effectivePromptText }]);
            } else {
              throw promptErr;
            }
          }
        } finally {
          this.openToolCalls.clear();
          this.streamPresentation.reset(null);
          this.onChunk = null;
          this.onUsage = null;
          if (!input.reuseKey && this.detectedBackgroundTaskInTurn && !this.closed) {
            const holdTimer = setTimeout(() => {
              this.deferredCloseTimers.delete(holdTimer);
              closeSession(sessionId);
            }, 5 * 60_000);
            holdTimer.unref?.();
            this.deferredCloseTimers.add(holdTimer);
          }
          this.detectedBackgroundTaskInTurn = false;
        }

        const finalText = chunks.join("").trim();
        const estOut = Math.max(1, Math.round(finalText.length / 4));
        const estIn = Math.max(1, Math.round(effectivePromptText.length / 4));
        return {
          text: finalText,
          modelUsed,
          usage: {
            uncachedInput: reportedUsed > estOut ? reportedUsed - estOut : estIn,
            cachedInput: 0,
            output: estOut,
          },
        };
      },
    });
    } finally {
      this.activeFolderGovernance = null;
    }
  }

  public dispose(): void {
    this.closed = true;
    acpSessionCache.invalidateByConnection(this);
    this.openToolCalls.clear();
    for (const timer of this.deferredCloseTimers) {
      clearTimeout(timer);
    }
    this.deferredCloseTimers.clear();
    this.streamPresentation.reset(null);
    for (const [id, wait] of this.pending.entries()) {
      if (wait.timer) clearTimeout(wait.timer);
      wait.cleanup?.();
      wait.reject(new Error("OpenCode ACP encerrado."));
      this.pending.delete(id);
    }
    try {
      this.child.stdin.end();
      this.child.kill();
    } catch {
      // ignora
    }
  }
}
