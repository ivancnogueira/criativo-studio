import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { rmSync } from "node:fs";
import type { Server } from "node:http";
import type { ControlSocketServer } from "./control-socket.ts";
import type { DaemonRuntime, DaemonServerOptions } from "./daemon-http-utils.ts";
import type { DaemonInfraServices } from "./daemon-infra-services.ts";
import type { DaemonRuntimeServices } from "./daemon-runtime-services.ts";
import type { ServerProxyRouter } from "../servers/server-proxy-router.ts";
import type { WebSocketHub } from "./websocket-hub.ts";
import { isAllowedStudioOrigin, isTrustedHostHeader } from "./http-security-headers.ts";

export function buildStudioRoutesDeps(params: {
  options: DaemonServerOptions;
  infra: DaemonInfraServices;
  rt: DaemonRuntimeServices;
  readRawBody: (req: IncomingMessage, maxBytes?: number) => Promise<Buffer>;
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<Record<string, unknown>>;
  sendJson: (res: import("node:http").ServerResponse, statusCode: number, body: unknown) => void;
}) {
  const { options, infra, rt, readRawBody, readJsonBody, sendJson } = params;
  return {
    db: infra.db,
    structuredLogger: infra.structuredLogger,
    queue: infra.queue,
    vault: infra.vault,
    providers: infra.providers,
    providerConnection: infra.providerConnection,
    wsHub: infra.wsHub,
    sendJson,
    readJsonBody,
    workspaceRoot: infra.resolvedWorkspaceRoot,
    productRoot: infra.studioPaths.productRoot,
    mcpGateway: infra.mcpGateway,
    catalogService: infra.catalogService,
    githubImporter: infra.githubImporter,
    skillsManager: infra.skillsManager,
    whatsappManager: infra.whatsappManager,
    whatsappOrchestrator: infra.whatsappOrchestrator,
    routineToolsDeps: rt.routineToolsDeps,
    workflowStore: rt.workflowStore,
    workflowEngine: rt.workflowEngine,
    workflowTriggers: rt.workflowTriggers,
    telegramBot: rt.telegramBot,
    readRawBody,
    phase13: infra.phase13Bundle,
    sharedTables: infra.sharedTables,
    memoryManager: infra.memoryManager,
    memoryReview: rt.memoryReview,
    skillLearning: infra.skillLearning,
    historySearch: infra.historySearch,
    libraryFolders: infra.libraryFolders,
    handoffBus: infra.handoffBus,
    visualPreview: infra.visualPreview,
    uiBlockRegistry: infra.uiBlockRegistry,
    apiKeysBridge: infra.apiKeysBridge,
    phase14: rt.phase14Services,
    browserService: infra.browserService,
    screenCapture: infra.screenCapture,
    showcaseService: infra.showcaseService,
    connectorsWebhook: infra.connectorsWebhook,
    transcription: infra.transcription,
    backupResolver: infra.backupResolver,
    licenseService: infra.licenseService,
    localServerManager: infra.localServerManager,
    remoteClaimService: infra.remoteClaimService,
    remoteOAuthBridge: infra.remoteOAuthBridge,
    autoUpdateService: infra.autoUpdateService,
    customEndpoints: infra.customEndpoints,
    localProviderDetector: infra.localProviderDetector,
    mediaCatalog: infra.mediaCatalog,
    messagingService: rt.messagingService,
    loginVault: rt.loginVault,
    passwordManagerRegistry: rt.passwordManagerRegistry,
    browserAutofillService: rt.browserAutofillService,
    telemetryService: rt.telemetryService,
    teamService: rt.teamService,
    instanceTransferService: rt.instanceTransferService,
    crmService: rt.crmService,
    voiceHostService: rt.voiceHostService,
    cuaClient: rt.cuaClient,
    themePaletteFiles: rt.themePaletteFiles,
    agentTemplatePublisher: rt.agentTemplatePublisher,
    resourceMonitor: rt.resourceMonitor,
    metaFirstCommentService: rt.metaFirstCommentService,
    phase47: rt.phase47Runtime,
    fetchImpl: options.fetchImpl,
  };
}

export function handleDaemonWsUpgrade(params: {
  req: IncomingMessage;
  socket: Duplex;
  head: Buffer;
  activeServerPort: number;
  configuredAccessToken: string | null;
  isAuthorizedByAccessToken: (req: IncomingMessage, url: URL) => boolean;
  serverProxyRouter: ServerProxyRouter | null;
  wsHub: WebSocketHub;
}): void {
  const {
    req,
    socket,
    head,
    activeServerPort,
    configuredAccessToken,
    isAuthorizedByAccessToken,
    serverProxyRouter,
    wsHub,
  } = params;
  const rawWsOrigin = req.headers.origin;
  const wsOrigin = Array.isArray(rawWsOrigin) ? rawWsOrigin[0] : rawWsOrigin;
  const rawWsHost = req.headers.host;
  const wsHost = Array.isArray(rawWsHost) ? rawWsHost[0] : rawWsHost;
  const wsTokenGate = Boolean(configuredAccessToken);

  if (
    !isTrustedHostHeader(wsHost, activeServerPort, { allowProxyWithToken: wsTokenGate }) ||
    (wsOrigin && !isAllowedStudioOrigin(wsOrigin, activeServerPort, undefined, wsHost, wsTokenGate))
  ) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  const reqUrl = new URL(req.url ?? "/", "http://localhost");
  if (configuredAccessToken && !isAuthorizedByAccessToken(req, reqUrl)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }

  if (serverProxyRouter && reqUrl.pathname === "/ws") {
    const targetSid = reqUrl.searchParams.get("serverId")?.trim();
    if (targetSid && targetSid !== "primary") {
      void serverProxyRouter.tryProxyWebSocketUpgrade(req, socket, head, reqUrl);
      return;
    }
  }

  const handled = wsHub.handleUpgrade(req, socket, "/ws");
  if (!handled) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
  }
}

export async function closeDaemonRuntimeResources(params: {
  infra: DaemonInfraServices;
  rt: DaemonRuntimeServices;
  controlSocket: ControlSocketServer | null;
  httpServer: Server;
  stopWorkerTimer: () => void;
}): Promise<void> {
  const { infra, rt, controlSocket, httpServer, stopWorkerTimer } = params;

  infra.autoUpdateService.stopPeriodicCheck();
  infra.licenseService.stopHeartbeatTimer();
  infra.remoteOAuthBridge?.closeAll();
  if (infra.localServerManager) {
    await infra.localServerManager.stopAll();
  }
  rt.cron.stop();
  rt.routineTimer.dispose();
  infra.eventRetention.dispose();
  infra.wakeupService.dispose();
  infra.backgroundJobService.dispose();
  rt.memoryReview.dispose();
  rt.cacheExpiryCompaction.dispose();
  rt.metaFirstCommentService.dispose();
  rt.phase47Runtime.dispose();
  infra.uiBlockRegistry.dispose();
  infra.screenCapture.dispose();
  rt.telegramBot.stopPolling();
  rt.voiceHostService.dispose();
  rt.themePaletteFiles.dispose();
  await infra.browserService.closeAll();
  await rt.workflowEngine.dispose();
  infra.whatsappArchiveService.stopPeriodicCleanup();
  infra.whatsappOrchestrator.stop();
  stopWorkerTimer();

  if (controlSocket) {
    await controlSocket.close();
  }
  await infra.whatsappManager.shutdownAll();
  await infra.mcpGateway.close();
  await infra.sharedTables.close();
  if (infra.ephemeralSharedDbPath) {
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        rmSync(`${infra.ephemeralSharedDbPath}${suffix}`, { force: true });
      } catch {
        // ignora falha de limpeza efêmera
      }
    }
  }
  infra.providerConnection.close();
  infra.wsHub.closeAll();
  httpServer.closeAllConnections?.();
  await new Promise<void>((resolveClose) => {
    httpServer.close(() => resolveClose());
  });
  infra.db.close();
}

export function buildDaemonRuntimeObject(params: {
  httpServer: Server;
  controlSocket: ControlSocketServer | null;
  resolvedPort: number;
  infra: DaemonInfraServices;
  rt: DaemonRuntimeServices;
  stopWorkerTimer: () => void;
}): DaemonRuntime {
  const { httpServer, controlSocket, resolvedPort, infra, rt, stopWorkerTimer } = params;
  return {
    httpServer,
    wsHub: infra.wsHub,
    controlSocket,
    db: infra.db,
    paths: infra.studioPaths,
    queue: infra.queue,
    vault: infra.vault,
    licenseService: infra.licenseService,
    localServerManager: infra.localServerManager,
    remoteClaimService: infra.remoteClaimService,
    autoUpdateService: infra.autoUpdateService,
    cron: rt.cron,
    routineStore: rt.routineStore,
    routineFlowStore: rt.routineFlowStore,
    routineTimer: rt.routineTimer,
    routineResultDispatcher: rt.routineResultDispatcher,
    routineExecutionService: rt.routineExecutionService,
    routineWebhookService: rt.routineWebhookService,
    routineFlowsEngine: rt.routineFlowsEngine,
    workflowStore: rt.workflowStore,
    workflowEngine: rt.workflowEngine,
    workflowTriggers: rt.workflowTriggers,
    telegramBot: rt.telegramBot,
    providers: infra.providers,
    providerConnection: infra.providerConnection,
    runner: infra.runner,
    mcpGateway: infra.mcpGateway,
    studioMcpBridge: rt.studioMcpBridge,
    catalogService: infra.catalogService,
    githubImporter: infra.githubImporter,
    skillsManager: infra.skillsManager,
    whatsappManager: infra.whatsappManager,
    whatsappOrchestrator: infra.whatsappOrchestrator,
    whatsapp: infra.whatsapp,
    approvalNotifier: infra.approvalNotifier,
    threadStore: infra.threadStore,
    tasksService: infra.tasksService,
    waitsService: infra.waitsService,
    wakeupService: infra.wakeupService,
    backgroundJobService: infra.backgroundJobService,
    queueControls: infra.queueControls,
    pinsService: infra.pinsService,
    contextReset: infra.contextReset,
    sharedTables: infra.sharedTables,
    memoryManager: infra.memoryManager,
    memoryReview: rt.memoryReview,
    skillLearning: infra.skillLearning,
    historySearch: infra.historySearch,
    libraryFolders: infra.libraryFolders,
    handoffBus: infra.handoffBus,
    visualPreview: infra.visualPreview,
    uiBlockRegistry: infra.uiBlockRegistry,
    apiKeysBridge: infra.apiKeysBridge,
    browserService: infra.browserService,
    screenCapture: infra.screenCapture,
    showcaseService: infra.showcaseService,
    connectorsWebhook: infra.connectorsWebhook,
    port: resolvedPort,
    close: () =>
      closeDaemonRuntimeResources({
        infra,
        rt,
        controlSocket,
        httpServer,
        stopWorkerTimer,
      }),
  };
}
