import { execFile } from "node:child_process";
import type { PasswordManagerDriverStatus } from "@criativo/contracts";
import { sanitizeChildEnv } from "../../engine/sandbox/process-confinement.ts";

const SAFE_EXTERNAL_PASSWORD_ID_RE = /^[^\s\x00-\x1f]{1,256}$/;

export function isSafeExternalPasswordId(externalId: string): boolean {
  const trimmed = String(externalId ?? "").trim();
  if (!trimmed || trimmed.startsWith("-")) return false;
  return SAFE_EXTERNAL_PASSWORD_ID_RE.test(trimmed);
}

export interface CliExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CliExecutor = (
  binary: string,
  args: string[],
  timeoutMs?: number,
) => Promise<CliExecResult>;

export interface ExternalPasswordMatch {
  externalId: string;
  title: string;
  domain: string;
  username: string;
}

export interface ExternalPasswordSecret {
  username: string;
  password: string;
  totpSecret?: string;
}

export interface PasswordManagerDriver {
  readonly id: "1password" | "bitwarden" | "protonpass";
  readonly label: string;
  readonly cliBinary: string;
  checkStatus(): Promise<PasswordManagerDriverStatus>;
  findMatching(domain: string): Promise<ExternalPasswordMatch[]>;
  revealSecret(externalId: string): Promise<ExternalPasswordSecret | null>;
}

/**
 * Executa um binário CLI externo de forma segura via `execFile` (sem invocação de shell).
 */
export const defaultCliExecutor: CliExecutor = (
  binary: string,
  args: string[],
  timeoutMs = 5000,
): Promise<CliExecResult> =>
  new Promise((resolve) => {
    execFile(
      binary,
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        env: sanitizeChildEnv({
          passthroughKeys: [
            "BW_SESSION",
            "OP_SESSION",
            "OP_SERVICE_ACCOUNT_TOKEN",
            "PROTON_PASS_KEY_PROVIDER",
          ],
        }).env,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
          return;
        }
        const errObj = error as NodeJS.ErrnoException & { code?: number | string };
        const exitCode = typeof errObj.code === "number" ? errObj.code : 1;
        resolve({
          exitCode,
          stdout: String(stdout ?? ""),
          stderr: errObj.code === "ENOENT" ? "ENOENT" : String(stderr || error.message),
        });
      },
    );
  });
