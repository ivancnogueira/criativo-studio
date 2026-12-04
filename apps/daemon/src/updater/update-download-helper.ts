import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import type { ReleaseArtifactInfo } from "@criativo/contracts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { LicenseClientService } from "../license/license-service.ts";
import {
  cleanupStaleUpdateFiles,
  computeDownloadProgressPercent,
  computeFileSha256,
} from "./update-helpers.ts";

export async function downloadAndVerifyStagedArtifact(params: {
  artifact: ReleaseArtifactInfo;
  safeFileName: string;
  stagedPath: string;
  updatesDir: string;
  licenseService: LicenseClientService;
  fetchImpl: FetchLike;
  onProgress: (patch: {
    state: "downloading" | "verifying" | "license_blocked" | "error";
    progressPercent: number;
    downloadedBytes: number;
    totalBytes: number;
    bytesPerSecond: number;
    errorMessage: string | null;
  }) => void;
}): Promise<void> {
  const { artifact, safeFileName, stagedPath, updatesDir, licenseService, fetchImpl, onProgress } = params;
  const partPath = `${stagedPath}.part`;
  const expectedSha256 = String(artifact.sha256 || "").trim().toLowerCase();

  const canReuseStaged =
    expectedSha256.length === 64 &&
    existsSync(stagedPath) &&
    (() => {
      try {
        return computeFileSha256(stagedPath) === expectedSha256;
      } catch {
        return false;
      }
    })();

  if (canReuseStaged) return;

  const dlStartedAt = Date.now();
  const initialTotal = Number(artifact.size_bytes ?? 0);
  onProgress({
    state: "downloading",
    progressPercent: 2,
    downloadedBytes: 0,
    totalBytes: initialTotal,
    bytesPerSecond: 0,
    errorMessage: null,
  });

  const dlUrl = artifact.download_path.startsWith("http")
    ? artifact.download_path
    : `${licenseService.hubBaseUrl}${artifact.download_path}`;

  const parsedDl = new URL(dlUrl);
  const parsedHub = new URL(licenseService.hubBaseUrl);
  const isLoopbackDl =
    parsedDl.hostname === "127.0.0.1" || parsedDl.hostname === "localhost" || parsedDl.hostname === "::1";
  if (parsedDl.protocol !== "https:" && !isLoopbackDl) {
    throw new Error("Download de atualização bloqueado: protocolo HTTPS obrigatório (SEC-C08).");
  }

  // Envia credenciais de licença exclusivamente para a mesma origem do Hub oficial
  const headers = parsedDl.origin === parsedHub.origin ? (licenseService.getCredentialHeaders() ?? {}) : {};
  const res = await fetchImpl(dlUrl, { method: "GET", headers });

  if (res.status === 401 || res.status === 403) {
    const msg = "Licença revogada ou inválida ao baixar atualização.";
    onProgress({
      state: "license_blocked",
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: initialTotal,
      bytesPerSecond: 0,
      errorMessage: msg,
    });
    const err = new Error(msg) as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = "license_not_active_for_updates";
    throw err;
  }

  if (!res.ok) {
    const msg = `Falha no download do pacote (HTTP ${res.status}).`;
    onProgress({
      state: "error",
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: initialTotal,
      bytesPerSecond: 0,
      errorMessage: msg,
    });
    const err = new Error(msg) as Error & { statusCode?: number };
    err.statusCode = res.status;
    throw err;
  }

  rmSync(partPath, { force: true });
  const contentLenHeader = res.headers?.get?.("content-length");
  const parsedContentLen = contentLenHeader ? Number(contentLenHeader) : 0;
  const expectedTotalBytes =
    Number.isFinite(parsedContentLen) && parsedContentLen > 0 ? parsedContentLen : initialTotal;

  let receivedBytes = 0;
  let actualSha256 = "";
  const reader =
    res.body && typeof (res.body as ReadableStream<Uint8Array>).getReader === "function"
      ? (res.body as ReadableStream<Uint8Array>).getReader()
      : null;

  if (reader) {
    const hash = createHash("sha256");
    const fd = openSync(partPath, "w");
    let lastEmitAt = Date.now();
    let lastEmitPct = 2;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        writeSync(fd, buf);
        hash.update(buf);
        receivedBytes += buf.byteLength;
        const now = Date.now();
        const elapsedSec = Math.max(0.2, (now - dlStartedAt) / 1000);
        const pct = computeDownloadProgressPercent(receivedBytes, expectedTotalBytes);
        if (pct - lastEmitPct >= 1 || now - lastEmitAt >= 250) {
          lastEmitPct = pct;
          lastEmitAt = now;
          onProgress({
            state: "downloading",
            progressPercent: pct,
            downloadedBytes: receivedBytes,
            totalBytes: expectedTotalBytes,
            bytesPerSecond: Math.round(receivedBytes / elapsedSec),
            errorMessage: null,
          });
        }
      }
    } finally {
      closeSync(fd);
    }
    onProgress({
      state: "verifying",
      progressPercent: 94,
      downloadedBytes: receivedBytes,
      totalBytes: expectedTotalBytes,
      bytesPerSecond: 0,
      errorMessage: null,
    });
    actualSha256 = hash.digest("hex").toLowerCase();
  } else {
    const rawBytes = Buffer.from(await res.arrayBuffer());
    receivedBytes = rawBytes.byteLength;
    const total = expectedTotalBytes || rawBytes.byteLength;
    onProgress({
      state: "verifying",
      progressPercent: 94,
      downloadedBytes: receivedBytes,
      totalBytes: total,
      bytesPerSecond: 0,
      errorMessage: null,
    });
    actualSha256 = createHash("sha256").update(rawBytes).digest("hex").toLowerCase();
    writeFileSync(partPath, rawBytes);
  }

  if (!expectedSha256 || actualSha256 !== expectedSha256) {
    rmSync(partPath, { force: true });
    const msg = `Falha na verificação SHA-256 do pacote '${artifact.filename}'. Atualização abortada por segurança.`;
    onProgress({
      state: "error",
      progressPercent: 0,
      downloadedBytes: receivedBytes,
      totalBytes: expectedTotalBytes,
      bytesPerSecond: 0,
      errorMessage: msg,
    });
    const err = new Error(msg) as Error & { statusCode?: number; code?: string };
    err.statusCode = 422;
    err.code = "sha256_mismatch";
    throw err;
  }

  rmSync(stagedPath, { force: true });
  renameSync(partPath, stagedPath);
  cleanupStaleUpdateFiles(updatesDir, safeFileName);
}
