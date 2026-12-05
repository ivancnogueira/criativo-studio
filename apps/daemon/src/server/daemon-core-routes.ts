import { existsSync, readFileSync, statSync } from "node:fs";
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { resolveHostedPublicMediaToken } from "../social/meta-media-hosting.ts";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  type AnexoChat,
  type StatusTarefa,
  type TarefaRegistro,
  isIntegrationBoundVaultKey,
  isSystemManagedVaultKey,
} from "@criativo/contracts";
import { CriativoDatabase, initializeDatabase } from "../database/client.ts";
import { FifoQueueManager } from "../queue/fifo-queue.ts";
import { recoverInterruptedTasks } from "../queue/task-recovery.ts";
import { CronScheduler } from "../routines/cron-scheduler.ts";
import { VaultService } from "../vault/vault-service.ts";
import { WebSocketHub } from "./websocket-hub.ts";
import { AgentWaitStore } from "../waits/agent-wait-store.ts";
import { AgentWaitsService } from "../waits/agent-waits-service.ts";
import type { WaVersionFetcher, WhatsAppStudioClient } from "@criativo/whatsapp";
import { readJsonBody, sendJson } from "./daemon-http-utils.ts";
import { safeDecodeUriComponent } from "./http-security-headers.ts";
import { browseLocalFolders } from "./local-folder-browser.ts";
import { isLoopbackRemoteAddress, pickNativeLocalFolder } from "./native-folder-picker.ts";
import type { DeliverablePublisherService } from "../social/deliverable-publisher-service.ts";
import type { StudioRoutesDeps } from "./routes/route-helpers.ts";
import { approveAndPublishTaskOp, reconcileCancelledRoutineRunOp } from "./task-approval-publish.ts";
import {
  startBackgroundTaskCaptionOp,
  startBackgroundTaskPublishOp,
} from "./task-async-operations.ts";
import { generateTaskCaptionWithCopywriterOp } from "./task-caption-helper.ts";

export interface DaemonCoreRoutesDeps {
  db: CriativoDatabase;
  wsHub: WebSocketHub;
  queue: FifoQueueManager;
  vault: VaultService;
  cron: CronScheduler;
  whatsapp: WhatsAppStudioClient;
  waitStore: AgentWaitStore;
  waitsService: AgentWaitsService;
  recoveryReport: ReturnType<typeof recoverInterruptedTasks>;
  workspaceRoot?: string;
  deliverablePublisher?: DeliverablePublisherService;
  studioDeps?: StudioRoutesDeps;
}

export async function tryHandleDaemonCoreRoute(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  method: string,
  url: URL,
  deps: DaemonCoreRoutesDeps
): Promise<boolean> {
  const { db, wsHub, queue, vault, cron, whatsapp, waitStore, waitsService, recoveryReport } = deps;

      // Entrega pública assinada por token temporário para ingestão de mídia pela Meta Graph API (sem Bearer de sessão)
      const publicMediaMatch = path.match(/^\/public-media\/([a-f0-9]{24,64})$/i);
      if (method === "GET" && publicMediaMatch) {
        const resolvedMedia = resolveHostedPublicMediaToken(publicMediaMatch[1]!);
        if (!resolvedMedia || !existsSync(resolvedMedia.filePath)) {
          sendJson(res, 404, { erro: "Mídia temporária ausente ou expirada." });
          return true;
        }
        const data = readFileSync(resolvedMedia.filePath);
        const stat = statSync(resolvedMedia.filePath);
        res.writeHead(200, {
          "Content-Type": resolvedMedia.mimeType,
          "Content-Length": String(stat.size),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=300",
        });
        res.end(data);
        return true;
      }

      // Healthcheck (sem expor caminho absoluto do filesystem)
      if (method === "GET" && path === "/health") {
        sendJson(res, 200, {
          ok: true,
          status: "ok",
          service: "criativo-daemon",
          dbConfigured: Boolean(db.dbPath),
          websocketClients: wsHub.connectedCount,
          crashRecovery: recoveryReport,
          timestamp: new Date().toISOString(),
        });
        return true;
      }

      // Explorador seguro de diretórios do host para o seletor de Pastas Autorizadas na UI web
      if (method === "GET" && path === "/api/sistema/explorar-pastas") {
        try {
          const rawPath = url.searchParams.get("path");
          const query = url.searchParams.get("q");
          const snapshot = browseLocalFolders({ rawPath, query });
          sendJson(res, 200, snapshot);
        } catch (err) {
          sendJson(res, 400, {
            erro: err instanceof Error ? err.message : "Não foi possível explorar este diretório.",
          });
        }
        return true;
      }

      // Seletor nativo de pastas (somente acesso loopback local, bloqueado em VPS/servidor isolado)
      if (method === "POST" && path === "/api/sistema/escolher-pasta") {
        if (
          process.env.CRIATIVO_ISOLATED_SERVER === "1" ||
          !isLoopbackRemoteAddress(req.socket?.remoteAddress)
        ) {
          sendJson(res, 403, {
            canceled: true,
            path: null,
            erro: "Seletor nativo de pastas disponível apenas em instância local.",
          });
          return true;
        }
        const picked = await pickNativeLocalFolder();
        sendJson(res, 200, picked);
        return true;
      }

      // Fila & Tarefas
      if (method === "GET" && path === "/api/tarefas") {
        const statusParam = url.searchParams.get("status") as StatusTarefa | null;
        const tarefas = queue.listTasks(statusParam ?? undefined);
        sendJson(res, 200, { tarefas });
        return true;
      }

      if (method === "POST" && path === "/api/tarefas") {
        const body = await readJsonBody(req);
        if (typeof body.titulo !== "string" || typeof body.tipo !== "string") {
          sendJson(res, 400, { erro: "Campos obrigatórios: 'titulo' e 'tipo'." });
          return true;
        }
        const tarefa = queue.enqueueTask({
          titulo: body.titulo,
          tipo: body.tipo,
          prioridade: typeof body.prioridade === "number" ? body.prioridade : 5,
          agente_id: typeof body.agente_id === "string" ? body.agente_id : null,
          canal_origem:
            typeof body.canal_origem === "string"
              ? (body.canal_origem as TarefaRegistro["canal_origem"])
              : "web",
          payload:
            body.payload && typeof body.payload === "object"
              ? (body.payload as Record<string, unknown>)
              : {},
        });
        wsHub.broadcast("task:queued", {
          tarefa_id: tarefa.tarefa_id,
          tipo: tarefa.tipo,
          titulo: tarefa.titulo,
          prioridade: tarefa.prioridade,
          canal_origem: tarefa.canal_origem,
        });
        sendJson(res, 201, { tarefa });
        return true;
      }

      const tarefaActionMatch = path.match(/^\/api\/tarefas\/([^/]+)\/(aprovar|cancelar|retentar|gerar-legenda)$/);
      if (method === "POST" && tarefaActionMatch) {
        const tarefaId = safeDecodeUriComponent(tarefaActionMatch[1]);
        if (!tarefaId) {
          sendJson(res, 400, { erro: "Identificador de tarefa malformado." });
          return true;
        }
        const acao = tarefaActionMatch[2];
        const existing = queue.getTask(tarefaId);
        if (!existing) {
          sendJson(res, 404, { erro: `Tarefa ${tarefaId} não encontrada.` });
          return true;
        }

        if (acao === "cancelar") {
          const updated = queue.cancelTask(tarefaId);
          reconcileCancelledRoutineRunOp({ db, wsHub }, tarefaId);
          wsHub.broadcast("task:failed", {
            tarefa_id: updated.tarefa_id,
            erro: "Tarefa encerrada manualmente.",
            pode_retentar: false,
          });
          sendJson(res, 200, { tarefa: updated });
          return true;
        }
        if (acao === "retentar") {
          const updated = queue.retryTask(tarefaId);
          wsHub.broadcast("task:queued", {
            tarefa_id: updated.tarefa_id,
            tipo: updated.tipo,
            titulo: updated.titulo,
            prioridade: updated.prioridade,
            canal_origem: updated.canal_origem,
          });
          sendJson(res, 200, { tarefa: updated });
          return true;
        }
        if (acao === "aprovar") {
          const body: Record<string, unknown> = await readJsonBody(req).catch(() => ({}));
          const explicitCaption = typeof body.caption === "string" ? body.caption : undefined;
          const publishDeps = {
            db,
            wsHub,
            queue,
            vault,
            deliverablePublisher: deps.deliverablePublisher,
            workspaceRoot: deps.workspaceRoot,
          };
          if (body.async === true) {
            const bgRes = startBackgroundTaskPublishOp(publishDeps, existing, {
              caption: explicitCaption,
            });
            if (bgRes.status >= 400) {
              sendJson(res, bgRes.status, {
                erro: bgRes.error ?? "Falha ao iniciar publicação em segundo plano.",
                ...(bgRes.code ? { code: bgRes.code } : {}),
              });
              return true;
            }
            sendJson(res, 202, {
              accepted: true,
              tarefa: bgRes.tarefa,
            });
            return true;
          }
          const resOp = await approveAndPublishTaskOp(
            publishDeps,
            existing,
            { caption: explicitCaption },
          );
          if (resOp.status >= 400) {
            sendJson(res, resOp.status, {
              erro: resOp.error ?? "Falha ao aprovar e publicar tarefa.",
              ...(resOp.code ? { code: resOp.code } : {}),
            });
            return true;
          }
          sendJson(res, 200, {
            tarefa: resOp.tarefa,
            published: resOp.published,
            permalink: resOp.permalink ?? null,
            media_id: resOp.media_id ?? null,
            note: resOp.note ?? null,
          });
          return true;
        }
        if (acao === "gerar-legenda") {
          const body: Record<string, unknown> = await readJsonBody(req).catch(() => ({}));
          const captionDeps = {
            db,
            wsHub,
            queue,
            studioDeps: deps.studioDeps,
            workspaceRoot: deps.workspaceRoot,
          };
          if (body.async === true) {
            const bgRes = startBackgroundTaskCaptionOp(captionDeps, existing);
            if (bgRes.status >= 400) {
              sendJson(res, bgRes.status, {
                erro: bgRes.error ?? "Falha ao iniciar geração de legenda com o Copywriter.",
              });
              return true;
            }
            sendJson(res, 202, {
              accepted: true,
              tarefa: bgRes.tarefa,
            });
            return true;
          }
          const resOp = await generateTaskCaptionWithCopywriterOp(captionDeps, existing);
          if (resOp.status >= 400) {
            sendJson(res, resOp.status, {
              erro: resOp.error ?? "Falha ao gerar legenda com o Copywriter.",
            });
            return true;
          }
          sendJson(res, 200, {
            tarefa: resOp.tarefa,
            legenda: resOp.legenda,
            agente_id: resOp.agente_id,
          });
          return true;
        }
      }

      // Roster de Agentes
      if (method === "GET" && path === "/api/agentes") {
        const agentes = db.connection
          .prepare(`SELECT * FROM projecao_agentes ORDER BY ordem_exibicao ASC;`)
          .all();
        sendJson(res, 200, { agentes });
        return true;
      }

      const agentUpdateMatch = path.match(/^\/api\/agentes\/([^/]+)$/);
      if (method === "PUT" && agentUpdateMatch) {
        const agenteId = safeDecodeUriComponent(agentUpdateMatch[1]);
        if (!agenteId) {
          sendJson(res, 400, { erro: "Identificador de agente malformado." });
          return true;
        }
        const body = await readJsonBody(req);
        const existing = db.connection
          .prepare(`SELECT * FROM projecao_agentes WHERE agente_id = ?;`)
          .get(agenteId) as { agente_id: string; modelo_padrao: string } | undefined;
        if (!existing) {
          sendJson(res, 404, { erro: `Agente '${agenteId}' não encontrado.` });
          return true;
        }
        const novoModelo =
          typeof body.modelo_padrao === "string" ? body.modelo_padrao : existing.modelo_padrao;
        db.connection
          .prepare(
            `UPDATE projecao_agentes SET modelo_padrao = ?, atualizado_em = ? WHERE agente_id = ?;`
          )
          .run(novoModelo, new Date().toISOString(), agenteId);
        const updated = db.connection
          .prepare(`SELECT * FROM projecao_agentes WHERE agente_id = ?;`)
          .get(agenteId);
        sendJson(res, 200, { agente: updated });
        return true;
      }

      const agentLogsMatch = path.match(/^\/api\/agentes\/([^/]+)\/logs$/);
      if (method === "GET" && agentLogsMatch) {
        const agenteId = safeDecodeUriComponent(agentLogsMatch[1]);
        if (!agenteId) {
          sendJson(res, 400, { erro: "Identificador de agente malformado." });
          return true;
        }
        const logs = db.connection
          .prepare(
            `SELECT * FROM projecao_canal_mensagens WHERE de_agente_id = ? OR para_agente_id = ? ORDER BY enviado_em DESC LIMIT 50;`
          )
          .all(agenteId, agenteId);
        sendJson(res, 200, { logs });
        return true;
      }

      // Mensageria WhatsApp & Webhooks
      if (method === "GET" && path === "/api/mensageria/whatsapp/status") {
        sendJson(res, 200, whatsapp.getStatus());
        return true;
      }

      if (method === "POST" && path === "/api/mensageria/whatsapp/conectar") {
        try {
          await whatsapp.connect();
          sendJson(res, 200, whatsapp.getStatus());
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, 500, { erro: msg, status: whatsapp.getStatus() });
        }
        return true;
      }

      if (method === "POST" && path === "/api/mensageria/whatsapp/desconectar") {
        await whatsapp.disconnect();
        sendJson(res, 200, { status: "desconectado" });
        return true;
      }

      const webhookMatch = path.match(/^\/api\/webhooks\/disparo\/([^/]+)$/);
      if (method === "POST" && webhookMatch) {
        const token = safeDecodeUriComponent(webhookMatch[1]);
        if (!token) {
          sendJson(res, 400, { erro: "Token de webhook malformado." });
          return true;
        }
        const tokenHash = createHash("sha256").update(token).digest("hex");
        const webhook = db.connection
          .prepare(
            `SELECT * FROM projecao_webhooks WHERE chave_secreta_hash = ? AND ativo = 1;`
          )
          .get(tokenHash) as { webhook_id: string; tipo_evento: string } | undefined;

        if (!webhook) {
          sendJson(res, 401, { erro: "Token de webhook inválido ou inativo." });
          return true;
        }

        const body = await readJsonBody(req);
        const requestedWaitId =
          typeof body.waitId === "string"
            ? body.waitId
            : typeof body.wait_id === "string"
              ? body.wait_id
              : null;
        const matchedWait = requestedWaitId ? waitStore.getWait(requestedWaitId) : null;
        const waitEntregaId = `wh-${randomUUID().slice(0, 8)}`;
        const wakeResult = matchedWait
          ? waitsService.wakeForRun({
              agenteId: matchedWait.agente_id,
              waitId: matchedWait.espera_id,
              entregaDespertarId: waitEntregaId,
              webhookPayload: body,
            })
          : null;

        const tarefa = queue.enqueueTask({
          agente_id:
            matchedWait?.agente_id ??
            (typeof body.agente_id === "string" ? body.agente_id : null),
          canal_origem: "webhook",
          tipo: typeof body.tipo === "string" ? body.tipo : webhook.tipo_evento,
          titulo:
            typeof body.titulo === "string"
              ? body.titulo
              : matchedWait
                ? `Webhook despertou espera (${matchedWait.espera_id})`
                : `Disparo externo via webhook (${webhook.webhook_id})`,
          prioridade: typeof body.prioridade === "number" ? body.prioridade : 4,
          payload: {
            ...body,
            ...(wakeResult?.promptBlock
              ? {
                  woken_waits_block: wakeResult.promptBlock,
                  woken_wait_ids: wakeResult.woken.map((w) => w.espera_id),
                }
              : {}),
          },
        });

        db.connection
          .prepare(`UPDATE projecao_webhooks SET ultimo_disparo_em = ? WHERE webhook_id = ?;`)
          .run(new Date().toISOString(), webhook.webhook_id);

        wsHub.broadcast("task:queued", {
          tarefa_id: tarefa.tarefa_id,
          tipo: tarefa.tipo,
          titulo: tarefa.titulo,
          prioridade: tarefa.prioridade,
          canal_origem: tarefa.canal_origem,
        });
        sendJson(res, 202, { tarefa });
        return true;
      }

      // Rotinas
      if (method === "GET" && path === "/api/rotinas") {
        sendJson(res, 200, { rotinas: cron.listRoutines() });
        return true;
      }

      if (method === "POST" && path === "/api/rotinas") {
        const body = await readJsonBody(req);
        if (
          typeof body.titulo !== "string" ||
          typeof body.expressao_cron !== "string" ||
          typeof body.tipo_tarefa !== "string"
        ) {
          sendJson(res, 400, {
            erro: "Campos obrigatórios: 'titulo', 'expressao_cron' e 'tipo_tarefa'.",
          });
          return true;
        }
        const rotina = cron.createRoutine({
          titulo: body.titulo,
          expressao_cron: body.expressao_cron,
          tipo_tarefa: body.tipo_tarefa,
          timezone: typeof body.timezone === "string" ? body.timezone : "America/Sao_Paulo",
          payload_modelo:
            body.payload_modelo && typeof body.payload_modelo === "object"
              ? (body.payload_modelo as Record<string, unknown>)
              : {},
        });
        sendJson(res, 201, { rotina });
        return true;
      }

      // Vault
      if (method === "GET" && path === "/api/vault/status") {
        const chaves = vault.listSecretsHealth();
        const chavesIlegiveis = chaves.filter((c) => !c.legivel).map((c) => c.chave_nome);
        sendJson(res, 200, { chaves, chaves_ilegiveis: chavesIlegiveis });
        return true;
      }

      if (method === "POST" && path === "/api/vault/salvar") {
        const body = await readJsonBody(req);
        if (typeof body.chave_nome !== "string" || typeof body.valor !== "string") {
          sendJson(res, 400, { erro: "Campos obrigatórios: 'chave_nome' e 'valor'." });
          return true;
        }
        const chaveNome = body.chave_nome.trim();
        if (!chaveNome || body.valor.length === 0) {
          sendJson(res, 400, { erro: "Informe um nome de chave e um valor não vazio." });
          return true;
        }
        if (isSystemManagedVaultKey(chaveNome)) {
          sendJson(res, 403, {
            erro: "Chave gerenciada automaticamente pelo sistema (licenciamento/infraestrutura). Utilize a aba Licença ou Proxies nas configurações.",
          });
          return true;
        }
        vault.setSecret(chaveNome, body.valor);
        sendJson(res, 200, { ok: true, chave_nome: chaveNome });
        return true;
      }

      if (method === "PUT" && path === "/api/vault/chave") {
        const body = await readJsonBody(req);
        const chaveOriginal = typeof body.chave_nome === "string" ? body.chave_nome.trim() : "";
        if (!chaveOriginal) {
          sendJson(res, 400, { erro: "Campo obrigatório: 'chave_nome'." });
          return true;
        }
        if (isSystemManagedVaultKey(chaveOriginal)) {
          sendJson(res, 403, {
            erro: "Chaves de sistema são somente leitura no Cofre e não podem ser editadas manualmente.",
          });
          return true;
        }
        if (!vault.hasSecret(chaveOriginal)) {
          sendJson(res, 404, { erro: `Chave '${chaveOriginal}' não encontrada no Cofre.` });
          return true;
        }
        const novoNomeRaw = typeof body.novo_nome === "string" ? body.novo_nome.trim() : "";
        const targetNome = novoNomeRaw || chaveOriginal;
        const novoValor = typeof body.valor === "string" ? body.valor : "";
        const renameChanged = targetNome !== chaveOriginal;
        const valueChanged = novoValor.length > 0;

        if (!renameChanged && !valueChanged) {
          sendJson(res, 400, {
            erro: "Informe um novo nome ou um novo valor secreto para atualizar a chave.",
          });
          return true;
        }

        if (renameChanged && isIntegrationBoundVaultKey(chaveOriginal)) {
          sendJson(res, 400, {
            erro: "O nome desta chave está vinculado ao ID da integração e não pode ser renomeado; atualize apenas o valor secreto.",
          });
          return true;
        }

        if (renameChanged && isSystemManagedVaultKey(targetNome)) {
          sendJson(res, 403, {
            erro: "Nome reservado para chaves gerenciadas pelo sistema.",
          });
          return true;
        }

        if (renameChanged && vault.hasSecret(targetNome)) {
          sendJson(res, 409, {
            erro: `Já existe outra chave chamada '${targetNome}' no Cofre.`,
          });
          return true;
        }

        if (renameChanged) {
          vault.renameSecret(chaveOriginal, targetNome);
        }
        if (valueChanged) {
          vault.setSecret(targetNome, novoValor);
        }

        sendJson(res, 200, {
          ok: true,
          chave_nome: targetNome,
          renomeada: renameChanged,
          valor_atualizado: valueChanged,
        });
        return true;
      }

      if (method === "DELETE" && path === "/api/vault/chave") {
        let chaveNome = url.searchParams.get("chave_nome")?.trim() ?? "";
        if (!chaveNome) {
          try {
            const body = await readJsonBody(req);
            if (typeof body.chave_nome === "string") {
              chaveNome = body.chave_nome.trim();
            }
          } catch {
            // Sem body JSON; validação abaixo retorna 400
          }
        }
        if (!chaveNome) {
          sendJson(res, 400, { erro: "Informe 'chave_nome' para excluir a chave do Cofre." });
          return true;
        }
        if (isSystemManagedVaultKey(chaveNome)) {
          sendJson(res, 403, {
            erro: "Chaves de sistema não podem ser excluídas manualmente pelo Cofre. Use a aba Licença para desativar.",
          });
          return true;
        }
        const removed = vault.deleteSecret(chaveNome);
        if (!removed) {
          sendJson(res, 404, { erro: `Chave '${chaveNome}' não encontrada no Cofre.` });
          return true;
        }
        sendJson(res, 200, { ok: true, removed: true, chave_nome: chaveNome });
        return true;
      }

  return false;
}
