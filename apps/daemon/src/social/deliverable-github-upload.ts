import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import type { DeliverableSourceType, PublicDeliverableRecord } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { McpServerStore } from "../mcp/mcp-server-store.ts";
import type { VaultService } from "../vault/vault-service.ts";
import {
  computeGitBlobSha,
  findConnectedGithubMcpToken,
  readGithubPagesConfig,
} from "./deliverable-github-pages-config.ts";

export interface DeliverableGithubStatus {
  connected: boolean;
  ready_for_pages: boolean;
  source: "apps_github" | "vault_legacy" | "none";
  mcp_id: string | null;
  owner: string | null;
  repo: string | null;
  branch: string;
  custom_base_url: string | null;
  preview_base_url: string | null;
}

export interface PublishDeliverableInput {
  titulo: string;
  descricao?: string;
  slug?: string;
  source_type?: DeliverableSourceType;
  local_file_path?: string | null;
  html_content?: string | null;
  generate_pdf?: boolean;
  pdf_orientation?: "portrait" | "landscape";
  external_https_url?: string | null;
  public_base_url?: string | null;
  agente_id?: string | null;
  github_owner?: string | null;
  github_repo?: string | null;
  github_branch?: string | null;
  github_token?: string | null;
  wait_for_live_ms?: number;
  poll_interval_ms?: number;
}

export type PublishedDeliverableResult = PublicDeliverableRecord & {
  live_verified?: boolean;
  propagation_status?: "online" | "propagating" | "not_applicable";
  propagation_wait_ms?: number;
};

const ALLOWED_DELIVERABLE_EXTS = new Set([
  ".pdf",
  ".csv",
  ".docx",
  ".txt",
  ".html",
  ".htm",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".zip",
  ".md",
]);

export function escapeDeliverableHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function sanitizeDeliverableSlug(raw: string): string {
  const clean = String(raw ?? "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || `entregavel-${randomUUID().slice(0, 6)}`;
}

export function mapDeliverableRow(row: Record<string, unknown>): PublicDeliverableRecord {
  return {
    deliverable_id: String(row.deliverable_id),
    slug: String(row.slug),
    titulo: String(row.titulo),
    descricao: String(row.descricao ?? ""),
    source_type: String(row.source_type) as DeliverableSourceType,
    public_https_url: String(row.public_https_url),
    local_artifact_path: row.local_artifact_path ? String(row.local_artifact_path) : null,
    agente_id: row.agente_id ? String(row.agente_id) : null,
    github_repo: row.github_repo ? String(row.github_repo) : null,
    github_commit_sha: row.github_commit_sha ? String(row.github_commit_sha) : null,
    ativo: Number(row.ativo) === 1,
    criado_em: String(row.criado_em),
    atualizado_em: String(row.atualizado_em),
  };
}

export function readConnectorGithubMetaHelper(db: CriativoDatabase): {
  username: string | null;
  defaultRepo: string | null;
} {
  try {
    const row = db.connection
      .prepare("SELECT valor_json FROM projecao_studio_config WHERE chave = 'conector_github_meta' LIMIT 1;")
      .get() as { valor_json?: string } | undefined;
    if (!row?.valor_json) return { username: null, defaultRepo: null };
    const parsed = JSON.parse(row.valor_json) as Record<string, unknown>;
    return {
      username: typeof parsed.username === "string" && parsed.username.trim() ? parsed.username.trim() : null,
      defaultRepo:
        typeof parsed.defaultRepo === "string" && parsed.defaultRepo.trim() ? parsed.defaultRepo.trim() : null,
    };
  } catch {
    return { username: null, defaultRepo: null };
  }
}

export function resolveGithubCredentialsHelper(
  deps: {
    db: CriativoDatabase;
    vault?: VaultService;
    nativeStore?: NativeAppConnectionsStore;
    mcpStore?: McpServerStore;
  },
  overrides?: {
    mcp_id?: string | null;
    github_token?: string | null;
    github_owner?: string | null;
    github_repo?: string | null;
    github_branch?: string | null;
  },
): {
  token: string;
  mcpId: string | null;
  owner: string;
  repo: string;
  branch: string;
  customBaseUrl: string | null;
  source: "apps_github" | "vault_legacy" | "none";
} {
  const { db, vault, nativeStore, mcpStore } = deps;
  const whitelist = readGithubPagesConfig(db);
  const preferredMcpId = overrides?.mcp_id?.trim() || whitelist?.mcp_id || null;
  const mcpMatch = findConnectedGithubMcpToken(mcpStore, preferredMcpId);

  const nativeValues = nativeStore?.getResolvedCredentials("github")?.values ?? {};
  const meta = readConnectorGithubMetaHelper(db);
  const connectorToken = vault?.getSecret("github_token")?.trim() || vault?.getSecret("GITHUB_TOKEN")?.trim() || "";
  const nativeToken =
    nativeValues.GITHUB_TOKEN?.trim() ||
    nativeValues.GITHUB_PERSONAL_ACCESS_TOKEN?.trim() ||
    nativeValues.github_token?.trim() ||
    "";
  const legacyToken = vault?.getSecret("GITHUB_PAGES_TOKEN")?.trim() || "";

  const token = overrides?.github_token?.trim() || mcpMatch.token || nativeToken || connectorToken || legacyToken;
  const source: "apps_github" | "vault_legacy" | "none" =
    mcpMatch.token || nativeToken || connectorToken ? "apps_github" : legacyToken ? "vault_legacy" : "none";

  const hasExplicitLegacyToken = Boolean(overrides?.github_token?.trim());
  if (whitelist?.owner && whitelist?.repo && !hasExplicitLegacyToken) {
    return {
      token,
      mcpId: mcpMatch.mcpId ?? whitelist.mcp_id,
      owner: whitelist.owner,
      repo: whitelist.repo,
      branch: whitelist.branch || "main",
      customBaseUrl: whitelist.custom_base_url,
      source,
    };
  }

  const rawDefaultRepo =
    overrides?.github_repo?.trim() ||
    nativeValues.GITHUB_PAGES_REPO?.trim() ||
    nativeValues.GITHUB_REPO?.trim() ||
    meta.defaultRepo ||
    vault?.getSecret("GITHUB_PAGES_REPO")?.trim() ||
    "";

  let parsedOwnerFromRepo = "";
  let parsedRepoName = rawDefaultRepo;
  if (rawDefaultRepo.includes("/")) {
    const [o, r] = rawDefaultRepo.split("/", 2);
    parsedOwnerFromRepo = (o ?? "").trim();
    parsedRepoName = (r ?? "").trim();
  }

  const owner =
    overrides?.github_owner?.trim() ||
    nativeValues.GITHUB_OWNER?.trim() ||
    nativeValues.GITHUB_USERNAME?.trim() ||
    parsedOwnerFromRepo ||
    meta.username ||
    vault?.getSecret("GITHUB_PAGES_OWNER")?.trim() ||
    "";

  const branch =
    overrides?.github_branch?.trim() ||
    nativeValues.GITHUB_BRANCH?.trim() ||
    vault?.getSecret("GITHUB_PAGES_BRANCH")?.trim() ||
    "main";

  return {
    token,
    mcpId: mcpMatch.mcpId ?? whitelist?.mcp_id ?? null,
    owner,
    repo: parsedRepoName,
    branch,
    customBaseUrl: whitelist?.custom_base_url ?? null,
    source,
  };
}

export function resolveWorkspaceArtifactPath(workspaceRoot: string, rawPath: string): string {
  const resolved = isAbsolute(rawPath) ? resolve(rawPath) : resolve(workspaceRoot, rawPath);
  const rel = relative(workspaceRoot, resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("Caminho do arquivo fora do workspace autorizado.");
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    throw new Error("Arquivo de entregável não encontrado no workspace.");
  }
  const ext = extname(resolved).toLowerCase();
  if (!ALLOWED_DELIVERABLE_EXTS.has(ext)) {
    throw new Error(`Extensão '${ext}' não permitida para publicação pública.`);
  }
  return resolved;
}

export function buildDownloadLandingHtml(input: {
  titulo: string;
  descricao: string;
  assetFileName: string | null;
}): string {
  const safeTitle = escapeDeliverableHtml(input.titulo);
  const safeDesc = escapeDeliverableHtml(input.descricao || "Material disponibilizado para download seguro.");
  const isPdf = Boolean(input.assetFileName && input.assetFileName.toLowerCase().endsWith(".pdf"));
  const encoded = input.assetFileName ? encodeURIComponent(input.assetFileName) : "";
  const actions = input.assetFileName
    ? isPdf
      ? `<div class="actions"><a class="btn" href="./${encoded}" download>Baixar PDF (${escapeDeliverableHtml(input.assetFileName)})</a><a class="btn-sec" href="./${encoded}" target="_blank" rel="noopener">Abrir PDF em tela cheia</a></div><iframe class="preview" src="./${encoded}" title="${safeTitle}"></iframe>`
      : `<div class="actions"><a class="btn" href="./${encoded}" download>Baixar Arquivo (${escapeDeliverableHtml(input.assetFileName)})</a></div>`
    : "";
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0d0d0d;color:#f5f5f5;display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box}.card{max-width:860px;width:100%;background:#18181b;border:1px solid #27272a;border-radius:16px;padding:28px;box-sizing:border-box}h1{margin:0 0 10px;font-size:24px}p{margin:0 0 20px;color:#a1a1aa;line-height:1.6}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:20px}.btn{display:inline-block;background:#31cf76;color:#08120c;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px}.btn-sec{display:inline-block;background:#27272a;color:#f5f5f5;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:10px;border:1px solid #3f3f46}.preview{width:100%;height:70vh;min-height:420px;border:1px solid #27272a;border-radius:12px;background:#fff}</style></head><body><main class="card"><h1>${safeTitle}</h1><p>${safeDesc}</p>${actions}</main></body></html>`;
}

export function stageDeliverableFolderOnDisk(input: {
  workspaceRoot: string;
  slug: string;
  titulo: string;
  descricao: string;
  localFilePath?: string | null;
  htmlContent?: string | null;
}): string {
  const stageDir = resolve(input.workspaceRoot, "saidas", "deliverables", input.slug);
  mkdirSync(stageDir, { recursive: true });
  let assetName: string | null = null;
  if (input.localFilePath) {
    const absFile = resolveWorkspaceArtifactPath(input.workspaceRoot, input.localFilePath);
    assetName = basename(absFile);
    writeFileSync(join(stageDir, assetName), readFileSync(absFile));
  }
  const html =
    input.htmlContent?.trim() ||
    buildDownloadLandingHtml({ titulo: input.titulo, descricao: input.descricao, assetFileName: assetName });
  writeFileSync(join(stageDir, "index.html"), html, "utf8");
  return stageDir;
}

export async function putGithubFileApi(
  fetchImpl: FetchLike,
  input: {
    token: string;
    owner: string;
    repo: string;
    branch: string;
    repoPath: string;
    base64Content: string;
    message: string;
  },
): Promise<{ commitSha: string | null; unchanged?: boolean }> {
  const apiBase = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/contents/${input.repoPath}`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${input.token}`,
    "User-Agent": "CriativoOS-DeliverablePublisher",
    "Content-Type": "application/json",
  };

  let existingSha: string | undefined;
  const expectedSha = computeGitBlobSha(Buffer.from(input.base64Content, "base64"));
  const getRes = await fetchImpl(`${apiBase}?ref=${encodeURIComponent(input.branch)}`, { headers });
  if (getRes.ok) {
    const existing = (await getRes.json()) as { sha?: string };
    existingSha = existing.sha;
    if (existingSha && existingSha === expectedSha) {
      return { commitSha: null, unchanged: true };
    }
  }

  const putRes = await fetchImpl(apiBase, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      message: input.message,
      content: input.base64Content,
      branch: input.branch,
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  });
  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`Falha ao publicar no GitHub Pages (HTTP ${putRes.status}): ${errText.slice(0, 200)}`);
  }
  const resJson = (await putRes.json()) as { commit?: { sha?: string } };
  return { commitSha: resJson.commit?.sha ?? null };
}
