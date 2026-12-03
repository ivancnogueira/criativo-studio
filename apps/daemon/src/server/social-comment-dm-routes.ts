import { timingSafeEqual } from "node:crypto";
import type {
  CreateCommentDmRuleInput,
  DryRunSimulationInput,
  UpdateCommentDmRuleInput,
} from "@criativo/contracts";
import type { PublishDeliverableInput } from "../social/deliverable-publisher-service.ts";
import { resolveMetaCommentCredentials } from "../social/meta-comment-dm-client.ts";
import { dispatchParsedMetaWebhookPayload, verifyMetaWebhookHmac } from "../social/meta-relay-client.ts";
import { createPhase47Runtime } from "../social/phase47-runtime.ts";
import { readRawBody as defaultReadRawBody } from "./daemon-http-utils.ts";
import type { StudioRouteContext } from "./routes/route-helpers.ts";
import { resolveNativeAppConnectionsStore } from "./studio-tools-bridge.ts";

function getOrBuildRuntime(ctx: StudioRouteContext) {
  if (ctx.deps.phase47) return ctx.deps.phase47;
  const nativeStore =
    ctx.deps.catalogService?.nativeStore ??
    resolveNativeAppConnectionsStore({ db: ctx.db, vault: ctx.deps.vault }) ??
    undefined;
  return createPhase47Runtime({
    db: ctx.db,
    vault: ctx.deps.vault,
    nativeStore,
    mcpStore: ctx.deps.mcpGateway?.store,
    wsHub: ctx.wsHub,
    workspaceRoot: ctx.workspaceRoot,
    showcaseService: ctx.deps.showcaseService,
    crmService: ctx.deps.crmService,
    workflowEngine: ctx.deps.workflowEngine,
    fetchImpl: ctx.deps.fetchImpl,
  });
}

import { safeDecodeUriComponent } from "./http-security-headers.ts";

function safeTokenMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length > 0 && bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Rotas HTTP da Fase 47:
 * - Webhook Direto Meta (`GET/POST /api/instagram/webhook`)
 * - CRUD Regras, Simulação Dry-Run, Aprovações, Logs, Analytics, Modos de Conexão e Entregáveis Públicos
 */
export async function tryHandleSocialCommentDmRoutes(ctx: StudioRouteContext): Promise<boolean> {
  const { req, res, path, method, url, deps } = ctx;
  const { sendJson, readJsonBody } = deps;

  if (method === "GET" && path.startsWith("/api/instagram/t/")) {
    const token = safeDecodeUriComponent(path.slice("/api/instagram/t/".length));
    if (!token) {
      sendJson(res, 400, { ok: false, erro: "Token de redirecionamento malformado." });
      return true;
    }
    const rt = getOrBuildRuntime(ctx);
    const resolved = rt.linkTracker.resolveAndRecordClick(token);
    if (!resolved.ok || !resolved.targetUrl || /[\r\n]/.test(resolved.targetUrl)) {
      sendJson(res, 404, { ok: false, erro: "Link não encontrado ou expirado." });
      return true;
    }
    let parsedTarget: URL;
    try {
      parsedTarget = new URL(resolved.targetUrl);
    } catch {
      sendJson(res, 404, { ok: false, erro: "Link de destino inválido." });
      return true;
    }
    if (parsedTarget.protocol !== "https:") {
      sendJson(res, 404, { ok: false, erro: "Link de destino deve usar HTTPS." });
      return true;
    }
    res.statusCode = 302;
    res.setHeader("Location", parsedTarget.toString());
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.end();
    return true;
  }

  if (path === "/api/instagram/webhook") {
    const rt = getOrBuildRuntime(ctx);
    const nativeStore =
      deps.catalogService?.nativeStore ??
      resolveNativeAppConnectionsStore({ db: ctx.db, vault: deps.vault }) ??
      undefined;
    const creds = resolveMetaCommentCredentials(deps.vault, nativeStore, url.searchParams.get("conta_id"));

    if (method === "GET") {
      const mode = url.searchParams.get("hub.mode") ?? "";
      const token = url.searchParams.get("hub.verify_token") ?? "";
      const challenge = url.searchParams.get("hub.challenge") ?? "";
      const expectedToken =
        creds.verifyToken || rt.service.getConnectionConfig(creds.contaId ?? "principal").relay_verify_token || "";

      if (mode === "subscribe" && safeTokenMatch(token, expectedToken)) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(challenge);
        return true;
      }
      sendJson(res, 403, { ok: false, erro: "hub.verify_token inválido." });
      return true;
    }

    if (method === "POST") {
      const readRaw = deps.readRawBody ?? defaultReadRawBody;
      const rawBuf = await readRaw(req);
      const rawText = rawBuf.toString("utf8");
      const sig = req.headers["x-hub-signature-256"];
      const sigStr = Array.isArray(sig) ? sig[0] : sig;

      if (!creds.appSecret || !verifyMetaWebhookHmac(rawText, sigStr, creds.appSecret)) {
        sendJson(res, 401, { ok: false, erro: "Assinatura X-Hub-Signature-256 inválida ou IG_APP_SECRET ausente." });
        return true;
      }

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        sendJson(res, 400, { ok: false, erro: "Payload JSON inválido." });
        return true;
      }

      const dispatched = await dispatchParsedMetaWebhookPayload(
        parsed,
        rt.engine,
        creds.contaId ?? "principal",
        "direct_webhook"
      );
      sendJson(res, 200, { ok: true, dispatched });
      return true;
    }
  }

  if (path === "/api/instagram/comment-dm/media" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const contaId = url.searchParams.get("conta_id") ?? undefined;
    const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
    const typeParam = url.searchParams.get("type");
    const type = typeParam === "posts" || typeParam === "reels" ? typeParam : "all";
    const limit = Number(url.searchParams.get("limit") ?? "24");
    const result = await rt.mediaCatalog.fetchAndCacheMedia({ contaId, refresh, type, limit });
    sendJson(res, 200, result);
    return true;
  }

  if (path === "/api/instagram/comment-dm/media-proxy" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const targetUrl = url.searchParams.get("url") ?? "";
    const proxied = await rt.mediaCatalog.fetchProxiedMetaImage(targetUrl);
    if (!proxied.ok || !proxied.buffer) {
      sendJson(res, proxied.status || 403, { ok: false, erro: proxied.erro ?? "Imagem bloqueada." });
      return true;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", proxied.contentType || "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=1800");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(proxied.buffer);
    return true;
  }

  if (path === "/api/instagram/comment-dm/health" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const contaId = url.searchParams.get("conta_id") ?? undefined;
    const probe = url.searchParams.get("probe") === "1" || url.searchParams.get("probe") === "true";
    if (probe) {
      await rt.mediaCatalog.fetchAndCacheMedia({ contaId, refresh: true, limit: 12 });
    }
    const baseCreds = rt.client.getCredentials(contaId);
    const binding =
      baseCreds.loginMode === "facebook" && !baseCreds.pageId && baseCreds.accessToken
        ? await rt.client.resolveFacebookPageBinding(baseCreds)
        : null;
    const creds = binding?.pageId ? { ...baseCreds, pageId: binding.pageId } : baseCreds;
    const health = rt.service.getConnectionHealth({
      creds,
      contaId,
      cachedMediaCount: rt.mediaCatalog.countCachedMedia(),
      cachedProfile: rt.mediaCatalog.readCachedProfile(contaId ?? "principal"),
    });
    sendJson(res, 200, { ok: true, health });
    return true;
  }

  if (path === "/api/instagram/comment-dm/sync-now" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    const body = (await readJsonBody(req).catch(() => ({}))) as Record<string, unknown>;
    const contaId = typeof body.conta_id === "string" ? body.conta_id : undefined;
    const mediaRes = await rt.mediaCatalog.fetchAndCacheMedia({ contaId, refresh: true, limit: 100 });
    const scanRes = await rt.pollingWorker.scanOnce(contaId, { forceIgnoreMode: true });
    sendJson(res, 200, {
      ok: !scanRes.error,
      media_synced: mediaRes.items.length,
      media_scanned: scanRes.mediaScanned,
      processed: scanRes.processed,
      recovered: scanRes.recovered,
      dm_advanced: scanRes.dmAdvanced ?? 0,
      dm_error: scanRes.dmError ?? null,
      error: scanRes.error ?? mediaRes.erro ?? null,
    });
    return true;
  }

  if (path === "/api/instagram/comment-dm/folders") {
    const rt = getOrBuildRuntime(ctx);
    if (method === "GET") {
      const contaId = url.searchParams.get("conta_id") ?? undefined;
      sendJson(res, 200, { ok: true, folders: rt.foldersService.listFolders(contaId) });
      return true;
    }
    if (method === "POST") {
      try {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const folder = rt.foldersService.createFolder({
          nome: typeof body.nome === "string" ? body.nome : "",
          cor_hex: typeof body.cor_hex === "string" ? body.cor_hex : undefined,
          conta_id: typeof body.conta_id === "string" ? body.conta_id : undefined,
        });
        sendJson(res, 201, { ok: true, folder });
      } catch (err) {
        sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao criar pasta." });
      }
      return true;
    }
  }

  const folderMatch = path.match(/^\/api\/instagram\/comment-dm\/folders\/([^/]+)$/);
  if (folderMatch) {
    const rt = getOrBuildRuntime(ctx);
    const folderId = decodeURIComponent(folderMatch[1]);
    if (method === "PATCH") {
      try {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const folder = rt.foldersService.renameFolder(folderId, {
          nome: typeof body.nome === "string" ? body.nome : undefined,
          cor_hex: typeof body.cor_hex === "string" ? body.cor_hex : undefined,
        });
        sendJson(res, 200, { ok: true, folder });
      } catch (err) {
        sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao atualizar pasta." });
      }
      return true;
    }
    if (method === "DELETE") {
      const deleted = rt.foldersService.deleteFolder(folderId);
      sendJson(res, deleted ? 200 : 404, { ok: deleted });
      return true;
    }
  }

  if (path === "/api/instagram/comment-dm/rules/bulk-move" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const ruleIds = Array.isArray(body.rule_ids) ? body.rule_ids.map(String) : [];
      const folderId = typeof body.folder_id === "string" && body.folder_id.trim() ? body.folder_id.trim() : null;
      const moved = rt.foldersService.bulkMoveRules(ruleIds, folderId);
      sendJson(res, 200, { ok: true, moved });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao mover automações." });
    }
    return true;
  }

  if (path === "/api/instagram/comment-dm/rules" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const contaId = url.searchParams.get("conta_id") ?? undefined;
    const onlyTrashed = url.searchParams.get("trashed") === "1" || url.searchParams.get("trashed") === "true";
    const folderId = url.searchParams.get("folder_id") ?? undefined;
    sendJson(res, 200, {
      ok: true,
      rules: rt.service.listRules(contaId, { onlyTrashed, folderId }),
    });
    return true;
  }

  if (path === "/api/instagram/comment-dm/rules" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = (await readJsonBody(req)) as unknown as CreateCommentDmRuleInput;
      const rule = rt.service.createRule(body);
      sendJson(res, 201, { ok: true, rule });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao criar regra." });
    }
    return true;
  }

  const ruleRestoreMatch = path.match(/^\/api\/instagram\/comment-dm\/rules\/([^/]+)\/restore$/);
  if (ruleRestoreMatch && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    const rule = rt.foldersService.restoreRule(decodeURIComponent(ruleRestoreMatch[1]));
    sendJson(res, rule ? 200 : 404, { ok: Boolean(rule), rule });
    return true;
  }

  const ruleDuplicateMatch = path.match(/^\/api\/instagram\/comment-dm\/rules\/([^/]+)\/duplicate$/);
  if (ruleDuplicateMatch && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const rule = rt.foldersService.duplicateRule(decodeURIComponent(ruleDuplicateMatch[1]));
      sendJson(res, 201, { ok: true, rule });
    } catch (err) {
      sendJson(res, 404, { ok: false, erro: err instanceof Error ? err.message : "Erro ao duplicar regra." });
    }
    return true;
  }

  const ruleMatch = path.match(/^\/api\/instagram\/comment-dm\/rules\/([^/]+)$/);
  if (ruleMatch) {
    const rt = getOrBuildRuntime(ctx);
    const ruleId = decodeURIComponent(ruleMatch[1]);
    if (method === "PATCH") {
      try {
        const body = (await readJsonBody(req)) as unknown as UpdateCommentDmRuleInput;
        const rule = rt.service.updateRule(ruleId, body);
        sendJson(res, 200, { ok: true, rule });
      } catch (err) {
        sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao atualizar regra." });
      }
      return true;
    }
    if (method === "DELETE") {
      const purge = url.searchParams.get("purge") === "1" || url.searchParams.get("purge") === "true";
      const deleted = purge
        ? rt.foldersService.purgeRule(ruleId)
        : rt.foldersService.softDeleteRule(ruleId);
      sendJson(res, deleted ? 200 : 404, { ok: deleted, purged: purge });
      return true;
    }
  }

  if (path === "/api/instagram/comment-dm/simulate" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = (await readJsonBody(req)) as unknown as DryRunSimulationInput;
      const result = rt.service.simulateDryRun(body);
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro na simulação." });
    }
    return true;
  }

  if (path === "/api/instagram/comment-dm/approvals" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const st = (url.searchParams.get("status") ?? "pending") as "pending" | "approved" | "rejected" | "all";
    sendJson(res, 200, { ok: true, approvals: rt.service.listApprovals(st) });
    return true;
  }

  const approveMatch = path.match(/^\/api\/instagram\/comment-dm\/approvals\/([^/]+)\/decide$/);
  if (approveMatch && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = await readJsonBody(req);
      const resDec = await rt.service.decideApproval({
        approvalId: decodeURIComponent(approveMatch[1]),
        approved: body.approved === true,
        decidedBy: typeof body.decided_by === "string" ? body.decided_by : "operador",
      });
      sendJson(res, 200, resDec);
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Falha na decisão." });
    }
    return true;
  }

  if (path === "/api/instagram/comment-dm/logs" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const rawPage = Number(url.searchParams.get("page") ?? "1");
    const rawPageSize = Number(url.searchParams.get("page_size") ?? url.searchParams.get("limit") ?? "25");
    const rawFilter = (url.searchParams.get("filter") ?? "all").trim();
    const filter =
      rawFilter === "dms" || rawFilter === "issues" || rawFilter === "system" ? rawFilter : "all";
    const contaId = url.searchParams.get("conta_id") ?? undefined;
    const paged = rt.service.listLogsPaginated({
      page: rawPage,
      pageSize: rawPageSize,
      filter,
      contaId,
    });
    sendJson(res, 200, { ok: true, ...paged });
    return true;
  }

  if (path === "/api/instagram/comment-dm/analytics" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const contaId = url.searchParams.get("conta_id") ?? undefined;
    sendJson(res, 200, { ok: true, analytics: rt.service.getAnalytics(contaId) });
    return true;
  }

  if (path === "/api/instagram/comment-dm/connection-mode") {
    const rt = getOrBuildRuntime(ctx);
    const contaId = url.searchParams.get("conta_id") ?? "principal";
    const defaultPainelUrl = (
      process.env.CRIATIVO_PAINEL_URL ||
      process.env.CRIATIVO_LICENSE_HUB_URL ||
      "https://painel.criativoaistudio.com.br"
    ).replace(/\/+$/, "");
    if (method === "GET") {
      sendJson(res, 200, {
        ok: true,
        config: rt.service.getConnectionConfig(contaId),
        default_painel_url: defaultPainelUrl,
        relay_sse_connected: rt.relayClient.isSseConnected(),
        relay_status: rt.relayClient.getStatus(),
      });
      return true;
    }
    if (method === "PUT") {
      try {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        if (typeof body.ig_page_id === "string" && body.ig_page_id.trim() && deps.vault) {
          deps.vault.setSecret("IG_PAGE_ID", body.ig_page_id.trim());
        }
        const config = rt.service.saveConnectionConfig({
          conta_id: typeof body.conta_id === "string" ? body.conta_id : contaId,
          reception_mode: body.reception_mode as "polling" | "direct_webhook" | "painel_relay" | undefined,
          poll_interval_sec: typeof body.poll_interval_sec === "number" ? body.poll_interval_sec : undefined,
          relay_verify_token: typeof body.relay_verify_token === "string" ? body.relay_verify_token : undefined,
          relay_enabled: typeof body.relay_enabled === "boolean" ? body.relay_enabled : undefined,
          relay_fallback_to_polling:
            typeof body.relay_fallback_to_polling === "boolean" ? body.relay_fallback_to_polling : undefined,
          public_https_domain:
            body.public_https_domain === null
              ? null
              : typeof body.public_https_domain === "string"
                ? body.public_https_domain
                : undefined,
        });
        let pageSubscribed: boolean | undefined;
        let subscriptionError: string | null | undefined;
        let subscribedFields: string[] | undefined;
        if (config.reception_mode === "polling") {
          rt.pollingWorker.start(config.poll_interval_sec * 1000);
        } else if (config.reception_mode === "painel_relay") {
          rt.relayClient.start();
          const sub = await rt.client.subscribeWebhookApp(config.conta_id);
          pageSubscribed = sub.ok;
          subscriptionError = sub.erro ?? null;
          subscribedFields = sub.subscribedFields;
        } else if (config.reception_mode === "direct_webhook") {
          const sub = await rt.client.subscribeWebhookApp(config.conta_id);
          pageSubscribed = sub.ok;
          subscriptionError = sub.erro ?? null;
          subscribedFields = sub.subscribedFields;
        }
        sendJson(res, 200, {
          ok: true,
          config,
          default_painel_url: defaultPainelUrl,
          relay_sse_connected: rt.relayClient.isSseConnected(),
          page_subscribed: pageSubscribed,
          subscribed_fields: subscribedFields,
          subscription_error: subscriptionError,
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          erro: err instanceof Error ? err.message : "Erro ao salvar configuração de recepção.",
        });
      }
      return true;
    }
  }

  if (path === "/api/instagram/comment-dm/relay/provision" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    const body = await readJsonBody(req);
    const licenseKey =
      (typeof body.license_key === "string" && body.license_key.trim()) ||
      deps.licenseService?.getCredentialHeaders?.()?.["X-Criativo-License-Key"] ||
      "";
    const painelUrl = (
      (typeof body.painel_base_url === "string" && body.painel_base_url.trim()) ||
      process.env.CRIATIVO_PAINEL_URL ||
      process.env.CRIATIVO_LICENSE_HUB_URL ||
      "https://painel.criativoaistudio.com.br"
    ).replace(/\/+$/, "");
    if (!painelUrl || !licenseKey) {
      sendJson(res, 400, { ok: false, erro: "Licença ativa necessária para provisionar o Webhook Relay." });
      return true;
    }
    const targetContaId = typeof body.conta_id === "string" ? body.conta_id : "principal";
    const provisioned = await rt.relayClient.provisionChannel({
      painelBaseUrl: painelUrl,
      licenseKey,
      contaId: targetContaId,
      verifyToken: typeof body.verify_token === "string" ? body.verify_token : undefined,
    });
    if (provisioned.ok) {
      rt.relayClient.start();
      const sub = await rt.client.subscribeWebhookApp(targetContaId);
      sendJson(res, 200, {
        ...provisioned,
        page_subscribed: sub.ok,
        subscribed_fields: sub.subscribedFields,
        subscription_error: sub.erro ?? null,
      });
      return true;
    }
    sendJson(res, 400, provisioned);
    return true;
  }

  if (path === "/api/instagram/comment-dm/webhook-audit" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    const contaId = url.searchParams.get("conta_id") ?? undefined;
    const audit = await rt.client.inspectWebhookSubscriptions(contaId);
    sendJson(res, 200, audit);
    return true;
  }

  if (path === "/api/instagram/deliverables/github-pages" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    sendJson(res, 200, {
      ok: true,
      status: rt.deliverablePublisher.getGithubIntegrationStatus(),
    });
    return true;
  }

  if (path === "/api/instagram/deliverables/github-pages" && method === "PUT") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const saved = await rt.deliverablePublisher.saveGithubPagesPublishConfig({
        mcp_id: typeof body.mcp_id === "string" ? body.mcp_id : null,
        owner: typeof body.owner === "string" ? body.owner : "",
        repo: typeof body.repo === "string" ? body.repo : "",
        branch: typeof body.branch === "string" ? body.branch : "main",
        custom_base_url: typeof body.custom_base_url === "string" ? body.custom_base_url : null,
        enable_pages: body.enable_pages === true,
      });
      sendJson(res, 200, { ok: true, ...saved });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao salvar configuração GitHub Pages." });
    }
    return true;
  }

  if (path === "/api/instagram/deliverables/github-pages/repos" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const mcpId = url.searchParams.get("mcp_id") ?? undefined;
      const listed = await rt.deliverablePublisher.listGithubRepos(mcpId);
      sendJson(res, 200, { ok: true, ...listed });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao listar repositórios GitHub." });
    }
    return true;
  }

  if (path === "/api/instagram/deliverables/github-pages/create-repo" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const created = await rt.deliverablePublisher.createDedicatedGithubPagesRepo({
        mcp_id: typeof body.mcp_id === "string" ? body.mcp_id : null,
        repo_name: typeof body.repo_name === "string" ? body.repo_name : "entregaveis-publicos",
        custom_base_url: typeof body.custom_base_url === "string" ? body.custom_base_url : null,
      });
      sendJson(res, 201, { ok: true, ...created });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao criar repositório GitHub." });
    }
    return true;
  }

  if (path === "/api/instagram/deliverables" && method === "GET") {
    const rt = getOrBuildRuntime(ctx);
    sendJson(res, 200, {
      ok: true,
      deliverables: rt.deliverablePublisher.listDeliverables(false),
      github_status: rt.deliverablePublisher.getGithubIntegrationStatus(),
    });
    return true;
  }

  if (path === "/api/instagram/deliverables/publish" && method === "POST") {
    const rt = getOrBuildRuntime(ctx);
    try {
      const body = (await readJsonBody(req)) as unknown as PublishDeliverableInput;
      const deliverable = await rt.deliverablePublisher.publishDeliverable(body);
      sendJson(res, 201, { ok: true, deliverable });
    } catch (err) {
      sendJson(res, 400, { ok: false, erro: err instanceof Error ? err.message : "Erro ao publicar entregável." });
    }
    return true;
  }

  const delivMatch = path.match(/^\/api\/instagram\/deliverables\/([^/]+)$/);
  if (delivMatch && method === "DELETE") {
    const rt = getOrBuildRuntime(ctx);
    const deleted = rt.deliverablePublisher.deleteDeliverable(decodeURIComponent(delivMatch[1]));
    sendJson(res, deleted ? 200 : 404, { ok: deleted });
    return true;
  }

  return false;
}
