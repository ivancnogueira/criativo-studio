import { readFileSync } from "node:fs";
import {
  resolveMetaGraphApiBase,
  resolveMetaGraphApiVersion,
  type MetaFirstCommentStatus,
  type MetaTrialGraduationStrategy,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import type { NativeAppConnectionsStore } from "../../marketplace/native-app-connections-store.ts";
import type { DeliverablePublisherService } from "../../social/deliverable-publisher-service.ts";
import { EditorialCalendarService } from "../../social/editorial-calendar-service.ts";
import { MetaFirstCommentService } from "../../social/meta-first-comment-service.ts";
import {
  resolveMetaMediaInputs,
  revokeHostedPublicMediaToken,
  type ResolvedMetaMediaItem,
} from "../../social/meta-media-hosting.ts";
import type { VaultService } from "../../vault/vault-service.ts";
import type { FetchLike } from "../providers/provider-interface.ts";
import { resolveMetaCredentials } from "./meta-insights.ts";
import {
  checkMetaTrialReelEligibility,
  mapTrialReelContainerError,
} from "./meta-trial-eligibility.ts";

export interface MetaPublishParams {
  media_type: "IMAGE" | "CAROUSEL" | "REELS" | "STORIES";
  media_urls: string[];
  caption: string;
  approved_by_human: boolean;
  conta_id?: string;
  editorial_post_id?: string;
  trial_reel?: boolean;
  trial_graduation_strategy?: MetaTrialGraduationStrategy;
  first_comment?: string;
  first_comment_approved?: boolean;
  first_comment_delay_seconds?: number;
}

export interface MetaPublishResult {
  published: boolean;
  media_id: string;
  permalink: string;
  editorial_post_id?: string | null;
  is_trial_reel?: boolean;
  trial_graduation_strategy?: MetaTrialGraduationStrategy;
  followers_count_checked?: number | null;
  first_comment_job_id?: string | null;
  first_comment_status?: MetaFirstCommentStatus | null;
}

export interface MetaPublishDeps {
  vault: VaultService;
  db?: CriativoDatabase;
  nativeStore?: NativeAppConnectionsStore;
  deliverablePublisher?: DeliverablePublisherService;
  workspaceRoot?: string;
  publicBaseUrl?: string | null;
  fetchImpl?: FetchLike;
  containerPollIntervalMs?: number;
  containerPollMaxAttempts?: number;
  pagesWaitForLiveMs?: number;
  pagesPollIntervalMs?: number;
  onProgress?: (
    etapa: "hospedando_midia" | "criando_container" | "processando_meta" | "publicando",
    mensagem: string,
  ) => void;
}

export function normalizeMetaCaption(raw: string): string {
  return String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\\n/g, "\n")
    .trim();
}

export async function waitForMetaContainerFinished(input: {
  containerId: string;
  accessToken: string;
  graphBase: string;
  fetchImpl: FetchLike;
  maxAttempts?: number;
  pollIntervalMs?: number;
}): Promise<void> {
  const maxAttempts = Math.max(1, input.maxAttempts ?? 15);
  const intervalMs = Math.max(0, input.pollIntervalMs ?? 2_000);

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const statusUrl =
      `${input.graphBase}/${encodeURIComponent(input.containerId)}` +
      `?fields=status_code,status&access_token=${encodeURIComponent(input.accessToken)}`;
    const res = await input.fetchImpl(statusUrl, { method: "GET" });
    if (!res.ok) {
      if (attempt === maxAttempts) {
        throw new Error(
          `Falha ao consultar status do container Meta '${input.containerId}': HTTP ${res.status}`,
        );
      }
    } else {
      const payload = (await res.json()) as {
        status_code?: string;
        status?: string;
        error?: { message?: string };
      };
      const code = String(payload.status_code ?? "").toUpperCase();
      if (!code || code === "FINISHED" || code === "PUBLISHED") {
        return;
      }
      if (code === "ERROR" || code === "EXPIRED") {
        throw new Error(
          `Processamento do container Meta '${input.containerId}' falhou (${code}): ${payload.error?.message ?? payload.status ?? "erro de ingestão"}.`,
        );
      }
    }

    if (attempt < maxAttempts && intervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  throw new Error(
    `Timeout aguardando container Meta '${input.containerId}' atingir status FINISHED.`,
  );
}

async function fetchMetaPermalink(input: {
  mediaId: string;
  accessToken: string;
  graphBase: string;
  fetchImpl: FetchLike;
}): Promise<string> {
  const fallback = `https://www.instagram.com/p/${input.mediaId}/`;
  try {
    const url =
      `${input.graphBase}/${encodeURIComponent(input.mediaId)}` +
      `?fields=id,permalink&access_token=${encodeURIComponent(input.accessToken)}`;
    const res = await input.fetchImpl(url, { method: "GET" });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { permalink?: string };
    return typeof data.permalink === "string" && data.permalink.startsWith("https://")
      ? data.permalink
      : fallback;
  } catch {
    return fallback;
  }
}

async function createMetaContainer(input: {
  igUserId: string;
  accessToken: string;
  graphBase: string;
  fetchImpl: FetchLike;
  body: Record<string, unknown>;
  isTrialReel?: boolean;
}): Promise<string> {
  const containerRes = await input.fetchImpl(
    `${input.graphBase}/${encodeURIComponent(input.igUserId)}/media`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...input.body,
        access_token: input.accessToken,
      }),
    },
  );
  const containerData = (await containerRes.json()) as {
    id?: string;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!containerRes.ok || !containerData.id) {
    if (input.isTrialReel) {
      throw new Error(mapTrialReelContainerError(containerData.error, containerRes.status));
    }
    throw new Error(
      containerData.error?.message ?? `Erro ao criar container Meta API: HTTP ${containerRes.status}`,
    );
  }
  return containerData.id;
}

/**
 * Publicador seguro da Meta Graph API (v27.0).
 * Invariante crítica de segurança (AI-SPEC.md):
 * JAMAIS publica na conta do usuário sem `approved_by_human === true`.
 */
export async function metaPublishTool(
  params: MetaPublishParams,
  deps: MetaPublishDeps,
): Promise<MetaPublishResult> {
  if (params.approved_by_human !== true) {
    throw new Error(
      "BLOQUEIO DE SEGURANÇA: A publicação oficial na Meta Graph API requer aprovação humana explícita (approved_by_human = true).",
    );
  }

  const creds = resolveMetaCredentials(deps.vault, deps.nativeStore, params.conta_id);
  const accessToken = creds.accessToken;
  const igUserId = creds.accountId;
  if (!accessToken || !igUserId) {
    throw new Error(
      "Credenciais Meta (instagram_access_token/META_ACCESS_TOKEN ou instagram_business_account_id/META_IG_USER_ID) ausentes no Cofre de Segredos.",
    );
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const graphBase = resolveMetaGraphApiBase();
  const graphVersion = resolveMetaGraphApiVersion();
  const normalizedCaption = normalizeMetaCaption(params.caption);
  const isTrialReel = params.trial_reel === true;
  const trialStrategy: MetaTrialGraduationStrategy =
    params.trial_graduation_strategy === "MANUAL" ? "MANUAL" : "SS_PERFORMANCE";
  let followersCountChecked: number | null | undefined;

  if (isTrialReel) {
    if (params.media_type !== "REELS") {
      throw new Error(
        "CRV-META-TRIAL-TYPE: Trial Reels só são suportados para publicações do tipo REELS (vídeo vertical 9:16).",
      );
    }
    const eligibility = await checkMetaTrialReelEligibility({
      accessToken,
      igUserId,
      fetchImpl: fetchFn,
    });
    if (!eligibility.eligible) {
      throw new Error(
        `${eligibility.error_code ?? "CRV-META-TRIAL-ELIGIBILITY"}: ${eligibility.reason}`,
      );
    }
    followersCountChecked = eligibility.followers_count;
  }

  if (params.media_type === "CAROUSEL") {
    if (!Array.isArray(params.media_urls) || params.media_urls.length < 2 || params.media_urls.length > 10) {
      throw new Error(
        "Publicação CAROUSEL exige entre 2 e 10 itens válidos em media_urls.",
      );
    }
  }

  deps.onProgress?.("hospedando_midia", "Hospedando mídia para publicação no Instagram...");
  const resolvedMedia = await resolveMetaMediaInputs({
    mediaUrls: params.media_urls,
    mediaType: params.media_type,
    workspaceRoot: deps.workspaceRoot ?? process.cwd(),
    publicBaseUrl: deps.publicBaseUrl,
    deliverablePublisher: deps.deliverablePublisher,
    db: deps.db,
    fetchImpl: fetchFn,
    waitForLiveMs: deps.pagesWaitForLiveMs,
    pollIntervalMs: deps.pagesPollIntervalMs,
  });

  const cleanupTokens = resolvedMedia.cleanupTokens;

  try {
    let mainContainerId: string;
    deps.onProgress?.("criando_container", "Criando container de publicação na Meta...");

    if (params.media_type === "CAROUSEL") {
      const childIds: string[] = [];
      for (const item of resolvedMedia.items) {
        if (item.kind !== "public_url") {
          throw new Error("Itens de CAROUSEL devem estar disponíveis via URL HTTPS pública.");
        }
        const childId = await createMetaContainer({
          igUserId,
          accessToken,
          graphBase,
          fetchImpl: fetchFn,
          body: {
            ...(item.isVideo ? { media_type: "VIDEO", video_url: item.url } : { image_url: item.url }),
            is_carousel_item: true,
          },
        });
        await waitForMetaContainerFinished({
          containerId: childId,
          accessToken,
          graphBase,
          fetchImpl: fetchFn,
          maxAttempts: deps.containerPollMaxAttempts,
          pollIntervalMs: deps.containerPollIntervalMs,
        });
        childIds.push(childId);
      }

      mainContainerId = await createMetaContainer({
        igUserId,
        accessToken,
        graphBase,
        fetchImpl: fetchFn,
        body: {
          media_type: "CAROUSEL",
          children: childIds,
          caption: normalizedCaption,
        },
      });
    } else if (params.media_type === "REELS") {
      const firstItem: ResolvedMetaMediaItem = resolvedMedia.items[0]!;
      if (firstItem.kind === "resumable_local") {
        mainContainerId = await createMetaContainer({
          igUserId,
          accessToken,
          graphBase,
          fetchImpl: fetchFn,
          isTrialReel,
          body: {
            media_type: "REELS",
            upload_type: "resumable",
            caption: normalizedCaption,
            ...(isTrialReel ? { trial_params: { graduation_strategy: trialStrategy } } : {}),
          },
        });
        const videoBytes = readFileSync(firstItem.localPath);
        const ruploadUrl = `https://rupload.facebook.com/ig-api-upload/${graphVersion}/${encodeURIComponent(mainContainerId)}`;
        const uploadRes = await fetchFn(ruploadUrl, {
          method: "POST",
          headers: {
            Authorization: `OAuth ${accessToken}`,
            offset: "0",
            file_size: String(videoBytes.byteLength),
            "Content-Type": "application/octet-stream",
          },
          body: new Uint8Array(videoBytes),
        });
        if (!uploadRes.ok) {
          const uploadErr = await uploadRes.text().catch(() => "");
          throw new Error(
            `Falha no upload Resumable do Reel para rupload.facebook.com (HTTP ${uploadRes.status}): ${uploadErr.slice(0, 180)}`,
          );
        }
      } else {
        mainContainerId = await createMetaContainer({
          igUserId,
          accessToken,
          graphBase,
          fetchImpl: fetchFn,
          isTrialReel,
          body: {
            media_type: "REELS",
            video_url: firstItem.url,
            caption: normalizedCaption,
            ...(isTrialReel ? { trial_params: { graduation_strategy: trialStrategy } } : {}),
          },
        });
      }
    } else {
      const firstItem: ResolvedMetaMediaItem = resolvedMedia.items[0]!;
      if (firstItem.kind !== "public_url") {
        throw new Error(`Publicação ${params.media_type} requer URL HTTPS pública válida.`);
      }
      mainContainerId = await createMetaContainer({
        igUserId,
        accessToken,
        graphBase,
        fetchImpl: fetchFn,
        body: {
          image_url: firstItem.url,
          ...(params.media_type === "STORIES" ? { media_type: "STORIES" } : {}),
          ...(params.media_type === "IMAGE" ? { caption: normalizedCaption } : {}),
        },
      });
    }

    deps.onProgress?.("processando_meta", "Aguardando processamento da mídia na Meta...");
    await waitForMetaContainerFinished({
      containerId: mainContainerId,
      accessToken,
      graphBase,
      fetchImpl: fetchFn,
      maxAttempts: deps.containerPollMaxAttempts,
      pollIntervalMs: deps.containerPollIntervalMs,
    });

    deps.onProgress?.("publicando", "Publicando post no Instagram...");
    const publishRes = await fetchFn(
      `${graphBase}/${encodeURIComponent(igUserId)}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creation_id: mainContainerId,
          access_token: accessToken,
        }),
      },
    );
    const publishData = (await publishRes.json()) as {
      id?: string;
      error?: { message?: string };
    };
    if (!publishRes.ok || !publishData.id) {
      throw new Error(
        publishData.error?.message ?? `Erro ao publicar mídia na Meta API: HTTP ${publishRes.status}`,
      );
    }

    const permalink = await fetchMetaPermalink({
      mediaId: publishData.id,
      accessToken,
      graphBase,
      fetchImpl: fetchFn,
    });

    let linkedEditorialId: string | null = null;
    if (params.editorial_post_id && deps.db) {
      const updated = new EditorialCalendarService(deps.db).markPublished(
        params.editorial_post_id,
        publishData.id,
      );
      linkedEditorialId = updated?.id ?? null;
    }

    let firstCommentJobId: string | null = null;
    let firstCommentStatus: MetaFirstCommentStatus | null = null;
    const trimmedFirstComment = params.first_comment?.trim();
    if (trimmedFirstComment && deps.db) {
      const commentService = new MetaFirstCommentService({
        db: deps.db,
        vault: deps.vault,
        nativeStore: deps.nativeStore,
        fetchImpl: fetchFn,
      });
      const job = commentService.enqueueFirstComment({
        mediaId: publishData.id,
        commentText: trimmedFirstComment,
        approvedByHuman: params.first_comment_approved === true,
        delaySeconds: params.first_comment_delay_seconds,
        editorialPostId: params.editorial_post_id ?? null,
        contaId: params.conta_id ?? null,
      });
      firstCommentJobId = job.comment_job_id;
      firstCommentStatus = job.status;
      const effectiveDelay =
        typeof params.first_comment_delay_seconds === "number"
          ? params.first_comment_delay_seconds
          : 30;
      if (params.first_comment_approved === true && effectiveDelay === 0) {
        await commentService.dispatchDueComments();
        const refreshed = commentService.getCommentJob(job.comment_job_id);
        if (refreshed) {
          firstCommentStatus = refreshed.status;
        }
      }
    }

    return {
      published: true,
      media_id: publishData.id,
      permalink,
      ...(linkedEditorialId ? { editorial_post_id: linkedEditorialId } : {}),
      ...(isTrialReel
        ? {
            is_trial_reel: true,
            trial_graduation_strategy: trialStrategy,
            followers_count_checked: followersCountChecked ?? null,
          }
        : {}),
      ...(firstCommentJobId
        ? {
            first_comment_job_id: firstCommentJobId,
            first_comment_status: firstCommentStatus,
          }
        : {}),
    };
  } finally {
    for (const tok of cleanupTokens) {
      revokeHostedPublicMediaToken(tok);
    }
  }
}
