import {
  Crown,
  MessageSquare,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Settings,
  Users,
  Workflow,
  X,
} from "lucide-react";
import {
  inferTaskContextFromActivity,
  MascoteAvatar,
  resolveAgentAvatarConfig,
  type AvatarTaskContext,
  type MascotEyeMood,
} from "../../components/MascoteAvatar";
import { AgentRoutinesSettings } from "../../features/routines/AgentRoutinesSettings";
import { RoutineFlowsCanvas } from "../../features/routines/RoutineFlowsCanvas";
import { DEFAULT_INSPECTOR_WIDTH, DEFAULT_SIDEBAR_WIDTH, getAgentAvatar, getThreadLaneKey, INSPECTOR_WIDTH_KEY, mergeUniqueMessages, SIDEBAR_WIDTH_KEY, writeStoredWidth } from "../../utils/studio-storage";
import type { StudioUiCtx } from "./studio-ui-ctx";

export function StudioRoutinesWorkspace({ ctx }: { ctx: StudioUiCtx }) {
  const { state, boot, nav, derived } = ctx;
  const {
    activeSection,
    setActiveSection,
    agentes,
    canais,
    setSidebarViewMode,
    routineCountsByAgent,
    setRoutinesRefreshNonce,
    flowRefreshNonce,
    setFlowRefreshNonce,
    setActiveSideThreadId,
    routinesAgentId,
    setRoutinesAgentId,
    routinesAgentSearch,
    setRoutinesAgentSearch,
    routinesSelectedRoutineId,
    setRoutinesSelectedRoutineId,
    routinesRightOpen,
    setRoutinesRightOpen,
    agentDockPinned,
  } = state;
  const { refreshRoutineCounts } = boot;

  const { handleSelectAgent, handleSelectChannel } = nav;
  const { activeAgent } = derived;

  return (
    <>
          {activeSection === "rotinas" && (() => {
            const unlockedAgents = agentes.filter(
              (a) =>
                a.agente_id !== "assistente_setup" &&
                a.agente_id !== "assistente_servidor_vps" &&
                (a.config as Record<string, unknown>)?.upgrade_desbloqueado !== false
            );
            const poolAgents = unlockedAgents.length > 0 ? unlockedAgents : agentes;
            const query = routinesAgentSearch.trim().toLowerCase();
            const visibleAgents = query
              ? poolAgents.filter(
                  (a) =>
                    a.nome.toLowerCase().includes(query) ||
                    (a.papel ?? "").toLowerCase().includes(query)
                )
              : poolAgents;
            const selectedRoutineAgent =
              poolAgents.find((a) => a.agente_id === routinesAgentId) ??
              poolAgents.find((a) => a.agente_id === activeAgent?.agente_id) ??
              poolAgents[0] ??
              null;

            return (
              <div className="flex-1 min-w-0 flex overflow-hidden bg-studio-frame">
                {/* Lista lateral de agentes para navegação entre rotinas */}
                <aside className="w-[264px] shrink-0 border-r border-studio bg-studio-native-canvas flex flex-col overflow-hidden">
                  <div className="px-4 py-3.5 border-b border-studio">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Workflow className="h-4 w-4 text-studio-info" />
                        <h2 className="text-[13.5px] font-semibold text-studio-primary">Rotinas</h2>
                      </div>
                      <span className="rounded-md bg-studio-control px-2 py-0.5 text-[10.5px] font-semibold text-studio-muted">
                        {Object.values(routineCountsByAgent).reduce((acc, n) => acc + n, 0)} ativas
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-studio-muted">
                      Automações e gatilhos organizados por especialista.
                    </p>
                    <div className="mt-2.5 relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-studio-muted" />
                      <input
                        type="text"
                        value={routinesAgentSearch}
                        onChange={(e) => setRoutinesAgentSearch(e.target.value)}
                        placeholder="Filtrar Criativos..."
                        className="w-full rounded-lg border border-studio-strong bg-studio-control pl-8 pr-3 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim focus:border-studio-info/50 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
                    {visibleAgents.length === 0 ? (
                      <div className="px-3 py-6 text-center text-[12px] text-studio-muted">
                        Nenhum Criativo encontrado para "{routinesAgentSearch}".
                      </div>
                    ) : (
                      visibleAgents.map((ag) => {
                        const isSelected = selectedRoutineAgent?.agente_id === ag.agente_id;
                        const count = routineCountsByAgent[ag.agente_id] ?? 0;
                        const av = getAgentAvatar(ag);
                        return (
                          <button
                            key={ag.agente_id}
                            type="button"
                            onClick={() => {
                              setRoutinesAgentId(ag.agente_id);
                              setRoutinesSelectedRoutineId(null);
                            }}
                            className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                              isSelected
                                ? "bg-studio-control-active text-studio-primary ring-1 ring-studio-strong"
                                : "text-studio-secondary hover:bg-studio-surface hover:text-studio-primary"
                            }`}
                          >
                            <MascoteAvatar
                              avatar={av}
                              agentKey={ag.agente_id}
                              size={26}
                              label={ag.nome}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12.5px] font-medium">{ag.nome}</div>
                              <div className="truncate text-[10.5px] text-studio-muted">
                                {ag.papel ?? "Especialista"}
                              </div>
                            </div>
                            {count > 0 && (
                              <span
                                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${
                                  isSelected
                                    ? "bg-studio-info/20 text-studio-info"
                                    : "bg-studio-control text-studio-muted"
                                }`}
                              >
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </aside>

                {/* Canvas central de fluxos de rotina */}
                <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
                  {selectedRoutineAgent ? (
                    <>
                      <div className="h-[46px] shrink-0 border-b border-studio bg-studio-native-canvas px-4 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex items-center gap-2.5">
                          <MascoteAvatar
                            avatar={getAgentAvatar(selectedRoutineAgent)}
                            agentKey={selectedRoutineAgent.agente_id}
                            size={24}
                            label={selectedRoutineAgent.nome}
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold text-studio-primary">
                              {selectedRoutineAgent.nome}
                            </div>
                          </div>
                          <span className="rounded-md bg-studio-control px-2 py-0.5 text-[10.5px] text-studio-muted">
                            {routineCountsByAgent[selectedRoutineAgent.agente_id] ?? 0} rotina(s)
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSection("agentes");
                              setSidebarViewMode("agents");
                              handleSelectAgent(selectedRoutineAgent.agente_id);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-control px-2.5 py-1 text-[11.5px] font-medium text-studio-secondary hover:bg-studio-control-hover"
                          >
                            <MessageSquare className="h-3.5 w-3.5 text-studio-info" />
                            <span>Abrir chat</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRoutinesRightOpen((o) => !o)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-studio-strong bg-studio-control px-2.5 py-1 text-[11.5px] font-medium text-studio-secondary hover:bg-studio-control-hover"
                          >
                            {routinesRightOpen ? (
                              <>
                                <PanelRightClose className="h-3.5 w-3.5 text-studio-muted" />
                                <span>Ocultar painel</span>
                              </>
                            ) : (
                              <>
                                <PanelRightOpen className="h-3.5 w-3.5 text-studio-info" />
                                <span>Configurar rotinas</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 min-h-0 flex overflow-hidden">
                        <RoutineFlowsCanvas
                          agente={selectedRoutineAgent}
                          allAgentes={agentes}
                          refreshSignal={flowRefreshNonce}
                          onOpenRoutineSettings={(rotinaId) => {
                            setRoutinesSelectedRoutineId(rotinaId ?? "__new__");
                            setRoutinesRightOpen(true);
                          }}
                          onOpenAgentChat={(agenteId) => {
                            setActiveSection("agentes");
                            setSidebarViewMode("agents");
                            handleSelectAgent(agenteId);
                          }}
                        />

                        {routinesRightOpen && (
                          <div
                            data-testid="routines-right-panel"
                            className={`w-[380px] xl:w-[420px] shrink-0 border-l border-studio bg-studio-native-canvas flex flex-col min-h-0 overflow-y-auto px-5 py-5 pb-12 ${
                              agentDockPinned ? "pr-16" : ""
                            }`}
                          >
                            <AgentRoutinesSettings
                              key={selectedRoutineAgent.agente_id}
                              ownerKind="agente"
                              ownerId={selectedRoutineAgent.agente_id}
                              ownerName={selectedRoutineAgent.nome}
                              canais={canais}
                              initialSelectedRoutineId={routinesSelectedRoutineId}
                              onBackToHub={() => setRoutinesSelectedRoutineId(null)}
                              onOpenThreadOrChat={(canalId) => {
                                setActiveSection("agentes");
                                setSidebarViewMode("agents");
                                if (canalId.startsWith("rotina:")) {
                                  setActiveSideThreadId(canalId);
                                } else if (canalId.startsWith("agente:")) {
                                  handleSelectAgent(canalId.slice("agente:".length));
                                } else {
                                  handleSelectChannel(canalId);
                                }
                              }}
                              onRoutinesChanged={() => {
                                void refreshRoutineCounts();
                                setRoutinesRefreshNonce((n) => n + 1);
                                setFlowRefreshNonce((n) => n + 1);
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex-1 flex items-center justify-center text-[13px] text-studio-muted">
                      Nenhum Criativo disponível para configurar rotinas.
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
    </>
  );
}
