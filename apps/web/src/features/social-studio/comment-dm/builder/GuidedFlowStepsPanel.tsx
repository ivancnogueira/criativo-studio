import React, { useState } from "react";
import type {
  MetaMediaCatalogItem,
  PublicDeliverableRecord,
} from "@criativo/contracts";
import { ChevronDown, ChevronRight, ShieldCheck } from "lucide-react";
import { GuidedDmConversionSteps } from "./GuidedDmConversionSteps";
import { type GuidedFlowDraftState } from "./guided-flow-serializer";
import {
  GuidedTriggerSettingsSection,
  parseCommaKeywords,
} from "./GuidedTriggerSettingsSection";

export interface GuidedFlowStepsPanelProps {
  draft: GuidedFlowDraftState;
  mediaItems: MetaMediaCatalogItem[];
  loadingMedia: boolean;
  mediaError?: string | null;
  deliverables: PublicDeliverableRecord[];
  readinessWarnings: string[];
  onChange: (patch: Partial<GuidedFlowDraftState>) => void;
  onRefreshMedia: () => Promise<void>;
  onOpenInstagramConfig?: () => void;
  onFocusPreviewTab?: (tab: "post" | "comments" | "dm") => void;
}

export const GuidedFlowStepsPanel: React.FC<GuidedFlowStepsPanelProps> = ({
  draft,
  mediaItems,
  loadingMedia,
  mediaError,
  deliverables,
  readinessWarnings,
  onChange,
  onRefreshMedia,
  onOpenInstagramConfig,
  onFocusPreviewTab,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);

  return (
    <div className="space-y-6 p-5 pb-14">
      {/* ETAPAS 1 e 2: Tipo de Gatilho, Publicação/Reel, Palavras-chave, Respostas Públicas e Moderação */}
      <GuidedTriggerSettingsSection
        draft={draft}
        mediaItems={mediaItems}
        loadingMedia={loadingMedia}
        mediaError={mediaError}
        onChange={onChange}
        onRefreshMedia={onRefreshMedia}
        onOpenInstagramConfig={onOpenInstagramConfig}
        onFocusPreviewTab={onFocusPreviewTab}
      />

      {/* ETAPAS 3 e 4: Boas-vindas, Follow-Gate, CRM, DM com Links e Lembrete */}
      <GuidedDmConversionSteps
        draft={draft}
        deliverables={deliverables}
        onChange={onChange}
        onFocusPreviewTab={onFocusPreviewTab}
      />

      {/* Avisos de pendência */}
      {readinessWarnings.length > 0 && (
        <div className="rounded-2xl border border-studio-danger/35 bg-studio-danger/10 p-3 space-y-1 text-[11px] text-studio-danger">
          <p className="font-semibold">Sua automação ainda precisa de ajustes antes de ativar:</p>
          <ul className="list-disc pl-4 space-y-0.5">
            {readinessWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Opções avançadas de segurança */}
      <section className="rounded-2xl border border-studio bg-studio-frame">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between px-3.5 py-3 text-xs font-semibold text-studio-secondary hover:text-studio-primary"
        >
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-studio-info" />
            Opções avançadas de segurança &amp; CRM
          </span>
          {showAdvanced ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>

        {showAdvanced && (
          <div className="space-y-2.5 border-t border-studio px-3.5 py-3 text-xs text-studio-secondary">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.reply_once_per_user_per_post}
                onChange={(e) => onChange({ reply_once_per_user_per_post: e.target.checked })}
              />
              <span>Responder no máximo 1x por seguidor em cada publicação</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.include_comment_replies}
                onChange={(e) => onChange({ include_comment_replies: e.target.checked })}
              />
              <span>Incluir réplicas de outros comentários</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.allow_live_comments}
                onChange={(e) => onChange({ allow_live_comments: e.target.checked })}
              />
              <span>Permitir disparos em comentários de Live</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.require_human_approval}
                onChange={(e) => onChange({ require_human_approval: e.target.checked })}
              />
              <span>Exigir aprovação humana antes de enviar DM</span>
            </label>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-studio-muted">
                Tags aplicadas no CRM ao disparar
              </label>
              <input
                value={draft.crm_tags.join(", ")}
                onChange={(e) => onChange({ crm_tags: parseCommaKeywords(e.target.value) })}
                placeholder="Ex.: campanha_reels, interessado"
                className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-1.5 text-[11px] text-studio-primary"
              />
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
