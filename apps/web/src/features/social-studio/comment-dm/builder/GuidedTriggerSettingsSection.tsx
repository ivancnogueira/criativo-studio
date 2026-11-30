import React, { useState } from "react";
import type {
  AutomationTriggerType,
  MetaMediaCatalogItem,
} from "@criativo/contracts";
import { Plus, Trash2 } from "lucide-react";
import { CommentDmSelect } from "../CommentDmSelect";
import { CommentModerationCard } from "./CommentModerationCard";
import {
  DEFAULT_PUBLIC_REPLIES,
  type GuidedFlowDraftState,
} from "./guided-flow-serializer";
import { InstagramPostPickerCard } from "./InstagramPostPickerCard";

export interface GuidedTriggerSettingsSectionProps {
  draft: GuidedFlowDraftState;
  mediaItems: MetaMediaCatalogItem[];
  loadingMedia: boolean;
  mediaError?: string | null;
  onChange: (patch: Partial<GuidedFlowDraftState>) => void;
  onRefreshMedia: () => Promise<void>;
  onOpenInstagramConfig?: () => void;
  onFocusPreviewTab?: (tab: "post" | "comments" | "dm") => void;
}

const KEYWORD_SUGGESTIONS = ["Preço", "Link", "Comprar", "Eu quero"];

export function parseCommaKeywords(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Seção unificada de configuração de Gatilho Instagram (tipo, publicação/Reel real,
 * palavras-chave, respostas públicas e moderação), reutilizada tanto no Modo Guiado
 * quanto no Inspetor do Bloco de Gatilho no Fluxo Visual.
 */
export const GuidedTriggerSettingsSection: React.FC<GuidedTriggerSettingsSectionProps> = ({
  draft,
  mediaItems,
  loadingMedia,
  mediaError,
  onChange,
  onRefreshMedia,
  onOpenInstagramConfig,
  onFocusPreviewTab,
}) => {
  const [keywordsInput, setKeywordsInput] = useState(draft.keywords.join(", "));
  const [showNegatives, setShowNegatives] = useState(draft.negative_keywords.length > 0);

  React.useEffect(() => {
    const joined = draft.keywords.join(", ");
    if (
      joined.toLowerCase() !==
      keywordsInput
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean)
        .join(", ")
        .toLowerCase()
    ) {
      setKeywordsInput(joined);
    }
  }, [draft.keywords]);

  const handleKeywordsText = (raw: string) => {
    setKeywordsInput(raw);
    onChange({ match_mode: "contains", keywords: parseCommaKeywords(raw) });
    onFocusPreviewTab?.("comments");
  };

  const toggleSuggestionChip = (word: string) => {
    const lower = word.toLowerCase();
    const exists = draft.keywords.some((k) => k.toLowerCase() === lower);
    const next = exists
      ? draft.keywords.filter((k) => k.toLowerCase() !== lower)
      : [...draft.keywords, word];
    setKeywordsInput(next.join(", "));
    onChange({ match_mode: "contains", keywords: next });
    onFocusPreviewTab?.("comments");
  };

  const updatePublicReply = (idx: number, value: string) => {
    const next = [...draft.public_replies];
    next[idx] = value;
    onChange({ public_replies: next });
    onFocusPreviewTab?.("comments");
  };

  const addPublicReply = () => {
    onChange({
      public_replies_enabled: true,
      public_replies: [...draft.public_replies, "Enviei no seu Direct! Confira agora."],
    });
    onFocusPreviewTab?.("comments");
  };

  const removePublicReply = (idx: number) => {
    const next = draft.public_replies.filter((_, i) => i !== idx);
    onChange({
      public_replies: next.length > 0 ? next : [...DEFAULT_PUBLIC_REPLIES.slice(0, 1)],
    });
  };

  const radioDot = (active: boolean) => (
    <span
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
        active ? "border-studio-info bg-studio-info" : "border-studio-strong bg-studio-surface"
      }`}
    >
      {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
    </span>
  );

  const isCommentTrigger = draft.trigger_type === "comment";

  return (
    <div className="space-y-5">
      {/* Seletor de Tipo de Gatilho */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-semibold uppercase tracking-wider text-studio-muted">
          Tipo de Gatilho
        </label>
        <CommentDmSelect
          value={draft.trigger_type}
          onChange={(v) => {
            const nextType = v as AutomationTriggerType;
            onChange({ trigger_type: nextType });
            onFocusPreviewTab?.(nextType === "comment" ? "post" : "dm");
          }}
          options={[
            { value: "comment", label: "Comentário em Publicação ou Reel" },
            { value: "story_reply", label: "Resposta em Story" },
            { value: "story_mention", label: "Menção em Story (@)" },
            { value: "dm_keyword", label: "Palavra-chave Direta na DM" },
            { value: "default_reply", label: "Resposta Padrão da DM (Default Reply)" },
          ]}
        />
      </div>

      {/* ETAPA 1: Gatilho / Post Picker */}
      {isCommentTrigger ? (
        <InstagramPostPickerCard
          postScope={draft.post_scope}
          targetMediaIds={draft.target_media_ids}
          mediaItems={mediaItems}
          loadingMedia={loadingMedia}
          mediaError={mediaError}
          onChangeScope={(post_scope) => onChange({ post_scope })}
          onChangeMediaIds={(target_media_ids, cover_thumbnail_url) =>
            onChange({ target_media_ids, cover_thumbnail_url })
          }
          onRefreshMedia={onRefreshMedia}
          onOpenInstagramConfig={onOpenInstagramConfig}
          onFocusPreviewTab={onFocusPreviewTab}
        />
      ) : (
        <section className="rounded-2xl border border-studio-info/40 bg-studio-info/5 p-3.5 space-y-2.5">
          <h2 className="text-sm font-bold text-studio-primary">
            {draft.trigger_type === "story_mention"
              ? "Quando alguém mencionar você nos Stories"
              : draft.trigger_type === "story_reply"
                ? "Quando alguém responder ao seu Story"
                : draft.trigger_type === "dm_keyword"
                  ? "Quando alguém enviar uma DM contendo"
                  : "Quando alguém enviar qualquer DM fora de outro fluxo"}
          </h2>
          <p className="text-[11px] text-studio-secondary">
            A janela de 24 horas abre instantaneamente no evento recebido pela Direct/Stories.
          </p>
          {draft.trigger_type === "default_reply" && (
            <div className="space-y-1.5 pt-1">
              <label className="text-[11px] font-semibold text-studio-primary">
                Intervalo mínimo para repetir (anti-spam)
              </label>
              <p className="text-[10px] leading-snug text-studio-muted">
                A 1ª mensagem é respondida na hora. Este tempo apenas evita repetir a mesma resposta automática se a mesma pessoa enviar várias mensagens seguidas.
              </p>
              <CommentDmSelect
                value={String(draft.cooldown_sec ?? 3600)}
                onChange={(v) => {
                  const parsed = Number(v);
                  onChange({ cooldown_sec: Number.isFinite(parsed) && parsed >= 0 ? parsed : 3600 });
                }}
                options={[
                  { value: "0", label: "Sempre responder na hora (sem pausa)" },
                  { value: "300", label: "5 minutos" },
                  { value: "900", label: "15 minutos" },
                  { value: "3600", label: "1 hora (Recomendado)" },
                  { value: "21600", label: "6 horas" },
                  { value: "86400", label: "24 horas" },
                ]}
              />
            </div>
          )}
        </section>
      )}

      {/* ETAPA 2: Palavras-chave, resposta pública e moderação */}
      {draft.trigger_type !== "story_mention" && draft.trigger_type !== "default_reply" && (
        <section
          className="space-y-3"
          onClick={() => onFocusPreviewTab?.(isCommentTrigger ? "comments" : "dm")}
        >
          <h2 className="text-[15px] font-bold tracking-tight text-studio-primary">
            {isCommentTrigger ? "E esse comentário possui" : "E a mensagem possui"}
          </h2>

          {/* Palavra específica */}
          <div
            className={`rounded-2xl border p-3.5 space-y-3 transition-colors ${
              draft.match_mode !== "any"
                ? "border-studio-info/60 bg-studio-surface shadow-xs"
                : "border-studio bg-studio-frame hover:border-studio-strong"
            }`}
          >
            <button
              type="button"
              onClick={() => onChange({ match_mode: "contains" })}
              className="flex w-full items-center gap-2.5 text-left"
            >
              {radioDot(draft.match_mode !== "any")}
              <span className="text-xs font-semibold text-studio-primary">
                uma palavra ou expressão específica
              </span>
            </button>

            {draft.match_mode !== "any" && (
              <div className="space-y-2.5">
                <input
                  value={keywordsInput}
                  onFocus={() => onFocusPreviewTab?.(isCommentTrigger ? "comments" : "dm")}
                  onChange={(e) => handleKeywordsText(e.target.value)}
                  placeholder="Digite uma ou mais palavras (separe por vírgula)"
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-studio-muted">Por exemplo:</span>
                  {KEYWORD_SUGGESTIONS.map((chip) => {
                    const active = draft.keywords.some(
                      (k) => k.toLowerCase() === chip.toLowerCase(),
                    );
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => toggleSuggestionChip(chip)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          active
                            ? "border-studio-info bg-studio-info/15 text-studio-info"
                            : "border-studio bg-studio-frame text-studio-secondary hover:border-studio-info/50"
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setShowNegatives((v) => !v)}
                    className="text-[11px] font-medium text-studio-muted hover:text-studio-primary"
                  >
                    {showNegatives ? "Ocultar exclusões negativas" : "+ Adicionar palavras negativas"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({ match_mode: draft.match_mode === "exact" ? "contains" : "exact" })
                    }
                    className="text-[11px] text-studio-info hover:underline"
                  >
                    Modo: {draft.match_mode === "exact" ? "Correspondência exata" : "Contém palavra"}
                  </button>
                </div>

                {showNegatives && (
                  <input
                    value={draft.negative_keywords.join(", ")}
                    onChange={(e) =>
                      onChange({ negative_keywords: parseCommaKeywords(e.target.value) })
                    }
                    placeholder="Ignorar comentários com (ex.: caro, spam, golpe)"
                    className="w-full rounded-xl border border-studio bg-studio-inset px-3 py-1.5 text-[11px] text-studio-primary"
                  />
                )}
              </div>
            )}
          </div>

          {/* Qualquer palavra */}
          <button
            type="button"
            onClick={() => onChange({ match_mode: "any" })}
            className={`flex w-full items-center gap-2.5 rounded-2xl border p-3.5 text-left transition-colors ${
              draft.match_mode === "any"
                ? "border-studio-info/60 bg-studio-surface shadow-xs"
                : "border-studio bg-studio-frame hover:border-studio-strong"
            }`}
          >
            {radioDot(draft.match_mode === "any")}
            <span className="text-xs font-semibold text-studio-primary">qualquer palavra</span>
          </button>

          {/* Toggle respostas públicas nos comentários */}
          {isCommentTrigger && (
            <div className="rounded-2xl border border-studio bg-studio-frame p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-studio-primary">
                  interagir com os comentários deles na publicação
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.public_replies_enabled}
                  aria-label="Responder comentários publicamente"
                  onClick={() =>
                    onChange({ public_replies_enabled: !draft.public_replies_enabled })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    draft.public_replies_enabled
                      ? "bg-studio-info"
                      : "bg-studio-control border border-studio-strong"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      draft.public_replies_enabled ? "translate-x-4.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              {draft.public_replies_enabled && (
                <div className="space-y-2">
                  {draft.public_replies.map((reply, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        value={reply}
                        onFocus={() => onFocusPreviewTab?.("comments")}
                        onChange={(e) => updatePublicReply(idx, e.target.value)}
                        placeholder={`Variação de resposta pública #${idx + 1}`}
                        className="flex-1 rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary"
                      />
                      {draft.public_replies.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removePublicReply(idx)}
                          className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-danger/10 hover:text-studio-danger"
                          aria-label="Remover variação"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addPublicReply}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-studio-info hover:underline"
                  >
                    <Plus className="h-3 w-3" /> Adicionar variação rotativa
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Moderação automática (Ocultar Comentários) */}
          {isCommentTrigger && (
            <CommentModerationCard
              value={draft.hide_rules}
              onChange={(hide_rules) => onChange({ hide_rules })}
            />
          )}
        </section>
      )}
    </div>
  );
};
