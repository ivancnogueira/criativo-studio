import {
  isIntegrationBoundVaultKey,
  isSystemManagedVaultKey,
} from "@criativo/contracts";
import type { VaultSecretEntry } from "./connectors-types";

export type VaultCategoryId = "todas" | "api_ia" | "redes_meta" | "apps_mcp" | "sistema";

export interface VaultClassification {
  category: Exclude<VaultCategoryId, "todas">;
  typeLabel: string;
  scopeLabel: string;
  agentId: string | null;
  shortName: string;
  isProtectedSystem: boolean;
  readOnlySystem: boolean;
  lockKeyName: boolean;
}

export const VAULT_QUICK_PRESETS: Array<{ name: string; hint: string }> = [
  { name: "GEMINI_API_KEY", hint: "Google Gemini" },
  { name: "OPENAI_API_KEY", hint: "OpenAI / GPT" },
  { name: "ANTHROPIC_API_KEY", hint: "Anthropic Claude" },
  { name: "ELEVENLABS_API_KEY", hint: "Voz ElevenLabs" },
  { name: "META_ACCESS_TOKEN", hint: "Meta / Instagram" },
  { name: "IG_USER_ID", hint: "ID Instagram" },
];

export const VAULT_CATEGORY_TABS: Array<{ id: VaultCategoryId; label: string }> = [
  { id: "todas", label: "Todas" },
  { id: "api_ia", label: "APIs & IA" },
  { id: "redes_meta", label: "Meta & Redes" },
  { id: "apps_mcp", label: "Apps & MCP" },
  { id: "sistema", label: "Sistema" },
];

/**
 * Classifica uma chave do Cofre sem inspecionar ou expor seu conteúdo secreto.
 */
export function classifyVaultSecret(
  keyName: string,
  agentNamesById?: Map<string, string>,
): VaultClassification {
  const trimmed = keyName.trim();
  const lower = trimmed.toLowerCase();

  let agentId: string | null = null;
  let shortName = trimmed;
  if (trimmed.startsWith("agente:")) {
    const rest = trimmed.slice("agente:".length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      agentId = rest.slice(0, sep).trim();
      shortName = rest.slice(sep + 1).trim() || trimmed;
    }
  }

  const resolvedAgentLabel = agentId
    ? agentNamesById?.get(agentId) || agentId
    : "Todos os Criativos";

  if (isSystemManagedVaultKey(trimmed)) {
    return {
      category: "sistema",
      typeLabel: lower.startsWith("browser_proxy:")
        ? "Credencial interna de proxy"
        : "Licença e infraestrutura interna",
      scopeLabel: "Sistema",
      agentId: null,
      shortName,
      isProtectedSystem: true,
      readOnlySystem: true,
      lockKeyName: true,
    };
  }

  const integrationBound = isIntegrationBoundVaultKey(trimmed);
  if (integrationBound || lower.startsWith("github_") || lower.startsWith("github/")) {
    return {
      category: "apps_mcp",
      typeLabel: lower.startsWith("mcp/")
        ? "Credencial de servidor MCP"
        : "Credencial de aplicativo conectado",
      scopeLabel: lower.startsWith("mcp/") ? "Servidor MCP" : "App conectado",
      agentId: null,
      shortName,
      isProtectedSystem: integrationBound,
      readOnlySystem: false,
      lockKeyName: integrationBound,
    };
  }

  if (
    lower.startsWith("ig_") ||
    lower.startsWith("meta_") ||
    lower.startsWith("instagram_") ||
    lower.startsWith("telegram_") ||
    lower.startsWith("slack_") ||
    lower.startsWith("discord_") ||
    lower.startsWith("whatsapp_")
  ) {
    return {
      category: "redes_meta",
      typeLabel:
        lower.startsWith("ig_") || lower.startsWith("meta_") || lower.startsWith("instagram_")
          ? "Token Meta & Instagram"
          : "Credencial de canal social",
      scopeLabel: agentId ? `Criativo: ${resolvedAgentLabel}` : "Todos os Criativos",
      agentId,
      shortName,
      isProtectedSystem: false,
      readOnlySystem: false,
      lockKeyName: false,
    };
  }

  return {
    category: "api_ia",
    typeLabel: agentId ? "Chave de API exclusiva" : "Chave de API / Provedor",
    scopeLabel: agentId ? `Criativo: ${resolvedAgentLabel}` : "Todos os Criativos",
    agentId,
    shortName,
    isProtectedSystem: false,
    readOnlySystem: false,
    lockKeyName: false,
  };
}

export function formatVaultUpdatedDate(isoValue: string): string {
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) {
    return "Data desconhecida";
  }
  return parsed.toLocaleDateString("pt-BR");
}

export function sortVaultSecrets(entries: VaultSecretEntry[]): VaultSecretEntry[] {
  return [...entries].sort((a, b) => a.chave_nome.localeCompare(b.chave_nome, "pt-BR"));
}
