import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Film, Loader2, X } from "lucide-react";
import {
  computeBubbleColors,
  isStandaloneHrChunk,
  splitMarkdownIntoBubbleChunks,
} from "./chat-bubble-theme";
import { MascoteAvatar, resolveAgentAvatarConfig } from "../../components/MascoteAvatar";
import { AppBrandIcon } from "../../components/ui/CarbonControls";
import {
  BrowserSecretCard,
  BrowserTakeoverCard,
  CaptureScreenConsentCard,
} from "../browser/BrowserTakeoverModal";
import { UsageLimitAskCard } from "../inspector/BackupModelsEditor";
import { McpSignInChatCard } from "./McpSignInChatCard";
import {
  formatElapsedClock,
  renderFormattedMarkdownText,
  renderInlineMarkdown,
  splitMarkdownBlocks,
} from "./chat-markdown-renderer";
import type { AgentConversationViewProps } from "./chat-types";
import type { ChatConversationController } from "./useChatConversationController";

export function ChatLiveActivityAndCards({
  ctrl,
  props,
}: {
  ctrl: ChatConversationController;
  props: AgentConversationViewProps;
}) {
  const {
    mode,
    agente,
    allAgentes = [],
    pendingMcpSignIn,
    suggestedApps = [],
    onAuthenticateMcp,
    onOpenStoreApp,
    onRetryMcpContinue,
    liveRun,
    showAgentSteps = true,
    solidBubbles = true,
    takeoverSession = null,
    secretRequest = null,
    captureRequest = null,
    onOpenTakeover,
    onCancelTakeover,
    onSubmitSecret,
    onAuthorizeScreenCapture,
    onDeclineScreenCapture,
    onResolveUsageLimit,
    onStopRoutine,
  } = props;

  const {
    isWorking,
    agentAvatar,
    liveMood,
    liveActivity,
    currentModel,
    elapsedSec,
    titleName,
    effectiveUsageLimitAsk,
    setDismissedUsageAskIds,
  } = ctrl;

  const [stepsExpanded, setStepsExpanded] = useState(false);

  return (
    <>
        {/* Cartão inline OAuth MCP e sugestões de apps da Loja */}
        {pendingMcpSignIn && onAuthenticateMcp && (
          <McpSignInChatCard
            mcpId={pendingMcpSignIn.mcpId}
            nome={pendingMcpSignIn.nome}
            appSlug={pendingMcpSignIn.appSlug}
            status={pendingMcpSignIn.status}
            errorMessage={pendingMcpSignIn.errorMessage}
            onAuthenticate={onAuthenticateMcp}
            onOpenAppPage={onOpenStoreApp}
            onRetryContinue={onRetryMcpContinue}
          />
        )}

        {suggestedApps.length > 0 && (
          <div className="space-y-2 max-w-[820px]">
            {suggestedApps.map((app) => (
              <div
                key={app.slug}
                className="flex items-center justify-between gap-3 rounded-[12px] border border-studio-strong bg-studio-surface p-3.5"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <AppBrandIcon slug={app.slug} name={app.name} size={32} />
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-studio-primary truncate">
                      {app.name}
                    </p>
                    <p className="text-[12px] text-studio-muted truncate">{app.tagline}</p>
                  </div>
                </div>
                {onOpenStoreApp && (
                  <button
                    type="button"
                    onClick={() => onOpenStoreApp(app.slug)}
                    className="shrink-0 rounded-full border border-studio-strong bg-studio-control px-3 py-1.5 text-[12px] font-semibold text-studio-info hover:bg-studio-control-active"
                  >
                    Abrir página
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Feedback ao vivo estilo CriativoOS enquanto o agente executa */}
        {isWorking && (() => {
          const liveSenderAgent =
            mode === "channel" && liveRun?.agenteId
              ? allAgentes.find((a) => a.agente_id === liveRun.agenteId) ?? null
              : null;
          const liveMascotAvatar = liveSenderAgent
            ? resolveAgentAvatarConfig(liveSenderAgent, liveSenderAgent.agente_id)
            : agentAvatar;
          const activeImageStep = [...(liveRun?.steps ?? [])]
            .reverse()
            .find((st) => st.ferramenta?.includes("generate_image") && st.status === "executando");
          const activeVideoStep =
            [...(liveRun?.steps ?? [])]
              .reverse()
              .find(
                (st) =>
                  (st.ferramenta?.includes("generate_video") ||
                    st.ferramenta?.includes("exec_remotion_render") ||
                    st.ferramenta?.includes("exec_ffmpeg_edit")) &&
                  st.status === "executando" &&
                  Boolean(st.formato)
              ) ??
            [...(liveRun?.steps ?? [])]
              .reverse()
              .find(
                (st) =>
                  (st.ferramenta?.includes("generate_video") ||
                    st.ferramenta?.includes("exec_remotion_render") ||
                    st.ferramenta?.includes("exec_ffmpeg_edit")) &&
                  st.status === "executando"
              );
          const previewAspectClass =
            activeImageStep?.formato === "9:16"
              ? "aspect-[9/16] max-w-[210px]"
              : activeImageStep?.formato === "1:1"
                ? "aspect-square max-w-[260px]"
                : activeImageStep?.formato === "16:9"
                  ? "aspect-video max-w-[340px]"
                  : "aspect-[3/4] max-w-[250px]";
          const videoPreviewAspectClass =
            activeVideoStep?.formato === "16:9"
              ? "aspect-video max-w-[340px]"
              : activeVideoStep?.formato === "1:1"
                ? "aspect-square max-w-[260px]"
                : "aspect-[9/16] max-w-[210px]";
          return (
          <div className="flex gap-3 max-w-[820px] mr-auto pt-1" role="status" aria-live="polite">
            <div className="pt-0.5 shrink-0 flex flex-col items-center">
              <div className="flex items-center gap-1 mb-1">
                <span className="h-1 w-1 rounded-full bg-studio-accent animate-bounce [animation-delay:-0.25s]" />
                <span className="h-1 w-1 rounded-full bg-studio-accent animate-bounce [animation-delay:-0.12s]" />
                <span className="h-1 w-1 rounded-full bg-studio-accent animate-bounce" />
              </div>
              <MascoteAvatar
                avatar={liveMascotAvatar}
                agentKey={liveSenderAgent?.agente_id ?? agente?.agente_id}
                size={44}
                animated
                mood="working"
                activity={liveActivity}
              />
            </div>

            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="flex items-center gap-2.5 text-[12.5px] flex-wrap">
                {liveRun?.isRoutine && (
                  <span
                    data-testid="live-routine-badge"
                    className="inline-flex items-center gap-1.5 rounded-full border border-studio-strong bg-studio-info/15 px-2.5 py-0.5 text-[11px] font-semibold text-studio-info shrink-0"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-studio-info animate-pulse" />
                    <span>
                      Rotina em execução: {liveRun.routineName || "Rotina"}
                    </span>
                  </span>
                )}
                <span className="text-studio-secondary font-medium truncate">
                  {liveRun?.statusText ||
                    (mode === "channel"
                      ? `Coordenando ${liveSenderAgent?.nome ?? "equipe"}...`
                      : `Executando ${currentModel}...`)}
                </span>
                <span className="text-[11.5px] text-studio-dim tabular-nums shrink-0">
                  {formatElapsedClock(elapsedSec)}
                </span>
                {liveRun?.isRoutine &&
                  liveRun.routineId &&
                  liveRun.routineExecutionId &&
                  onStopRoutine && (
                    <button
                      type="button"
                      onClick={() =>
                        void onStopRoutine(
                          liveRun.routineId!,
                          liveRun.routineExecutionId!
                        )
                      }
                      className="rounded-lg border border-studio-strong bg-studio-surface hover:bg-studio-control-hover px-2 py-0.5 text-[11px] font-semibold text-studio-danger shrink-0"
                    >
                      Parar rotina
                    </button>
                  )}
              </div>

              {activeImageStep && (
                <div
                  data-testid="image-generating-preview"
                  className={`studio-image-generating-card w-full ${previewAspectClass} flex flex-col items-center justify-end p-4`}
                >
                  <div className="relative z-10 w-full rounded-xl bg-studio-surface/85 backdrop-blur-md border border-studio-strong px-3 py-2 text-center space-y-1">
                    <div className="flex items-center justify-center gap-1.5 text-[12px] font-semibold text-studio-primary">
                      <Loader2 className="h-3.5 w-3.5 text-studio-info animate-spin" />
                      <span>Gerando imagem{activeImageStep.formato ? ` (${activeImageStep.formato})` : ""}...</span>
                    </div>
                    <p className="text-[11px] text-studio-muted truncate">
                      {activeImageStep.titulo || "Compondo iluminação e referências"}
                    </p>
                  </div>
                </div>
              )}

              {activeVideoStep && (
                <div
                  data-testid="video-generating-preview"
                  className={`studio-video-generating-card w-full ${videoPreviewAspectClass} rounded-2xl border border-studio-info/25 flex flex-col items-center justify-between p-4`}
                >
                  <div className="relative z-10 w-full flex items-center justify-between text-[11px] text-studio-secondary">
                    <span className="inline-flex items-center gap-1 rounded-full bg-studio-surface/80 border border-studio-strong px-2 py-0.5 font-medium">
                      <Film className="h-3 w-3 text-studio-accent" />
                      <span>{activeVideoStep.formato || "9:16"} · MP4</span>
                    </span>
                    <span className="h-2 w-2 rounded-full bg-studio-accent animate-pulse" />
                  </div>
                  <div className="relative z-10 w-full rounded-xl bg-studio-surface/85 backdrop-blur-md border border-studio-strong px-3 py-2 text-center space-y-1">
                    <div className="flex items-center justify-center gap-1.5 text-[12px] font-semibold text-studio-primary">
                      <Loader2 className="h-3.5 w-3.5 text-studio-accent animate-spin" />
                      <span>Gerando vídeo{activeVideoStep.formato ? ` (${activeVideoStep.formato})` : ""}...</span>
                    </div>
                    <p className="text-[11px] text-studio-muted truncate">
                      {activeVideoStep.titulo || "Renderizando cenas e áudio sincronizado"}
                    </p>
                  </div>
                </div>
              )}

              {liveRun && liveRun.streamingText.trim().length > 0 && (() => {
                const liveAgentColor = (
                  agente?.config as Record<string, unknown> | undefined
                )?.chat_color as string | null | undefined;
                const livePalette = computeBubbleColors(liveAgentColor, "#212121");
                return (
                <div className="space-y-1.5 text-[13.5px] leading-relaxed text-studio-secondary">
                  {splitMarkdownBlocks(liveRun.streamingText).map((block, bIdx) =>
                    block.type === "table" && block.headers && block.rows ? (
                      <div key={bIdx} className="overflow-x-auto rounded-xl border border-studio-strong bg-studio-native-canvas">
                        <table className="w-full text-left border-collapse text-[12.5px]">
                          <thead>
                            <tr className="border-b border-studio-strong bg-studio-canvas text-studio-muted">
                              {block.headers.map((h, hIdx) => (
                                <th key={hIdx} className="px-3.5 py-2 font-medium">
                                  {renderInlineMarkdown(h)}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-studio text-studio-primary">
                            {block.rows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="px-3.5 py-2 align-top">
                                    {renderInlineMarkdown(cell)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : solidBubbles ? (
                      splitMarkdownIntoBubbleChunks(block.content).map((chunk, cIdx) =>
                        isStandaloneHrChunk(chunk) ? (
                          <hr
                            key={`${bIdx}-${cIdx}`}
                            className="my-1.5 border-0 border-t border-studio-strong"
                          />
                        ) : (
                          <div
                            key={`${bIdx}-${cIdx}`}
                            style={{
                              backgroundColor: livePalette.backgroundColor,
                              color: livePalette.textColor,
                              borderColor: livePalette.borderColor,
                            }}
                            className="w-fit max-w-full rounded-[18px] border px-4 py-2.5 shadow-sm"
                          >
                            {renderFormattedMarkdownText(chunk, livePalette)}
                          </div>
                        )
                      )
                    ) : (
                      <div key={bIdx}>{renderFormattedMarkdownText(block.content)}</div>
                    )
                  )}
                </div>
                );
              })()}

              {showAgentSteps && liveRun && liveRun.steps.length > 0 && (() => {
                const runningSteps = liveRun.steps.filter((s) => s.status === "executando");
                const doneCount = liveRun.steps.filter((s) => s.status === "concluido").length;
                const errorCount = liveRun.steps.filter((s) => s.status === "erro").length;
                const highlightedSteps =
                  runningSteps.length > 0 ? runningSteps.slice(-2) : liveRun.steps.slice(-1);
                const hiddenCount = Math.max(0, liveRun.steps.length - highlightedSteps.length);
                const stepsToRender = stepsExpanded ? liveRun.steps : highlightedSteps;

                return (
                <div className="rounded-xl bg-studio-surface border border-studio px-3 py-2 space-y-1.5">
                  {(hiddenCount > 0 || stepsExpanded || errorCount > 0) && (
                    <button
                      type="button"
                      onClick={() => setStepsExpanded((prev) => !prev)}
                      className="w-full flex items-center justify-between gap-2 text-[11px] text-studio-muted hover:text-studio-primary pb-1 border-b border-studio"
                    >
                      <span className="truncate">
                        {doneCount > 0 ? `${doneCount} concluída(s)` : "Etapas"}
                        {errorCount > 0 ? (
                          <span className="text-studio-danger"> · {errorCount} com falha</span>
                        ) : null}
                        {!stepsExpanded && hiddenCount > 0
                          ? ` · Ver todas (${liveRun.steps.length})`
                          : ""}
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0 text-studio-secondary">
                        {stepsExpanded ? (
                          <>
                            <span>Recolher</span>
                            <ChevronDown className="h-3 w-3" />
                          </>
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                      </span>
                    </button>
                  )}

                  <div className={stepsExpanded ? "max-h-[260px] overflow-y-auto space-y-1.5 pr-1" : "space-y-1.5"}>
                    {stepsToRender.map((st) => (
                      <div key={st.id} className="space-y-0.5 text-[11.5px] text-studio-secondary">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {st.status === "executando" ? (
                              <Loader2 className="h-3 w-3 text-studio-info animate-spin shrink-0" />
                            ) : st.status === "erro" ? (
                              <X className="h-3 w-3 text-studio-danger shrink-0" />
                            ) : (
                              <Check className="h-3 w-3 text-studio-success shrink-0" />
                            )}
                            <span className={`truncate ${st.status === "erro" ? "text-studio-danger" : ""}`}>
                              {st.titulo}
                            </span>
                          </div>
                          {st.duracao_ms ? (
                            <span className="text-[10.5px] text-studio-dim shrink-0 tabular-nums">
                              {st.duracao_ms}ms
                            </span>
                          ) : null}
                        </div>
                        {st.status === "erro" && st.detalhes && (
                          <p className="pl-5 text-[11px] text-studio-danger leading-snug break-words">
                            {st.detalhes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                );
              })()}
            </div>
          </div>
          );
        })()}

        {takeoverSession && (
          <div className="max-w-[820px] mr-auto">
            <BrowserTakeoverCard
              takeoverId={takeoverSession.takeoverId}
              tabId={takeoverSession.tabId}
              reason={takeoverSession.reason}
              url={takeoverSession.url}
              title={takeoverSession.title}
              previewDataUrl={takeoverSession.previewDataUrl}
              onAssume={(tId) => onOpenTakeover?.(tId)}
              onCancel={async (tId) => {
                await onCancelTakeover?.(tId);
              }}
            />
          </div>
        )}

        {secretRequest && (
          <div className="max-w-[820px] mr-auto">
            <BrowserSecretCard
              request={secretRequest}
              onSubmitSecret={async (tId, payload) => {
                await onSubmitSecret?.(tId, payload);
              }}
              onAssumeManually={onOpenTakeover ? (tId) => onOpenTakeover(tId) : undefined}
            />
          </div>
        )}

        {captureRequest && (
          <div className="max-w-[820px] mr-auto">
            <CaptureScreenConsentCard
              captureId={captureRequest.captureId}
              agentName={titleName}
              purpose={captureRequest.purpose}
              targetHint={captureRequest.targetHint}
              onAuthorizeCapture={async (cId, payload) => {
                await onAuthorizeScreenCapture?.(cId, payload);
              }}
              onDeclineCapture={async (cId, reason) => {
                await onDeclineScreenCapture?.(cId, reason);
              }}
            />
          </div>
        )}

        {effectiveUsageLimitAsk && (
          <div className="max-w-[820px] mr-auto">
            <UsageLimitAskCard
              ask={effectiveUsageLimitAsk}
              onResolve={async (payload) => {
                setDismissedUsageAskIds((prev) =>
                  prev.includes(payload.askId) ? prev : [...prev, payload.askId]
                );
                await onResolveUsageLimit?.(payload);
              }}
            />
          </div>
        )}
    </>
  );
}
