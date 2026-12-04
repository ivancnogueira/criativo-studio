import { useState } from "react";
import type { GranularidadeAnalyticsUso } from "@criativo/contracts";
import { FilePreviewPanel } from "../../features/chat/FilePreviewPanel";
import { MarketplacePage } from "../../features/marketplace/MarketplacePage";
import { FilesVaultPage } from "../../features/pages/FilesVaultPage";
import { TasksQueuePage } from "../../features/pages/TasksQueuePage";
import { UsageMetricsPage } from "../../features/pages/UsageMetricsPage";
import { SchedulePage } from "../../features/schedule/SchedulePage";
import { PublishedGalleryMetricsPage } from "../../features/social-studio/PublishedGalleryMetricsPage";
import { CrmPage } from "../../features/crm/CrmPage";
import { AutomationsHubPage } from "../../features/automations/AutomationsHubPage";
import { daemonApi } from "../../services/websocket-client";
import type { StudioUiCtx } from "./studio-ui-ctx";
import { StudioRoutinesWorkspace } from "./StudioRoutinesWorkspace";
import { StudioConnectorsSwitchSection } from "./StudioConnectorsSwitchSection";
import { StudioSettingsSwitchSection } from "./StudioSettingsSwitchSection";

export function StudioSecondaryPagesSwitch({ ctx }: { ctx: StudioUiCtx }) {
  const { state, derived, boot, nav, chatSend } = ctx;
  const [usoLoading, setUsoLoading] = useState(false);
  const [usoGranularidade, setUsoGranularidade] = useState<"auto" | GranularidadeAnalyticsUso>("auto");
  const {
    activeSection,
    setActiveSection,
    setInspectorOpen,
    agentes,
    setAgentes,
    canais,
    tarefas,
    setTarefas,
    workflows,
    setWorkflows,
    workflowEventSignal,
    arquivos,
    setArquivos,
    provedores,
    setProvedores,
    uso,
    setUso,
    analyticsUso,
    setAnalyticsUso,
    usoPeriodoDias,
    setUsoPeriodoDias,
    usoAgenteFiltro,
    setUsoAgenteFiltro,
    habilidades,
    setHabilidades,
    upgrades,
    setUpgrades,
    selectedTaskId,
    setSelectedTaskId,
    steps,
    thoughtStream,
    setWhatsappModalOpen,
    lojaInitialAppSlug,
    setLojaInitialAppSlug,
    setPrefilledChatPrompt,
    setSidebarViewMode,
    routinesRefreshNonce,
    setRoutineInspectorSignal,
    allThreads,
    setAllThreads,
    previewFile,
    setPreviewFile,
    setLightboxImage,
    foldersSnapshot,
    setRoutinesAgentId,
    setRoutinesSelectedRoutineId,
    setRoutinesRightOpen,
  } = state;
  const { refreshLibraryFolders, refreshAgentThreadsState, hydrateAll } = boot;
  const { handleSelectAgent, handleOpenThreadInChat, handleSelectChannel } = nav;
  const { handleUploadFile, handleDeleteFile } = chatSend;

  return (
    <>
          {activeSection === "fluxos" && (
            <AutomationsHubPage
              onOpenInstagramConfig={() => {
                setLojaInitialAppSlug("instagram");
                setActiveSection("loja");
              }}
              onOpenGithubConfig={() => {
                setLojaInitialAppSlug("github");
                setActiveSection("loja");
              }}
              onOpenDeliverablesAgent={(prompt) => {
                const targetAgent =
                  agentes.find((a) => a.agente_id === "diretor_entregaveis") ??
                  agentes.find((a) => /entregav/i.test(`${a.agente_id} ${a.nome} ${a.papel}`)) ??
                  agentes.find((a) => a.agente_id === "diretor") ??
                  agentes[0];
                setActiveSection("agentes");
                setSidebarViewMode("agents");
                if (targetAgent) handleSelectAgent(targetAgent.agente_id);
                setPrefilledChatPrompt(
                  prompt ||
                    "Quero criar um novo entregável público (PDF, checklist ou página web) e publicá-lo no Catálogo de Entregáveis usando `publish_deliverable` para conectar nas minhas automações de Instagram.",
                );
              }}
              workflows={workflows}
              agentes={agentes}
              canais={canais}
              arquivos={arquivos}
              provedores={provedores}
              uso={uso}
              workflowEventSignal={workflowEventSignal}
              onCreateWorkflow={async (input) => {
                const created = await daemonApi.saveWorkflow({
                  nome: input?.nome ?? "Novo fluxo criativo",
                  nos: input?.nos ?? [],
                  arestas: input?.arestas ?? [],
                  tracos: input?.tracos ?? [],
                });
                setWorkflows(await daemonApi.listWorkflows());
                return created;
              }}
              onGetWorkflowDetail={daemonApi.getWorkflowDetail}
              onSaveWorkflow={async (wf) => {
                const saved = await daemonApi.saveWorkflow(wf);
                setWorkflows(await daemonApi.listWorkflows());
                return saved;
              }}
              onDeleteWorkflow={async (wfId) => {
                await daemonApi.deleteWorkflow(wfId);
                setWorkflows(await daemonApi.listWorkflows());
              }}
              onListVersions={daemonApi.listWorkflowVersions}
              onGetVersion={daemonApi.getWorkflowVersion}
              onRestoreVersion={async (wfId, versionId) => {
                const det = await daemonApi.restoreWorkflowVersion(wfId, versionId);
                setWorkflows(await daemonApi.listWorkflows());
                return det;
              }}
              onExecuteWorkflow={async (wfId, options) => {
                const res = await daemonApi.executeWorkflow(wfId, options);
                setTarefas(await daemonApi.listTasks());
                return res;
              }}
              onExecuteStep={daemonApi.executeWorkflowStep}
              onListRuns={daemonApi.listWorkflowRuns}
              onGetRunDetail={daemonApi.getWorkflowRunDetail}
              onStopRun={daemonApi.stopWorkflowRun}
              onDecideStep={daemonApi.decideWorkflowStep}
              onRetryStep={daemonApi.retryWorkflowStep}
              onStopStep={daemonApi.stopWorkflowStep}
              onRotateWebhook={daemonApi.rotateWorkflowWebhookSecret}
              onUploadFile={async (file) => {
                const uploaded = await daemonApi.uploadFileCategorized(file);
                setArquivos(await daemonApi.listFiles());
                return uploaded.arquivo;
              }}
              onRefreshWorkflows={async () => {
                setWorkflows(await daemonApi.listWorkflows());
              }}
            />
          )}

          {activeSection === "crm" && <CrmPage />}

          {activeSection === "tarefas" && (
            <TasksQueuePage
              tarefas={tarefas}
              agentes={agentes}
              threads={allThreads}
              selectedTaskId={selectedTaskId}
              brandProfile={derived.brandProfile}
              steps={steps}
              thoughtStream={thoughtStream}
              onSelectTask={setSelectedTaskId}
              onCreateTask={async (input) => {
                await daemonApi.createTask({
                  titulo: input.titulo,
                  tipo: input.tipo,
                  prioridade: input.prioridade,
                  payload: { prompt: input.prompt },
                });
                setTarefas(await daemonApi.listTasks());
              }}
              onCreateThread={async (input) => {
                const res = await daemonApi.createAgentThread(input.agenteId, {
                  titulo: input.titulo,
                  conteudo: input.conteudo,
                  anexos: input.anexos,
                  client_message_id: input.clientMessageId,
                });
                await refreshAgentThreadsState(input.agenteId, res.thread.thread_id);
                setTarefas(await daemonApi.listTasks());
                return res.thread;
              }}
              onOpenInChat={(thread) => {
                void handleOpenThreadInChat(thread);
              }}
              onUploadFile={handleUploadFile}
              onRefreshThreads={async () => {
                const threadsList = await daemonApi.listAllThreads();
                setAllThreads(threadsList);
                setTarefas(await daemonApi.listTasks());
              }}
              onRetryTask={(id) => {
                void daemonApi.retryTask(id).then(() => daemonApi.listTasks().then(setTarefas));
              }}
              onCancelTask={(id) => {
                void daemonApi.cancelTask(id).then(() => daemonApi.listTasks().then(setTarefas));
              }}
              onApproveTask={async (id, opts) => {
                const res = await daemonApi.approveTask(id, opts);
                setTarefas(await daemonApi.listTasks());
                return res;
              }}
              onTaskUpdated={(updatedTask) => {
                setTarefas((prev) =>
                  prev.some((t) => t.tarefa_id === updatedTask.tarefa_id)
                    ? prev.map((t) => (t.tarefa_id === updatedTask.tarefa_id ? updatedTask : t))
                    : [updatedTask, ...prev]
                );
              }}
              onRequestRevision={async (t) => {
                await daemonApi.createTask({
                  titulo: `Ajuste: ${t.titulo}`,
                  tipo: t.tipo,
                  prioridade: 2,
                  agente_id: t.agente_id,
                });
                setTarefas(await daemonApi.listTasks());
              }}
            />
          )}

          {activeSection === "agenda" && (
            <SchedulePage
              agentes={agentes}
              canais={canais}
              refreshNonce={routinesRefreshNonce}
              onOpenRoutine={(ownerKind, ownerId, rotinaId) => {
                setSidebarViewMode("agents");
                if (ownerKind === "agente") {
                  setRoutinesAgentId(ownerId);
                  setRoutinesSelectedRoutineId(rotinaId ?? null);
                  setRoutinesRightOpen(true);
                  setActiveSection("rotinas");
                  return;
                }
                handleSelectChannel(ownerId);
                setInspectorOpen(true);
                setRoutineInspectorSignal({
                  subView: "routines",
                  rotinaId,
                  nonce: Date.now(),
                });
              }}
              onOpenAgentChat={(agenteId: string, prefillPrompt?: string) => {
                setActiveSection("agentes");
                setSidebarViewMode("agents");
                handleSelectAgent(agenteId);
                if (prefillPrompt) {
                  setPrefilledChatPrompt(prefillPrompt);
                }
              }}
              onCreateFirstRoutine={(defaultAgentId) => {
                setSidebarViewMode("agents");
                setRoutinesAgentId(defaultAgentId);
                setRoutinesSelectedRoutineId("__new__");
                setRoutinesRightOpen(true);
                setActiveSection("rotinas");
              }}
            />
          )}

          {activeSection === "galeria_ig" && (
            <PublishedGalleryMetricsPage
              onOpenInstagramConfig={() => {
                setLojaInitialAppSlug("instagram");
                setActiveSection("loja");
              }}
              onAnalyzeWithAgent={(prompt) => {
                const analystId =
                  agentes.find((a) => a.agente_id === "estrategista")?.agente_id ??
                  agentes[0]?.agente_id ??
                  "estrategista";
                setActiveSection("agentes");
                setSidebarViewMode("agents");
                handleSelectAgent(analystId);
                setPrefilledChatPrompt(prompt);
              }}
            />
          )}

          {activeSection === "uso" && (
            <UsageMetricsPage
              uso={uso}
              provedores={provedores}
              analytics={analyticsUso}
              agentes={agentes}
              periodoDias={usoPeriodoDias}
              agenteFiltroId={usoAgenteFiltro}
              granularidade={usoGranularidade}
              loading={usoLoading}
              onChangeFilters={async (dias, agId, gran) => {
                const nextGran = gran ?? usoGranularidade;
                setUsoPeriodoDias(dias);
                setUsoAgenteFiltro(agId);
                setUsoGranularidade(nextGran);
                setUsoLoading(true);
                try {
                  setAnalyticsUso(
                    await daemonApi.getUsageAnalytics({
                      dias,
                      agente_id: agId,
                      granularidade: nextGran,
                    }),
                  );
                } finally {
                  setUsoLoading(false);
                }
              }}
              onRefresh={async () => {
                setUsoLoading(true);
                try {
                  const [provList, usageSnap, analyticsData] = await Promise.all([
                    daemonApi.listProvidersStatus(true),
                    daemonApi.getProvidersUsage(true),
                    daemonApi.getUsageAnalytics({
                      dias: usoPeriodoDias,
                      agente_id: usoAgenteFiltro,
                      granularidade: usoGranularidade,
                    }),
                  ]);
                  setProvedores(provList);
                  setUso(usageSnap);
                  setAnalyticsUso(analyticsData);
                } finally {
                  setUsoLoading(false);
                }
              }}
            />
          )}

          {activeSection === "arquivos" && (
            <FilesVaultPage
              arquivos={arquivos}
              onUploadFile={handleUploadFile}
              onDeleteFile={handleDeleteFile}
              agentes={agentes}
              foldersSnapshot={foldersSnapshot}
              onRefreshFolders={refreshLibraryFolders}
              onPreviewFile={(arq) => setPreviewFile(arq)}
            />
          )}

          {activeSection === "loja" && (
            <MarketplacePage
              agentes={agentes}
              habilidades={habilidades}
              upgrades={upgrades}
              initialAppSlug={lojaInitialAppSlug}
              onRefreshStudio={hydrateAll}
              onInstallUpgrade={async (pacote) => {
                const nextUpgrades = await daemonApi.installUpgrade(pacote);
                setUpgrades(nextUpgrades);
                setAgentes(await daemonApi.listAgents());
                setHabilidades(await daemonApi.listSkills());
              }}
              onTryPromptInChat={(agentId, prompt) => {
                handleSelectAgent(agentId);
                setPrefilledChatPrompt(prompt);
              }}
              onCreateSkillWithAgent={(agentId, prompt) => {
                handleSelectAgent(agentId);
                setPrefilledChatPrompt(prompt);
              }}
              onOpenWhatsAppModal={() => setWhatsappModalOpen(true)}
            />
          )}

          {activeSection === "conexoes" && <StudioConnectorsSwitchSection ctx={ctx} />}

      <StudioRoutinesWorkspace ctx={ctx} />

          {activeSection === "configuracoes" && <StudioSettingsSwitchSection ctx={ctx} />}

          {previewFile && activeSection !== "agentes" && (
            <FilePreviewPanel
              file={previewFile}
              onClose={() => setPreviewFile(null)}
              onOpenImageLightbox={(url, alt) => setLightboxImage({ url, alt })}
            />
          )}
    </>
  );
}
