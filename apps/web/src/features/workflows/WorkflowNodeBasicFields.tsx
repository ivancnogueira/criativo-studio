import React from "react";
import type {
  ArquivoStudio,
  NivelEsforco,
  ProviderName,
  WorkflowAnswerField,
  WorkflowNo,
  WorkflowTriggerState,
} from "@criativo/contracts";
import {
  Copy,
  FileText,
  Image as ImageIcon,
  Play,
  Settings2,
  Upload,
} from "lucide-react";
import {
  findProviderModelInfo,
  pickCompatibleEffort,
  resolveModelSupportedEfforts,
} from "../../components/ModelProviderPopover";
import { ProviderLogo } from "../../components/ProviderLogo";
import { resolveActiveServerUrl } from "../../services/http-client";
import { describeAutoModelLabel, resolveFirstConnectedModel } from "./workflow-model-picker";
import { WorkflowAnswerFieldsEditor } from "./WorkflowAnswerFieldsEditor";
import { WorkflowTokenTextarea } from "./WorkflowTokenTextarea";
import {
  CarbonMenuPicker,
  EFFORT_OPTIONS,
  TRIGGER_KIND_OPTIONS,
  type PopoverOption,
} from "./workflow-node-helpers";
import type { WorkflowNodeCardProps } from "./WorkflowNodes";

export interface WorkflowNodeBasicFieldsProps {
  props: WorkflowNodeCardProps;
  kind: string;
  cfg: Record<string, unknown>;
  triggerKind: NonNullable<WorkflowNo["triggerKind"]>;
  modelOptions: Array<PopoverOption<string>>;
  selectedAsset: ArquivoStudio | undefined;
  filteredAssets: ArquivoStudio[];
  assetMenuOpen: boolean;
  setAssetMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  assetTab: "recentes" | "imagens" | "arquivos";
  setAssetTab: React.Dispatch<React.SetStateAction<"recentes" | "imagens" | "arquivos">>;
  assetSearch: string;
  setAssetSearch: React.Dispatch<React.SetStateAction<string>>;
  copiedNotice: boolean;
  setCopiedNotice: React.Dispatch<React.SetStateAction<boolean>>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  systemPromptOpen: boolean;
  setSystemPromptOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function WorkflowNodeBasicFields(ctx: WorkflowNodeBasicFieldsProps) {
  const {
    node,
    readOnly = false,
    triggerState,
    onPatchNode,
    onExecuteStep,
    onOpenTriggerModal,
    onUploadFile,
  } = ctx.props;
  const {
    kind,
    cfg,
    triggerKind,
    modelOptions,
    selectedAsset,
    filteredAssets,
    assetMenuOpen,
    setAssetMenuOpen,
    assetTab,
    setAssetTab,
    assetSearch,
    setAssetSearch,
    copiedNotice,
    setCopiedNotice,
    fileInputRef,
    systemPromptOpen,
    setSystemPromptOpen,
  } = ctx;

  return (
    <>
      {kind === "gatilho" && (
        <div className="space-y-2" onPointerDown={(e) => e.stopPropagation()}>
          <CarbonMenuPicker
            value={triggerKind}
            disabled={readOnly}
            options={TRIGGER_KIND_OPTIONS}
            ariaLabel="Selecionar tipo de gatilho"
            onChange={(nextKind) =>
              onPatchNode(node.id, {
                triggerKind: nextKind,
                config: { ...cfg, triggerKind: nextKind },
              })
            }
          />
          {triggerState?.proxima_execucao_em && triggerKind === "schedule" && (
            <p className="text-[12px] text-studio-muted">
              Próxima:{" "}
              <span className="text-studio-secondary">
                {new Date(triggerState.proxima_execucao_em).toLocaleString("pt-BR")}
              </span>
            </p>
          )}
          {triggerKind === "webhook" && triggerState?.webhook_url && (
            <p className="truncate rounded-lg bg-studio-control px-2 py-1 font-mono text-[12px] text-studio-secondary">
              {triggerState.webhook_url}
            </p>
          )}
          {triggerKind === "webhook" && (
            <WorkflowAnswerFieldsEditor
              fields={
                Array.isArray(node.answerFields)
                  ? node.answerFields
                  : Array.isArray(cfg.answerFields)
                    ? (cfg.answerFields as WorkflowAnswerField[])
                    : []
              }
              disabled={readOnly}
              onChange={(nextFields) =>
                onPatchNode(node.id, {
                  answerFields: nextFields,
                  config: { ...cfg, answerFields: nextFields },
                })
              }
            />
          )}
          <div className="flex items-center gap-2 pt-1">
            {onOpenTriggerModal && !readOnly && (
              <button
                type="button"
                onClick={() => onOpenTriggerModal(node)}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-studio-strong bg-studio-control px-2 py-1 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Configurar gatilho</span>
              </button>
            )}
            {onExecuteStep && !readOnly && (
              <button
                type="button"
                onClick={() => onExecuteStep(node.id)}
                className="flex items-center gap-1 rounded-lg bg-studio-light px-2 py-1 text-[12px] font-semibold text-studio-on-light hover:bg-studio-light-hover"
              >
                <Play className="h-3 w-3" />
                <span>Executar etapa</span>
              </button>
            )}
          </div>
        </div>
      )}

      {kind === "prompt" && (
        <div className="space-y-2" onPointerDown={(e) => e.stopPropagation()}>
          <WorkflowTokenTextarea
            nodeId={node.id}
            allNodes={ctx.props.allNodes}
            allEdges={ctx.props.allEdges}
            readOnly={readOnly}
            rows={4}
            value={node.prompt ?? (typeof cfg.prompt === "string" ? cfg.prompt : "")}
            onChange={(nextPrompt) =>
              onPatchNode(node.id, {
                prompt: nextPrompt,
                config: { ...cfg, prompt: nextPrompt },
              })
            }
            placeholder="Escreva o texto ou digite {{ para inserir variáveis..."
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                const txt = node.prompt ?? (typeof cfg.prompt === "string" ? cfg.prompt : "");
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  void navigator.clipboard.writeText(txt);
                }
                setCopiedNotice(true);
                setTimeout(() => setCopiedNotice(false), 1500);
              }}
              className="flex items-center gap-1 rounded-lg bg-studio-control px-2 py-1 text-[12px] text-studio-secondary hover:bg-studio-control-active"
            >
              <Copy className="h-3 w-3" />
              <span>{copiedNotice ? "Conteúdo copiado" : "Copiar conteúdo"}</span>
            </button>
          </div>
        </div>
      )}

      {kind === "asset" && (
        <div className="space-y-2" onPointerDown={(e) => e.stopPropagation()}>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f && onUploadFile) void onUploadFile(f);
              e.target.value = "";
            }}
          />
          {selectedAsset ? (
            <div className="overflow-hidden rounded-lg border border-studio bg-studio-control">
              {selectedAsset.mime_type.startsWith("image/") ? (
                <img
                  src={resolveActiveServerUrl(selectedAsset.url)}
                  alt={selectedAsset.nome_original}
                  className="aspect-[4/3] w-full object-cover"
                />
              ) : selectedAsset.mime_type.startsWith("video/") ? (
                <div className="space-y-1 bg-black p-1">
                  <video
                    src={resolveActiveServerUrl(selectedAsset.url)}
                    controls
                    muted
                    playsInline
                    className="aspect-[4/3] w-full rounded bg-black object-contain"
                  />
                  <p className="truncate px-1 text-[11px] text-studio-muted">
                    {selectedAsset.nome_original}
                  </p>
                </div>
              ) : selectedAsset.mime_type.startsWith("audio/") ? (
                <div className="space-y-1.5 p-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-studio-secondary">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-studio-info" />
                    <span className="truncate">{selectedAsset.nome_original}</span>
                  </div>
                  <audio src={resolveActiveServerUrl(selectedAsset.url)} controls className="h-8 w-full" />
                </div>
              ) : (
                <div className="flex items-center gap-2 p-2 text-[12px] text-studio-secondary">
                  <FileText className="h-4 w-4 text-studio-success" />
                  <span className="truncate">{selectedAsset.nome_original}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="flex aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-studio-strong bg-studio-control p-2 text-center text-[12px] text-studio-muted">
              Nenhum arquivo selecionado
            </div>
          )}

          {!readOnly && (
            <div className="relative flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAssetMenuOpen((v) => !v)}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-studio-control px-2 py-1 text-[12px] font-semibold text-studio-secondary hover:bg-studio-control-active"
              >
                <ImageIcon className="h-3.5 w-3.5 text-studio-info" />
                <span>Selecionar arquivo</span>
              </button>
              {onUploadFile && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 rounded-lg bg-studio-control px-2 py-1 text-[12px] text-studio-secondary hover:bg-studio-control-active"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Carregar arquivo</span>
                </button>
              )}

              {assetMenuOpen && (
                <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-xl border border-studio-strong bg-studio-surface p-2 shadow-2xl">
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    placeholder="Buscar na biblioteca..."
                    className="mb-2 w-full rounded-lg border border-studio bg-studio-control px-2 py-1 text-[12px] text-studio-primary placeholder:text-studio-dim focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
                  />
                  <div className="mb-2 flex gap-1">
                    {(["recentes", "imagens", "arquivos"] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setAssetTab(tab)}
                        className={`flex-1 rounded-lg px-2 py-1 text-[12px] font-semibold ${
                          assetTab === tab
                            ? "border border-studio-info bg-studio-info/15 text-studio-info"
                            : "bg-studio-control text-studio-muted"
                        }`}
                      >
                        {tab === "recentes" ? "Recentes" : tab === "imagens" ? "Imagens" : "Arquivos"}
                      </button>
                    ))}
                  </div>
                  <div className="grid max-h-44 grid-cols-3 gap-1 overflow-y-auto">
                    {filteredAssets.slice(0, 12).map((item) => (
                      <button
                        key={item.arquivo_id}
                        type="button"
                        onClick={() => {
                          onPatchNode(node.id, {
                            fileId: item.arquivo_id,
                            config: { ...cfg, fileId: item.arquivo_id },
                          });
                          setAssetMenuOpen(false);
                        }}
                        className="overflow-hidden rounded-lg border border-studio bg-studio-control p-1 text-left hover:border-studio-info"
                      >
                        {item.mime_type.startsWith("image/") ? (
                          <img
                            src={resolveActiveServerUrl(item.url)}
                            alt={item.nome_original}
                            className="h-12 w-full rounded object-cover"
                          />
                        ) : (
                          <div className="flex h-12 items-center justify-center">
                            <FileText className="h-4 w-4 text-studio-success" />
                          </div>
                        )}
                        <span className="mt-1 block truncate text-[12px] text-studio-secondary">
                          {item.nome_original}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {kind === "llm" && (
        <div className="space-y-2" onPointerDown={(e) => e.stopPropagation()}>
          <WorkflowTokenTextarea
            nodeId={node.id}
            allNodes={ctx.props.allNodes}
            allEdges={ctx.props.allEdges}
            readOnly={readOnly}
            rows={3}
            value={node.prompt ?? (typeof cfg.prompt === "string" ? cfg.prompt : "")}
            onChange={(nextPrompt) =>
              onPatchNode(node.id, {
                prompt: nextPrompt,
                config: { ...cfg, prompt: nextPrompt },
              })
            }
            placeholder="Instrução da etapa (digite {{ para usar variáveis)..."
          />
          <button
            type="button"
            onClick={() => setSystemPromptOpen((v) => !v)}
            className="text-[12px] text-studio-info hover:underline"
          >
            {systemPromptOpen ? "Ocultar instruções de sistema" : "Definir instruções de sistema"}
          </button>
          {systemPromptOpen && (
            <textarea
              readOnly={readOnly}
              rows={2}
              value={node.systemPrompt ?? (typeof cfg.systemPrompt === "string" ? cfg.systemPrompt : "")}
              onChange={(e) =>
                onPatchNode(node.id, {
                  systemPrompt: e.target.value,
                  config: { ...cfg, systemPrompt: e.target.value },
                })
              }
              placeholder="System prompt opcional..."
              className="w-full resize-none rounded-lg border border-studio bg-studio-inset p-2 text-[12px] text-studio-secondary placeholder:text-studio-dim"
            />
          )}
          {(() => {
            const nodeModelInfo = findProviderModelInfo(ctx.props.provedores ?? [], node.model);
            const supported = nodeModelInfo
              ? resolveModelSupportedEfforts(nodeModelInfo)
              : EFFORT_OPTIONS.map((o) => o.value);
            const filteredEffortOptions = EFFORT_OPTIONS.filter((opt) =>
              supported.includes(opt.value)
            );
            const currentEffortVal: NivelEsforco =
              node.effort === "baixo" ||
              node.effort === "medio" ||
              node.effort === "alto" ||
              node.effort === "extra_alto"
                ? node.effort
                : node.effort === "maximo"
                  ? "extra_alto"
                  : "medio";
            const safeEffort = pickCompatibleEffort(nodeModelInfo, currentEffortVal);
            return (
              <div className="grid grid-cols-3 gap-2">
                <div className={filteredEffortOptions.length > 0 ? "col-span-2" : "col-span-3"}>
                  <CarbonMenuPicker
                    value={node.model ?? ""}
                    disabled={readOnly}
                    options={[
                      { value: "", label: describeAutoModelLabel(ctx.props.provedores ?? []) },
                      ...modelOptions.filter((opt) => opt.value !== ""),
                    ]}
                    ariaLabel="Selecionar modelo de IA"
                    onChange={(m) => {
                      const nextInfo = findProviderModelInfo(ctx.props.provedores ?? [], m);
                      const nextEffort = pickCompatibleEffort(nextInfo, currentEffortVal);
                      onPatchNode(node.id, {
                        model: m || undefined,
                        effort: nextEffort,
                        config: { ...cfg, model: m, effort: nextEffort },
                      });
                    }}
                    renderTrigger={(sel) => (
                      <span className="flex items-center gap-1.5">
                        <ProviderLogo
                          provider={
                            (sel?.subtitle as ProviderName) ??
                            resolveFirstConnectedModel(ctx.props.provedores ?? [])?.provider ??
                            "gemini"
                          }
                          size={14}
                        />
                        <span className="truncate">{sel?.label ?? "Modelo"}</span>
                      </span>
                    )}
                  />
                </div>
                {filteredEffortOptions.length > 0 && (
                  <CarbonMenuPicker
                    value={safeEffort}
                    disabled={readOnly}
                    options={filteredEffortOptions}
                    ariaLabel="Selecionar nível de esforço"
                    onChange={(eff) =>
                      onPatchNode(node.id, { effort: eff, config: { ...cfg, effort: eff } })
                    }
                  />
                )}
              </div>
            );
          })()}
          {!node.model && resolveFirstConnectedModel(ctx.props.provedores ?? []) === null && (
            <p className="text-[11px] text-studio-warning">
              Conecte um provedor em Conectores para usar modelos de IA neste nó.
            </p>
          )}
          <WorkflowAnswerFieldsEditor
            fields={
              Array.isArray(node.answerFields)
                ? node.answerFields
                : Array.isArray(cfg.answerFields)
                  ? (cfg.answerFields as WorkflowAnswerField[])
                  : []
            }
            disabled={readOnly}
            onChange={(nextFields) =>
              onPatchNode(node.id, {
                answerFields: nextFields,
                config: { ...cfg, answerFields: nextFields },
              })
            }
          />
        </div>
      )}
    </>
  );
}
