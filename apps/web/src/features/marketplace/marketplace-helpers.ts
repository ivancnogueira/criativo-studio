import type React from "react";
import type {
  HabilidadeInstaladaInfo,
  MarketplaceAppItem,
  MarketplaceAuthFlow,
  MarketplaceSkillItem,
  MarketplaceSourceFilter,
  McpOAuthStatus,
  McpProbeResultado,
  McpServidorConfig,
  NativeAppAccountSummary,
} from "@criativo/contracts";
import type { AppBrandIcon, CarbonSelectOption } from "../../components/ui/CarbonControls";

export type AppBrandIconCompatProps = React.ComponentProps<typeof AppBrandIcon> & {
  logoPath?: string | null;
};

export type MarketplaceYourAppEntry = McpServidorConfig & {
  oauthStatus?: McpOAuthStatus;
};

export interface KeyValuePair {
  id: string;
  key: string;
  value: string;
}

export interface SkillInspectTarget {
  skillId: string;
  name: string;
  category: string;
  sourceLabel: string;
  pathOnDisk?: string | null;
  markdown: string;
  loading?: boolean;
}

export interface UnifiedDiskSkillItem extends MarketplaceSkillItem {
  diskOnly?: boolean;
}

export const SKILL_CATEGORY_OPTIONS: CarbonSelectOption[] = [
  { value: "Automação & Rotinas", label: "Automação & Rotinas" },
  { value: "Conteúdo & Copy", label: "Conteúdo & Copy" },
  { value: "Design & Vídeo", label: "Design & Vídeo" },
  { value: "Pesquisa & Estratégia", label: "Pesquisa & Estratégia" },
  { value: "Integração & Dados", label: "Integração & Dados" },
];

export function slugifyLocal(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isGithubUrlCandidate(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+/.test(trimmed) ||
    /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)
  );
}

export function statusDotColor(server: MarketplaceYourAppEntry): string {
  if (!server.ativo || server.oauthStatus === "lost") return "var(--studio-warning)";
  if (server.ultimoErro) return "var(--studio-danger)";
  if (server.oauthStatus === "signing_in") return "var(--studio-info)";
  return "var(--studio-success)";
}

export function groupByCategory<T extends { category: string }>(
  items: readonly T[]
): Array<{ category: string; items: T[] }> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const cat = item.category?.trim() || "Geral";
    const list = map.get(cat) ?? [];
    list.push(item);
    map.set(cat, list);
  }
  return Array.from(map.entries()).map(([category, list]) => ({
    category,
    items: list,
  }));
}

export type StudioRuntimePlatform = "win32" | "darwin" | "linux";

/**
 * Detecta a plataforma atual de execução a partir de uma string explícita, do navegador ou do runtime Node.
 */
export function detectCurrentPlatform(userAgentOrPlatform?: string): StudioRuntimePlatform {
  const raw = (
    userAgentOrPlatform ??
    (typeof navigator !== "undefined"
      ? `${navigator.platform || ""} ${navigator.userAgent || ""}`
      : typeof process !== "undefined"
        ? process.platform
        : "")
  ).toLowerCase();

  if (raw.includes("mac") || raw.includes("darwin")) return "darwin";
  if (raw.includes("linux") || raw.includes("x11")) return "linux";
  return "win32";
}

/**
 * Verifica se o aplicativo é compatível com a plataforma atual (sem restrição = compatível com todas).
 */
export function isAppCompatibleWithCurrentPlatform(
  platforms?: Array<StudioRuntimePlatform>,
  userAgentOrPlatform?: string
): boolean {
  if (!platforms || platforms.length === 0) return true;
  return platforms.includes(detectCurrentPlatform(userAgentOrPlatform));
}

/**
 * Formata aviso legível quando o aplicativo exige plataforma específica (ex.: macOS).
 */
export function formatPlatformAvailabilityNotice(
  platforms?: Array<StudioRuntimePlatform>
): string | null {
  if (!platforms || platforms.length === 0) return null;
  if (platforms.length === 1 && platforms[0] === "darwin") {
    return "Disponível apenas no macOS";
  }
  const labels = platforms.map((p) =>
    p === "darwin" ? "macOS" : p === "win32" ? "Windows" : "Linux"
  );
  return `Disponível apenas em: ${labels.join(", ")}`;
}

/**
 * Resolve os fluxos de autenticação efetivos, sintetizando fluxo público `none`
 * quando `authFlows` está vazio e existe `serverTemplate`.
 */
export function resolveEffectiveAuthFlows(app: MarketplaceAppItem): MarketplaceAuthFlow[] {
  const existing = app.authFlows ?? [];
  if (existing.length > 0) return existing;
  if (!app.serverTemplate) return [];
  return [
    {
      id: `${app.slug}-public`,
      kind: "none",
      label: "Servidor Público (Sem Autenticação)",
      description:
        "Conecta diretamente ao servidor MCP público oficial sem necessidade de senha ou chave.",
    },
  ];
}

export function formatConnectAppFeedback(res: {
  authorizeUrl?: string;
  instructions?: string[];
  probe?: McpProbeResultado;
  nativeAccount?: NativeAppAccountSummary;
  validationReport?: { ok: boolean; estagio: number; resumo: string };
}): { ok: boolean; text: string } {
  if (res.authorizeUrl) {
    return { ok: true, text: "Aguardando autenticação no navegador..." };
  }
  if (res.instructions && res.instructions.length > 0) {
    const passed = res.probe?.status === "passed";
    return {
      ok: passed,
      text: passed
        ? `App local validado (${res.probe?.toolCount ?? 0} ferramentas).`
        : "Siga os passos abaixo no aplicativo local e execute Testar conexão.",
    };
  }
  if (res.nativeAccount) {
    const acc = res.nativeAccount;
    const ok = Boolean(res.validationReport?.ok ?? acc.testado_ok);
    const rawHandle = acc.perfil_conectado?.username?.replace(/^@/, "") ?? "";
    const usernameSuffix = rawHandle ? ` (@${rawHandle})` : "";
    const resumo = res.validationReport?.resumo ?? "";
    const resumoHasHandle =
      Boolean(rawHandle) && resumo.toLowerCase().includes(rawHandle.toLowerCase());
    return {
      ok,
      text: resumo
        ? `${resumo}${resumoHasHandle ? "" : usernameSuffix}`
        : ok
          ? `Conta "${acc.conta_rotulo}" conectada no Cofre${usernameSuffix}.`
          : acc.ultimo_erro || "Credenciais salvas no Cofre AES-256-GCM. Verifique os dados informados.",
    };
  }
  if (res.probe) {
    if (res.probe.status === "passed") {
      return {
        ok: true,
        text: `Conectado com ${res.probe.toolCount} ferramentas disponíveis.`,
      };
    }
    return {
      ok: false,
      text:
        res.probe.error ||
        `Servidor salvo, mas a sondagem MCP retornou status '${res.probe.status}'.`,
    };
  }
  return { ok: true, text: "Configuração salva no Cofre AES-256-GCM." };
}

/**
 * Mapeia categoria resumida de habilidade em disco para categoria editorial da Loja.
 */
export function mapDiskSkillCategory(categoria: HabilidadeInstaladaInfo["categoria"]): string {
  switch (categoria) {
    case "conteudo":
      return "Documentos & Copy";
    case "video":
      return "Design & Criação";
    case "estrategia":
      return "Pesquisa & Estratégia";
    case "sistema":
      return "Engenharia & GSD";
    default:
      return "Automação & Rotinas";
  }
}

/**
 * Unifica habilidades gerenciadas da Loja com habilidades extras descobertas no disco (ex.: GSD/sistema).
 */
export function mergeDiskSkillsWithInstalled(
  installedSkills: readonly MarketplaceSkillItem[],
  allCatalogSkills: readonly MarketplaceSkillItem[],
  diskSkills: readonly HabilidadeInstaladaInfo[] | undefined,
  sourceFilter: MarketplaceSourceFilter,
  normalizedQuery: string
): UnifiedDiskSkillItem[] {
  const diskByKey = new Map<string, HabilidadeInstaladaInfo>();
  for (const h of diskSkills ?? []) {
    diskByKey.set(h.id.toLowerCase(), h);
  }

  const enrichedInstalled: UnifiedDiskSkillItem[] = installedSkills.map((sk) => {
    const match =
      diskByKey.get(sk.slug.toLowerCase()) ??
      diskByKey.get(sk.skillId.replace(/^nativa:/, "").toLowerCase());
    if (!match) return sk;
    return {
      ...sk,
      pathOnDisk: sk.pathOnDisk || match.caminho,
      markdownPreview:
        match.conteudo_preview && match.conteudo_preview.length > (sk.markdownPreview?.length ?? 0)
          ? match.conteudo_preview
          : sk.markdownPreview,
    };
  });

  if (!diskSkills || diskSkills.length === 0 || sourceFilter === "public") {
    return enrichedInstalled;
  }

  const knownSlugs = new Set<string>();
  for (const sk of allCatalogSkills) {
    knownSlugs.add(sk.slug.toLowerCase());
    knownSlugs.add(sk.skillId.toLowerCase());
  }

  const extras: UnifiedDiskSkillItem[] = [];
  for (const h of diskSkills) {
    const idLower = h.id.toLowerCase();
    if (knownSlugs.has(idLower) || knownSlugs.has(`nativa:${idLower}`)) continue;
    const category = mapDiskSkillCategory(h.categoria);
    if (normalizedQuery) {
      const hay = `${h.nome}\n${h.id}\n${h.descricao}\n${category}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) continue;
    }
    extras.push({
      skillId: `disk:${h.id}`,
      slug: h.id,
      name: h.nome,
      description: h.descricao,
      category,
      source: "nativa",
      verified: true,
      featured: false,
      installed: true,
      agentIds: h.agentes_vinculados,
      enabledByAgent: Object.fromEntries(h.agentes_vinculados.map((id) => [id, true])),
      pathOnDisk: h.caminho,
      markdownPreview: h.conteudo_preview,
      diskOnly: true,
    });
  }

  return [...enrichedInstalled, ...extras];
}

/**
 * Calcula a contagem total unificada de habilidades (catálogo + extras descobertas no disco),
 * garantindo 100% de consistência entre o contador da sidebar e o chip "Todas".
 */
export function countUnifiedSkills(
  allCatalogSkills: readonly MarketplaceSkillItem[],
  diskSkills?: readonly HabilidadeInstaladaInfo[]
): number {
  const installedCatalog = allCatalogSkills.filter((sk) => sk.installed);
  const catalogPending = allCatalogSkills.length - installedCatalog.length;
  const unifiedInstalled = mergeDiskSkillsWithInstalled(
    installedCatalog,
    allCatalogSkills,
    diskSkills,
    "all",
    ""
  );
  return unifiedInstalled.length + catalogPending;
}

/**
 * Monta objeto inicial de inspeção de `SKILL.md` com rótulo de origem legível.
 */
export function buildSkillInspectTarget(sk: UnifiedDiskSkillItem): SkillInspectTarget {
  const sourceLabel =
    sk.source === "nativa"
      ? "Nativa"
      : sk.source === "github"
        ? "GitHub"
        : sk.source === "personalizada"
          ? "Personalizada"
          : "Loja";
  return {
    skillId: sk.skillId,
    name: sk.name,
    category: sk.category,
    sourceLabel,
    pathOnDisk: sk.pathOnDisk,
    markdown: sk.markdownPreview,
    loading: !sk.diskOnly,
  };
}

