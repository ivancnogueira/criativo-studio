import { LicenseValidationError } from "../../license/license-service.ts";
import { computeUnlockedAgentsSummary } from "../brand-onboarding-service.ts";
import type { StudioRouteContext } from "./route-helpers.ts";

export async function tryHandleLicenseAndUpdatesRoutes(ctx: StudioRouteContext): Promise<boolean> {
  const { req, res, path, method, url, deps, db, wsHub, workspaceRoot } = ctx;
  const { sendJson, readJsonBody } = deps;

  // 0. Licenciamento Comercial (Fase 16)
  if (method === "GET" && path === "/api/studio/license/status") {
    if (!deps.licenseService) {
      sendJson(res, 503, { erro: "Serviço de licenciamento não inicializado." });
      return true;
    }
    const unlockedSummary = computeUnlockedAgentsSummary(db, workspaceRoot, deps.licenseService);
    sendJson(res, 200, {
      license: {
        ...deps.licenseService.getStatus(),
        unlocked_agents_count: unlockedSummary.unlocked_agents_count,
      },
    });
    return true;
  }

  if (method === "POST" && path === "/api/studio/license/activate") {
    if (!deps.licenseService) {
      sendJson(res, 503, { erro: "Serviço de licenciamento não inicializado." });
      return true;
    }
    const body = await readJsonBody(req);
    try {
      const license = await deps.licenseService.activate({
        license_key: String(body.license_key ?? ""),
        email: String(body.email ?? ""),
      });
      sendJson(res, 200, { ok: true, license });
    } catch (err) {
      if (err instanceof LicenseValidationError) {
        sendJson(res, err.statusCode, {
          erro: err.message,
          code: err.code,
          ...(err.details ?? {}),
        });
        return true;
      }
      throw err;
    }
    return true;
  }

  if (method === "POST" && path === "/api/studio/license/heartbeat") {
    if (!deps.licenseService) {
      sendJson(res, 503, { erro: "Serviço de licenciamento não inicializado." });
      return true;
    }
    const license = await deps.licenseService.heartbeat();
    sendJson(res, 200, { ok: license.valid, license });
    return true;
  }

  if (method === "POST" && path === "/api/studio/license/sync") {
    if (!deps.licenseService) {
      sendJson(res, 503, { erro: "Serviço de licenciamento não inicializado." });
      return true;
    }
    const result = await deps.licenseService.syncNow("manual");
    const unlockedSummary = computeUnlockedAgentsSummary(db, workspaceRoot, deps.licenseService);
    const enrichedLicense = {
      ...result.status,
      unlocked_agents_count: unlockedSummary.unlocked_agents_count,
    };
    sendJson(res, 200, {
      ok: result.status.valid,
      license: enrichedLicense,
      status: enrichedLicense,
      migrated: result.migrated,
      last_migration: result.last_migration,
    });
    return true;
  }

  if (method === "POST" && path === "/api/studio/license/peer-sync") {
    if (!deps.licenseService) {
      sendJson(res, 503, { erro: "Serviço de licenciamento não inicializado." });
      return true;
    }
    const body = await readJsonBody(req);
    const headerVal = req.headers["x-criativo-synced-license"];
    const headerCert = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const encoded = String(body.certificate_base64 ?? headerCert ?? "").trim();
    const ok = deps.licenseService.importPeerSyncedCertificateBase64(encoded);
    sendJson(res, ok ? 200 : 400, {
      ok,
      license: deps.licenseService.getStatus(),
    });
    return true;
  }

  if (method === "POST" && path === "/api/studio/license/deactivate") {
    if (!deps.licenseService) {
      sendJson(res, 503, { erro: "Serviço de licenciamento não inicializado." });
      return true;
    }
    const body = await readJsonBody(req);
    try {
      const result = await deps.licenseService.deactivateDevice({
        target_machine_id: String(body.target_machine_id ?? ""),
        license_key: typeof body.license_key === "string" ? body.license_key : undefined,
        email: typeof body.email === "string" ? body.email : undefined,
      });
      sendJson(res, 200, result);
    } catch (err) {
      if (err instanceof LicenseValidationError) {
        sendJson(res, err.statusCode, {
          erro: err.message,
          code: err.code,
          ...(err.details ?? {}),
        });
        return true;
      }
      throw err;
    }
    return true;
  }


  // Fase 18 — Auto-Update (Desktop e VPS)
  const syncAutoDownloadPref = () => {
    if (!deps.autoUpdateService) return;
    try {
      const row = db.connection
        .prepare("SELECT valor_json FROM projecao_studio_config WHERE chave = 'auto_download_updates' LIMIT 1;")
        .get() as { valor_json?: string } | undefined;
      if (row?.valor_json) {
        const parsed = JSON.parse(row.valor_json) as unknown;
        if (typeof parsed === "boolean") {
          deps.autoUpdateService.setAutoDownloadEnabled(parsed);
        }
      }
    } catch {
      // ignora preferência ausente
    }
  };

  if (method === "GET" && path === "/api/studio/updates/status") {
    if (!deps.autoUpdateService) {
      sendJson(res, 503, { erro: "AutoUpdateService indisponível." });
      return true;
    }
    syncAutoDownloadPref();
    const status = deps.autoUpdateService.getStatus();
    const isTestProcess =
      process.env.NODE_ENV === "test" ||
      process.execArgv.includes("--test") ||
      process.argv.includes("--test");
    if (!isTestProcess && !status.last_checked_at && status.state === "idle") {
      void deps.autoUpdateService.checkForUpdates().catch(() => {});
    }
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (method === "POST" && path === "/api/studio/updates/check") {
    if (!deps.autoUpdateService) {
      sendJson(res, 503, { erro: "AutoUpdateService indisponível." });
      return true;
    }
    syncAutoDownloadPref();
    const status = await deps.autoUpdateService.checkForUpdates();
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (method === "PUT" && path === "/api/studio/updates/preferences") {
    if (!deps.autoUpdateService) {
      sendJson(res, 503, { erro: "AutoUpdateService indisponível." });
      return true;
    }
    const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    const autoDownload = body.auto_download !== false;
    db.connection
      .prepare(
        `
        INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
        VALUES ('auto_download_updates', ?, ?)
        ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;
      `,
      )
      .run(JSON.stringify(autoDownload), new Date().toISOString());
    const status = deps.autoUpdateService.setAutoDownloadEnabled(autoDownload);
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (method === "POST" && path === "/api/studio/updates/apply") {
    if (!deps.autoUpdateService) {
      sendJson(res, 503, { erro: "AutoUpdateService indisponível." });
      return true;
    }
    const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    const applyOpts = {
      platform:
        typeof body.platform === "string"
          ? (body.platform as "win32" | "darwin" | "linux" | "vps-tarball")
          : undefined,
      restartAfterApply: body.restart === true,
      forceRestart: body.force === true,
    };
    if (body.async === true) {
      const status = deps.autoUpdateService.startBackgroundDownload(applyOpts);
      sendJson(res, 202, { ok: true, accepted: true, status });
      return true;
    }
    // Nunca aceitar target_product_dir via HTTP (SEC-C08): aplica sempre no productRoot autorizado do daemon.
    const status = await deps.autoUpdateService.downloadAndApplyUpdate(applyOpts);
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (method === "POST" && path === "/api/studio/updates/restart") {
    if (!deps.autoUpdateService) {
      sendJson(res, 503, { erro: "AutoUpdateService indisponível." });
      return true;
    }
    const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    const restartInfo = await deps.autoUpdateService.triggerRestart({
      force: body.force === true,
    });
    sendJson(res, 200, restartInfo);
    return true;
  }

  return false;
}
