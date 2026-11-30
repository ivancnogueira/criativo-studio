import React from "react";
import type { MetaMediaCatalogItem, MetaProfileSnapshot } from "@criativo/contracts";
import { Wifi } from "lucide-react";
import type { GuidedFlowDraftState } from "../builder/guided-flow-serializer";
import { PhoneDmInteractiveView } from "./PhoneDmInteractiveView";
import { PhoneCommentsView, PhonePostView } from "./PhonePostAndCommentsViews";

export type PhonePreviewTab = "post" | "comments" | "dm";

export interface InstagramPhoneLivePreviewProps {
  draft: GuidedFlowDraftState;
  profile: MetaProfileSnapshot | null;
  mediaItems: MetaMediaCatalogItem[];
  activeTab: PhonePreviewTab;
  onSelectTab: (tab: PhonePreviewTab) => void;
}

export const InstagramPhoneLivePreview: React.FC<InstagramPhoneLivePreviewProps> = ({
  draft,
  profile,
  mediaItems,
  activeTab,
  onSelectTab,
}) => {
  const selectedMedia =
    mediaItems.find((item) => draft.target_media_ids.includes(item.media_id)) ??
    (draft.post_scope === "all_posts" ? mediaItems[0] ?? null : null);

  return (
    <div className="relative flex w-full flex-col items-center px-6 py-4 select-none">
      <div className="mb-3 flex w-full items-center gap-2 text-xs font-medium text-studio-muted">
        <span>Visualização</span>
        <span className="rounded-full border border-studio bg-studio-frame px-2 py-0.5 text-[10px] text-studio-secondary">
          Interativo ao vivo
        </span>
      </div>

      {/* Moldura realista de iPhone */}
      <div className="flex flex-col items-center">
        <div className="relative flex h-[560px] xl:h-[600px] w-[306px] sm:w-[322px] flex-col overflow-hidden rounded-[44px] border-[8px] border-neutral-800 bg-neutral-950 shadow-2xl ring-1 ring-studio-strong/40">
        {/* Status Bar + Ilha Dinâmica */}
        <div className="relative flex items-center justify-between bg-neutral-950 px-6 pb-1.5 pt-2.5 text-[10px] font-semibold text-neutral-100">
          <span>11:58</span>
          <span className="h-4 w-20 rounded-full bg-black" aria-hidden="true" />
          <div className="flex items-center gap-1 text-neutral-200">
            <Wifi className="h-3 w-3" />
            <span className="inline-block h-2.5 w-4 rounded-[3px] border border-neutral-400 p-[1px]">
              <span className="block h-full w-3/4 rounded-[1px] bg-neutral-200" />
            </span>
          </div>
        </div>

        {/* Conteúdo da tela */}
        {activeTab === "post" && (
          <PhonePostView draft={draft} profile={profile} selectedMedia={selectedMedia} />
        )}
        {activeTab === "comments" && (
          <PhoneCommentsView draft={draft} profile={profile} selectedMedia={selectedMedia} />
        )}
        {activeTab === "dm" && <PhoneDmInteractiveView draft={draft} profile={profile} />}

        {/* Home Indicator */}
        <div className="flex justify-center bg-neutral-950 py-2">
          <span className="h-1 w-24 rounded-full bg-neutral-700" />
        </div>
      </div>

      {/* Pílulas Publicação | Comentários | DM */}
      <div
        className="mt-4 inline-flex items-center rounded-xl border border-studio bg-studio-frame p-1 shadow-xs"
        role="tablist"
        aria-label="Alternar tela do preview no celular"
      >
        {(
          [
            { id: "post", label: "Publicação" },
            { id: "comments", label: "Comentários" },
            { id: "dm", label: "DM" },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "bg-studio-surface text-studio-primary shadow-xs"
                  : "text-studio-muted hover:text-studio-primary"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      </div>
    </div>
  );
};
