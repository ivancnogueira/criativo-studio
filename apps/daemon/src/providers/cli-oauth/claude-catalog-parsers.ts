import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { GrupoCotaConta, ModeloProvedorInfo } from "@criativo/contracts";
import { buildDualWindowQuotaGroup } from "../provider-quota-utils.ts";
import { mapEffortList } from "./cli-types-and-helpers.ts";

export interface RawClaudeInitModel {
  value?: string;
  resolvedModel?: string;
  displayName?: string;
  description?: string;
  supportedEffortLevels?: string[];
  supportsEffort?: boolean;
}

export interface RawClaudeUsageWindow {
  utilization?: number | null;
  percent?: number | null;
  resets_at?: string | number | null;
  resetsAt?: string | number | null;
}

export interface RawClaudeUsageLimits {
  five_hour?: RawClaudeUsageWindow | null;
  seven_day?: RawClaudeUsageWindow | null;
  seven_day_opus?: RawClaudeUsageWindow | null;
  seven_day_sonnet?: RawClaudeUsageWindow | null;
}

export interface RawClaudeUsageResponse extends RawClaudeUsageLimits {
  rate_limits_available?: boolean;
  rate_limits?: RawClaudeUsageLimits | null;
  subscription_type?: string | null;
}

export interface ClaudeCatalogModelEntry {
  id: string;
  name: string;
  shortName: string | null;
  section: string | null;
  effortLevels: string[];
  supportsImages: boolean;
}

export interface ClaudeCachedCatalog {
  defaultModelId: string | null;
  models: Map<string, ClaudeCatalogModelEntry>;
  orderedMainModels: ClaudeCatalogModelEntry[];
}

interface RawCatalogFileShape {
  catalog?: {
    config?: {
      models?: Array<{
        id?: string;
        name?: string;
        short_name?: string;
        section?: string;
        capabilities?: { mm_images?: boolean };
        runtime?: { effort_levels?: string[]; capabilities?: string[] };
      }>;
    };
    state?: {
      model?: string;
    };
  };
}

const PLAN_LABELS: Record<string, string> = {
  pro: "Claude Pro",
  max: "Claude Max",
  team: "Claude Team",
  enterprise: "Claude Enterprise",
  free: "Claude Free",
};

/**
 * Converte `subscriptionType` ou `billingType` do Claude em rótulo legível ao usuário,
 * evitando expor identificadores internos como `stripe_subscription`.
 */
export function formatClaudeSubscriptionPlan(
  rawSub?: string | null,
  rawBilling?: string | null,
): string | null {
  const cleanSub = typeof rawSub === "string" ? rawSub.trim() : "";
  if (cleanSub) {
    const mapped = PLAN_LABELS[cleanSub.toLowerCase()];
    if (mapped) return mapped;
    if (/^claude\s+/i.test(cleanSub)) return cleanSub;
    if (!/stripe_subscription/i.test(cleanSub)) {
      return `Claude ${cleanSub.charAt(0).toUpperCase()}${cleanSub.slice(1)}`;
    }
  }
  const cleanBill = typeof rawBilling === "string" ? rawBilling.trim() : "";
  if (cleanBill) {
    if (/stripe_subscription/i.test(cleanBill)) return "Claude.ai";
    const mappedBill = PLAN_LABELS[cleanBill.toLowerCase()];
    if (mappedBill) return mappedBill;
    return cleanBill;
  }
  return null;
}

/**
 * Formata o nome exibido de um modelo Claude preservando a família e versão real
 * a partir do catálogo oficial, descrição do CLI, `displayName` ou identificador.
 */
export function formatClaudeModelLabel(params: {
  id: string;
  displayName?: string | null;
  description?: string | null;
  catalogName?: string | null;
}): string {
  const catName = params.catalogName?.trim();
  if (catName) {
    return /^claude\b/i.test(catName) ? catName : `Claude ${catName}`;
  }

  const desc = params.description?.trim() ?? "";
  const descMatch = desc.match(/\b(Opus|Sonnet|Haiku|Fable)\s+(\d+(?:\.\d+)?)\b/i);
  if (descMatch) {
    const family =
      descMatch[1].charAt(0).toUpperCase() + descMatch[1].slice(1).toLowerCase();
    return `Claude ${family} ${descMatch[2]}`;
  }

  const disp = params.displayName?.trim() ?? "";
  if (disp && disp.toLowerCase() !== "default (recommended)" && /\d/.test(disp)) {
    return /^claude\b/i.test(disp) ? disp : `Claude ${disp}`;
  }

  const stripped = params.id
    .trim()
    .replace(/\[1m\]$/i, "")
    .replace(/-20\d{6}$/, "")
    .replace(/-latest$/i, "");
  const parts = stripped.split("-").filter(Boolean);
  if (parts[0]?.toLowerCase() === "claude" && parts.length >= 2) {
    const rest = parts.slice(1);
    const familyIdx = rest.findIndex((p) =>
      /^(opus|sonnet|haiku|fable)$/i.test(p),
    );
    if (familyIdx === 0 && rest.length >= 2 && rest.slice(1).every((p) => /^\d+$/.test(p))) {
      const fam = rest[0].charAt(0).toUpperCase() + rest[0].slice(1).toLowerCase();
      return `Claude ${fam} ${rest.slice(1).join(".")}`;
    }
    if (familyIdx > 0 && rest.slice(0, familyIdx).every((p) => /^\d+$/.test(p))) {
      const fam =
        rest[familyIdx].charAt(0).toUpperCase() + rest[familyIdx].slice(1).toLowerCase();
      return `Claude ${rest.slice(0, familyIdx).join(".")} ${fam}`;
    }
    if (familyIdx === 0 && rest.length === 1) {
      const fam = rest[0].charAt(0).toUpperCase() + rest[0].slice(1).toLowerCase();
      return `Claude ${fam}`;
    }
  }

  if (disp && disp.toLowerCase() !== "default (recommended)") {
    return /^claude\b/i.test(disp) ? disp : `Claude ${disp}`;
  }
  return params.id.trim();
}

/**
 * Lê o cache oficial `<configDir>/cache/model-catalog/*-cc.json` mantido pelo Claude CLI
 * para enriquecer nomes completos, esforços suportados e modelo padrão.
 */
export function readClaudeCachedCatalog(
  configDir: string | null,
): ClaudeCachedCatalog | null {
  if (!configDir) return null;
  const catalogDir = join(configDir, "cache", "model-catalog");
  if (!existsSync(catalogDir)) return null;

  try {
    const candidates = readdirSync(catalogDir)
      .filter((name) => name.endsWith(".json") && !name.endsWith(".headless-failed.json"))
      .map((name) => {
        const fullPath = join(catalogDir, name);
        return { fullPath, mtimeMs: statSync(fullPath).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    if (candidates.length === 0) return null;

    const raw = JSON.parse(readFileSync(candidates[0].fullPath, "utf8")) as RawCatalogFileShape;
    const rawModels = raw.catalog?.config?.models;
    if (!Array.isArray(rawModels)) return null;

    const models = new Map<string, ClaudeCatalogModelEntry>();
    const orderedMainModels: ClaudeCatalogModelEntry[] = [];
    for (const m of rawModels) {
      const id = typeof m.id === "string" ? m.id.trim().replace(/\[1m\]$/i, "") : "";
      if (!id || models.has(id)) continue;
      const caps = m.runtime?.capabilities ?? [];
      const supportsImages =
        typeof m.capabilities?.mm_images === "boolean"
          ? m.capabilities.mm_images
          : caps.length === 0 || caps.includes("mm_images");
      const entry: ClaudeCatalogModelEntry = {
        id,
        name: typeof m.name === "string" && m.name.trim() ? m.name.trim() : id,
        shortName: typeof m.short_name === "string" ? m.short_name.trim() : null,
        section: typeof m.section === "string" ? m.section.trim() : null,
        effortLevels: Array.isArray(m.runtime?.effort_levels)
          ? m.runtime.effort_levels.filter((e): e is string => typeof e === "string")
          : [],
        supportsImages,
      };
      models.set(id, entry);
      if (entry.section === "main") {
        orderedMainModels.push(entry);
      }
    }

    const defaultModelId =
      typeof raw.catalog?.state?.model === "string" && raw.catalog.state.model.trim()
        ? raw.catalog.state.model.trim().replace(/\[1m\]$/i, "")
        : null;

    return { defaultModelId, models, orderedMainModels };
  } catch {
    return null;
  }
}

function modelSupportsImagesClaude(id: string, catalogEntry?: ClaudeCatalogModelEntry): boolean {
  if (catalogEntry) return catalogEntry.supportsImages;
  const lower = id.toLowerCase();
  if (/claude-(?:opus|sonnet|haiku|fable)-(?:4|5|6|7)/i.test(lower)) return true;
  if (/claude-3-(?:5|7)/i.test(lower)) return true;
  return lower.includes("claude");
}

/**
 * Converte a lista bruta `initialize.models` do Claude CLI para `ModeloProvedorInfo[]`,
 * mesclando aliases duplicados (`default` + `opus`) e aplicando versões reais.
 */
export function mapClaudeInitializeModelsToInfo(
  rawList: RawClaudeInitModel[],
  options: {
    configDir: string | null;
    catalog?: ClaudeCachedCatalog | null;
  },
): ModeloProvedorInfo[] {
  const catalog = options.catalog ?? readClaudeCachedCatalog(options.configDir);

  interface MergedRaw {
    id: string;
    isDefault: boolean;
    displayName: string | null;
    description: string | null;
    efforts: Set<string>;
  }

  const mergedOrder: string[] = [];
  const mergedMap = new Map<string, MergedRaw>();

  for (const item of rawList) {
    const id = (item.resolvedModel?.trim() || item.value?.trim() || "").replace(/\[1m\]$/i, "");
    if (!id) continue;
    const isDefaultItem = item.value?.trim().toLowerCase() === "default";
    const disp = item.displayName?.trim() || null;
    const isGenericDefaultName = disp?.toLowerCase() === "default (recommended)";
    const desc = item.description?.trim() || null;
    const isGenericDefaultDesc = Boolean(desc && /^use the default model/i.test(desc));

    const existing = mergedMap.get(id);
    if (!existing) {
      mergedOrder.push(id);
      mergedMap.set(id, {
        id,
        isDefault: isDefaultItem,
        displayName: disp && !isGenericDefaultName ? disp : null,
        description: desc,
        efforts: new Set(item.supportedEffortLevels ?? []),
      });
    } else {
      if (isDefaultItem) existing.isDefault = true;
      if (disp && !isGenericDefaultName) {
        existing.displayName = disp;
      }
      if (desc && (!isGenericDefaultDesc || !existing.description)) {
        existing.description = desc;
      }
      for (const eff of item.supportedEffortLevels ?? []) {
        existing.efforts.add(eff);
      }
    }
  }

  if (mergedOrder.length === 0 && catalog && catalog.orderedMainModels.length > 0) {
    return catalog.orderedMainModels.map((entry, idx) => ({
      id: entry.id,
      rotulo: formatClaudeModelLabel({ id: entry.id, catalogName: entry.name }),
      padrao: catalog.defaultModelId ? entry.id === catalog.defaultModelId : idx === 0,
      suporta_imagem: entry.supportsImages,
      esforcos_suportados: mapEffortList(entry.effortLevels),
      descoberto_em_conta: Boolean(options.configDir),
    }));
  }

  const mapped: ModeloProvedorInfo[] = [];
  for (const id of mergedOrder) {
    const rec = mergedMap.get(id)!;
    const catEntry = catalog?.models.get(id);
    const effortSource =
      rec.efforts.size > 0
        ? Array.from(rec.efforts)
        : (catEntry?.effortLevels ?? []);
    mapped.push({
      id,
      rotulo: formatClaudeModelLabel({
        id,
        displayName: rec.displayName,
        description: rec.description,
        catalogName: catEntry?.name,
      }),
      padrao: rec.isDefault,
      suporta_imagem: modelSupportsImagesClaude(id, catEntry),
      esforcos_suportados: mapEffortList(effortSource),
      descoberto_em_conta: Boolean(options.configDir),
    });
  }

  if (mapped.length > 0 && !mapped.some((m) => m.padrao)) {
    const byCatalogDefault = catalog?.defaultModelId
      ? mapped.find((m) => m.id === catalog.defaultModelId)
      : undefined;
    if (byCatalogDefault) byCatalogDefault.padrao = true;
    else mapped[0].padrao = true;
  }

  return mapped;
}

function parseUsageResetIso(value: string | number | null | undefined): string | null {
  if (typeof value === "string") {
    const clean = value.trim();
    if (!clean) return null;
    const parsed = Date.parse(clean);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 100_000_000_000 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  return null;
}

function extractWindowMetrics(
  win: RawClaudeUsageWindow | null | undefined,
): { remaining: number; resetIso: string | null } | null {
  if (!win || typeof win !== "object") return null;
  const rawUsed =
    typeof win.utilization === "number"
      ? win.utilization
      : typeof win.percent === "number"
        ? win.percent
        : null;
  if (rawUsed === null || !Number.isFinite(rawUsed) || rawUsed < 0) return null;
  const remaining = Math.max(0, Math.min(100, 100 - rawUsed));
  const resetIso = parseUsageResetIso(win.resets_at ?? win.resetsAt ?? null);
  return { remaining, resetIso };
}

/**
 * Converte a resposta de `get_usage` ou `/api/oauth/usage` em `GrupoCotaConta[]`
 * (janela de 5h e janela semanal, incluindo limites específicos por família quando enviados).
 */
export function parseClaudeUsageLimitsToGroups(
  payload: RawClaudeUsageResponse | null | undefined,
): GrupoCotaConta[] {
  if (!payload || typeof payload !== "object") return [];
  if (payload.rate_limits_available === false) return [];

  const limits: RawClaudeUsageLimits =
    payload.rate_limits && typeof payload.rate_limits === "object"
      ? payload.rate_limits
      : payload;

  const fiveHour = extractWindowMetrics(limits.five_hour);
  const sevenDay = extractWindowMetrics(limits.seven_day);
  const sevenDayOpus = extractWindowMetrics(limits.seven_day_opus);
  const sevenDaySonnet = extractWindowMetrics(limits.seven_day_sonnet);

  const primaryWeekly = sevenDay ?? sevenDaySonnet ?? sevenDayOpus;
  const groups: GrupoCotaConta[] = [];

  const mainGroup = buildDualWindowQuotaGroup({
    nome: "Claude",
    fiveHourRemaining: fiveHour?.remaining ?? null,
    fiveHourResetIso: fiveHour?.resetIso ?? null,
    weeklyRemaining: primaryWeekly?.remaining ?? null,
    weeklyResetIso: primaryWeekly?.resetIso ?? null,
  });
  if (mainGroup) {
    groups.push(mainGroup);
  }

  if (sevenDay && sevenDayOpus) {
    const opusGroup = buildDualWindowQuotaGroup({
      nome: "Claude Opus",
      weeklyRemaining: sevenDayOpus.remaining,
      weeklyResetIso: sevenDayOpus.resetIso,
    });
    if (opusGroup) groups.push(opusGroup);
  }
  if (sevenDay && sevenDaySonnet) {
    const sonnetGroup = buildDualWindowQuotaGroup({
      nome: "Claude Sonnet",
      weeklyRemaining: sevenDaySonnet.remaining,
      weeklyResetIso: sevenDaySonnet.resetIso,
    });
    if (sonnetGroup) groups.push(sonnetGroup);
  }

  return groups;
}
