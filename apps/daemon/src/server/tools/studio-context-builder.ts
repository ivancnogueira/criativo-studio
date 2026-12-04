import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CriativoDatabase } from "../../database/client.ts";
import { MemoryManager } from "../../engine/runner/memory-manager.ts";
import { resolveMetaCredentials } from "../../engine/tools/meta-insights.ts";
import type { ProviderConnectionService } from "../../providers/provider-connection-service.ts";
import type { VaultService } from "../../vault/vault-service.ts";
import { listAgentsWithAliases } from "../agent-resolver.ts";
import {
  formatAllowedFoldersPromptSection,
  readAgentGovernance,
} from "./phase15-governance.ts";
import { syncWorkspaceFilesToDatabase } from "./studio-media-scanner.ts";
function readBrandSnippetIfRich(filePath: string, maxChars: number): string {
  if (!existsSync(filePath)) return "";
  try {
    const raw = readFileSync(filePath, "utf8").trim();
    if (!raw) return "";
    const onlyTemplates =
      raw.includes("[A PREENCHER]") && raw.includes("[NOME_DA_MARCA]") && raw.length < 300;
    return onlyTemplates ? "" : raw.slice(0, maxChars);
  } catch {
    return "";
  }
}

/**
 * Monta o Contexto Vivo seguro do Studio para injetar no systemPrompt de qualquer agente no Chat.
 */
export function buildStudioLiveContext(deps: {
  db: CriativoDatabase;
  vault?: VaultService;
  providerConnection: ProviderConnectionService;
  workspaceRoot: string;
  agenteId?: string | null;
  memoryManager?: MemoryManager;
  userPrompt?: string;
  compact?: boolean;
  includeBrandFiles?: boolean;
  includeBrandVoice?: boolean;
}): string {
  if (deps.compact) {
    const onboarding = deps.providerConnection.getOnboardingState();
    const marcaConfig = deps.providerConnection.getStudioConfig<Record<string, unknown>>(
      "identidade_marca",
      {}
    );
    const metaCreds = resolveMetaCredentials(deps.vault);
    const compactLines: string[] = [
      "## Contexto Enxuto do CriativoOS",
      `- Marca: ${String(marcaConfig.marca_nome ?? onboarding.marca_nome)} (${String(
        marcaConfig.perfil_handle ?? onboarding.perfil_handle
      )})`,
      ...(typeof marcaConfig.nicho === "string" && marcaConfig.nicho
        ? [`- Nicho: ${marcaConfig.nicho}`]
        : []),
      ...(deps.includeBrandVoice && typeof marcaConfig.tom_voz === "string" && marcaConfig.tom_voz
        ? [`- Tom de voz: ${marcaConfig.tom_voz}`]
        : []),
      ...(deps.includeBrandVoice && process.env.CRIATIVO_SKIP_LOCAL_PROBE !== "1"
        ? (() => {
            const snippet = readBrandSnippetIfRich(
              resolve(deps.workspaceRoot, "conteudos", "perfil-da-marca.md"),
              600,
            );
            return snippet ? [`- Perfil e tom da marca:\n${snippet}`] : [];
          })()
        : []),
      `- Meta/Instagram: ${metaCreds.configured ? "Conectado no Cofre" : "Não configurado"}`,
      "- Resposta rápida: manuais técnicos e ferramentas carregam automaticamente sob demanda quando uma ação prática for solicitada.",
    ];
    if (deps.agenteId) {
      const gov = readAgentGovernance(deps.db, deps.agenteId);
      if (gov.allowedFolders.length > 0) {
        const listText = gov.allowedFolders
          .map((f) => `${f.path} (${f.mode === "read" ? "leitura" : "leitura e escrita"})`)
          .join("; ");
        compactLines.push(`- Pastas Autorizadas do Agente: ${listText}`);
      }
    }
    return compactLines.join("\n");
  }

  syncWorkspaceFilesToDatabase(deps.db, deps.workspaceRoot);

  const onboarding = deps.providerConnection.getOnboardingState();
  const marcaConfig = deps.providerConnection.getStudioConfig<Record<string, unknown>>(
    "identidade_marca",
    {}
  );
  const metaCreds = resolveMetaCredentials(deps.vault);

  const secretsMeta = deps.vault ? deps.vault.listSecretsMetadata() : [];
  const secretNames = new Set(secretsMeta.map((s) => s.chave_nome));
  const hasEleven = secretNames.has("elevenlabs_api_key") || secretNames.has("ELEVENLABS_API_KEY");
  const hasTelegram = secretNames.has("telegram_bot_token") || secretNames.has("TELEGRAM_BOT_TOKEN");

  const files = deps.db.connection
    .prepare(
      `SELECT nome_original, caminho_relativo, tipo_uso FROM projecao_arquivos ORDER BY criado_em DESC LIMIT 20;`
    )
    .all() as Array<{ nome_original: string; caminho_relativo: string; tipo_uso: string }>;

  const canReadDisk = process.env.CRIATIVO_SKIP_LOCAL_PROBE !== "1";
  const shouldLoadBrandFiles = canReadDisk && (deps.includeBrandFiles ?? true);
  const perfilFileSnippet = shouldLoadBrandFiles
    ? readBrandSnippetIfRich(resolve(deps.workspaceRoot, "conteudos", "perfil-da-marca.md"), 900)
    : "";
  const idVisualSnippet = shouldLoadBrandFiles
    ? readBrandSnippetIfRich(resolve(deps.workspaceRoot, "conteudos", "identidade-visual.yml"), 700)
    : "";
  const brandbookSnippet = shouldLoadBrandFiles
    ? readBrandSnippetIfRich(resolve(deps.workspaceRoot, "recursos", "brand", "brandbook.md"), 700)
    : "";
  const designSystemSnippet = shouldLoadBrandFiles
    ? readBrandSnippetIfRich(resolve(deps.workspaceRoot, "recursos", "brand", "design-system.md"), 500)
    : "";

  const lines: string[] = [
    "## Contexto Vivo do CriativoOS",
    `- Marca configurada: ${String(marcaConfig.marca_nome ?? onboarding.marca_nome)} (${String(
      marcaConfig.perfil_handle ?? onboarding.perfil_handle
    )})`,
    ...(typeof marcaConfig.nicho === "string" && marcaConfig.nicho
      ? [`- Nicho/Segmento: ${marcaConfig.nicho}`]
      : []),
    ...(typeof marcaConfig.tom_voz === "string" && marcaConfig.tom_voz
      ? [`- Tom de Voz: ${marcaConfig.tom_voz}`]
      : []),
    `- Cofre AES-256-GCM — Meta/Instagram: ${
      metaCreds.configured ? "Configurado (nunca peça tokens no chat)" : "Não configurado"
    } | ElevenLabs: ${hasEleven ? "Configurado" : "Não configurado"} | Telegram: ${hasTelegram ? "Configurado" : "Não configurado"}`,
  ];

  const wsResolved = resolve(deps.workspaceRoot);
  if (deps.agenteId) {
    const gov = readAgentGovernance(deps.db, deps.agenteId);
    lines.push(formatAllowedFoldersPromptSection(gov));
  }
  lines.push(
    `- Pastas reais do estúdio (use estes caminhos absolutos se o terminal/CWD apontar para \`dados/agent-sandbox\`): \`conteudos=${resolve(wsResolved, "conteudos")}\` | \`recursos=${resolve(wsResolved, "recursos")}\` | \`saidas=${resolve(wsResolved, "saidas")}\` | \`previas=${resolve(wsResolved, "previas")}\`.`
  );

  if (files.length > 0) {
    const fotosReais = files.filter(
      (f) =>
        f.caminho_relativo.startsWith("recursos/fotos/") ||
        f.caminho_relativo.startsWith("recursos/personagens/") ||
        f.tipo_uso === "personagem"
    );
    const refsEstilo = files.filter(
      (f) => f.caminho_relativo.startsWith("recursos/referencias/") && !fotosReais.includes(f)
    );
    const logosMarca = files.filter(
      (f) => (f.caminho_relativo.startsWith("recursos/logos/") || f.tipo_uso === "logo") && !fotosReais.includes(f)
    );
    const outrosArqs = files.filter(
      (f) => !fotosReais.includes(f) && !refsEstilo.includes(f) && !logosMarca.includes(f)
    );
    lines.push(
      `- Fotos reais do usuário (${fotosReais.length}): ${
        fotosReais.length > 0
          ? fotosReais.map((f) => `${f.nome_original} (${f.caminho_relativo})`).join("; ")
          : "nenhuma em recursos/fotos/"
      }`,
      `- Referências de estilo (${refsEstilo.length}): ${
        refsEstilo.length > 0
          ? refsEstilo.map((f) => `${f.nome_original} (${f.caminho_relativo})`).join("; ")
          : "nenhuma em recursos/referencias/"
      }`,
      ...(logosMarca.length > 0
        ? [`- Logos da marca (${logosMarca.length}): ${logosMarca.map((f) => f.caminho_relativo).join("; ")}`]
        : []),
      ...(outrosArqs.length > 0
        ? [`- Outras mídias/entregáveis (${outrosArqs.length}): ${outrosArqs.slice(0, 6).map((f) => f.caminho_relativo).join("; ")}`]
        : [])
    );
  } else {
    lines.push(
      "- Arquivos/Referências/ImagePaths disponíveis: nenhuma mídia salva ainda em recursos/fotos/, recursos/referencias/ ou recursos/logos/."
    );
  }

  if (perfilFileSnippet) {
    lines.push("", "### Memória Estratégica (conteudos/perfil-da-marca.md)", perfilFileSnippet);
  }
  if (idVisualSnippet) {
    lines.push("", "### Identidade Visual (conteudos/identidade-visual.yml)", idVisualSnippet);
  }
  if (brandbookSnippet) {
    lines.push("", "### Brandbook da Marca (recursos/brand/brandbook.md)", brandbookSnippet);
  }
  if (designSystemSnippet) {
    lines.push("", "### Design System (recursos/brand/design-system.md)", designSystemSnippet);
  }

  const includeFullRoster =
    !deps.agenteId ||
    deps.agenteId === "orquestrador" ||
    Boolean(deps.userPrompt && /(@|handoff|equipe|time|especialista|delegar|quem faz)/i.test(deps.userPrompt));

  const rosterWithAliases = listAgentsWithAliases(deps.db);
  lines.push(
    "",
    "### Equipe de Colegas para Handoff",
    ...(includeFullRoster
      ? [
          rosterWithAliases
            .map((a) =>
              a.apelido === a.agente_id
                ? `- \`@${a.agente_id}\`: ${a.nome} — ${a.papel}`
                : `- \`@${a.apelido}\` (ID \`${a.agente_id}\`): ${a.nome} — ${a.papel}`
            )
            .join("\n"),
        ]
      : [
          `- Especialistas disponíveis: ${rosterWithAliases.map((a) => `@${a.apelido}`).join(", ")}.`,
        ]),
    "IMPORTANTE SOBRE HANDOFF: Só emita `[HANDOFF:agente_id]` sob pedido prático explícito que exija outro especialista. Nunca emita handoff ao se apresentar ou tirar dúvidas simples."
  );

  try {
    if (deps.db.hasTable("projecao_agente_rotinas")) {
      const rotinasRows = deps.db.connection
        .prepare(`SELECT ativa FROM projecao_agente_rotinas ORDER BY atualizado_em DESC LIMIT 15;`)
        .all() as Array<{ ativa: number }>;
      const ativasCount = rotinasRows.filter((r) => r.ativa === 1).length;
      if (rotinasRows.length > 0) {
        lines.push(`- Rotinas registradas: ${rotinasRows.length} (${ativasCount} ativas).`);
      }
    }
  } catch {
    // Tabela opcional em contextos legados
  }

  try {
    if (deps.agenteId) {
      const memMgr = deps.memoryManager ?? new MemoryManager(deps.db);
      const snap = memMgr.getEssentialContextSnapshot(deps.agenteId);
      if (snap.contextBlock) {
        lines.push("", snap.contextBlock);
      }
    }
  } catch {
    // Ignora caso tabela de memórias não esteja pronta em ambiente mínimo
  }

  lines.push(
    "",
    "- Ferramentas especializadas e guias de uso carregam sob demanda via `tool_search` / `tool_describe` / `tool_call` (use `list_skills` para descobrir habilidades adicionais e `load_skill` para ler seus manuais).",
  );

  return lines.join("\n");
}
