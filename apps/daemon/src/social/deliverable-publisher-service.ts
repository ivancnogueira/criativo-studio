import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, relative, resolve, sep } from "node:path";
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
  inspectOrEnableGithubPagesApi,
  listGithubReposWithToken,
  saveGithubPagesConfig,
  waitForGithubPagesLive,
  type GithubPagesInspection,
  type GithubPagesPublishConfig,
  type GithubRepoSummary,
} from "./deliverable-github-pages-config.ts";
import { assertSafePublicHttpsUrl } from "./deliverable-url-guard.ts";
import { renderHtmlToPdfFile, type RenderHtmlToPdfResult } from "./deliverable-pdf-renderer.ts";
import {
  buildDownloadLandingHtml,
  mapDeliverableRow,
  putGithubFileApi,
  resolveGithubCredentialsHelper,
  resolveWorkspaceArtifactPath,
  sanitizeDeliverableSlug,
  stageDeliverableFolderOnDisk,
  type DeliverableGithubStatus,
  type PublishDeliverableInput,
  type PublishedDeliverableResult,
} from "./deliverable-github-upload.ts";

export type { DeliverableGithubStatus, PublishDeliverableInput, PublishedDeliverableResult };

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

  public resolveGithubCredentials(overrides?: {
    mcp_id?: string | null;
    github_token?: string | null;
    github_owner?: string | null;
    github_repo?: string | null;
    github_branch?: string | null;
  }) {
    return resolveGithubCredentialsHelper(
      {
        db: this.db,
        vault: this.vault,
        nativeStore: this.nativeStore,
        mcpStore: this.mcpStore,
      },
      overrides,
    );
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
    const slug = sanitizeDeliverableSlug(input.slug || titulo);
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
    const slug = sanitizeDeliverableSlug(input.slug || titulo);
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
      const bundleDir = stageDeliverableFolderOnDisk({
        workspaceRoot: this.workspaceRoot,
        slug,
        titulo,
        descricao,
        localFilePath: effectiveLocalFilePath,
        htmlContent: effectiveHtmlContent,
      });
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
      const gh = this.resolveGithubCredentials(input);
      const { token, owner, repo, branch } = gh;
      if (!token || !owner || !repo) {
        throw new Error(
          "Conecte o app GitHub em Apps & Integrações (com token e repositório padrão) para publicar entregáveis no GitHub Pages.",
        );
      }

      if (input.github_token?.trim()) {
        this.vault?.setSecret("GITHUB_PAGES_TOKEN", token);
        if (input.github_owner?.trim()) this.vault?.setSecret("GITHUB_PAGES_OWNER", owner);
        if (input.github_repo?.trim()) this.vault?.setSecret("GITHUB_PAGES_REPO", repo);
      }

      let assetName: string | null = null;
      if (effectiveLocalFilePath) {
        const absFile = resolveWorkspaceArtifactPath(this.workspaceRoot, effectiveLocalFilePath);
        savedRelPath = relative(this.workspaceRoot, absFile).split(sep).join("/");
        assetName = basename(absFile);
        const contentB64 = readFileSync(absFile).toString("base64");
        await putGithubFileApi(this.fetchImpl, {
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
        buildDownloadLandingHtml({ titulo, descricao, assetFileName: assetName });
      const htmlRes = await putGithubFileApi(this.fetchImpl, {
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

  public async publishLocalMediaFilesForMeta(
    files: Array<{ localPath: string; fileName?: string }>,
    slug?: string,
    opts?: { waitForLiveMs?: number; pollIntervalMs?: number },
  ): Promise<{ urls: string[]; githubRepoFull: string }> {
    if (!files.length) throw new Error("Nenhum arquivo local informado para publicação.");
    const cleanSlug = sanitizeDeliverableSlug(slug || `meta-${randomUUID().slice(0, 6)}`);
    const gh = this.resolveGithubCredentials();
    if (!gh.token || !gh.owner || !gh.repo) {
      throw new Error("Conecte o GitHub em Apps & Integrações para hospedar mídias no GitHub Pages.");
    }
    const baseRoot = buildPublicDeliverablePagesUrl({
      owner: gh.owner,
      repo: gh.repo,
      slug: "probe",
      customBaseUrl: gh.customBaseUrl,
    }).replace(/\/entregaveis\/probe\/$/, "");
    const urls: string[] = [];
    let allUnchanged = files.length > 0;
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i]!;
      const absFile = resolveWorkspaceArtifactPath(this.workspaceRoot, f.localPath);
      const safeName = (f.fileName || basename(absFile)).replace(/[^a-zA-Z0-9._-]+/g, "-");
      const repoPath = `meta-media/${cleanSlug}/${safeName}`;
      const putRes = await putGithubFileApi(this.fetchImpl, {
        token: gh.token,
        owner: gh.owner,
        repo: gh.repo,
        branch: gh.branch,
        repoPath,
        base64Content: readFileSync(absFile).toString("base64"),
        message: `chore(meta-media): publica ${safeName} (${cleanSlug})`,
      });
      if (!putRes.unchanged) allUnchanged = false;
      urls.push(assertSafePublicHttpsUrl(`${baseRoot}/${repoPath}`).toString());
    }
    const waitMs = typeof opts?.waitForLiveMs === "number" ? Math.max(0, opts.waitForLiveMs) : this.isCustomFetch ? 0 : 105_000;
    if (waitMs > 0 && urls[0]) {
      const probe = await waitForGithubPagesLive({
        fetchImpl: this.fetchImpl,
        url: urls[0],
        maxWaitMs: waitMs,
        pollIntervalMs: opts?.pollIntervalMs ?? 3_000,
        initialDelayMs: allUnchanged ? 0 : Math.min(opts?.pollIntervalMs ?? 2_000, waitMs),
      });
      if (!probe.live) {
        throw new Error(`Mídia já enviada ao GitHub Pages, mas ainda em propagação (HTTP ${probe.http_status ?? "timeout"}). Clique novamente em instantes — o arquivo hospedado será reaproveitado sem reenvio.`);
      }
    }
    return { urls, githubRepoFull: `${gh.owner}/${gh.repo}` };
  }

  public deleteDeliverable(deliverableId: string): boolean {
    const res = this.db.connection
      .prepare("DELETE FROM meta_public_deliverables WHERE deliverable_id = ?;")
      .run(deliverableId);
    return Number(res.changes ?? 0) > 0;
  }
}
