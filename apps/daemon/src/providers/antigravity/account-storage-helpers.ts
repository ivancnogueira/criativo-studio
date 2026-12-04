import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ContaProvedorInfo,
  ModeloProvedorInfo,
  PoolEstrategiaContas,
} from "@criativo/contracts";
import type { CriativoDatabase } from "../../database/client.ts";
import type { AcpDiscoveredModel } from "../antigravity-acp-service.ts";
import type {
  DiscoveredTokenEntry,
  StudioAccountRecord,
  TokenFilePayload,
} from "./live-types.ts";
import { safeReadJson } from "./model-filter-helpers.ts";
import { sortSupportedEfforts } from "./quota-helpers.ts";

export interface AntigravityStudioPoolOverride {
  habilitado?: boolean;
  contas_excluidas?: string[];
  conta_em_uso?: string | null;
  estrategia?: PoolEstrategiaContas;
}

export interface CachedSnapshotRecord {
  contas?: ContaProvedorInfo[];
  modelos?: ModeloProvedorInfo[];
  defaultModelId?: string | null;
  imageGenerationModelIds?: string[];
}

export function persistDiscoveredAcpModelsToDisk(
  geminiDir: string,
  models: AcpDiscoveredModel[],
  defaultModelId: string | null
): void {
  try {
    if (!models || models.length === 0) return;
    const acpDir = join(resolve(geminiDir), "antigravity-acp");
    mkdirSync(acpDir, { recursive: true });
    writeFileSync(
      join(acpDir, "acp-discovered-models.json"),
      JSON.stringify(
        {
          models,
          defaultModelId,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    );
  } catch {
    // ignora erro ao gravar cache em disco
  }
}

export function loadDiscoveredAcpModelsFromDisk(
  geminiDir: string
): { models: AcpDiscoveredModel[]; defaultModelId: string | null } | null {
  const filePath = join(resolve(geminiDir), "antigravity-acp", "acp-discovered-models.json");
  const parsed = safeReadJson<{
    models?: AcpDiscoveredModel[];
    defaultModelId?: string | null;
  }>(filePath);
  if (!parsed || !Array.isArray(parsed.models) || parsed.models.length === 0) {
    return null;
  }
  return {
    models: parsed.models,
    defaultModelId: parsed.defaultModelId ?? null,
  };
}

export function readAntigravityStudioRecords(db?: CriativoDatabase): {
  accounts: StudioAccountRecord[];
  poolOverride?: AntigravityStudioPoolOverride;
} {
  if (!db) return { accounts: [] };
  try {
    const rowAcc = db.connection
      .prepare(`SELECT valor_json FROM projecao_studio_config WHERE chave = 'antigravity_contas_studio';`)
      .get() as { valor_json: string } | undefined;
    const rowPool = db.connection
      .prepare(`SELECT valor_json FROM projecao_studio_config WHERE chave = 'antigravity_pool';`)
      .get() as { valor_json: string } | undefined;

    const parsedAcc = rowAcc ? (JSON.parse(rowAcc.valor_json) as StudioAccountRecord[]) : [];
    const parsedPool = rowPool ? (JSON.parse(rowPool.valor_json) as AntigravityStudioPoolOverride) : undefined;

    return { accounts: Array.isArray(parsedAcc) ? parsedAcc : [], poolOverride: parsedPool };
  } catch {
    return { accounts: [] };
  }
}

export function writeAntigravityStudioRecords(db: CriativoDatabase | undefined, accounts: StudioAccountRecord[]): void {
  if (!db) return;
  db.connection
    .prepare(
      `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
       VALUES ('antigravity_contas_studio', ?, ?)
       ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;`
    )
    .run(JSON.stringify(accounts), new Date().toISOString());
}

export function writeAntigravityPoolSettings(
  db: CriativoDatabase | undefined,
  patch: AntigravityStudioPoolOverride
): void {
  if (!db) return;
  const { poolOverride } = readAntigravityStudioRecords(db);
  const next = {
    habilitado: patch.habilitado ?? poolOverride?.habilitado ?? true,
    contas_excluidas: patch.contas_excluidas ?? poolOverride?.contas_excluidas ?? [],
    conta_em_uso: patch.conta_em_uso !== undefined ? patch.conta_em_uso : poolOverride?.conta_em_uso ?? null,
    estrategia: patch.estrategia ?? poolOverride?.estrategia ?? "fill_first",
  };
  db.connection
    .prepare(
      `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
       VALUES ('antigravity_pool', ?, ?)
       ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;`
    )
    .run(JSON.stringify(next), new Date().toISOString());
}

export function writeAntigravityLastSnapshotCache(
  db: CriativoDatabase | undefined,
  data: {
    contas: ContaProvedorInfo[];
    modelos: ModeloProvedorInfo[];
    defaultModelId: string | null;
    imageGenerationModelIds: string[];
  }
): void {
  if (!db) return;
  try {
    db.connection
      .prepare(
        `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
         VALUES ('antigravity_last_snapshot', ?, ?)
         ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;`
      )
      .run(JSON.stringify(data), new Date().toISOString());
  } catch {
    // ignora erro ao gravar cache local
  }
}

export function readAntigravityLastSnapshotCache(db?: CriativoDatabase): CachedSnapshotRecord | null {
  if (!db) return null;
  try {
    const row = db.connection
      .prepare(`SELECT valor_json FROM projecao_studio_config WHERE chave = 'antigravity_last_snapshot';`)
      .get() as { valor_json: string } | undefined;
    return row ? (JSON.parse(row.valor_json) as CachedSnapshotRecord) : null;
  } catch {
    return null;
  }
}

export function deduplicateAntigravityModels(models: ModeloProvedorInfo[]): ModeloProvedorInfo[] {
  const byLabel = new Map<string, ModeloProvedorInfo>();
  for (const m of models) {
    const key = `${m.rotulo.trim().toLowerCase()}::${m.grupo_cota ?? ""}`;
    const existing = byLabel.get(key);
    if (!existing) {
      byLabel.set(key, { ...m });
      continue;
    }
    const existingScore =
      (existing.padrao ? 4 : 0) +
      (existing.id.includes("-xhigh") ? 3 : existing.id.includes("-high") ? 2 : existing.id.includes("-medium") ? 1 : 0);
    const nextScore =
      (m.padrao ? 4 : 0) + (m.id.includes("-xhigh") ? 3 : m.id.includes("-high") ? 2 : m.id.includes("-medium") ? 1 : 0);
    const mergedEfforts = sortSupportedEfforts([
      ...(existing.esforcos_suportados ?? []),
      ...(m.esforcos_suportados ?? []),
    ]);

    if (nextScore > existingScore) {
      byLabel.set(key, {
        ...m,
        padrao: Boolean(existing.padrao || m.padrao),
        suporta_imagem: Boolean(existing.suporta_imagem || m.suporta_imagem),
        esforcos_suportados: mergedEfforts,
      });
    } else {
      existing.padrao = Boolean(existing.padrao || m.padrao);
      existing.suporta_imagem = Boolean(existing.suporta_imagem || m.suporta_imagem);
      existing.esforcos_suportados = mergedEfforts;
      if (
        typeof m.restante_percentual === "number" &&
        (existing.restante_percentual === null ||
          existing.restante_percentual === undefined ||
          m.restante_percentual > existing.restante_percentual)
      ) {
        existing.restante_percentual = m.restante_percentual;
      }
    }
  }
  return [...byLabel.values()].sort((a, b) => {
    if (a.padrao && !b.padrao) return -1;
    if (!a.padrao && b.padrao) return 1;
    return a.rotulo.localeCompare(b.rotulo, "pt-BR");
  });
}

export function discoverAntigravityTokenEntries(db?: CriativoDatabase): {
  entries: DiscoveredTokenEntry[];
  poolOverride?: AntigravityStudioPoolOverride;
} {
  const { accounts, poolOverride } = readAntigravityStudioRecords(db);
  const entries: DiscoveredTokenEntry[] = [];
  const seenEmails = new Set<string>();

  for (const acc of accounts) {
    if (!acc.geminiDir) continue;
    const absDir = resolve(acc.geminiDir);
    const tokenPath = join(absDir, "antigravity-acp", "antigravity-oauth-token");
    if (!existsSync(tokenPath)) continue;

    const payload = safeReadJson<TokenFilePayload>(tokenPath);
    const email = payload?.id_token_email?.trim() || acc.email || null;
    if (email) {
      const lowerEmail = email.toLowerCase();
      if (seenEmails.has(lowerEmail)) continue;
      seenEmails.add(lowerEmail);
    }

    const accessToken = payload?.token?.access_token?.trim() || null;
    const expiryIso = payload?.token?.expiry ?? null;
    const expiryMs = expiryIso ? Date.parse(expiryIso) : Number.NaN;
    const tokenValid = Boolean(accessToken && (!expiryIso || expiryMs > Date.now() + 60_000));

    entries.push({
      id: acc.id,
      label: acc.label ?? null,
      geminiDir: absDir,
      tokenPath,
      email,
      accessToken,
      hasRefreshToken: Boolean(payload?.token?.refresh_token?.trim()),
      expiryIso,
      tokenValid,
    });
  }

  return { entries, poolOverride };
}

export function writeManualAntigravityTokenFile(params: {
  geminiDir: string;
  email: string;
  accessToken: string;
  refreshToken?: string;
  expiry: string;
}): void {
  const acpDir = join(params.geminiDir, "antigravity-acp");
  mkdirSync(acpDir, { recursive: true });
  writeFileSync(
    join(acpDir, "antigravity-oauth-token"),
    JSON.stringify(
      {
        token: {
          access_token: params.accessToken.trim(),
          token_type: "Bearer",
          refresh_token: params.refreshToken?.trim() || "",
          expiry: params.expiry,
        },
        auth_method: "consumer",
        id_token_email: params.email.trim(),
      },
      null,
      2
    ),
    "utf8"
  );
}
