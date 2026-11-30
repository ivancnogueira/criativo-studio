import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { DeliverableSourceType, PublicDeliverableRecord } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";
import type { NativeAppConnectionsStore } from "../marketplace/native-app-connections-store.ts";
import type { McpServerStore } from "../mcp/mcp-server-store.ts";
import type { ShowcaseSiteService } from "../server/showcase-service.ts";
import type { VaultService } from "../vault/vault-service.ts";
import {
  buildPublicDeliverablePagesUrl,
  createDedicatedGithubPagesRepoApi,
  findConnectedGithubMcpToken,
  inspectOrEnableGithubPagesApi,
  listGithubReposWithToken,
  readGithubPagesConfig,
  saveGithubPagesConfig,
  waitForGithubPagesLive,
  type GithubPagesInspection,
  type GithubPagesPublishConfig,
  type GithubRepoSummary,
} from "./deliverable-github-pages-config.ts";
import { assertSafePublicHttpsUrl } from "./deliverable-url-guard.ts";
import { renderHtmlToPdfFile, type RenderHtmlToPdfResult } from "./deliverable-pdf-renderer.ts";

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

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeSlug(raw: string): string {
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

function mapDeliverableRow(row: Record<string, unknown>): PublicDeliverableRecord {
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

/**
 * Publicador público seguro de entregáveis do `diretor_entregaveis` para uso no Direct (DM47-04).
 * Padrão Desktop Local / VPS sem domínio: GitHub Pages automático via PAT no Cofre.
 */
export class DeliverablePublisherService {
  private readonly db: CriativoDatabase;
  private readonly vault?: VaultService;
  private readonly nativeStore?: NativeAppConnectionsStore;
  private readonly mcpStore?: McpServerStore;
  private readonly showcaseService?: ShowcaseSiteService;
  private readonly workspaceRoot: string;
  private readonly fetchImpl: FetchLike;
  private readonly isCustomFetch: boolean;

  constructor(deps: {
    db: CriativoDatabase;
    vault?: VaultService;
    nativeStore?: NativeAppConnectionsStore;
    mcpStore?: McpServerStore;
    showcaseService?: ShowcaseSiteService;
    workspaceRoot: string;
    fetchImpl?: FetchLike;
  }) {
    this.db = deps.db;
    this.vault = deps.vault;
    this.nativeStore = deps.nativeStore;
    this.mcpStore = deps.mcpStore;
    this.showcaseService = deps.showcaseService;
    this.workspaceRoot = resolve(deps.workspaceRoot);
    this.isCustomFetch = Boolean(deps.fetchImpl);
    this.fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  private readConnectorGithubMeta(): { username: string | null; defaultRepo: string | null } {
    try {
      const row = this.db.connection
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

  /**
   * Resolve credenciais GitHub aplicando a Whitelist de repositório configurada em Apps -> GitHub
   * e reutilizando o PAT da conta GitHub conectada (MCP / Native / Conector / Cofre legado).
   */
  public resolveGithubCredentials(overrides?: {
    mcp_id?: string | null;
    github_token?: string | null;
    github_owner?: string | null;
    github_repo?: string | null;
    github_branch?: string | null;
  }): {
    token: string;
    mcpId: string | null;
    owner: string;
    repo: string;
    branch: string;
    customBaseUrl: string | null;
    source: "apps_github" | "vault_legacy" | "none";
  } {
    const whitelist = readGithubPagesConfig(this.db);
    const preferredMcpId = overrides?.mcp_id?.trim() || whitelist?.mcp_id || null;
    const mcpMatch = findConnectedGithubMcpToken(this.mcpStore, preferredMcpId);

    const nativeValues = this.nativeStore?.getResolvedCredentials("github")?.values ?? {};
    const meta = this.readConnectorGithubMeta();
    const connectorToken = this.vault?.getSecret("github_token")?.trim() || this.vault?.getSecret("GITHUB_TOKEN")?.trim() || "";
    const nativeToken =
      nativeValues.GITHUB_TOKEN?.trim() ||
      nativeValues.GITHUB_PERSONAL_ACCESS_TOKEN?.trim() ||
      nativeValues.github_token?.trim() ||
      "";
    const legacyToken = this.vault?.getSecret("GITHUB_PAGES_TOKEN")?.trim() || "";

    const token = overrides?.github_token?.trim() || mcpMatch.token || nativeToken || connectorToken || legacyToken;
    const source: "apps_github" | "vault_legacy" | "none" =
      mcpMatch.token || nativeToken || connectorToken ? "apps_github" : legacyToken ? "vault_legacy" : "none";

    // Trava de segurança (Whitelist): se o dono definiu o repositório oficial em Apps -> GitHub,
    // agentes não podem redirecionar a publicação para outro repositório da conta.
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
      this.vault?.getSecret("GITHUB_PAGES_REPO")?.trim() ||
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
      this.vault?.getSecret("GITHUB_PAGES_OWNER")?.trim() ||
      "";

    const branch =
      overrides?.github_branch?.trim() ||
      nativeValues.GITHUB_BRANCH?.trim() ||
      this.vault?.getSecret("GITHUB_PAGES_BRANCH")?.trim() ||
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

  public getGithubIntegrationStatus(): DeliverableGithubStatus {
    const resolved = this.resolveGithubCredentials();
    const ready = Boolean(resolved.token && resolved.owner && resolved.repo);
    let previewBase: string | null = null;
    if (resolved.owner && resolved.repo) {
      try {
        previewBase = buildPublicDeliverablePagesUrl({
          owner: resolved.owner,
          repo: resolved.repo,
          slug: "exemplo",
          customBaseUrl: resolved.customBaseUrl,
        }).replace(/\/entregaveis\/exemplo\/$/, "");
      } catch {
        previewBase = null;
      }
    }
    return {
      connected: Boolean(resolved.token),
      ready_for_pages: ready,
      source: resolved.source,
      mcp_id: resolved.mcpId,
      owner: resolved.owner || null,
      repo: resolved.repo || null,
      branch: resolved.branch,
      custom_base_url: resolved.customBaseUrl,
      preview_base_url: previewBase,
    };
  }

  public async listGithubRepos(mcpId?: string | null): Promise<{ login: string | null; repos: GithubRepoSummary[] }> {
    const resolved = this.resolveGithubCredentials({ mcp_id: mcpId });
    if (!resolved.token) {
      throw new Error("Conecte uma conta GitHub em Apps antes de listar os repositórios.");
    }
    return await listGithubReposWithToken(this.fetchImpl, resolved.token);
  }

  public async saveGithubPagesPublishConfig(input: {
    mcp_id?: string | null;
    owner: string;
    repo: string;
    branch?: string;
    custom_base_url?: string | null;
    enable_pages?: boolean;
  }): Promise<{ config: GithubPagesPublishConfig; status: DeliverableGithubStatus; pages: GithubPagesInspection | null }> {
    const config = saveGithubPagesConfig(this.db, input);
    const resolved = this.resolveGithubCredentials({ mcp_id: config.mcp_id });
    let pages: GithubPagesInspection | null = null;
    if (resolved.token) {
      pages = await inspectOrEnableGithubPagesApi(
        this.fetchImpl,
        resolved.token,
        config.owner,
        config.repo,
        config.branch,
        Boolean(input.enable_pages),
      ).catch((err) => ({
        enabled: false,
        html_url: null,
        status: null,
        source_branch: null,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
    return { config, status: this.getGithubIntegrationStatus(), pages };
  }

  public async createDedicatedGithubPagesRepo(input: {
    mcp_id?: string | null;
    repo_name?: string;
    custom_base_url?: string | null;
  }): Promise<{ config: GithubPagesPublishConfig; status: DeliverableGithubStatus; pages: GithubPagesInspection }> {
    const resolved = this.resolveGithubCredentials({ mcp_id: input.mcp_id });
    if (!resolved.token) {
      throw new Error("Conecte uma conta GitHub em Apps antes de criar um repositório dedicado.");
    }
    const created = await createDedicatedGithubPagesRepoApi(
      this.fetchImpl,
      resolved.token,
      input.repo_name || "entregaveis-publicos",
    );
    const config = saveGithubPagesConfig(this.db, {
      mcp_id: input.mcp_id ?? resolved.mcpId,
      owner: created.owner,
      repo: created.repo,
      branch: created.branch,
      custom_base_url: input.custom_base_url ?? null,
    });
    return { config, status: this.getGithubIntegrationStatus(), pages: created.pages };
  }

  public listDeliverables(onlyActive = true): PublicDeliverableRecord[] {
    const sql = onlyActive
      ? "SELECT * FROM meta_public_deliverables WHERE ativo = 1 ORDER BY atualizado_em DESC;"
      : "SELECT * FROM meta_public_deliverables ORDER BY atualizado_em DESC;";
    const rows = this.db.connection.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map(mapDeliverableRow);
  }

  public getDeliverable(deliverableIdOrSlug: string): PublicDeliverableRecord | null {
    const row = this.db.connection
      .prepare("SELECT * FROM meta_public_deliverables WHERE deliverable_id = ? OR slug = ? LIMIT 1;")
      .get(deliverableIdOrSlug, deliverableIdOrSlug) as Record<string, unknown> | undefined;
    return row ? mapDeliverableRow(row) : null;
  }

  public resolveSafeDeliverableUrl(input: {
    deliverableId?: string | null;
    explicitUrl?: string | null;
  }): { ok: boolean; url?: string; title?: string; erro?: string } {
    try {
      if (input.deliverableId) {
        const rec = this.getDeliverable(input.deliverableId);
        if (!rec || !rec.ativo) {
          return { ok: false, erro: "Entregável selecionado não encontrado ou inativo." };
        }
        const safe = assertSafePublicHttpsUrl(rec.public_https_url);
        return { ok: true, url: safe.toString(), title: rec.titulo };
      }
      if (input.explicitUrl) {
        const safe = assertSafePublicHttpsUrl(input.explicitUrl);
        return { ok: true, url: safe.toString() };
      }
      return { ok: false, erro: "Nenhum entregável ou URL HTTPS configurada." };
    } catch (err) {
      return { ok: false, erro: err instanceof Error ? err.message : String(err) };
    }
  }

  public async generateDeliverablePdf(input: {
    titulo: string;
    html_content: string;
    slug?: string;
    orientation?: "portrait" | "landscape";
  }): Promise<RenderHtmlToPdfResult & { slug: string }> {
    const titulo = String(input.titulo ?? "").trim() || "Entregável";
    const htmlContent = String(input.html_content ?? "").trim();
    if (!htmlContent) {
      throw new Error("Informe o conteúdo HTML (`html_content`) para compilar o PDF do entregável.");
    }
    const slug = sanitizeSlug(input.slug || titulo);
    const rendered = await renderHtmlToPdfFile({
      workspaceRoot: this.workspaceRoot,
      slug,
      titulo,
      htmlContent,
      orientation: input.orientation === "landscape" ? "landscape" : "portrait",
    });
    return { ...rendered, slug };
  }

  public async publishDeliverable(input: PublishDeliverableInput): Promise<PublishedDeliverableResult> {
    const titulo = String(input.titulo ?? "").trim();
    if (!titulo) throw new Error("Título do entregável é obrigatório.");
    const descricao = String(input.descricao ?? "").trim();
    const sourceType: DeliverableSourceType = input.source_type ?? "github_pages";
    const slug = sanitizeSlug(input.slug || titulo);
    const agora = new Date().toISOString();

    let effectiveLocalFilePath = input.local_file_path ?? null;
    let effectiveHtmlContent = input.html_content ?? null;
    if (input.generate_pdf && !effectiveLocalFilePath && effectiveHtmlContent?.trim()) {
      const rendered = await this.generateDeliverablePdf({
        titulo,
        slug,
        html_content: effectiveHtmlContent,
        orientation: input.pdf_orientation,
      });
      effectiveLocalFilePath = rendered.relativePath;
      // Quando o HTML foi usado como fonte do PDF, a landing pública passa a exibir e baixar o PDF gerado
      effectiveHtmlContent = null;
    }

    let publicUrl: string;
    let githubRepoFull: string | null = null;
    let commitSha: string | null = null;
    let savedRelPath: string | null = null;

    if (sourceType === "external_https") {
      publicUrl = assertSafePublicHttpsUrl(input.external_https_url || "").toString();
    } else if (sourceType === "showcase_https") {
      if (!this.showcaseService) {
        throw new Error("ShowcaseSiteService indisponível nesta instância.");
      }
      const safeBase = assertSafePublicHttpsUrl(input.public_base_url || "");
      const bundleDir = this.stageDeliverableFolder(slug, titulo, descricao, effectiveLocalFilePath, effectiveHtmlContent);
      savedRelPath = relative(this.workspaceRoot, bundleDir).split(sep).join("/");
      const safeAgentId = (() => {
        const candidate = input.agente_id ?? "diretor_entregaveis";
        const row = this.db.connection
          .prepare("SELECT agente_id FROM projecao_agentes WHERE agente_id = ? LIMIT 1;")
          .get(candidate) as { agente_id: string } | undefined;
        return row ? row.agente_id : null;
      })();
      const pubRes = this.showcaseService.publishSite({
        slug,
        titulo,
        descricao,
        sourceDir: bundleDir,
        agenteId: safeAgentId,
        aprovadoPorHumano: true,
      });
      if (!pubRes.ok) {
        throw new Error(pubRes.erro || "Falha ao publicar entregável no Showcase.");
      }
      publicUrl = `${safeBase.origin}/showcase/${slug}/`;
    } else {
      // Padrão seguro: herda automaticamente o GitHub conectado em Apps/Integrações (com fallback legado no Cofre)
      const gh = this.resolveGithubCredentials(input);
      const { token, owner, repo, branch } = gh;
      if (!token || !owner || !repo) {
        throw new Error(
          "Conecte o app GitHub em Apps & Integrações (com token e repositório padrão) para publicar entregáveis no GitHub Pages."
        );
      }

      if (input.github_token?.trim()) {
        this.vault?.setSecret("GITHUB_PAGES_TOKEN", token);
        if (input.github_owner?.trim()) this.vault?.setSecret("GITHUB_PAGES_OWNER", owner);
        if (input.github_repo?.trim()) this.vault?.setSecret("GITHUB_PAGES_REPO", repo);
      }

      let assetName: string | null = null;
      if (effectiveLocalFilePath) {
        const absFile = this.resolveWorkspaceArtifact(effectiveLocalFilePath);
        savedRelPath = relative(this.workspaceRoot, absFile).split(sep).join("/");
        assetName = basename(absFile);
        const contentB64 = readFileSync(absFile).toString("base64");
        await this.putGithubFile({
          token,
          owner,
          repo,
          branch,
          repoPath: `entregaveis/${slug}/${assetName}`,
          base64Content: contentB64,
          message: `chore(entregaveis): publica ${assetName} (${slug})`,
        });
      }

      const htmlBody =
        effectiveHtmlContent?.trim() ||
        this.buildDownloadLandingHtml({ titulo, descricao, assetFileName: assetName });
      const htmlRes = await this.putGithubFile({
        token,
        owner,
        repo,
        branch,
        repoPath: `entregaveis/${slug}/index.html`,
        base64Content: Buffer.from(htmlBody, "utf8").toString("base64"),
        message: `chore(entregaveis): publica landing ${slug}`,
      });
      commitSha = htmlRes.commitSha;
      githubRepoFull = `${owner}/${repo}`;
      publicUrl = buildPublicDeliverablePagesUrl({
        owner,
        repo,
        slug,
        customBaseUrl: gh.customBaseUrl,
      });
    }

    const deliverableId = `deliv-${randomUUID().slice(0, 12)}`;
    this.db.connection
      .prepare(
        `INSERT INTO meta_public_deliverables (
           deliverable_id, slug, titulo, descricao, source_type, public_https_url,
           local_artifact_path, agente_id, github_repo, github_commit_sha, ativo, criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           titulo = excluded.titulo,
           descricao = excluded.descricao,
           source_type = excluded.source_type,
           public_https_url = excluded.public_https_url,
           local_artifact_path = excluded.local_artifact_path,
           github_repo = excluded.github_repo,
           github_commit_sha = excluded.github_commit_sha,
           ativo = 1,
           atualizado_em = excluded.atualizado_em;`
      )
      .run(
        deliverableId,
        slug,
        titulo,
        descricao,
        sourceType,
        publicUrl,
        savedRelPath,
        input.agente_id ?? "diretor_entregaveis",
        githubRepoFull,
        commitSha,
        agora,
        agora
      );

    const saved = this.getDeliverable(slug)!;
    if (sourceType !== "github_pages") {
      return { ...saved, live_verified: true, propagation_status: "not_applicable", propagation_wait_ms: 0 };
    }

    const waitMs =
      typeof input.wait_for_live_ms === "number"
        ? Math.max(0, input.wait_for_live_ms)
        : this.isCustomFetch
          ? 0
          : 45_000;

    if (waitMs <= 0) {
      return { ...saved, live_verified: false, propagation_status: "propagating", propagation_wait_ms: 0 };
    }

    const probe = await waitForGithubPagesLive({
      fetchImpl: this.fetchImpl,
      url: saved.public_https_url,
      maxWaitMs: waitMs,
      pollIntervalMs: input.poll_interval_ms ?? 5_000,
      initialDelayMs: input.poll_interval_ms ? Math.min(input.poll_interval_ms, waitMs) : Math.min(5_000, waitMs),
    });

    return {
      ...saved,
      live_verified: probe.live,
      propagation_status: probe.live ? "online" : "propagating",
      propagation_wait_ms: probe.elapsed_ms,
    };
  }

  public deleteDeliverable(deliverableId: string): boolean {
    const res = this.db.connection
      .prepare("DELETE FROM meta_public_deliverables WHERE deliverable_id = ?;")
      .run(deliverableId);
    return Number(res.changes ?? 0) > 0;
  }

  private resolveWorkspaceArtifact(rawPath: string): string {
    const resolved = isAbsolute(rawPath) ? resolve(rawPath) : resolve(this.workspaceRoot, rawPath);
    const rel = relative(this.workspaceRoot, resolved);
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

  private stageDeliverableFolder(
    slug: string,
    titulo: string,
    descricao: string,
    localFilePath?: string | null,
    htmlContent?: string | null
  ): string {
    const stageDir = resolve(this.workspaceRoot, "saidas", "deliverables", slug);
    mkdirSync(stageDir, { recursive: true });
    let assetName: string | null = null;
    if (localFilePath) {
      const absFile = this.resolveWorkspaceArtifact(localFilePath);
      assetName = basename(absFile);
      writeFileSync(join(stageDir, assetName), readFileSync(absFile));
    }
    const html = htmlContent?.trim() || this.buildDownloadLandingHtml({ titulo, descricao, assetFileName: assetName });
    writeFileSync(join(stageDir, "index.html"), html, "utf8");
    return stageDir;
  }

  private buildDownloadLandingHtml(input: {
    titulo: string;
    descricao: string;
    assetFileName: string | null;
  }): string {
    const safeTitle = escapeHtml(input.titulo);
    const safeDesc = escapeHtml(input.descricao || "Material disponibilizado para download seguro.");
    const isPdf = Boolean(input.assetFileName && input.assetFileName.toLowerCase().endsWith(".pdf"));
    const encoded = input.assetFileName ? encodeURIComponent(input.assetFileName) : "";
    const actions = input.assetFileName
      ? isPdf
        ? `<div class="actions"><a class="btn" href="./${encoded}" download>Baixar PDF (${escapeHtml(input.assetFileName)})</a><a class="btn-sec" href="./${encoded}" target="_blank" rel="noopener">Abrir PDF em tela cheia</a></div><iframe class="preview" src="./${encoded}" title="${safeTitle}"></iframe>`
        : `<div class="actions"><a class="btn" href="./${encoded}" download>Baixar Arquivo (${escapeHtml(input.assetFileName)})</a></div>`
      : "";
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0d0d0d;color:#f5f5f5;display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box}.card{max-width:860px;width:100%;background:#18181b;border:1px solid #27272a;border-radius:16px;padding:28px;box-sizing:border-box}h1{margin:0 0 10px;font-size:24px}p{margin:0 0 20px;color:#a1a1aa;line-height:1.6}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:20px}.btn{display:inline-block;background:#31cf76;color:#08120c;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px}.btn-sec{display:inline-block;background:#27272a;color:#f5f5f5;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:10px;border:1px solid #3f3f46}.preview{width:100%;height:70vh;min-height:420px;border:1px solid #27272a;border-radius:12px;background:#fff}</style></head><body><main class="card"><h1>${safeTitle}</h1><p>${safeDesc}</p>${actions}</main></body></html>`;
  }

  private async putGithubFile(input: {
    token: string;
    owner: string;
    repo: string;
    branch: string;
    repoPath: string;
    base64Content: string;
    message: string;
  }): Promise<{ commitSha: string | null }> {
    const apiBase = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/contents/${input.repoPath}`;
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${input.token}`,
      "User-Agent": "CriativoOS-DeliverablePublisher",
      "Content-Type": "application/json",
    };

    let existingSha: string | undefined;
    const getRes = await this.fetchImpl(`${apiBase}?ref=${encodeURIComponent(input.branch)}`, { headers });
    if (getRes.ok) {
      const existing = (await getRes.json()) as { sha?: string };
      existingSha = existing.sha;
    }

    const putRes = await this.fetchImpl(apiBase, {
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
}
