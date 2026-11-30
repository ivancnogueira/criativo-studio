import {
  Activity,
  Bell,
  Blocks,
  Brain,
  CalendarClock,
  ChevronRight,
  Cpu,
  Database,
  Download,
  FileText,
  FolderOpen,
  GitFork,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import { MascoteAppearancePicker, MascoteAvatar } from "../../components/MascoteAvatar";
import { StudioColorPicker } from "../../components/StudioColorPicker";
import { CarbonSelect } from "../../components/ui/CarbonControls";
import { PERMISSION_OPTIONS, formatTotalBytes } from "./inspector-types";
import type { RightInspectorPanelProps } from "./inspector-types";
import type { RightInspectorController } from "./useRightInspectorController";
import { InspectorMcpConsentCard } from "./InspectorMcpConsentCard";

export function InspectorAgentConfigTab({
  ctrl,
  props,
}: {
  ctrl: RightInspectorController;
  props: RightInspectorPanelProps;
}) {
  const {
    agente,
    arquivos,
    threads = [],
    tablesCount = 0,
    routineCount = 0,
    onOpenUsagePage,
    onOpenStorePage,
    onOpenTablesModal,
    onSaveAgentSettings,
  } = props;
  const {
    subView,
    setSubView,
    nomeDraft,
    setNomeDraft,
    papelDraft,
    setPapelDraft,
    styleDraft,
    setStyleDraft,
    variantDraft,
    setVariantDraft,
    imageUrlDraft,
    setImageUrlDraft,
    shapeDraft,
    setShapeDraft,
    colorDraft,
    setColorDraft,
    chatColorDraft,
    setChatColorDraft,
    colorPickerExpanded,
    setColorPickerExpanded,
    avatarPickerExpanded,
    setAvatarPickerExpanded,
    permissionDraft,
    notificationDraft,
    setNotificationDraft,
    saving,
    memories,
    handleSaveConfig,
    handlePermissionPick,
    handlePickNativeFolder,
    exportingTemplate,
    templateExportInfo,
    templateExportError,
    handleExportAgentTemplate,
    authorizedFoldersLabel,
    authorizedFoldersSummary,
    backupSummary,
    assignedSkillsCount,
  } = ctrl;

  return (
    <>
        {subView === "config" && agente && (
          <div className="space-y-3">
          <form onSubmit={handleSaveConfig} className="space-y-4">
            {/* Cartão de Identidade do Especialista */}
            <div className="rounded-xl bg-studio-surface border border-studio p-3 space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  title="Alterar avatar"
                  aria-expanded={avatarPickerExpanded}
                  onClick={() => setAvatarPickerExpanded((v) => !v)}
                  className="shrink-0 rounded-xl p-1 hover:bg-studio-control transition-colors"
                >
                  <MascoteAvatar
                    style={styleDraft}
                    variant={variantDraft}
                    shape={shapeDraft}
                    color={colorDraft}
                    imageUrl={styleDraft === "image" ? imageUrlDraft : null}
                    size={52}
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <input
                    id="inspector-agent-name"
                    name="inspector_agent_name"
                    aria-label="Nome do Criativo"
                    type="text"
                    value={nomeDraft}
                    onChange={(e) => setNomeDraft(e.target.value)}
                    className="w-full rounded-lg bg-studio-native-canvas border border-studio-strong px-2.5 py-1 text-[12.5px] font-semibold text-studio-primary focus:outline-none focus:border-studio-info"
                  />
                  <input
                    aria-label="Título ou papel do Criativo"
                    type="text"
                    value={papelDraft}
                    onChange={(e) => setPapelDraft(e.target.value)}
                    className="w-full rounded-lg bg-studio-native-canvas border border-studio px-2.5 py-1 text-[11px] text-studio-muted focus:outline-none focus:border-studio-strong"
                  />
                </div>
              </div>

              <button
                type="button"
                aria-expanded={avatarPickerExpanded}
                onClick={() => setAvatarPickerExpanded((v) => !v)}
                className="w-full flex items-center justify-between gap-2 rounded-lg bg-studio-canvas hover:bg-studio-control border border-studio px-2.5 py-1.5 text-[11.5px] font-semibold text-studio-secondary transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <Palette className="h-3.5 w-3.5 text-studio-info" />
                  <span>Personalizar avatar</span>
                </span>
                <ChevronRight
                  className={`h-3.5 w-3.5 text-studio-dim transition-transform ${
                    avatarPickerExpanded ? "rotate-90" : ""
                  }`}
                />
              </button>

              {avatarPickerExpanded && (
                <div className="pt-2 border-t border-studio">
                  <MascoteAppearancePicker
                    compact
                    showLivePreview
                    color={colorDraft}
                    shape={shapeDraft}
                    style={styleDraft}
                    variant={variantDraft}
                    imageUrl={imageUrlDraft}
                    agentName={nomeDraft}
                    onChangeColor={setColorDraft}
                    onChangeShape={setShapeDraft}
                    onChangeStyle={setStyleDraft}
                    onChangeVariant={setVariantDraft}
                    onChangeImageUrl={setImageUrlDraft}
                  />
                </div>
              )}
            </div>

            {/* Grupo 1: Motor IA */}
            <div className="space-y-1.5">
              <div className="px-1 text-[11.5px] font-medium text-studio-dim">Motor IA</div>
              <div className="rounded-xl bg-studio-surface border border-studio divide-y divide-studio overflow-hidden">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="flex items-center gap-2 text-studio-primary font-medium shrink-0">
                    <Cpu className="h-4 w-4 text-studio-muted" />
                    <span>Modelo</span>
                  </span>
                  <span className="text-[11.5px] text-studio-muted truncate">
                    {agente.modelo_padrao} ·{" "}
                    {String((agente.config as Record<string, unknown>)?.effort ?? "alto")}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setSubView("backup_models")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium shrink-0">
                    <RefreshCw className="h-4 w-4 text-studio-muted" />
                    <span>Modelo Reserva</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted min-w-0">
                    <span className="truncate">{backupSummary}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-studio-dim" />
                  </span>
                </button>

                <div>
                  <button
                    type="button"
                    onClick={() => setColorPickerExpanded((v) => !v)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                  >
                    <span className="flex items-center gap-2 text-studio-primary font-medium shrink-0">
                      <Palette className="h-4 w-4 text-studio-muted" />
                      <span>Cor dos balões</span>
                    </span>
                    <span className="flex items-center gap-2 text-[11.5px] text-studio-muted">
                      <span className="font-mono">{chatColorDraft ?? "Padrão"}</span>
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-studio-strong"
                        style={{ backgroundColor: chatColorDraft ?? "var(--studio-bg-surface)" }}
                      />
                      <ChevronRight
                        className={`h-3.5 w-3.5 text-studio-dim transition-transform ${
                          colorPickerExpanded ? "rotate-90" : ""
                        }`}
                      />
                    </span>
                  </button>

                  {colorPickerExpanded && (
                    <div className="px-3.5 pb-3 pt-2 bg-studio-canvas border-t border-studio space-y-2.5">
                      <StudioColorPicker
                        value={chatColorDraft ?? "#166534"}
                        onChange={(hex) => {
                          setChatColorDraft(hex);
                          void onSaveAgentSettings(agente.agente_id, { chat_color: hex });
                        }}
                        allowDefaultReset
                        isDefaultSelected={!chatColorDraft}
                        onResetDefault={() => {
                          setChatColorDraft(null);
                          void onSaveAgentSettings(agente.agente_id, { chat_color: null });
                        }}
                        ariaLabelPrefix="Cor dos balões do Criativo"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Grupo 2: Conhecimento */}
            <div className="space-y-1.5">
              <div className="px-1 text-[11.5px] font-medium text-studio-dim">Conhecimento</div>
              <div className="rounded-xl bg-studio-surface border border-studio divide-y divide-studio overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSubView("instructions")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <FileText className="h-4 w-4 text-studio-muted" />
                    <span>Instruções</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                </button>

                <button
                  type="button"
                  onClick={() => setSubView("memories")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <Brain className="h-4 w-4 text-studio-muted" />
                    <span>Memórias</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>
                      {memories.length === 1 ? "1 salva" : `${memories.length} salvas`}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenStorePage?.()}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <Puzzle className="h-4 w-4 text-studio-muted" />
                    <span>Especialidades</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>
                      {assignedSkillsCount === 1
                        ? "1 atribuída"
                        : `${assignedSkillsCount} atribuídas`}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSubView("files")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <FolderOpen className="h-4 w-4 text-studio-muted" />
                    <span>Biblioteca</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>{formatTotalBytes(arquivos)}</span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenTablesModal?.()}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <Database className="h-4 w-4 text-studio-muted" />
                    <span>Tabelas</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>
                      {tablesCount === 1 ? "1 tabela" : `${tablesCount} tabelas`}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>
              </div>
            </div>

            {/* Grupo 3: Operações */}
            <div className="space-y-1.5">
              <div className="px-1 text-[11.5px] font-medium text-studio-dim">Operações</div>
              <div className="rounded-xl bg-studio-surface border border-studio divide-y divide-studio overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSubView("routines")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <CalendarClock className="h-4 w-4 text-studio-muted" />
                    <span>Rotinas</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>
                      {routineCount === 1
                        ? "1 configurada"
                        : `${routineCount} configuradas`}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSubView("subconversations")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <GitFork className="h-4 w-4 text-studio-muted" />
                    <span>Subconversas</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>{threads.length}</span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenUsagePage?.()}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <Activity className="h-4 w-4 text-studio-muted" />
                    <span>Consumo</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                </button>

                <button
                  type="button"
                  onClick={() => onOpenStorePage?.()}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <Blocks className="h-4 w-4 text-studio-muted" />
                    <span>Apps</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                    <span>Catálogo &amp; MCP</span>
                    <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                  </span>
                </button>
              </div>
            </div>

            {/* Grupo 4: Controle */}
            <div className="space-y-2">
              <div className="px-1 text-[11.5px] font-medium text-studio-dim">Controle</div>
              <div className="rounded-xl bg-studio-surface border border-studio divide-y divide-studio">
                <div className="p-3 space-y-1.5">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-studio-primary">
                    <ShieldCheck className="h-4 w-4 text-studio-muted" />
                    <span>Permissões</span>
                  </div>
                  <CarbonSelect
                    ariaLabel="Nível de acesso do Criativo"
                    value={permissionDraft}
                    options={PERMISSION_OPTIONS}
                    onChange={handlePermissionPick}
                  />
                </div>

                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors">
                  <button
                    type="button"
                    onClick={() => setSubView("folders")}
                    className="flex items-center gap-2 text-studio-primary font-medium min-w-0 flex-1 text-left"
                  >
                    <FolderOpen className="h-4 w-4 text-studio-muted shrink-0" />
                    <span className="truncate">{authorizedFoldersLabel}</span>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0 text-[11.5px] text-studio-muted">
                    <button
                      type="button"
                      onClick={() => setSubView("folders")}
                      className="hover:text-studio-primary"
                    >
                      {authorizedFoldersSummary}
                    </button>
                    <button
                      type="button"
                      title="Autorizar pasta do computador"
                      aria-label="Adicionar pasta autorizada"
                      onClick={() => void handlePickNativeFolder()}
                      className="h-6 w-6 rounded-lg flex items-center justify-center text-studio-secondary hover:bg-studio-control-hover hover:text-studio-primary"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Abrir lista de pastas autorizadas"
                      onClick={() => setSubView("folders")}
                      className="text-studio-dim hover:text-studio-primary"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSubView("advanced")}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-studio-control transition-colors"
                >
                  <span className="flex items-center gap-2 text-studio-primary font-medium">
                    <Sliders className="h-4 w-4 text-studio-muted" />
                    <span>Avançado</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-studio-dim" />
                </button>
              </div>

              <InspectorMcpConsentCard agenteId={agente.agente_id} />

              {/* Alertas por agente */}
              <div className="rounded-xl bg-studio-surface border border-studio p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-studio-primary">
                    <Bell className="h-4 w-4 text-studio-muted" />
                    <span>Alertas</span>
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-studio-native-canvas p-1">
                  {(
                    [
                      { id: "all", label: "Todas" },
                      { id: "mentions", label: "Menções" },
                      { id: "muted", label: "Silenciado" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setNotificationDraft(opt.id);
                        void onSaveAgentSettings(agente.agente_id, {
                          notification_level: opt.id,
                        });
                      }}
                      className={`rounded-md py-1 text-[11px] font-semibold transition ${
                        notificationDraft === opt.id
                          ? "bg-studio-control-active text-studio-primary"
                          : "text-studio-muted hover:text-studio-primary"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-studio-dim leading-snug">
                  Esta escolha vale só para você neste servidor. Se o servidor estiver silenciado, este Criativo também fica em silêncio.
                </p>
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="studio-btn-primary w-full py-2 text-[12.5px]"
            >
              {saving ? "Aplicando..." : "Salvar identidade do Criativo"}
            </button>
          </form>

          <div className="rounded-xl bg-studio-surface border border-studio-strong p-3 space-y-2">
            <button
              type="button"
              data-testid="export-agent-template-btn"
              disabled={exportingTemplate}
              onClick={() => void handleExportAgentTemplate()}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-studio-canvas hover:bg-studio-control-active border border-studio-strong px-3 py-2 text-[12px] font-medium text-studio-primary transition-colors disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-studio-info" />
              <span>
                {exportingTemplate ? "Exportando template..." : "Exportar template (.json)"}
              </span>
            </button>
            {templateExportInfo && (
              <p
                data-testid="export-agent-template-feedback"
                className="text-[11px] font-mono text-studio-success break-all"
              >
                {templateExportInfo.fileName} · v{templateExportInfo.version} · sha256:
                {templateExportInfo.sha256Prefix}
              </p>
            )}
            {templateExportError && (
              <p className="text-[11px] text-studio-danger leading-snug">
                {templateExportError}
              </p>
            )}
          </div>
          </div>
        )}
    </>
  );
}
