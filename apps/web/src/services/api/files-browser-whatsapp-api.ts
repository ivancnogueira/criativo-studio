import type {
  AnexoChat,
  ArquivoStudio,
  BibliotecaPasta,
  BibliotecasPastasSnapshot,
  BrowserProfileInfo,
  BrowserProfileProxyPayload,
  BrowserProxyConfig,
  BrowserSnapshotResult,
  BrowserStatusReport,
  BrowserTakeoverReason,
  BrowserTakeoverSession,
  BrowserTargetSelector,
  OnboardingEstado,
  ReadVideoResult,
  SharedTableDetail,
  SharedTableQueryResult,
  SharedTableSummary,
  ShowcaseSiteSummary,
  SidebarLayoutMutation,
  SidebarLayoutSnapshot,
  StatusMensageria,
  StorageUsageSnapshot,
  StudioUserSettings,
  UserBrowsingStep,
  WhatsAppContaResumo,
  WhatsAppContatoAutorizado,
  WhatsAppMensagemRegistro,
  WhatsAppMetodoPareamento,
  WhatsAppModoOperacao,
  WhatsAppPairingRequest,
  WhatsNewReleaseInfo,
} from "@criativo/contracts";
import { apiFetch, DaemonHttpError, requestJson, resolveActiveServerUrl } from "../http-client";

export const MAX_DIRECT_UPLOAD_BYTES = 100 * 1024 * 1024;

export function formatOversizedUploadGuidance(file: { name: string; size: number }): string {
  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
  return `O arquivo "${file.name}" (${sizeMb} MB) excede o limite de 100 MB para upload direto. Para vídeos ou arquivos maiores, envie o caminho completo da pasta/arquivo no chat ou autorize a pasta do vídeo em Inspetor do Agente → Pastas Autorizadas.`;
}

export const filesTablesApi = {
  async listFiles(): Promise<ArquivoStudio[]> {
    const res = await apiFetch("/api/arquivos");
    const json = (await res.json()) as { arquivos: ArquivoStudio[] };
    return (json.arquivos ?? []).map((arq) => ({
      ...arq,
      url: resolveActiveServerUrl(arq.url),
    }));
  },

  async deleteFile(arquivoId: string): Promise<{ ok: boolean; arquivo_id: string }> {
    return await requestJson<{ ok: boolean; arquivo_id: string }>(
      `/api/arquivos/${encodeURIComponent(arquivoId)}`,
      { method: "DELETE" }
    );
  },

  async pickLocalFolder(): Promise<{
    canceled: boolean;
    path: string | null;
    unsupported?: boolean;
    error?: string;
    erro?: string;
  }> {
    return await requestJson<{
      canceled: boolean;
      path: string | null;
      unsupported?: boolean;
      error?: string;
      erro?: string;
    }>("/api/sistema/escolher-pasta", { method: "POST" });
  },

  async browseLocalFolders(
    targetPath?: string | null,
    query?: string | null,
  ): Promise<{
    currentPath: string;
    parentPath: string | null;
    platform: string;
    shortcuts: Array<{
      label: string;
      path: string;
      kind: "home" | "desktop" | "documents" | "downloads" | "drive" | "root";
    }>;
    breadcrumbs: Array<{ label: string; path: string }>;
    directories: Array<{ name: string; path: string; restricted: boolean }>;
    truncated: boolean;
    currentRestricted: boolean;
    currentRestrictedReason: string | null;
  }> {
    const qs = new URLSearchParams();
    if (targetPath && targetPath.trim()) qs.set("path", targetPath.trim());
    if (query && query.trim()) qs.set("q", query.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return await requestJson(`/api/sistema/explorar-pastas${suffix}`);
  },

  async uploadFile(file: File, agenteId?: string | null): Promise<AnexoChat> {
    return (await filesTablesApi.uploadFileCategorized(file, undefined, agenteId)).anexo;
  },

  async uploadFileCategorized(
    file: File,
    categoria?: "logo" | "foto" | "referencia" | "personagem" | "ficha_pdf" | "upload",
    agenteId?: string | null
  ): Promise<{
    anexo: AnexoChat;
    arquivo: ArquivoStudio;
    onboarding?: OnboardingEstado;
    brandExtraction?: {
      ok: boolean;
      extracted_chars: number;
      patch: Record<string, unknown>;
    };
  }> {
    if (file.size > MAX_DIRECT_UPLOAD_BYTES) {
      throw new DaemonHttpError(formatOversizedUploadGuidance(file), 413, "CRV-UPLOAD-413");
    }
    const qs = new URLSearchParams();
    qs.set("nome", file.name);
    if (file.type) qs.set("mime_type", file.type);
    if (categoria) qs.set("categoria", categoria);
    if (agenteId) qs.set("agente_id", agenteId);

    const res = await apiFetch(`/api/arquivos/upload?${qs.toString()}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name),
      },
      body: file,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }
    if (!res.ok) {
      const baseErr =
        typeof parsed.erro === "string"
          ? parsed.erro
          : res.status === 413
            ? formatOversizedUploadGuidance(file)
            : `Erro HTTP ${res.status} ao enviar arquivo.`;
      const extraSugestao =
        typeof parsed.sugestao === "string" && !baseErr.includes(parsed.sugestao)
          ? ` ${parsed.sugestao}`
          : "";
      throw new DaemonHttpError(
        `${baseErr}${extraSugestao}`.trim(),
        res.status,
        typeof parsed.codigo === "string" ? parsed.codigo : undefined,
        parsed
      );
    }
    const json = parsed as {
      arquivo: ArquivoStudio;
      onboarding?: OnboardingEstado;
      brandExtraction?: {
        ok: boolean;
        extracted_chars: number;
        patch: Record<string, unknown>;
      };
    };
    const resolvedUrl = resolveActiveServerUrl(json.arquivo.url);
    return {
      anexo: {
        arquivo_id: json.arquivo.arquivo_id,
        nome: json.arquivo.nome_original,
        caminho_relativo: json.arquivo.caminho_relativo,
        url: resolvedUrl,
        mime_type: json.arquivo.mime_type,
        tamanho_bytes: json.arquivo.tamanho_bytes,
        tipo_uso: json.arquivo.tipo_uso,
      },
      arquivo: {
        ...json.arquivo,
        url: resolvedUrl,
      },
      onboarding: json.onboarding,
      brandExtraction: json.brandExtraction,
    };
  },

  async listSharedTables(): Promise<SharedTableSummary[]> {
    const data = await requestJson<{ tables?: SharedTableSummary[] }>("/api/tabelas-compartilhadas");
    return data.tables ?? [];
  },

  async inspectSharedTable(
    nome: string,
    params?: { limit?: number; offset?: number; busca?: string }
  ): Promise<SharedTableDetail> {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.offset !== undefined) qs.set("offset", String(params.offset));
    if (params?.busca) qs.set("busca", params.busca);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return await requestJson<SharedTableDetail>(
      `/api/tabelas-compartilhadas/${encodeURIComponent(nome)}${suffix}`
    );
  },

  async querySharedTable(
    sql: string,
    params?: Array<string | number | boolean | null>
  ): Promise<SharedTableQueryResult> {
    return await requestJson<SharedTableQueryResult>("/api/tabelas-compartilhadas/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql, ...(params ? { params } : {}) }),
    });
  },

  getSharedTableExportUrl(nome: string, formato: "csv" | "json"): string {
    return `/api/tabelas-compartilhadas/${encodeURIComponent(nome)}/export?formato=${formato}`;
  },

  async deleteSharedTable(nome: string): Promise<{ deleted: string }> {
    return await requestJson<{ deleted: string }>(
      `/api/tabelas-compartilhadas/${encodeURIComponent(nome)}`,
      { method: "DELETE" }
    );
  },

  async listLibraryFolders(): Promise<BibliotecasPastasSnapshot> {
    return await requestJson<BibliotecasPastasSnapshot>("/api/bibliotecas/pastas");
  },

  async createLibraryFolder(input: {
    agente_id: string;
    nome: string;
    parent_id?: string | null;
  }): Promise<{ pasta: BibliotecaPasta; snapshot: BibliotecasPastasSnapshot }> {
    return await requestJson<{ pasta: BibliotecaPasta; snapshot: BibliotecasPastasSnapshot }>(
      "/api/bibliotecas/pastas",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }
    );
  },

  async updateLibraryFolder(
    pastaId: string,
    patch: { nome?: string; parent_id?: string | null }
  ): Promise<{ pasta: BibliotecaPasta; snapshot: BibliotecasPastasSnapshot }> {
    return await requestJson<{ pasta: BibliotecaPasta; snapshot: BibliotecasPastasSnapshot }>(
      `/api/bibliotecas/pastas/${encodeURIComponent(pastaId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }
    );
  },

  async deleteLibraryFolder(
    pastaId: string
  ): Promise<{ deletedIds: string[]; snapshot: BibliotecasPastasSnapshot }> {
    return await requestJson<{ deletedIds: string[]; snapshot: BibliotecasPastasSnapshot }>(
      `/api/bibliotecas/pastas/${encodeURIComponent(pastaId)}`,
      { method: "DELETE" }
    );
  },

  async moveFilesToLibraryFolder(
    arquivoIds: string[],
    pastaId: string | null
  ): Promise<{ moved: number; snapshot: BibliotecasPastasSnapshot }> {
    return await requestJson<{ moved: number; snapshot: BibliotecasPastasSnapshot }>(
      "/api/bibliotecas/pastas/mover",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ arquivo_ids: arquivoIds, pasta_id: pastaId }),
      }
    );
  },

  async getSidebarLayout(): Promise<SidebarLayoutSnapshot> {
    return await requestJson<SidebarLayoutSnapshot>("/api/sidebar/layout");
  },

  async mutateSidebarLayout(mutation: SidebarLayoutMutation): Promise<SidebarLayoutSnapshot> {
    return await requestJson<SidebarLayoutSnapshot>("/api/sidebar/layout", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mutation),
    });
  },

  async updateSidebarPins(pins: string[]): Promise<SidebarLayoutSnapshot> {
    return await requestJson<SidebarLayoutSnapshot>("/api/sidebar/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pins }),
    });
  },

  async getUserSettings(): Promise<StudioUserSettings> {
    const data = await requestJson<{ settings: StudioUserSettings }>("/api/configuracoes");
    return data.settings;
  },

  async updateUserSettings(patch: Partial<StudioUserSettings>): Promise<StudioUserSettings> {
    const data = await requestJson<{ ok: boolean; settings: StudioUserSettings }>(
      "/api/configuracoes",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }
    );
    return data.settings;
  },

  async getWhatsNew(): Promise<WhatsNewReleaseInfo> {
    return await requestJson<WhatsNewReleaseInfo>("/api/configuracoes/atualizacoes");
  },

  async getStorageUsage(): Promise<StorageUsageSnapshot> {
    return await requestJson<StorageUsageSnapshot>("/api/armazenamento");
  },

  async clearStorageCategory(
    category: "browser_cache" | "temp_previews"
  ): Promise<{
    ok: boolean;
    category: string;
    freedBytes: number;
    removedCount: number;
    snapshot: StorageUsageSnapshot;
  }> {
    return await requestJson("/api/armazenamento/limpar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category }),
    });
  },

  async deleteStorageFile(
    arquivoId: string
  ): Promise<{ ok: boolean; arquivoId: string; freedBytes: number; snapshot: StorageUsageSnapshot }> {
    return await requestJson(`/api/armazenamento/arquivos/${encodeURIComponent(arquivoId)}`, {
      method: "DELETE",
    });
  },

  async listShowcaseSites(): Promise<ShowcaseSiteSummary[]> {
    const data = await requestJson<{ sites?: ShowcaseSiteSummary[] }>("/api/showcase/sites");
    return data.sites ?? [];
  },

  async publishShowcaseSite(payload: {
    slug: string;
    titulo: string;
    descricao?: string;
    sourceDir: string;
    spaFallback?: boolean;
    agenteId?: string | null;
    aprovadoPorHumano: boolean;
  }): Promise<{ ok: boolean; requiresApproval?: boolean; site?: ShowcaseSiteSummary; erro?: string }> {
    return await requestJson("/api/showcase/sites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  async replaceShowcaseSite(
    siteId: string,
    payload: {
      sourceDir: string;
      titulo?: string;
      descricao?: string;
      spaFallback?: boolean;
      aprovadoPorHumano: boolean;
    }
  ): Promise<{ ok: boolean; requiresApproval?: boolean; site?: ShowcaseSiteSummary; erro?: string }> {
    return await requestJson(`/api/showcase/sites/${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  async deleteShowcaseSite(
    siteId: string,
    aprovadoPorHumano = true
  ): Promise<{ ok: boolean; erro?: string }> {
    return await requestJson(`/api/showcase/sites/${encodeURIComponent(siteId)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aprovadoPorHumano }),
    });
  },
};
