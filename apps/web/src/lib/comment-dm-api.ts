import type {
  AutomationFolderRecord,
  CommentDmActionLog,
  CommentDmAnalyticsSummary,
  CommentDmApprovalItem,
  CommentDmRule,
  CreateCommentDmRuleInput,
  DeliverableSourceType,
  DryRunSimulationInput,
  DryRunSimulationResult,
  MetaConnectionConfig,
  MetaConnectionHealth,
  MetaMediaCatalogResponse,
  PublicDeliverableRecord,
  UpdateCommentDmRuleInput,
} from "@criativo/contracts";
import { requestJson } from "../services/http-client";

export interface PublishDeliverablePayload {
  titulo: string;
  descricao?: string;
  slug?: string;
  source_type: DeliverableSourceType;
  local_file_path?: string | null;
  html_content?: string | null;
  external_https_url?: string | null;
  public_base_url?: string | null;
  github_owner?: string | null;
  github_repo?: string | null;
  github_branch?: string | null;
  github_token?: string | null;
}

export interface ListRulesOptions {
  contaId?: string;
  trashed?: boolean;
  folderId?: string | null;
}

export interface SyncNowResult {
  ok: boolean;
  media_synced: number;
  media_scanned: number;
  processed: number;
  recovered: number;
  dm_advanced?: number;
  dm_error?: string | null;
  error?: string | null;
}

export const commentDmApi = {
  async listMedia(params?: {
    contaId?: string;
    refresh?: boolean;
    type?: "all" | "posts" | "reels";
    limit?: number;
  }): Promise<MetaMediaCatalogResponse> {
    const q = new URLSearchParams();
    if (params?.contaId) q.set("conta_id", params.contaId);
    if (params?.refresh) q.set("refresh", "1");
    if (params?.type) q.set("type", params.type);
    if (params?.limit) q.set("limit", String(params.limit));
    const suffix = q.toString() ? `?${q.toString()}` : "";
    return await requestJson<MetaMediaCatalogResponse>(`/api/instagram/comment-dm/media${suffix}`);
  },

  async getHealth(params?: { contaId?: string; probe?: boolean }): Promise<MetaConnectionHealth> {
    const q = new URLSearchParams();
    if (params?.contaId) q.set("conta_id", params.contaId);
    if (params?.probe) q.set("probe", "1");
    const suffix = q.toString() ? `?${q.toString()}` : "";
    const res = await requestJson<{ health: MetaConnectionHealth }>(`/api/instagram/comment-dm/health${suffix}`);
    return res.health;
  },

  async syncNow(contaId?: string): Promise<SyncNowResult> {
    return await requestJson<SyncNowResult>("/api/instagram/comment-dm/sync-now", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(contaId ? { conta_id: contaId } : {}),
    });
  },

  async listFolders(contaId?: string): Promise<AutomationFolderRecord[]> {
    const q = contaId ? `?conta_id=${encodeURIComponent(contaId)}` : "";
    const res = await requestJson<{ folders: AutomationFolderRecord[] }>(`/api/instagram/comment-dm/folders${q}`);
    return res.folders ?? [];
  },

  async createFolder(input: { nome: string; cor_hex?: string; conta_id?: string }): Promise<AutomationFolderRecord> {
    const res = await requestJson<{ folder: AutomationFolderRecord }>("/api/instagram/comment-dm/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return res.folder;
  },

  async renameFolder(
    folderId: string,
    patch: { nome?: string; cor_hex?: string },
  ): Promise<AutomationFolderRecord> {
    const res = await requestJson<{ folder: AutomationFolderRecord }>(
      `/api/instagram/comment-dm/folders/${encodeURIComponent(folderId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    return res.folder;
  },

  async deleteFolder(folderId: string): Promise<void> {
    await requestJson(`/api/instagram/comment-dm/folders/${encodeURIComponent(folderId)}`, {
      method: "DELETE",
    });
  },

  async listRules(arg?: string | ListRulesOptions): Promise<CommentDmRule[]> {
    const opts: ListRulesOptions = typeof arg === "string" ? { contaId: arg } : (arg ?? {});
    const q = new URLSearchParams();
    if (opts.contaId) q.set("conta_id", opts.contaId);
    if (opts.trashed) q.set("trashed", "1");
    if (opts.folderId) q.set("folder_id", opts.folderId);
    const suffix = q.toString() ? `?${q.toString()}` : "";
    const res = await requestJson<{ rules: CommentDmRule[] }>(`/api/instagram/comment-dm/rules${suffix}`);
    return res.rules ?? [];
  },

  async createRule(input: CreateCommentDmRuleInput): Promise<CommentDmRule> {
    const res = await requestJson<{ rule: CommentDmRule }>("/api/instagram/comment-dm/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return res.rule;
  },

  async updateRule(ruleId: string, patch: UpdateCommentDmRuleInput): Promise<CommentDmRule> {
    const res = await requestJson<{ rule: CommentDmRule }>(
      `/api/instagram/comment-dm/rules/${encodeURIComponent(ruleId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    return res.rule;
  },

  async deleteRule(ruleId: string, options?: { purge?: boolean }): Promise<void> {
    const suffix = options?.purge ? "?purge=1" : "";
    await requestJson(`/api/instagram/comment-dm/rules/${encodeURIComponent(ruleId)}${suffix}`, {
      method: "DELETE",
    });
  },

  async restoreRule(ruleId: string): Promise<CommentDmRule> {
    const res = await requestJson<{ rule: CommentDmRule }>(
      `/api/instagram/comment-dm/rules/${encodeURIComponent(ruleId)}/restore`,
      { method: "POST" },
    );
    return res.rule;
  },

  async duplicateRule(ruleId: string): Promise<CommentDmRule> {
    const res = await requestJson<{ rule: CommentDmRule }>(
      `/api/instagram/comment-dm/rules/${encodeURIComponent(ruleId)}/duplicate`,
      { method: "POST" },
    );
    return res.rule;
  },

  async bulkMoveRules(ruleIds: string[], folderId: string | null): Promise<number> {
    const res = await requestJson<{ moved: number }>("/api/instagram/comment-dm/rules/bulk-move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rule_ids: ruleIds, folder_id: folderId }),
    });
    return res.moved ?? 0;
  },

  async simulate(input: DryRunSimulationInput): Promise<DryRunSimulationResult> {
    const res = await requestJson<{ result: DryRunSimulationResult }>("/api/instagram/comment-dm/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return res.result;
  },

  async listApprovals(status: "pending" | "approved" | "rejected" | "all" = "pending"): Promise<CommentDmApprovalItem[]> {
    const res = await requestJson<{ approvals: CommentDmApprovalItem[] }>(
      `/api/instagram/comment-dm/approvals?status=${encodeURIComponent(status)}`,
    );
    return res.approvals ?? [];
  },

  async decideApproval(approvalId: string, approved: boolean): Promise<{ ok: boolean; status: string; erro?: string }> {
    return await requestJson(`/api/instagram/comment-dm/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approved }),
    });
  },

  async listLogs(limit = 50, contaId?: string): Promise<CommentDmActionLog[]> {
    const res = await this.listLogsPage({ page: 1, pageSize: limit, filter: "all", contaId });
    return res.logs;
  },

  async listLogsPage(options?: {
    page?: number;
    pageSize?: number;
    filter?: "all" | "dms" | "issues" | "system";
    contaId?: string;
  }): Promise<{
    logs: CommentDmActionLog[];
    total: number;
    page: number;
    page_size: number;
    total_pages: number;
  }> {
    const params = new URLSearchParams({
      page: String(options?.page ?? 1),
      page_size: String(options?.pageSize ?? 25),
      filter: options?.filter ?? "all",
    });
    if (options?.contaId) params.set("conta_id", options.contaId);
    const res = await requestJson<{
      logs?: CommentDmActionLog[];
      total?: number;
      page?: number;
      page_size?: number;
      total_pages?: number;
    }>(`/api/instagram/comment-dm/logs?${params.toString()}`);
    const logs = res.logs ?? [];
    return {
      logs,
      total: Number(res.total ?? logs.length),
      page: Number(res.page ?? options?.page ?? 1),
      page_size: Number(res.page_size ?? options?.pageSize ?? 25),
      total_pages: Number(res.total_pages ?? 1),
    };
  },

  async getAnalytics(contaId?: string): Promise<CommentDmAnalyticsSummary> {
    const q = contaId ? `?conta_id=${encodeURIComponent(contaId)}` : "";
    const res = await requestJson<{ analytics: CommentDmAnalyticsSummary }>(
      `/api/instagram/comment-dm/analytics${q}`,
    );
    return res.analytics;
  },

  async getConnectionConfig(contaId = "principal"): Promise<MetaConnectionConfig> {
    const res = await requestJson<{ config: MetaConnectionConfig }>(
      `/api/instagram/comment-dm/connection-mode?conta_id=${encodeURIComponent(contaId)}`,
    );
    return res.config;
  },

  async getConnectionModeDetails(contaId = "principal"): Promise<{
    config: MetaConnectionConfig;
    default_painel_url: string;
    relay_sse_connected: boolean;
    relay_status?: {
      sse_connected: boolean;
      last_sse_error: string | null;
      last_pull_error: string | null;
      last_event_at: string | null;
      total_received: number;
    };
  }> {
    const res = await requestJson<{
      config: MetaConnectionConfig;
      default_painel_url?: string;
      relay_sse_connected?: boolean;
      relay_status?: {
        sse_connected: boolean;
        last_sse_error: string | null;
        last_pull_error: string | null;
        last_event_at: string | null;
        total_received: number;
      };
    }>(`/api/instagram/comment-dm/connection-mode?conta_id=${encodeURIComponent(contaId)}`);
    return {
      config: res.config,
      default_painel_url: res.default_painel_url ?? "",
      relay_sse_connected: Boolean(res.relay_sse_connected),
      relay_status: res.relay_status,
    };
  },

  async updateConnectionConfig(
    patch: Partial<MetaConnectionConfig> & { conta_id?: string },
  ): Promise<
    MetaConnectionConfig & {
      page_subscribed?: boolean;
      subscribed_fields?: string[];
      subscription_error?: string | null;
      relay_sse_connected?: boolean;
    }
  > {
    const res = await requestJson<{
      config: MetaConnectionConfig;
      page_subscribed?: boolean;
      subscribed_fields?: string[];
      subscription_error?: string | null;
      relay_sse_connected?: boolean;
    }>("/api/instagram/comment-dm/connection-mode", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return {
      ...res.config,
      page_subscribed: res.page_subscribed,
      subscribed_fields: res.subscribed_fields,
      subscription_error: res.subscription_error,
      relay_sse_connected: res.relay_sse_connected,
    };
  },

  async provisionPainelRelay(input: {
    painel_base_url?: string;
    license_key?: string;
    conta_id?: string;
    verify_token?: string;
  }): Promise<{
    ok: boolean;
    channel_id?: string;
    verify_token?: string;
    webhook_url?: string;
    page_subscribed?: boolean;
    subscribed_fields?: string[];
    subscription_error?: string | null;
    erro?: string;
  }> {
    return await requestJson("/api/instagram/comment-dm/relay/provision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  },

  async getWebhookAudit(contaId = "principal"): Promise<{
    ok: boolean;
    login_mode: "instagram" | "facebook" | "none";
    ig_account_id: string | null;
    page_id: string | null;
    ig_apps: Array<{ id: string; name: string; subscribed_fields: string[] }>;
    page_apps: Array<{ id: string; name: string; subscribed_fields: string[] }>;
    comments_subscribed: boolean;
    messages_subscribed: boolean;
    ig_error: string | null;
    page_error: string | null;
  }> {
    return await requestJson(`/api/instagram/comment-dm/webhook-audit?conta_id=${encodeURIComponent(contaId)}`);
  },

  async listDeliverables(): Promise<PublicDeliverableRecord[]> {
    const res = await requestJson<{ deliverables: PublicDeliverableRecord[] }>("/api/instagram/deliverables");
    return res.deliverables ?? [];
  },

  async listDeliverablesCatalog(): Promise<{
    deliverables: PublicDeliverableRecord[];
    github_status: {
      connected: boolean;
      ready_for_pages: boolean;
      source: "apps_github" | "vault_legacy" | "none";
      mcp_id: string | null;
      owner: string | null;
      repo: string | null;
      branch: string;
      custom_base_url: string | null;
      preview_base_url: string | null;
    } | null;
  }> {
    const res = await requestJson<{
      deliverables: PublicDeliverableRecord[];
      github_status?: {
        connected: boolean;
        ready_for_pages: boolean;
        source: "apps_github" | "vault_legacy" | "none";
        mcp_id: string | null;
        owner: string | null;
        repo: string | null;
        branch: string;
        custom_base_url: string | null;
        preview_base_url: string | null;
      };
    }>("/api/instagram/deliverables");
    return {
      deliverables: res.deliverables ?? [],
      github_status: res.github_status ?? null,
    };
  },

  async getDeliverablesGithubPagesConfig(): Promise<{
    connected: boolean;
    ready_for_pages: boolean;
    source: "apps_github" | "vault_legacy" | "none";
    mcp_id: string | null;
    owner: string | null;
    repo: string | null;
    branch: string;
    custom_base_url: string | null;
    preview_base_url: string | null;
  }> {
    const res = await requestJson<{
      status: {
        connected: boolean;
        ready_for_pages: boolean;
        source: "apps_github" | "vault_legacy" | "none";
        mcp_id: string | null;
        owner: string | null;
        repo: string | null;
        branch: string;
        custom_base_url: string | null;
        preview_base_url: string | null;
      };
    }>("/api/instagram/deliverables/github-pages");
    return res.status;
  },

  async listDeliverablesGithubRepos(mcpId?: string): Promise<{
    login: string | null;
    repos: Array<{
      full_name: string;
      owner: string;
      name: string;
      default_branch: string;
      private: boolean;
      has_pages: boolean;
      html_url: string;
    }>;
  }> {
    const qs = mcpId ? `?mcp_id=${encodeURIComponent(mcpId)}` : "";
    return await requestJson(`/api/instagram/deliverables/github-pages/repos${qs}`);
  },

  async saveDeliverablesGithubPagesConfig(payload: {
    mcp_id?: string | null;
    owner: string;
    repo: string;
    branch?: string;
    custom_base_url?: string | null;
    enable_pages?: boolean;
  }): Promise<{
    status: {
      connected: boolean;
      ready_for_pages: boolean;
      source: "apps_github" | "vault_legacy" | "none";
      mcp_id: string | null;
      owner: string | null;
      repo: string | null;
      branch: string;
      custom_base_url: string | null;
      preview_base_url: string | null;
    };
    pages: {
      enabled: boolean;
      html_url: string | null;
      status: string | null;
      source_branch: string | null;
      error: string | null;
    } | null;
  }> {
    return await requestJson("/api/instagram/deliverables/github-pages", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  async createDeliverablesGithubRepo(payload: {
    mcp_id?: string | null;
    repo_name?: string;
    custom_base_url?: string | null;
  }): Promise<{
    status: {
      connected: boolean;
      ready_for_pages: boolean;
      source: "apps_github" | "vault_legacy" | "none";
      mcp_id: string | null;
      owner: string | null;
      repo: string | null;
      branch: string;
      custom_base_url: string | null;
      preview_base_url: string | null;
    };
    pages: {
      enabled: boolean;
      html_url: string | null;
      status: string | null;
      source_branch: string | null;
      error: string | null;
    };
  }> {
    return await requestJson("/api/instagram/deliverables/github-pages/create-repo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  async publishDeliverable(payload: PublishDeliverablePayload): Promise<PublicDeliverableRecord> {
    const res = await requestJson<{ deliverable: PublicDeliverableRecord }>(
      "/api/instagram/deliverables/publish",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    return res.deliverable;
  },

  async deleteDeliverable(deliverableId: string): Promise<void> {
    await requestJson(`/api/instagram/deliverables/${encodeURIComponent(deliverableId)}`, {
      method: "DELETE",
    });
  },
};
