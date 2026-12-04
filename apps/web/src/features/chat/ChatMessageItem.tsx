import React from "react";
import type { MensagemChat, UiBlockSubmitPayload } from "@criativo/contracts";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pin,
  Smartphone,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { ChatMessageActionsBar } from "./ChatMessageActionsBar";
import {
  computeBubbleColors,
  isStandaloneHrChunk,
  splitMarkdownIntoBubbleChunks,
} from "./chat-bubble-theme";
import {
  MascoteAvatar,
  resolveAgentAvatarConfig,
} from "../../components/MascoteAvatar";
import { AcknowledgeRequestCard } from "./AcknowledgeRequestCard";
import { ApiKeyRequestCard } from "./ApiKeyRequestCard";
import { BranchDivider } from "./BranchDivider";
import { ChatVisualReply } from "./ChatVisualReply";
import { CodePreview } from "./CodePreview";
import { ConversationQuestionPrompt } from "./ConversationQuestionPrompt";
import { MermaidDiagram } from "./MarkdownMathMermaidPreview";
import { SkillSuggestionChatCard } from "./SkillSuggestionChatCard";
import { UiBlockPrompt } from "./UiBlockPrompt";
import { ChatMessageAttachments } from "./ChatMessageAttachments";
import {
  renderFormattedMarkdownText,
  renderInlineMarkdown,
  splitMarkdownBlocks,
  toCsv,
} from "./chat-markdown-renderer";
import type { AgentConversationViewProps } from "./chat-types";
import type { ChatConversationController } from "./useChatConversationController";

export function ChatMessageItem({
  msg,
  ctrl,
  props,
}: {
  msg: MensagemChat;
  ctrl: ChatConversationController;
  props: AgentConversationViewProps;
}) {
  const {
    mode,
    agente,
    allAgentes = [],
    onSendMessage,
    activeThread = null,
    highlightedMessageId = null,
    onNavigateBranchOrigin,
    pins = [],
    onBranchFromMessage,
    onTogglePinMessage,
    onSubmitUiBlock,
    onSaveSkillSuggestion,
    onDismissSkillSuggestion,
    onOpenFilePreview,
    onOpenImageLightbox,
    onSelectAgent,
    interAgentUpdatesByMsg = {},
    showAgentSteps = true,
    solidBubbles = true,
  } = props;

  const metaRec = (msg.metadados ?? {}) as Record<string, unknown>;
  const interAgentMeta =
    metaRec.inter_agent && typeof metaRec.inter_agent === "object"
      ? (metaRec.inter_agent as {
          mensagem_id?: string;
          de_agente_id?: string;
          de_agente_nome?: string;
          para_agente_id?: string;
          status?: string;
          review_round?: number;
          max_review_rounds?: number;
          peer_role?: string;
        })
      : null;
  const interAgentWakeMeta =
    metaRec.inter_agent_wake && typeof metaRec.inter_agent_wake === "object"
      ? (metaRec.inter_agent_wake as {
          from_agent_id?: string;
          origin_message_id?: string;
          review_round?: number;
          max_review_rounds?: number;
        })
      : null;
  const liveInterAgentEntry =
    (interAgentMeta?.mensagem_id ? interAgentUpdatesByMsg[interAgentMeta.mensagem_id] : undefined) ??
    (msg.resposta_para_mensagem_id ? interAgentUpdatesByMsg[msg.resposta_para_mensagem_id] : undefined) ??
    (interAgentWakeMeta?.origin_message_id
      ? interAgentUpdatesByMsg[interAgentWakeMeta.origin_message_id]
      : undefined);
  const collabModeMeta =
    metaRec.collab_mode === "mesa_redonda"
      ? {
          round: typeof metaRec.round === "number" ? metaRec.round : 1,
          maxRounds: typeof metaRec.max_rounds === "number" ? metaRec.max_rounds : 2,
          role: typeof metaRec.round_role === "string" ? metaRec.round_role : "member",
        }
      : null;

  const {
    pageContext,
    setPageContext,
    agentAvatar,
    operatorPalette,
    expandedSteps,
    setExpandedSteps,
    copiedId,
    handleCopy,
    handleReplyToMessage,
    handleEditAsDraft,
    setDraft,
    openMessageMenuId,
    setOpenMessageMenuId,
  } = ctrl;

            if (msg.item_type === "context_reset") {
              return (
                <div
                  key={msg.mensagem_id}
                  id={`msg-anchor-${msg.mensagem_id}`}
                  className="my-4 flex items-center gap-4 max-w-[820px] mx-auto"
                >
                  <div className="h-px flex-1 bg-studio-strong" />
                  <span className="rounded-full border border-studio bg-studio-surface px-4 py-1 text-[12px] font-normal text-studio-muted">
                    {msg.conteudo_markdown?.trim() ||
                      "Novo chat iniciado — contexto do modelo reiniciado · histórico visual preservado"}
                  </span>
                  <div className="h-px flex-1 bg-studio-strong" />
                </div>
              );
            }

            if (msg.item_type === "memory-changes") {
              const count = msg.memory_changes?.length ?? 0;
              const summaryText =
                msg.conteudo_markdown?.trim() ||
                (count > 0
                  ? `${count} memória(s) revisada(s) automaticamente em segundo plano`
                  : "Memórias revisadas automaticamente");
              return (
                <div
                  key={msg.mensagem_id}
                  id={`msg-anchor-${msg.mensagem_id}`}
                  className="my-2 flex items-center gap-2 max-w-[820px] mr-auto px-2 text-[12px] font-normal text-studio-muted"
                >
                  <Sparkles className="h-3.5 w-3.5 text-studio-info shrink-0" />
                  <span className="truncate">{summaryText}</span>
                </div>
              );
            }

            if (msg.item_type?.startsWith("visual-reply:") && msg.visual_page) {
              return (
                <div
                  key={msg.mensagem_id}
                  id={`msg-anchor-${msg.mensagem_id}`}
                  className="max-w-[820px] mr-auto w-full"
                >
                  <ChatVisualReply
                    agenteId={msg.agente_id ?? agente?.agente_id ?? "estrategista"}
                    visualMeta={msg.visual_page}
                    onSendMessageFromPage={(text) => {
                      void onSendMessage(text, [], pageContext);
                    }}
                    onUpdatePageContext={(ctxText) => setPageContext(ctxText || null)}
                    onOpenImageLightbox={onOpenImageLightbox}
                  />
                </div>
              );
            }

            if (msg.item_type === "ui-block" && msg.ui_block) {
              const handleCardSubmit = async (payload: UiBlockSubmitPayload) => {
                await onSubmitUiBlock?.(payload);
              };
              return (
                <div
                  key={msg.mensagem_id}
                  id={`msg-anchor-${msg.mensagem_id}`}
                  className="max-w-[820px] mr-auto w-full"
                >
                  {msg.ui_block.tipo_ferramenta === "ask_user" && (
                    <ConversationQuestionPrompt bloco={msg.ui_block} onSubmit={handleCardSubmit} />
                  )}
                  {msg.ui_block.tipo_ferramenta === "ask_ui" && (
                    <UiBlockPrompt bloco={msg.ui_block} onSubmit={handleCardSubmit} />
                  )}
                  {msg.ui_block.tipo_ferramenta === "acknowledge_request" && (
                    <AcknowledgeRequestCard bloco={msg.ui_block} onSubmit={handleCardSubmit} />
                  )}
                  {msg.ui_block.tipo_ferramenta === "request_api_key" && (
                    <ApiKeyRequestCard bloco={msg.ui_block} onSubmit={handleCardSubmit} />
                  )}
                </div>
              );
            }

            if (msg.item_type?.startsWith("skill-suggestion:") && msg.skill_sugestao) {
              return (
                <div
                  key={msg.mensagem_id}
                  id={`msg-anchor-${msg.mensagem_id}`}
                  className="max-w-[820px] mr-auto w-full"
                >
                  <SkillSuggestionChatCard
                    sugestao={msg.skill_sugestao}
                    onSave={onSaveSkillSuggestion}
                    onDismiss={onDismissSkillSuggestion}
                  />
                </div>
              );
            }

            const isUser = msg.autor === "usuario";
            const replyQuoteMatch = isUser
              ? /^>\s?\*\*Respondendo a ([^*\n]+)\*\*\n((?:>\s?.*(?:\n|$))+)\n*([\s\S]*)$/.exec(
                  msg.conteudo_markdown.trim(),
                )
              : null;
            const parsedUserReply = replyQuoteMatch
              ? {
                  author: replyQuoteMatch[1]!.trim(),
                  quotedText: replyQuoteMatch[2]!
                    .split(/\r?\n/)
                    .map((line) => line.replace(/^\s*>\s?/, ""))
                    .join("\n")
                    .trim(),
                  bodyMarkdown: replyQuoteMatch[3]!.trim(),
                }
              : null;
            const blocks = splitMarkdownBlocks(
              parsedUserReply ? parsedUserReply.bodyMarkdown : msg.conteudo_markdown,
            );
            const senderAgentForMsg =
              !isUser && mode === "channel" && msg.agente_id
                ? allAgentes.find((a) => a.agente_id === msg.agente_id)
                : !isUser
                  ? agente
                  : undefined;
            const customAgentChatColor = (
              senderAgentForMsg?.config as Record<string, unknown> | undefined
            )?.chat_color as string | null | undefined;
            const agentBubblePalette = computeBubbleColors(customAgentChatColor, "#212121");
            const isHighlighted = highlightedMessageId === msg.mensagem_id;
            const isPinned = pins.some((p) => p.mensagem_id === msg.mensagem_id);
            const isWhatsAppMsg =
              (msg.metadados as Record<string, unknown> | undefined)?.origem === "whatsapp";
            const isBranchCutoff =
              Boolean(activeThread?.branch) &&
              activeThread?.branch?.ate_mensagem_id === msg.mensagem_id;

            return (
              <React.Fragment key={msg.mensagem_id}>
                <div
                  id={`msg-anchor-${msg.mensagem_id}`}
                  className={`group relative flex gap-3 max-w-[820px] rounded-2xl p-1 transition ${
                    isUser ? "ml-auto justify-end" : "mr-auto"
                  } ${isHighlighted ? "ring-2 ring-studio-info bg-studio-info/10" : ""}`}
                >
                {!isUser && (() => {
                  const senderAgent =
                    mode === "channel" && msg.agente_id
                      ? allAgentes.find((a) => a.agente_id === msg.agente_id)
                      : undefined;
                  const msgAvatar = senderAgent
                    ? resolveAgentAvatarConfig(senderAgent, msg.agente_id ?? undefined)
                    : agentAvatar;
                  return (
                    <div className="pt-1 shrink-0">
                      <MascoteAvatar
                        avatar={msgAvatar}
                        agentKey={msg.agente_id ?? agente?.agente_id}
                        size={38}
                      />
                    </div>
                  );
                })()}

                <div
                  className={`min-w-0 ${
                    isUser
                      ? "flex flex-col items-end max-w-[78%]"
                      : "flex-1 space-y-3"
                  }`}
                >
                  <div
                    style={
                      isUser
                        ? {
                            backgroundColor: operatorPalette.backgroundColor,
                            color: operatorPalette.textColor,
                            borderColor: operatorPalette.borderColor,
                          }
                        : undefined
                    }
                    className={`min-w-0 w-full ${
                      isUser
                        ? "border rounded-[18px] px-4 py-2.5 shadow-sm"
                        : "space-y-2.5"
                    }`}
                  >
                  {isPinned && (
                    <div
                      className={`mb-1 inline-flex items-center gap-1 rounded-full bg-studio-info/15 px-2 py-0.5 text-[10.5px] font-semibold text-studio-info ${
                        isUser ? "self-end" : ""
                      }`}
                    >
                      <Pin className="h-2.5 w-2.5" />
                      <span>Fixada</span>
                    </div>
                  )}
                  {isUser && isWhatsAppMsg && (
                    <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-studio-success/15 px-2 py-0.5 text-[10.5px] font-semibold text-studio-success">
                      <Smartphone className="h-2.5 w-2.5" />
                      <span>WhatsApp</span>
                    </div>
                  )}
                  {!isUser && msg.autor_nome && (
                    <div className="text-[11.5px] font-semibold text-studio-muted flex items-center gap-2 flex-wrap">
                      <span>{msg.autor_nome}</span>
                      {isWhatsAppMsg && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-studio-success/15 px-2 py-0.5 text-[10.5px] font-semibold text-studio-success">
                          <Smartphone className="h-2.5 w-2.5" />
                          <span>WhatsApp</span>
                        </span>
                      )}
                      {collabModeMeta && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-studio-info/15 px-2 py-0.5 text-[10.5px] font-semibold text-studio-info">
                          <span>
                            Mesa Redonda · Rodada {collabModeMeta.round}/{collabModeMeta.maxRounds}
                          </span>
                        </span>
                      )}
                      {(interAgentMeta || liveInterAgentEntry) && (() => {
                        const peerId =
                          interAgentMeta?.de_agente_id ??
                          liveInterAgentEntry?.para_agente_id ??
                          interAgentWakeMeta?.from_agent_id ??
                          msg.agente_id;
                        const statusKey = liveInterAgentEntry?.status ?? interAgentMeta?.status ?? "respondida";
                        const statusLabel =
                          statusKey === "enfileirada"
                            ? "na fila"
                            : statusKey === "entregue_steer"
                              ? "aviso entregue"
                              : statusKey === "executando"
                                ? "em andamento"
                                : statusKey === "erro"
                                  ? "erro"
                                  : statusKey === "interrompida"
                                    ? "interrompida"
                                    : "respondida";
                        const roundCur = liveInterAgentEntry?.review_round ?? interAgentMeta?.review_round;
                        const roundMax = liveInterAgentEntry?.max_review_rounds ?? interAgentMeta?.max_review_rounds;
                        return (
                          <span
                            data-testid={`inter-agent-badge-${msg.mensagem_id}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-studio bg-studio-surface px-2 py-0.5 text-[10.5px] font-medium text-studio-secondary"
                          >
                            <span>
                              Inter-agente{peerId ? ` · @${peerId}` : ""} · {statusLabel}
                              {roundCur && roundMax ? ` (${roundCur}/${roundMax})` : ""}
                            </span>
                            {peerId && onSelectAgent && (
                              <button
                                type="button"
                                onClick={() => onSelectAgent(peerId)}
                                className="text-studio-info hover:underline font-semibold"
                              >
                                Abrir conversa
                              </button>
                            )}
                          </span>
                        );
                      })()}
                      <span className="text-studio-dim font-normal">
                        {new Date(msg.criado_em).toLocaleTimeString("pt-BR", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  )}

                  {/* Passos de execução colapsáveis */}
                  {!isUser && showAgentSteps && msg.steps && msg.steps.length > 0 && (() => {
                    const failedCount = msg.steps.filter((s) => s.status === "erro").length;
                    return (
                    <div className="rounded-xl bg-studio-surface border border-studio overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSteps((prev) => ({
                            ...prev,
                            [msg.mensagem_id]: !prev[msg.mensagem_id],
                          }))
                        }
                        className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] text-studio-muted hover:text-studio-primary"
                      >
                        <span className="flex items-center gap-1.5">
                          <Wrench className={`h-3.5 w-3.5 ${failedCount > 0 ? "text-studio-danger" : "text-studio-success"}`} />
                          <span>
                            {msg.steps.length} etapa(s) de ferramenta executada(s)
                            {failedCount > 0 ? (
                              <span className="text-studio-danger font-medium"> · {failedCount} com falha</span>
                            ) : null}
                          </span>
                        </span>
                        {expandedSteps[msg.mensagem_id] ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {expandedSteps[msg.mensagem_id] && (
                        <div className="px-3 pb-2.5 pt-1 border-t border-studio space-y-1.5">
                          {msg.steps.map((st) => (
                            <div
                              key={st.id}
                              className="flex items-start justify-between gap-2 text-[11.5px] text-studio-secondary"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {st.status === "erro" ? (
                                    <X className="h-3 w-3 text-studio-danger shrink-0" />
                                  ) : (
                                    <Check className="h-3 w-3 text-studio-success shrink-0" />
                                  )}
                                  <span className="font-terminal text-studio-info">
                                    [{st.ferramenta}]
                                  </span>
                                  <span className={st.status === "erro" ? "text-studio-danger" : ""}>
                                    {st.titulo}
                                  </span>
                                </div>
                                {st.status === "erro" && st.detalhes && (
                                  <p className="mt-0.5 pl-[18px] text-[11px] text-studio-danger leading-snug break-words">
                                    {st.detalhes}
                                  </p>
                                )}
                              </div>
                              <span className="text-[10.5px] text-studio-dim shrink-0 tabular-nums">
                                {st.duracao_ms ? `${st.duracao_ms}ms` : st.status === "erro" ? "erro" : "ok"}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    );
                  })()}

                  {/* Blocos de texto, códigos e tabelas Markdown com formatação inline */}
                  <div
                    className={`min-w-0 max-w-full text-[13.5px] leading-relaxed ${
                      isUser
                        ? "space-y-2"
                        : solidBubbles
                          ? "space-y-1.5"
                          : "space-y-3 text-studio-secondary"
                    }`}
                  >
                    {parsedUserReply && (
                      <div
                        data-testid="quoted-reply-card"
                        style={{ borderColor: operatorPalette.borderColor }}
                        className="rounded-xl border border-l-[3px] border-l-studio-accent bg-black/15 px-3 py-2 text-[12px] leading-snug"
                      >
                        <p className="font-semibold text-studio-accent mb-0.5">
                          {parsedUserReply.author}
                        </p>
                        <p className="whitespace-pre-wrap line-clamp-3 break-words opacity-85">
                          {parsedUserReply.quotedText}
                        </p>
                      </div>
                    )}
                    {blocks.map((block, bIdx) => {
                      if (block.type === "code") {
                        if (block.language?.toLowerCase() === "mermaid") {
                          return <MermaidDiagram key={bIdx} chart={block.content} />;
                        }
                        return (
                          <CodePreview
                            key={bIdx}
                            code={block.content}
                            language={block.language}
                          />
                        );
                      }

                      if (block.type === "table" && block.headers && block.rows) {
                        const mdKey = `${msg.mensagem_id}-md-${bIdx}`;
                        const csvKey = `${msg.mensagem_id}-csv-${bIdx}`;
                        return (
                          <div key={bIdx} className="min-w-0 max-w-full space-y-2">
                            <div className="max-w-full overflow-x-auto rounded-xl border border-studio-strong bg-studio-native-canvas">
                              <table className="w-full text-left border-collapse text-[12.5px]">
                                <thead>
                                  <tr className="border-b border-studio-strong bg-studio-canvas text-studio-muted">
                                    {block.headers.map((h, hIdx) => (
                                      <th
                                        key={hIdx}
                                        className="px-3.5 py-2 font-medium whitespace-normal break-words min-w-[96px]"
                                      >
                                        {renderInlineMarkdown(h)}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-studio text-studio-primary">
                                  {block.rows.map((row, rIdx) => (
                                    <tr key={rIdx} className="hover:bg-studio-surface/60">
                                      {row.map((cell, cIdx) => (
                                        <td
                                          key={cIdx}
                                          className="px-3.5 py-2 align-top whitespace-normal break-words min-w-[96px]"
                                        >
                                          {renderInlineMarkdown(cell)}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            <div className="flex items-center justify-center gap-4 text-[11.5px] text-studio-muted">
                              <button
                                type="button"
                                onClick={() => handleCopy(mdKey, block.content)}
                                className="inline-flex items-center gap-1.5 hover:text-studio-primary transition-colors"
                              >
                                {copiedId === mdKey ? (
                                  <Check className="h-3.5 w-3.5 text-studio-success" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                <span>Copiar como Markdown</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopy(csvKey, toCsv(block.headers ?? [], block.rows ?? []))
                                }
                                className="inline-flex items-center gap-1.5 hover:text-studio-primary transition-colors"
                              >
                                {copiedId === csvKey ? (
                                  <Check className="h-3.5 w-3.5 text-studio-success" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                <span>Copiar como CSV</span>
                              </button>
                            </div>
                          </div>
                        );
                      }

                      if (isUser) {
                        return (
                          <div key={bIdx}>
                            {renderFormattedMarkdownText(block.content, operatorPalette)}
                          </div>
                        );
                      }

                      if (!solidBubbles) {
                        return <div key={bIdx}>{renderFormattedMarkdownText(block.content)}</div>;
                      }

                      const chunks = splitMarkdownIntoBubbleChunks(block.content);
                      return chunks.map((chunk, cIdx) => {
                        if (isStandaloneHrChunk(chunk)) {
                          return (
                            <hr
                              key={`${bIdx}-${cIdx}`}
                              className="my-1.5 border-0 border-t border-studio-strong"
                            />
                          );
                        }
                        return (
                          <div
                            key={`${bIdx}-${cIdx}`}
                            data-testid="agent-reply-bubble"
                            style={{
                              backgroundColor: agentBubblePalette.backgroundColor,
                              color: agentBubblePalette.textColor,
                              borderColor: agentBubblePalette.borderColor,
                            }}
                            className="w-fit max-w-full rounded-[18px] border px-4 py-2.5 shadow-sm"
                          >
                            {renderFormattedMarkdownText(chunk, agentBubblePalette)}
                          </div>
                        );
                      });
                    })}
                  </div>


                  {/* Previews inline de Anexos (ImagePaths, PNGs gerados, MP4, Documentos) */}
                  {msg.anexos && msg.anexos.length > 0 && (
                    <ChatMessageAttachments
                      anexos={msg.anexos}
                      onOpenImageLightbox={onOpenImageLightbox}
                      onOpenFilePreview={onOpenFilePreview}
                    />
                  )}
                  </div>

                  {mode === "agent" && msg.status !== "streaming" && (
                    <ChatMessageActionsBar
                      msg={msg}
                      isUser={isUser}
                      isPinned={isPinned}
                      copiedId={copiedId}
                      openMessageMenuId={openMessageMenuId}
                      setOpenMessageMenuId={setOpenMessageMenuId}
                      onBranchFromMessage={onBranchFromMessage}
                      onTogglePinMessage={onTogglePinMessage}
                      onCopy={handleCopy}
                      onReplyToMessage={handleReplyToMessage}
                      onEditAsDraft={handleEditAsDraft}
                    />
                  )}

                  {isUser && msg.reacao_emoji && (
                    <span
                      data-testid={`reaction-pill-${msg.mensagem_id}`}
                      aria-label={`Reação do Criativo: ${msg.reacao_emoji}`}
                      className="mt-1 bg-studio-raised border border-studio-strong px-2 py-1 rounded-full text-[12px] leading-none select-none"
                    >
                      {msg.reacao_emoji}
                    </span>
                  )}
                </div>
              </div>
              {isBranchCutoff && activeThread?.branch && (
                <BranchDivider
                  branch={activeThread.branch}
                  onNavigateToOrigin={onNavigateBranchOrigin}
                />
              )}
              </React.Fragment>
  );
}
