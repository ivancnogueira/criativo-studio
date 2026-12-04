import { createHash } from "node:crypto";
import type { McpServidorConfig } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { McpServerStore } from "../mcp/mcp-server-store.ts";
import type { VaultService } from "../vault/vault-service.ts";
import { assertSafePublicHttpsUrl } from "./deliverable-url-guard.ts";

export const DELIVERABLES_GH_PAGES_CONFIG_KEY = "deliverables_github_pages_config";

export interface GithubPagesPublishConfig {
  mcp_id: string | null;
  owner: string;
  repo: string;
  branch: string;
  custom_base_url: string | null;
  updated_at: string | null;
}

export interface GithubRepoSummary {
  full_name: string;
  owner: string;
  name: string;
  default_branch: string;
  private: boolean;
  has_pages: boolean;
  html_url: string;
}

export interface GithubPagesInspection {
  enabled: boolean;
  html_url: string | null;
  status: string | null;
  source_branch: string | null;
  error: string | null;
}

export function readGithubPagesConfig(db: CriativoDatabase): GithubPagesPublishConfig | null {
  try {
    const row = db.connection
      .prepare("SELECT valor_json FROM projecao_studio_config WHERE chave = ? LIMIT 1;")
      .get(DELIVERABLES_GH_PAGES_CONFIG_KEY) as { valor_json?: string } | undefined;
    if (!row?.valor_json) return null;
    const parsed = JSON.parse(row.valor_json) as Record<string, unknown>;
    const owner = typeof parsed.owner === "string" ? parsed.owner.trim() : "";
    const repo = typeof parsed.repo === "string" ? parsed.repo.trim() : "";
    if (!owner && !repo && !parsed.mcp_id) return null;
    return {
      mcp_id: typeof parsed.mcp_id === "string" && parsed.mcp_id.trim() ? parsed.mcp_id.trim() : null,
      owner,
      repo,
      branch: typeof parsed.branch === "string" && parsed.branch.trim() ? parsed.branch.trim() : "main",
      custom_base_url:
        typeof parsed.custom_base_url === "string" && parsed.custom_base_url.trim()
          ? parsed.custom_base_url.trim()
          : null,
      updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : null,
    };
  } catch {
    return null;
  }
}

export function saveGithubPagesConfig(
  db: CriativoDatabase,
  input: {
    mcp_id?: string | null;
    owner: string;
    repo: string;
    branch?: string;
    custom_base_url?: string | null;
  },
): GithubPagesPublishConfig {
  let owner = String(input.owner ?? "").trim();
  let repo = String(input.repo ?? "").trim();
  if (repo.includes("/")) {
    const [o, r] = repo.split("/", 2);
    if (!owner && o?.trim()) owner = o.trim();
    repo = (r ?? "").trim();
  }
  if (!owner || !repo) {
    throw new Error("Informe o proprietário e o repositório exclusivo para publicação no GitHub Pages.");
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
    throw new Error("Nome de proprietário ou repositório GitHub inválido.");
  }
  const branch = String(input.branch ?? "main").trim() || "main";
  let cleanCustomBase: string | null = null;
  if (input.custom_base_url && input.custom_base_url.trim()) {
    const safe = assertSafePublicHttpsUrl(input.custom_base_url.trim());
    cleanCustomBase = safe.toString().replace(/\/+$/, "");
  }
  const nowIso = new Date().toISOString();
  const next: GithubPagesPublishConfig = {
    mcp_id: input.mcp_id?.trim() || null,
    owner,
    repo,
    branch,
    custom_base_url: cleanCustomBase,
    updated_at: nowIso,
  };
  db.connection
    .prepare(
      `INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
       VALUES (?, ?, ?)
       ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizado_em = excluded.atualizado_em;`,
    )
    .run(DELIVERABLES_GH_PAGES_CONFIG_KEY, JSON.stringify(next), nowIso);
  return next;
}

export function extractGithubTokenFromMcpServer(server: McpServidorConfig | null | undefined): string {
  if (!server) return "";
  const headers = server.headers ?? {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "authorization" && typeof v === "string" && v.trim()) {
      const clean = v.trim().replace(/^(Bearer|token)\s+/i, "").trim();
      if (clean && !clean.startsWith("vault://") && !clean.includes("***")) {
        return clean;
      }
    }
  }
  const env = server.env ?? {};
  for (const key of ["GITHUB_PERSONAL_ACCESS_TOKEN", "GITHUB_TOKEN", "GH_TOKEN", "PERSONAL_ACCESS_TOKEN"]) {
    const val = env[key]?.trim();
    if (val && !val.startsWith("vault://") && !val.includes("***")) {
      return val;
    }
  }
  return "";
}

export function findConnectedGithubMcpToken(
  mcpStore: McpServerStore | undefined,
  preferredMcpId?: string | null,
): { token: string; mcpId: string | null; label: string | null } {
  if (!mcpStore) return { token: "", mcpId: null, label: null };
  if (preferredMcpId) {
    const exact = mcpStore.getServer(preferredMcpId, true);
    const tok = extractGithubTokenFromMcpServer(exact);
    if (tok && exact) {
      return { token: tok, mcpId: exact.mcp_id, label: exact.contaRotulo ?? exact.nome };
    }
  }
  const all = mcpStore.listServers({ resolveSecrets: true, includeDisabled: false });
  for (const srv of all) {
    const isGithub =
      srv.origemAppSlug?.toLowerCase() === "github" ||
      /\bgithub\b/i.test(srv.nome) ||
      /\bgithub\b/i.test(srv.url ?? "");
    if (!isGithub) continue;
    const tok = extractGithubTokenFromMcpServer(srv);
    if (tok) {
      return { token: tok, mcpId: srv.mcp_id, label: srv.contaRotulo ?? srv.nome };
    }
  }
  return { token: "", mcpId: null, label: null };
}

export function buildPublicDeliverablePagesUrl(input: {
  owner: string;
  repo: string;
  slug: string;
  customBaseUrl?: string | null;
}): string {
  if (input.customBaseUrl && input.customBaseUrl.trim()) {
    const safe = assertSafePublicHttpsUrl(input.customBaseUrl.trim());
    const base = safe.toString().replace(/\/+$/, "");
    return assertSafePublicHttpsUrl(`${base}/entregaveis/${input.slug}/`).toString();
  }
  const isUserRootSite = input.repo.toLowerCase() === `${input.owner.toLowerCase()}.github.io`;
  const raw = isUserRootSite
    ? `https://${input.owner}.github.io/entregaveis/${input.slug}/`
    : `https://${input.owner}.github.io/${input.repo}/entregaveis/${input.slug}/`;
  return assertSafePublicHttpsUrl(raw).toString();
}

function githubApiHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "CriativoOS-Deliverables-Publisher",
  };
}

export async function listGithubReposWithToken(
  fetchImpl: FetchLike,
  token: string,
): Promise<{ login: string | null; repos: GithubRepoSummary[] }> {
  const headers = githubApiHeaders(token);
  const [userRes, reposRes] = await Promise.all([
    fetchImpl("https://api.github.com/user", { method: "GET", headers }),
    fetchImpl(
      "https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,organization_member",
      { method: "GET", headers },
    ),
  ]);
  if (!reposRes.ok) {
    const errText = await reposRes.text().catch(() => "");
    throw new Error(`Falha ao listar repositórios do GitHub (HTTP ${reposRes.status}): ${errText.slice(0, 180)}`);
  }
  const userJson = userRes.ok ? ((await userRes.json().catch(() => ({}))) as { login?: string }) : {};
  const rawList = (await reposRes.json().catch(() => [])) as Array<Record<string, unknown>>;
  const repos: GithubRepoSummary[] = (Array.isArray(rawList) ? rawList : []).map((r) => {
    const ownerObj = (r.owner ?? {}) as Record<string, unknown>;
    return {
      full_name: String(r.full_name ?? ""),
      owner: String(ownerObj.login ?? ""),
      name: String(r.name ?? ""),
      default_branch: String(r.default_branch ?? "main"),
      private: Boolean(r.private),
      has_pages: Boolean(r.has_pages),
      html_url: String(r.html_url ?? ""),
    };
  });
  return { login: typeof userJson.login === "string" ? userJson.login : null, repos };
}

export async function inspectOrEnableGithubPagesApi(
  fetchImpl: FetchLike,
  token: string,
  owner: string,
  repo: string,
  branch: string,
  enableIfDisabled: boolean,
): Promise<GithubPagesInspection> {
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pages`;
  const headers = githubApiHeaders(token);
  const getRes = await fetchImpl(endpoint, { method: "GET", headers });
  if (getRes.ok) {
    const data = (await getRes.json().catch(() => ({}))) as Record<string, unknown>;
    const src = (data.source ?? {}) as Record<string, unknown>;
    return {
      enabled: true,
      html_url: typeof data.html_url === "string" ? data.html_url : null,
      status: typeof data.status === "string" ? data.status : "built",
      source_branch: typeof src.branch === "string" ? src.branch : null,
      error: null,
    };
  }
  if (!enableIfDisabled) {
    return {
      enabled: false,
      html_url: null,
      status: null,
      source_branch: null,
      error: getRes.status === 404 ? "GitHub Pages ainda não está ativado neste repositório." : `HTTP ${getRes.status}`,
    };
  }
  const targetBranch = branch || "main";
  const postRes = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ source: { branch: targetBranch, path: "/" } }),
  });
  if (postRes.ok || postRes.status === 409) {
    const data = (await postRes.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      enabled: true,
      html_url: typeof data.html_url === "string" ? data.html_url : `https://${owner}.github.io/${repo}/`,
      status: typeof data.status === "string" ? data.status : "building",
      source_branch: targetBranch,
      error: null,
    };
  }
  const errBody = await postRes.text().catch(() => "");
  if (postRes.status === 422 && /branch must exist/i.test(errBody)) {
    const bootstrapHtml = [
      "<!doctype html>",
      '<html lang="pt-BR">',
      '<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>Entregáveis</title></head>',
      '<body style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:#111">',
      "<h1>Entregáveis Públicos</h1>",
      "<p>Repositório inicializado para publicação segura de entregáveis HTTPS.</p>",
      "</body></html>",
    ].join("\n");
    const initEndpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/index.html`;
    const initRes = await fetchImpl(initEndpoint, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message: "chore(entregaveis): inicializa branch padrao para GitHub Pages",
        content: Buffer.from(bootstrapHtml, "utf8").toString("base64"),
      }),
    });
    if (initRes.ok) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const retryRes = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({ source: { branch: targetBranch, path: "/" } }),
      });
      if (retryRes.ok || retryRes.status === 409) {
        const data = (await retryRes.json().catch(() => ({}))) as Record<string, unknown>;
        return {
          enabled: true,
          html_url: typeof data.html_url === "string" ? data.html_url : `https://${owner}.github.io/${repo}/`,
          status: typeof data.status === "string" ? data.status : "building",
          source_branch: targetBranch,
          error: null,
        };
      }
      const retryErr = await retryRes.text().catch(() => "");
      return {
        enabled: false,
        html_url: null,
        status: null,
        source_branch: null,
        error: `Branch inicializada, mas ainda não foi possível ativar o GitHub Pages (HTTP ${retryRes.status}): ${retryErr.slice(0, 180)}`,
      };
    }
  }
  return {
    enabled: false,
    html_url: null,
    status: null,
    source_branch: null,
    error: `Não foi possível ativar o GitHub Pages automaticamente (HTTP ${postRes.status}): ${errBody.slice(0, 180)}`,
  };
}

export async function createDedicatedGithubPagesRepoApi(
  fetchImpl: FetchLike,
  token: string,
  repoName: string,
): Promise<{ owner: string; repo: string; branch: string; pages: GithubPagesInspection }> {
  const cleanName = repoName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "entregaveis-publicos";
  const headers = githubApiHeaders(token);
  const res = await fetchImpl("https://api.github.com/user/repos", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: cleanName,
      description: "Repositório público dedicado para entregáveis HTTPS (GitHub Pages)",
      private: false,
      auto_init: true,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Falha ao criar repositório no GitHub (HTTP ${res.status}): ${errText.slice(0, 180)}`);
  }
  const created = (await res.json()) as {
    name?: string;
    default_branch?: string;
    owner?: { login?: string };
  };
  const owner = created.owner?.login?.trim() || "";
  const repo = created.name?.trim() || cleanName;
  const branch = created.default_branch?.trim() || "main";
  const pages = await inspectOrEnableGithubPagesApi(fetchImpl, token, owner, repo, branch, true);
  return { owner, repo, branch, pages };
}

export interface GithubPagesLiveCheckResult {
  live: boolean;
  http_status: number | null;
  attempts: number;
  elapsed_ms: number;
}

/**
 * Calcula o SHA-1 de objeto blob do Git compatível com a API Contents do GitHub.
 */
export function computeGitBlobSha(content: Buffer): string {
  return createHash("sha1")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");
}

/**
 * Verifica com polling leve (com cache-buster) se uma URL recém-publicada no GitHub Pages
 * já responde HTTP 2xx dentro do limite de tempo configurado.
 */
export async function waitForGithubPagesLive(input: {
  fetchImpl: FetchLike;
  url: string;
  maxWaitMs: number;
  pollIntervalMs?: number;
  initialDelayMs?: number;
}): Promise<GithubPagesLiveCheckResult> {
  const startedAt = Date.now();
  const maxWaitMs = Math.max(0, input.maxWaitMs);
  const pollIntervalMs = Math.max(10, input.pollIntervalMs ?? 5_000);
  const initialDelayMs = Math.max(0, input.initialDelayMs ?? Math.min(4_000, maxWaitMs));

  if (initialDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, initialDelayMs));
  }

  let attempts = 0;
  let lastStatus: number | null = null;
  const deadline = startedAt + maxWaitMs;

  while (true) {
    attempts++;
    const sep = input.url.includes("?") ? "&" : "?";
    const probeUrl = `${input.url}${sep}_cb=${Date.now()}`;
    try {
      const res = await input.fetchImpl(probeUrl, {
        method: "GET",
        headers: {
          "Cache-Control": "no-cache",
          "User-Agent": "CriativoOS-Deliverables-Verifier",
        },
      });
      lastStatus = res.status;
      if (res.ok) {
        return {
          live: true,
          http_status: res.status,
          attempts,
          elapsed_ms: Date.now() - startedAt,
        };
      }
    } catch {
      lastStatus = null;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return {
        live: false,
        http_status: lastStatus,
        attempts,
        elapsed_ms: Date.now() - startedAt,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
  }
}

export type GithubTokenResolverDeps = {
  db: CriativoDatabase;
  vault?: VaultService;
  nativeStore?: NativeAppConnectionsStore;
  mcpStore?: McpServerStore;
};
