import React, { useCallback, useEffect, useMemo, useState } from "react";
import type {
  AgenteRegistro,
  CommentDmFlowNode,
  CommentDmOpeningMessage,
  CommentDmRule,
  CreateCommentDmRuleInput,
  FlowGraphData,
  MetaMediaCatalogItem,
  MetaProfileSnapshot,
  PublicDeliverableRecord,
  WorkflowVisual,
} from "@criativo/contracts";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  FlaskConical,
  GitBranch,
  Loader2,
  Power,
  Save,
  SlidersHorizontal,
  Smartphone,
  X,
} from "lucide-react";
import { commentDmApi } from "../../../../lib/comment-dm-api";
import { CommentDmSimulatorCard } from "../CommentDmSimulatorCard";
import { validateInstagramFlow } from "../graph/flow-graph-validator";
import { InstagramFlowGraphCanvas } from "../graph/InstagramFlowGraphCanvas";
import {
  InstagramPhoneLivePreview,
  type PhonePreviewTab,
} from "../preview/InstagramPhoneLivePreview";
import {
  applyGraphFlowChange,
  buildAuthoritativeRulePayload,
  buildRuleForSimulator,
  createInitialGraphFlowState,
  isGuidedFlowBodyPatch,
  type AuthoritativeGraphFlowState,
} from "./flow-editor-state";
import {
  getGuidedDraftReadinessWarnings,
  ruleToGuidedDraft,
  type GuidedFlowDraftState,
} from "./guided-flow-serializer";
import { GuidedFlowStepsPanel } from "./GuidedFlowStepsPanel";

export interface InstagramAutomationEditorShellProps {
  initialRule: CommentDmRule | CreateCommentDmRuleInput;
  deliverables: PublicDeliverableRecord[];
  agentes: AgenteRegistro[];
  workflows: WorkflowVisual[];
  onBack: () => void;
  onSave: (payload: CreateCommentDmRuleInput, ruleId?: string) => Promise<CommentDmRule>;
  onOpenInstagramConfig?: () => void;
}

export const InstagramAutomationEditorShell: React.FC<InstagramAutomationEditorShellProps> = ({
  initialRule,
  deliverables,
  agentes,
  workflows,
  onBack,
  onSave,
  onOpenInstagramConfig,
}) => {
  const [editorState, setEditorState] = useState<{
    draft: GuidedFlowDraftState;
    graphFlow: AuthoritativeGraphFlowState | null;
  }>(() => ({
    draft: ruleToGuidedDraft(initialRule),
    graphFlow: createInitialGraphFlowState(initialRule),
  }));
  const { draft, graphFlow } = editorState;
  const [previewTab, setPreviewTab] = useState<PhonePreviewTab>(() =>
    (initialRule.trigger_type ?? "comment") === "comment" ? "post" : "dm",
  );
  const [graphPreviewDrawerOpen, setGraphPreviewDrawerOpen] = useState(false);
  const [simDrawerOpen, setSimDrawerOpen] = useState(false);
  const [focusedGraphNodeId, setFocusedGraphNodeId] = useState<string | null>(null);
  const [showValidationBanner, setShowValidationBanner] = useState(false);

  const [mediaItems, setMediaItems] = useState<MetaMediaCatalogItem[]>([]);
  const [profile, setProfile] = useState<MetaProfileSnapshot | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadMedia = useCallback(async (refresh = false) => {
    setLoadingMedia(true);
    setMediaError(null);
    try {
      const res = await commentDmApi.listMedia({ refresh, limit: 100 });
      setMediaItems(res.items ?? []);
      setProfile(res.profile ?? null);
      if (!res.ok && res.erro) setMediaError(res.erro);
      else if (res.avisos?.length && (res.items?.length ?? 0) === 0) setMediaError(res.avisos[0] ?? null);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : "Não foi possível carregar posts da Meta.");
    } finally {
      setLoadingMedia(false);
    }
  }, []);

  useEffect(() => {
    void loadMedia(false);
  }, [loadMedia]);

  const patchDraft = useCallback((patch: Partial<GuidedFlowDraftState>) => {
    setEditorState((prev) => ({
      draft: { ...prev.draft, ...patch },
      graphFlow: isGuidedFlowBodyPatch(patch) ? null : prev.graphFlow,
    }));
    setSavedFeedback(null);
    setSaveError(null);
  }, []);

  const ruleSnapshot = useMemo(
    () => buildAuthoritativeRulePayload(draft, graphFlow, { preserveRawEdits: true }),
    [draft, graphFlow],
  );
  const validation = useMemo(() => validateInstagramFlow(ruleSnapshot), [ruleSnapshot]);
  const readinessWarnings = useMemo(() => getGuidedDraftReadinessWarnings(draft), [draft]);

  const handleGraphChange = useCallback(
    (patch: {
      opening_message?: CommentDmOpeningMessage;
      flow_nodes?: CommentDmFlowNode[];
      flow_graph?: FlowGraphData;
    }) => {
      setEditorState((prev) => {
        const res = applyGraphFlowChange({
          draft: prev.draft,
          prevGraphFlow: prev.graphFlow,
          patch,
        });
        return { draft: res.nextDraft, graphFlow: res.nextGraphFlow };
      });
      setSavedFeedback(null);
      setSaveError(null);
    },
    [],
  );

  const persist = async (overrideActive?: boolean) => {
    const wantsActivate = overrideActive === true || (overrideActive === undefined && draft.ativo);
    const metaCriticalCodes = new Set([
      "unsafe_button_url",
      "unsafe_deliverable_url",
      "button_label_too_long",
      "opening_button_too_long",
      "follow_button_too_long",
      "node_text_too_long",
      "opening_text_too_long",
      "too_many_buttons",
      "infinite_cycle",
    ]);
    const criticalErrors = validation.errors.filter((err) => metaCriticalCodes.has(err.code));
    if (criticalErrors.length > 0) {
      setShowValidationBanner(true);
      setFocusedGraphNodeId(criticalErrors[0]?.node_id ?? null);
      setSaveError(`Corrija ${criticalErrors.length} erro(s) de validação Meta (HTTPS / limite de caracteres) antes de salvar.`);
      return;
    }
    if (wantsActivate && !validation.valid) {
      setShowValidationBanner(true);
      setFocusedGraphNodeId(validation.errors[0]?.node_id ?? null);
      setSaveError(`Corrija ${validation.errors.length} erro(s) estrutural(is) antes de ativar.`);
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const nextDraft: GuidedFlowDraftState =
        overrideActive === undefined ? draft : { ...draft, ativo: overrideActive };
      const payload = buildAuthoritativeRulePayload(nextDraft, graphFlow);
      const saved = await onSave(payload, nextDraft.rule_id ?? undefined);
      setEditorState((prev) => ({
        draft: {
          ...prev.draft,
          rule_id: saved.rule_id,
          ativo: saved.ativo,
        },
        graphFlow: createInitialGraphFlowState(saved) ?? prev.graphFlow,
      }));
      setShowValidationBanner(false);
      setSavedFeedback(saved.ativo ? "Automação ativada (LIVE)" : "Rascunho salvo");
      if (overrideActive === true && saved.ativo) {
        onBack();
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Falha ao salvar automação.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-studio-inset text-studio-primary">
      {/* Barra superior fixa */}
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-studio bg-studio-frame px-4 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Minhas Automações</span>
          </button>

          <input
            value={draft.nome}
            onChange={(e) => patchDraft({ nome: e.target.value })}
            aria-label="Nome da automação"
            placeholder="Nome da automação..."
            className="min-w-0 flex-1 max-w-sm rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-studio-primary hover:border-studio focus:border-studio-info focus:bg-studio-inset focus:outline-none"
          />

          <span
            className={`hidden md:inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wider ${
              draft.ativo
                ? "border-studio-success/40 bg-studio-success/15 text-studio-success"
                : "border-studio bg-studio-control text-studio-muted"
            }`}
          >
            {draft.ativo ? "LIVE" : "RASCUNHO"}
          </span>
        </div>

        {/* Seletor de Modo: Guiado | Grafo Visual */}
        <div className="inline-flex items-center rounded-xl border border-studio bg-studio-inset p-0.5 text-xs">
          <button
            type="button"
            onClick={() => patchDraft({ builder_mode: "guided" })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-colors ${
              draft.builder_mode === "guided"
                ? "bg-studio-surface text-studio-primary shadow-xs"
                : "text-studio-muted hover:text-studio-primary"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Guiado
          </button>
          <button
            type="button"
            onClick={() => patchDraft({ builder_mode: "graph" })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-colors ${
              draft.builder_mode === "graph"
                ? "bg-studio-surface text-studio-primary shadow-xs"
                : "text-studio-muted hover:text-studio-primary"
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            Fluxo Visual
          </button>
        </div>

        {/* Ações direita */}
        <div className="flex shrink-0 items-center gap-2">
          {validation.errors.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowValidationBanner(true);
                setFocusedGraphNodeId(validation.errors[0]?.node_id ?? null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-danger/45 bg-studio-danger/10 px-2.5 py-1.5 text-[11px] font-semibold text-studio-danger hover:bg-studio-danger/15"
              title="Clique para visualizar os erros de validação Meta"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{validation.errors.length} erro(s) Meta</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPreviewTab("dm");
              setSimDrawerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary"
            title="Simular execução Dry-Run desta automação"
          >
            <FlaskConical className="h-3.5 w-3.5 text-studio-info" />
            <span className="hidden md:inline">Simular</span>
          </button>

          {draft.builder_mode === "graph" && (
            <button
              type="button"
              onClick={() => setGraphPreviewDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover"
            >
              <Smartphone className="h-3.5 w-3.5 text-studio-info" />
              <span className="hidden xl:inline">Preview iPhone</span>
            </button>
          )}

          {savedFeedback && (
            <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-medium text-studio-success">
              <Check className="h-3.5 w-3.5" /> {savedFeedback}
            </span>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={() => void persist(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3 py-1.5 text-xs font-medium text-studio-primary hover:bg-studio-control-hover disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void persist(!draft.ativo)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold transition-opacity disabled:opacity-50 ${
              draft.ativo
                ? "border border-studio-warning/40 bg-studio-warning/15 text-studio-warning hover:opacity-90"
                : "bg-studio-info text-white hover:opacity-90"
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            {draft.ativo ? "Pausar" : "Ativar"}
          </button>
        </div>
      </header>

      {/* Banner de Validação Pré-Ativação */}
      {(showValidationBanner || saveError) && (!validation.valid || saveError) && (
        <div className="shrink-0 border-b border-studio-danger/35 bg-studio-danger/10 px-4 py-2.5 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-studio-danger">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{saveError || "Verifique os ajustes obrigatórios antes de ativar:"}</span>
              </div>
              {validation.errors.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {validation.errors.map((err, idx) => (
                    <button
                      key={`${err.code}_${idx}`}
                      type="button"
                      onClick={() => {
                        setFocusedGraphNodeId(err.node_id);
                        if (draft.builder_mode !== "graph" && !err.node_id.startsWith("__")) {
                          patchDraft({ builder_mode: "graph" });
                        }
                      }}
                      className="rounded-lg border border-studio-danger/40 bg-studio-frame px-2 py-0.5 text-[11px] text-studio-danger hover:underline"
                    >
                      {err.message}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setShowValidationBanner(false);
                setSaveError(null);
              }}
              className="rounded p-1 text-studio-danger hover:bg-studio-danger/15"
              aria-label="Fechar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Corpo Principal */}
      {draft.builder_mode === "guided" ? (
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-hidden">
          <div className="w-full lg:w-[400px] xl:w-[440px] shrink-0 min-h-0 overflow-y-auto border-b lg:border-b-0 lg:border-r border-studio bg-studio-native-canvas">
            <GuidedFlowStepsPanel
              draft={draft}
              mediaItems={mediaItems}
              loadingMedia={loadingMedia}
              mediaError={mediaError}
              deliverables={deliverables}
              readinessWarnings={readinessWarnings}
              onChange={patchDraft}
              onRefreshMedia={() => loadMedia(true)}
              onOpenInstagramConfig={onOpenInstagramConfig}
              onFocusPreviewTab={setPreviewTab}
            />
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto bg-studio-inset">
            <div className="sticky top-0">
              <InstagramPhoneLivePreview
                draft={draft}
                profile={profile}
                mediaItems={mediaItems}
                activeTab={previewTab}
                onSelectTab={setPreviewTab}
              />
            </div>
          </div>
        </div>
      ) : (
        <InstagramFlowGraphCanvas
          draft={draft}
          ruleSnapshot={ruleSnapshot}
          validationIssues={[...validation.errors, ...validation.warnings]}
          focusedNodeId={focusedGraphNodeId}
          mediaItems={mediaItems}
          loadingMedia={loadingMedia}
          mediaError={mediaError}
          deliverables={deliverables}
          agentes={agentes}
          workflows={workflows}
          onPatchDraft={patchDraft}
          onRefreshMedia={() => loadMedia(true)}
          onOpenInstagramConfig={onOpenInstagramConfig}
          onChangeFlow={handleGraphChange}
        />
      )}

      {/* Drawer rápido do Preview iPhone quando no Modo Grafo */}
      {graphPreviewDrawerOpen && draft.builder_mode === "graph" && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
          <div className="relative flex h-full w-full max-w-md flex-col border-l border-studio-strong bg-studio-inset shadow-2xl">
            <button
              type="button"
              onClick={() => setGraphPreviewDrawerOpen(false)}
              className="absolute right-4 top-4 z-10 rounded-xl border border-studio-strong bg-studio-frame p-1.5 text-studio-secondary hover:text-studio-primary"
              aria-label="Fechar preview"
            >
              <X className="h-4 w-4" />
            </button>
            <InstagramPhoneLivePreview
              draft={draft}
              profile={profile}
              mediaItems={mediaItems}
              activeTab={previewTab}
              onSelectTab={setPreviewTab}
            />
          </div>
        </div>
      )}

      {/* Drawer rápido do Simulador Dry-Run direto do editor */}
      {simDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
          <div className="relative flex h-full w-full max-w-lg flex-col gap-3 overflow-y-auto border-l border-studio-strong bg-studio-inset p-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-studio pb-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-studio-primary">
                <FlaskConical className="h-4 w-4 text-studio-info" />
                Simular Automação (Dry-Run)
              </div>
              <button
                type="button"
                onClick={() => setSimDrawerOpen(false)}
                className="rounded-lg border border-studio-strong bg-studio-frame p-1 text-studio-secondary hover:text-studio-primary"
                aria-label="Fechar simulador"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {draft.rule_id ? (
              <CommentDmSimulatorCard
                rules={[buildRuleForSimulator(draft.rule_id, draft, ruleSnapshot)]}
                defaultRuleId={draft.rule_id}
              />
            ) : (
              <div className="rounded-xl border border-studio bg-studio-frame p-4 text-xs text-studio-secondary space-y-3">
                <p>
                  Salve este fluxo como rascunho para executar a simulação Dry-Run no motor real do daemon sem enviar mensagens na Meta.
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persist(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  Salvar rascunho agora
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
