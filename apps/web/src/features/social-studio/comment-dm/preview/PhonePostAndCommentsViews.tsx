import React, { useState } from "react";
import type { MetaMediaCatalogItem, MetaProfileSnapshot } from "@criativo/contracts";
import {
  Bookmark,
  ChevronLeft,
  Film,
  Heart,
  Image as ImageIcon,
  MessageCircle,
  MoreHorizontal,
  Send,
  Sparkles,
} from "lucide-react";
import { resolveActiveServerUrl } from "../../../../services/http-client";
import type { GuidedFlowDraftState } from "../builder/guided-flow-serializer";

interface PhoneViewBaseProps {
  draft: GuidedFlowDraftState;
  profile: MetaProfileSnapshot | null;
  selectedMedia: MetaMediaCatalogItem | null;
}

const ProfileAvatar: React.FC<{ profile: MetaProfileSnapshot | null; sizeClass?: string }> = ({
  profile,
  sizeClass = "h-7 w-7",
}) => {
  const avatarSrc = profile?.proxy_avatar_url
    ? resolveActiveServerUrl(profile.proxy_avatar_url)
    : null;
  if (avatarSrc) {
    return (
      <img
        src={avatarSrc}
        alt="Avatar do perfil"
        className={`${sizeClass} rounded-full object-cover border border-neutral-700`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} flex items-center justify-center rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-violet-600 text-[10px] font-bold text-white`}
    >
      IG
    </div>
  );
};

export const PhonePostView: React.FC<PhoneViewBaseProps> = ({
  draft,
  profile,
  selectedMedia,
}) => {
  const username = profile?.username || "seu_perfil";
  const thumbSrc = selectedMedia?.proxy_thumbnail_url
    ? resolveActiveServerUrl(selectedMedia.proxy_thumbnail_url)
    : null;

  const scopeNotice =
    draft.post_scope === "all_posts"
      ? "Ativo em qualquer publicação ou Reel da sua conta"
      : draft.post_scope === "future_posts_only"
        ? "Ativo automaticamente na próxima publicação ou Reel"
        : "Selecione uma publicação real ao lado para visualizar aqui";

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-neutral-950 text-neutral-100">
      <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2">
        <ChevronLeft className="h-4 w-4 text-neutral-300" />
        <div className="text-center leading-tight">
          <p className="text-[9px] font-semibold uppercase tracking-wider text-neutral-400">
            {username}
          </p>
          <p className="text-[11px] font-bold text-neutral-100">Publicação</p>
        </div>
        <span className="w-4" />
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="flex items-center justify-between px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <ProfileAvatar profile={profile} sizeClass="h-6 w-6" />
            <span className="truncate text-[11px] font-semibold text-neutral-100">{username}</span>
          </div>
          <MoreHorizontal className="h-4 w-4 text-neutral-400" />
        </div>

        {thumbSrc ? (
          <div className="relative flex w-full items-center justify-center bg-black">
            <img
              src={thumbSrc}
              alt={selectedMedia?.caption || "Publicação selecionada"}
              className="block h-auto max-h-[385px] w-full object-contain"
            />
          </div>
        ) : (
          <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden bg-neutral-900">
            <div className="flex flex-col items-center justify-center gap-2 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-neutral-800 text-neutral-300">
                {draft.post_scope === "all_posts" ? (
                  <Sparkles className="h-5 w-5" />
                ) : draft.post_scope === "future_posts_only" ? (
                  <Film className="h-5 w-5" />
                ) : (
                  <ImageIcon className="h-5 w-5" />
                )}
              </div>
              <p className="text-[11px] font-medium text-neutral-300">{scopeNotice}</p>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between px-3 py-2 text-neutral-200">
          <div className="flex items-center gap-3">
            <Heart className="h-4 w-4" />
            <MessageCircle className="h-4 w-4" />
            <Send className="h-4 w-4" />
          </div>
          <Bookmark className="h-4 w-4" />
        </div>

        <div className="px-3 pb-3 text-[11px] leading-snug text-neutral-300">
          <span className="mr-1.5 font-semibold text-neutral-100">{username}</span>
          {selectedMedia?.caption ||
            "Quando um seguidor comentar neste conteúdo com a palavra configurada, a automação responde e envia a Direct instantaneamente."}
        </div>
      </div>
    </div>
  );
};

export const PhoneCommentsView: React.FC<PhoneViewBaseProps> = ({
  draft,
  profile,
  selectedMedia,
}) => {
  const [replyIndex, setReplyIndex] = useState(0);
  const username = profile?.username || "seu_perfil";
  const thumbSrc = selectedMedia?.proxy_thumbnail_url
    ? resolveActiveServerUrl(selectedMedia.proxy_thumbnail_url)
    : null;

  const sampleComment =
    draft.match_mode === "any"
      ? "Adorei esse conteúdo!"
      : draft.keywords[0] || "eu quero";

  const activeReplies = draft.public_replies.filter((r) => r.trim());
  const replyText =
    activeReplies.length > 0
      ? activeReplies[replyIndex % activeReplies.length]
      : "Obrigado! Por favor, veja suas DMs.";

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden bg-neutral-950 text-neutral-100">
      {/* Fundo desfocado do post */}
      <div className="relative h-28 w-full overflow-hidden bg-neutral-900 opacity-55">
        {thumbSrc ? (
          <img
            src={thumbSrc}
            alt="Post ao fundo"
            className="h-full w-full object-cover blur-[1px]"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[10px] text-neutral-400">
            @{username}
          </div>
        )}
      </div>

      {/* Bottom Sheet de Comentários */}
      <div className="-mt-4 flex flex-1 flex-col rounded-t-2xl border-t border-neutral-800 bg-neutral-900">
        <div className="flex flex-col items-center border-b border-neutral-800 py-2">
          <span className="mb-1.5 h-1 w-9 rounded-full bg-neutral-700" />
          <p className="text-[11px] font-bold text-neutral-100">Comentários</p>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto px-3 py-3">
          {/* Comentário do seguidor */}
          <div className="flex items-start gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-700 text-[10px] font-bold text-neutral-200">
              U
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[10px]">
                <span className="font-semibold text-neutral-100">seguidor_demo</span>
                <span className="text-neutral-400">Agora</span>
              </div>
              <p className="mt-0.5 text-[11px] text-neutral-200">{sampleComment}</p>
              <span className="mt-1 inline-block text-[10px] text-neutral-400">Responder</span>
            </div>
            <Heart className="mt-1 h-3 w-3 shrink-0 text-neutral-500" />
          </div>

          {/* Resposta pública automática */}
          {draft.public_replies_enabled && (
            <div className="ml-8 flex items-start gap-2">
              <ProfileAvatar profile={profile} sizeClass="h-6 w-6 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[10px]">
                  <span className="font-semibold text-neutral-100">{username}</span>
                  <span className="text-neutral-400">Agora</span>
                </div>
                <p className="mt-0.5 text-[11px] text-neutral-200">{replyText}</p>
                {activeReplies.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setReplyIndex((i) => i + 1)}
                    className="mt-1 text-[10px] text-blue-400 hover:underline"
                  >
                    Ver próxima variação ({(replyIndex % activeReplies.length) + 1}/{activeReplies.length})
                  </button>
                )}
              </div>
              <Heart className="mt-1 h-3 w-3 shrink-0 text-neutral-500" />
            </div>
          )}
        </div>

        {/* Emojis rápidos + barra de comentário */}
        <div className="border-t border-neutral-800 px-3 py-2 space-y-2">
          <div className="flex justify-between text-sm select-none">
            <span>❤️</span>
            <span>🙌</span>
            <span>🔥</span>
            <span>👏</span>
            <span>😢</span>
            <span>😍</span>
            <span>😮</span>
            <span>😂</span>
          </div>
          <div className="flex items-center gap-2">
            <ProfileAvatar profile={profile} sizeClass="h-6 w-6 shrink-0" />
            <div className="flex-1 rounded-full border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-[10px] text-neutral-500">
              Adicione um comentário para {username}...
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
