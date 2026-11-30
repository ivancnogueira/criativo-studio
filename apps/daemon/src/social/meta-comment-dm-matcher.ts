import type { CommentDmRule, CommentHideRules } from "@criativo/contracts";

export interface IncomingCommentEvent {
  contaId: string;
  commentId: string;
  mediaId: string;
  mediaCreatedAt?: string | null;
  parentId?: string | null;
  senderIgId: string;
  senderUsername?: string | null;
  text: string;
  timestamp: string;
  isLive?: boolean;
  sourceMode: "polling" | "direct_webhook" | "painel_relay" | "dry_run";
}

export interface CommentMatchEvaluation {
  matched: boolean;
  rule: CommentDmRule | null;
  skipReason: string | null;
  isCommentReply: boolean;
  livePrivateReplyOnly: boolean;
}

const DEFAULT_ACCOUNT_ALIASES = new Set(["", "principal", "default"]);

/**
 * Normaliza aliases da conta padrão (`null`, `""`, `"principal"`, `"default"`)
 * para `"principal"`, mantendo contas explícitas nomeadas estritamente isoladas.
 */
export function normalizeMetaAccountScope(contaId?: string | null): string {
  const raw = String(contaId ?? "").trim();
  if (DEFAULT_ACCOUNT_ALIASES.has(raw.toLowerCase())) {
    return "principal";
  }
  return raw;
}

export function matchesMetaAccountScope(
  ruleContaId: string | null | undefined,
  eventContaId: string | null | undefined,
  activeDefaultAccountNumericId?: string | null,
  activeDefaultContaId?: string | null,
): boolean {
  // Regra sem conta específica (`null`/vazio) aplica-se a qualquer conta da instância
  if (ruleContaId === null || ruleContaId === undefined || ruleContaId.trim() === "") {
    return true;
  }
  const normRule = normalizeMetaAccountScope(ruleContaId);
  const normEvent = normalizeMetaAccountScope(eventContaId);
  if (normRule === normEvent) return true;
  const defaultAliases = new Set<string>(["principal"]);
  if (activeDefaultAccountNumericId?.trim()) defaultAliases.add(activeDefaultAccountNumericId.trim());
  if (activeDefaultContaId?.trim()) defaultAliases.add(normalizeMetaAccountScope(activeDefaultContaId));
  if (defaultAliases.has(normRule) && defaultAliases.has(normEvent)) {
    return true;
  }
  return false;
}

export function normalizeTriggerText(input: string): string {
  return String(input ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function detectIsCommentReply(event: Pick<IncomingCommentEvent, "parentId" | "mediaId">): boolean {
  const parent = event.parentId?.trim();
  if (!parent) return false;
  return parent !== event.mediaId.trim();
}

function matchesScope(rule: CommentDmRule, event: IncomingCommentEvent): boolean {
  if (rule.post_scope === "specific_posts") {
    return rule.target_media_ids.includes(event.mediaId);
  }
  if (rule.post_scope === "future_posts_only") {
    if (!event.mediaCreatedAt) return false;
    return Date.parse(event.mediaCreatedAt) >= Date.parse(rule.criado_em);
  }
  return true;
}

function matchesKeywords(rule: CommentDmRule, normalizedText: string): boolean {
  if (rule.match_mode === "any") {
    return normalizedText.length > 0;
  }
  const cleanKeywords = rule.keywords
    .map(normalizeTriggerText)
    .filter((k) => k.length > 0);
  if (cleanKeywords.length === 0) return false;

  if (rule.match_mode === "exact") {
    return cleanKeywords.some((k) => normalizedText === k);
  }
  return cleanKeywords.some((k) => normalizedText.includes(k));
}

function matchesNegativeKeyword(rule: CommentDmRule, normalizedText: string): boolean {
  return rule.negative_keywords
    .map(normalizeTriggerText)
    .filter((k) => k.length > 0)
    .some((neg) => normalizedText.includes(neg));
}

/**
 * Avalia regras ordenadas para um comentário normalizado, protegendo conta, respostas,
 * lives, exclusões negativas e escopo de mídia.
 */
export function evaluateCommentTrigger(
  event: IncomingCommentEvent,
  rules: CommentDmRule[],
  options?: {
    ignoreInactive?: boolean;
    activeDefaultAccountId?: string | null;
    activeDefaultContaId?: string | null;
  }
): CommentMatchEvaluation {
  const isCommentReply = detectIsCommentReply(event);
  const normalizedText = normalizeTriggerText(event.text);
  let lastReason: string | null = "no_rule_matched";

  const scopedRules = rules.filter((r) => {
    if (r.deleted_at) return false;
    if ((r.trigger_type ?? "comment") !== "comment") return false;
    if (options?.ignoreInactive !== true && !r.ativo) return false;
    if (
      !matchesMetaAccountScope(
        r.conta_id,
        event.contaId,
        options?.activeDefaultAccountId,
        options?.activeDefaultContaId,
      )
    ) {
      return false;
    }
    return true;
  });

  if (scopedRules.length === 0) {
    return {
      matched: false,
      rule: null,
      skipReason: "no_active_rule_for_account",
      isCommentReply,
      livePrivateReplyOnly: false,
    };
  }

  for (const rule of scopedRules) {
    if (isCommentReply && !rule.include_comment_replies) {
      lastReason = "comment_reply_ignored";
      continue;
    }
    if (event.isLive && !rule.allow_live_comments) {
      lastReason = "live_comment_disabled";
      continue;
    }
    if (!matchesScope(rule, event)) {
      lastReason = "media_out_of_scope";
      continue;
    }
    if (matchesNegativeKeyword(rule, normalizedText)) {
      lastReason = "negative_keyword_matched";
      continue;
    }
    if (!matchesKeywords(rule, normalizedText)) {
      lastReason = "keyword_not_matched";
      continue;
    }

    return {
      matched: true,
      rule,
      skipReason: null,
      isCommentReply,
      livePrivateReplyOnly: Boolean(event.isLive),
    };
  }

  return {
    matched: false,
    rule: null,
    skipReason: lastReason,
    isCommentReply,
    livePrivateReplyOnly: false,
  };
}

export interface DmOrStoryTriggerEvent {
  contaId: string;
  text?: string | null;
  isStoryReply?: boolean;
  isStoryMention?: boolean;
}

/**
 * Avalia novos gatilhos fora de comentário seguindo precedência estrita:
 * 1) story_mention / story_reply -> 2) dm_keyword -> 3) default_reply.
 */
export function evaluateDmOrStoryTrigger(
  event: DmOrStoryTriggerEvent,
  rules: CommentDmRule[],
  options?: {
    ignoreInactive?: boolean;
    activeDefaultAccountId?: string | null;
    activeDefaultContaId?: string | null;
  },
): { matched: boolean; rule: CommentDmRule | null; skipReason: string | null } {
  const normalizedText = normalizeTriggerText(event.text ?? "");
  const scoped = rules.filter((r) => {
    if (r.deleted_at) return false;
    if (options?.ignoreInactive !== true && !r.ativo) return false;
    return matchesMetaAccountScope(
      r.conta_id,
      event.contaId,
      options?.activeDefaultAccountId,
      options?.activeDefaultContaId,
    );
  });

  if (event.isStoryMention) {
    const mentionRule = scoped.find((r) => r.trigger_type === "story_mention");
    if (mentionRule) return { matched: true, rule: mentionRule, skipReason: null };
  }

  if (event.isStoryReply) {
    for (const rule of scoped.filter((r) => r.trigger_type === "story_reply")) {
      if (matchesNegativeKeyword(rule, normalizedText)) continue;
      if (rule.match_mode === "any" || matchesKeywords(rule, normalizedText)) {
        return { matched: true, rule, skipReason: null };
      }
    }
  }

  if (normalizedText.length > 0) {
    for (const rule of scoped.filter((r) => r.trigger_type === "dm_keyword")) {
      if (matchesNegativeKeyword(rule, normalizedText)) continue;
      if (matchesKeywords(rule, normalizedText)) {
        return { matched: true, rule, skipReason: null };
      }
    }
  }

  const defaultRule = scoped.find((r) => r.trigger_type === "default_reply");
  if (defaultRule) {
    return { matched: true, rule: defaultRule, skipReason: null };
  }

  return { matched: false, rule: null, skipReason: "no_dm_or_story_rule_matched" };
}

/**
 * Avalia regras de ocultação automática de comentários (regex lineares anti-ReDoS).
 */
export function shouldHideComment(
  text: string,
  hideRules?: CommentHideRules | null,
  replied = false,
): { shouldHide: boolean; reason: string | null } {
  if (!hideRules || !hideRules.enabled) return { shouldHide: false, reason: null };
  if (hideRules.hide_all) return { shouldHide: true, reason: "hide_all" };
  if (hideRules.hide_after_reply && replied) return { shouldHide: true, reason: "hide_after_reply" };

  const raw = String(text ?? "");
  if (hideRules.hide_links) {
    const lower = raw.toLowerCase();
    if (
      lower.includes("http://") ||
      lower.includes("https://") ||
      lower.includes("www.") ||
      /\b[a-z0-9-]{2,}\.(?:com|com\.br|net|org|io|me|ly|app|site|shop|link)\b/.test(lower)
    ) {
      return { shouldHide: true, reason: "hide_links" };
    }
  }

  if (hideRules.hide_phones) {
    const runs = raw.match(/\d[\d\s().-]{6,18}\d/g) ?? [];
    for (const run of runs) {
      const digits = run.replace(/\D/g, "");
      if (digits.length >= 8 && digits.length <= 15) {
        return { shouldHide: true, reason: "hide_phones" };
      }
    }
  }

  if (hideRules.hide_keywords && hideRules.hide_keywords.length > 0) {
    const norm = normalizeTriggerText(raw);
    const hit = hideRules.hide_keywords
      .map(normalizeTriggerText)
      .filter(Boolean)
      .find((kw) => norm.includes(kw));
    if (hit) return { shouldHide: true, reason: `hide_keyword:${hit}` };
  }

  return { shouldHide: false, reason: null };
}
