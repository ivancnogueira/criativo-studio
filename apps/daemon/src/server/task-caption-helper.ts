import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { AnexoChat, TarefaRegistro } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { FifoQueueManager } from "../queue/fifo-queue.ts";
import {
  buildRoutineChatAnexosFromArtifacts,
  extractArtifactsFromTaskResult,
} from "../routines/routine-artifacts-helper.ts";
import type { AgentReplyTarget } from "./routes/agent-reply-types.ts";
import type { StudioRoutesDeps } from "./routes/route-helpers.ts";
import type { WebSocketHub } from "./websocket-hub.ts";

const INTERNAL_PLACEHOLDER_PATTERNS = [
  "legenda gerada pelos criativos especialistas para publicacao",
  "publicacao aprovada no criativoos",
];

const TECHNICAL_REPORT_MARKERS = [
  "file:///",
  "saidas/artes/",
  "recursos/fotos/",
  "recursos/logos/",
  "appdata/roaming",
  "arquivo gerado:",
  "foto utilizada:",
  "logo aplicado:",
  "direcao visual:",
  "arte gerada a partir da pauta",
  "gerei uma nova versao da arte",
  "se quiser testar outra variacao",
  "etapa do plano",
  "nenhum provedor conectado",
  "erro tecnico ao executar",
  "diagnostico oficial da integracao meta",
];

function normalizeForMatch(raw: string): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stripTechnicalArtifactLines(raw: string): string {
  const lines = String(raw ?? "")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z0-9_-]*\n?|```/gi, ""))
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*>\s?/, ""))
    .filter((line) => {
      const lower = normalizeForMatch(line);
      if (!lower) return true;
      if (lower.includes("file:///")) return false;
      if (
        lower.startsWith("- **arquivo gerado") ||
        lower.startsWith("* **arquivo gerado") ||
        lower.startsWith("- **foto utilizada") ||
        lower.startsWith("* **foto utilizada") ||
        lower.startsWith("- **logo aplicado") ||
        lower.startsWith("* **logo aplicado") ||
        lower.startsWith("- **direcao visual") ||
        lower.startsWith("* **direcao visual")
      ) {
        return false;
      }
      return true;
    });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function isLikelyNonCaptionText(
  raw: string,
  ctx?: { titulo?: string | null; tema?: string | null },
): boolean {
  const trimmed = String(raw ?? "").trim();
  if (trimmed.length < 8) return true;

  const norm = normalizeForMatch(trimmed);
  if (!norm || norm.length < 8) return true;

  for (const placeholder of INTERNAL_PLACEHOLDER_PATTERNS) {
    if (norm === placeholder || norm.includes(placeholder)) return true;
  }

  for (const marker of TECHNICAL_REPORT_MARKERS) {
    if (norm.includes(marker)) return true;
  }

  for (const refCandidate of [ctx?.titulo, ctx?.tema]) {
    if (typeof refCandidate !== "string") continue;
    const normRef = normalizeForMatch(refCandidate);
    if (normRef.length >= 8) {
      if (norm === normRef || norm.startsWith(normRef) || normRef.startsWith(norm)) {
        return true;
      }
    }
  }

  if (trimmed.length < 160 && !trimmed.includes("\n") && !trimmed.includes("#")) {
    const startsWithCommand =
      /^(gere|crie|faca|faz|monte|produza|escreva|elabore|ajuste|refaca|me de|quero um|preciso de)\b/.test(
        norm,
      );
    const hasInstructionCue =
      /\b(pra mim|para mim|nas pautas|so pra teste|arte de|mesmo conteudo|usando as referencias|conmteudo|conteudo de teste|se ja tem alguma ideia)\b/.test(
        norm,
      );
    if (startsWithCommand && hasInstructionCue) {
      return true;
    }
  }

  return false;
}

export function extractExplicitCaptionFromMarkdown(
  markdown?: string | null,
  ctx?: { titulo?: string | null; tema?: string | null },
): string | null {
  if (typeof markdown !== "string" || !markdown.trim()) return null;

  const headingRegex =
    /(?:^|\n)\s*(?:#{1,4}\s*legenda(?:\s+(?:sugerida|do\s+post|para\s+o?\s*instagram))?\s*:?|\*\*legenda(?:\s+(?:sugerida|do\s+post|para\s+o?\s*instagram))?\s*:\*\*|legenda(?:\s+(?:sugerida|do\s+post|para\s+o?\s*instagram))?\s*:)\s*\n?/i;

  const match = headingRegex.exec(markdown);
  if (!match) return null;

  const startIdx = match.index + match[0].length;
  const tail = markdown.slice(startIdx);
  const stopRegex =
    /\n\s*(?:#{1,4}\s+|---\s*$|\*\*(?:arquivo gerado|foto utilizada|logo aplicado|dire[cç][aã]o visual|pr[oó]ximo passo|observa[cç][aã]o|prompt|nota)\b)/im;
  const stopMatch = stopRegex.exec(tail);
  const section = stopMatch ? tail.slice(0, stopMatch.index) : tail;
  const cleaned = stripTechnicalArtifactLines(section).slice(0, 2200).trim();
  if (!cleaned) return null;
  return isLikelyNonCaptionText(cleaned, ctx) ? null : cleaned;
}

export function resolveVerifiedPublishCaption(
  existing: TarefaRegistro,
  explicitCaptionOverride?: string | null,
): string | null {
  const resultado = (existing.resultado ?? {}) as Record<string, unknown>;
  const payload = (existing.payload ?? {}) as Record<string, unknown>;
  const ctx = {
    titulo: existing.titulo,
    tema:
      typeof payload.tema === "string"
        ? payload.tema
        : typeof payload.prompt === "string"
          ? payload.prompt
          : null,
  };

  if (typeof explicitCaptionOverride === "string" && explicitCaptionOverride.trim().length > 0) {
    const cleanOverride = stripTechnicalArtifactLines(explicitCaptionOverride).slice(0, 2200);
    if (!isLikelyNonCaptionText(cleanOverride, ctx)) {
      return cleanOverride;
    }
  }

  for (const direct of [
    resultado.legenda,
    resultado.caption,
    payload.legenda,
    payload.caption,
  ]) {
    if (typeof direct !== "string" || !direct.trim()) continue;
    const cleanDirect = stripTechnicalArtifactLines(direct).slice(0, 2200);
    if (!isLikelyNonCaptionText(cleanDirect, ctx)) {
      return cleanDirect;
    }
  }

  for (const mdSource of [resultado.copy, resultado.texto]) {
    const extracted = extractExplicitCaptionFromMarkdown(
      typeof mdSource === "string" ? mdSource : null,
      ctx,
    );
    if (extracted) return extracted;
  }

  return null;
}

export function sanitizeCopywriterCaptionOutput(
  rawMarkdown: string,
  ctx?: { titulo?: string | null; tema?: string | null },
): string {
  const explicit = extractExplicitCaptionFromMarkdown(rawMarkdown, ctx);
  const base = explicit ?? stripTechnicalArtifactLines(rawMarkdown);
  const lines = base.split(/\r?\n/);

  while (lines.length > 0) {
    const firstNorm = normalizeForMatch(lines[0] ?? "");
    if (
      !firstNorm ||
      /^(claro!?|com certeza!?|aqui esta( a)? legenda.*:?|segue( a)? legenda.*:?|abaixo esta( a)? legenda.*:?|pronto!?|perfeito!?|otima arte!?)/.test(
        firstNorm,
      )
    ) {
      lines.shift();
      continue;
    }
    break;
  }

  while (lines.length > 0) {
    const lastNorm = normalizeForMatch(lines[lines.length - 1] ?? "");
    if (
      !lastNorm ||
      /^(se quiser ajustar|posso adaptar|caso queira|fique a vontade|quer que eu|gostaria que|me avise se)/.test(
        lastNorm,
      )
    ) {
      lines.pop();
      continue;
    }
    break;
  }

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 2200);
}

export interface GenerateCaptionWithCopywriterDeps {
  db: CriativoDatabase;
  wsHub: WebSocketHub;
  queue: FifoQueueManager;
  studioDeps?: StudioRoutesDeps;
  workspaceRoot?: string;
  captionGenerator?: (args: {
    agente: AgentReplyTarget;
    prompt: string;
    anexos: AnexoChat[];
  }) => Promise<{ markdown: string }>;
}

export interface GenerateCaptionWithCopywriterResult {
  status: number;
  tarefa?: TarefaRegistro;
  legenda?: string;
  agente_id?: string;
  error?: string;
}

export function findCopywriterAgent(db: CriativoDatabase): AgentReplyTarget | null {
  const exact = db.connection
    .prepare(
      `SELECT agente_id, nome, papel, modelo_padrao, config_json, backup_models_json
       FROM projecao_agentes
       WHERE agente_id = 'copywriter'
       LIMIT 1;`,
    )
    .get() as AgentReplyTarget | undefined;
  if (exact) return exact;

  const fallback = db.connection
    .prepare(
      `SELECT agente_id, nome, papel, modelo_padrao, config_json, backup_models_json
       FROM projecao_agentes
       WHERE lower(agente_id) LIKE '%copy%'
          OR lower(nome) LIKE '%copywriter%'
          OR lower(skills_paths_json) LIKE '%copywriter%'
       ORDER BY ordem_exibicao ASC
       LIMIT 1;`,
    )
    .get() as AgentReplyTarget | undefined;
  return fallback ?? null;
}

function isInsideStrictDir(baseDir: string, candidatePath: string): boolean {
  const rel = relative(resolve(baseDir), resolve(candidatePath));
  return Boolean(rel && !rel.startsWith("..") && !isAbsolute(rel));
}

function normalizeCandidateCopyPath(rawRef: string, workspaceRoot: string): string | null {
  let clean = rawRef.trim().replace(/^["'`(<[]+|["'`>),.\]]+$/g, "");
  if (!clean) return null;
  if (/^file:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      clean = decodeURIComponent(parsed.pathname).replace(/^\/([a-zA-Z]:\/)/, "$1");
    } catch {
      return null;
    }
  }
  const normalized = clean.replace(/\\/g, "/");
  const idx = normalized.toLowerCase().indexOf("saidas/copy/");
  const copyRoot = resolve(workspaceRoot, "saidas", "copy");
  if (idx >= 0) {
    const subPath = normalized.slice(idx + "saidas/copy/".length);
    const abs = resolve(copyRoot, subPath);
    return isInsideStrictDir(copyRoot, abs) ? abs : null;
  }
  const abs = isAbsolute(clean) ? resolve(clean) : resolve(workspaceRoot, clean);
  return isInsideStrictDir(copyRoot, abs) ? abs : null;
}

export function extractCaptionFromReplyOrCopyFiles(args: {
  markdown: string;
  anexos?: AnexoChat[];
  workspaceRoot: string;
  fromCopywriter?: boolean;
  taskContext?: { titulo?: string | null; tema?: string | null };
}): { legenda: string; arquivoRelativo: string | null } | null {
  const copyRoot = resolve(args.workspaceRoot, "saidas", "copy");
  const refMatches = Array.from(
    String(args.markdown ?? "").matchAll(/(?:file:\/\/\/[^\s)\]]+|saidas\/copy\/[^\s`'"),\]]+)/gi),
  ).map((m) => m[0]);
  const anexoPaths = (args.anexos ?? [])
    .map((a) => a.caminho_relativo)
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const candidateFiles = Array.from(new Set([...anexoPaths, ...refMatches]))
    .map((ref) => normalizeCandidateCopyPath(ref, args.workspaceRoot))
    .filter((abs): abs is string => Boolean(abs && existsSync(abs)));

  for (const absPath of candidateFiles) {
    try {
      const fileRaw = readFileSync(absPath, "utf8");
      const explicitFromFile = extractExplicitCaptionFromMarkdown(fileRaw, args.taskContext);
      const cleanFromFile = explicitFromFile ?? sanitizeCopywriterCaptionOutput(fileRaw, args.taskContext);
      if (cleanFromFile && !isLikelyNonCaptionText(cleanFromFile, args.taskContext)) {
        const rel = `saidas/copy/${relative(copyRoot, absPath).replace(/\\/g, "/")}`;
        return { legenda: cleanFromFile, arquivoRelativo: rel };
      }
    } catch {
      // ignora erro de leitura pontual em arquivo candidato
    }
  }

  const explicitFromReply = extractExplicitCaptionFromMarkdown(args.markdown, args.taskContext);
  if (explicitFromReply && !isLikelyNonCaptionText(explicitFromReply, args.taskContext)) {
    return { legenda: explicitFromReply, arquivoRelativo: null };
  }

  if (args.fromCopywriter) {
    const cleanReply = sanitizeCopywriterCaptionOutput(args.markdown, args.taskContext);
    if (cleanReply && !isLikelyNonCaptionText(cleanReply, args.taskContext)) {
      return { legenda: cleanReply, arquivoRelativo: null };
    }
  }
  return null;
}

export function syncCaptionToActiveApprovalTask(args: {
  db: CriativoDatabase;
  queue: FifoQueueManager;
  wsHub: WebSocketHub;
  workspaceRoot: string;
  targetAgentId: string;
  sourceAgentId?: string | null;
  markdown: string;
  anexos?: AnexoChat[];
  tarefaIdHint?: string | null;
  fromCopywriter?: boolean;
}): { tarefa: TarefaRegistro; legenda: string } | null {
  const row = (args.tarefaIdHint
    ? args.db.connection
        .prepare(`SELECT tarefa_id FROM projecao_tarefas WHERE tarefa_id = ? LIMIT 1;`)
        .get(args.tarefaIdHint)
    : undefined) as { tarefa_id: string } | undefined;

  let task = row ? args.queue.getTask(row.tarefa_id) : null;
  if (!task || task.status !== "aguardando_aprovacao") {
    const fallbackRow = args.db.connection
      .prepare(
        `SELECT tarefa_id
         FROM projecao_tarefas
         WHERE agente_id = ? AND status = 'aguardando_aprovacao'
         ORDER BY datetime(atualizado_em) DESC
         LIMIT 1;`,
      )
      .get(args.targetAgentId) as { tarefa_id: string } | undefined;
    task = fallbackRow ? args.queue.getTask(fallbackRow.tarefa_id) : null;
  }
  if (!task || task.status !== "aguardando_aprovacao") return null;

  const payload = (task.payload ?? {}) as Record<string, unknown>;
  const extracted = extractCaptionFromReplyOrCopyFiles({
    markdown: args.markdown,
    anexos: args.anexos,
    workspaceRoot: args.workspaceRoot,
    fromCopywriter: Boolean(args.fromCopywriter || args.sourceAgentId === "copywriter"),
    taskContext: {
      titulo: task.titulo,
      tema:
        typeof payload.tema === "string"
          ? payload.tema
          : typeof payload.prompt === "string"
            ? payload.prompt
            : null,
    },
  });
  if (!extracted) return null;

  const prevResult = (task.resultado ?? {}) as Record<string, unknown>;
  const updated = args.queue.updateTaskStatus(task.tarefa_id, task.status, {
    ...prevResult,
    legenda: extracted.legenda,
    legenda_origem: args.sourceAgentId === "copywriter" ? "copywriter" : "inter_agente",
    legenda_agente_id: args.sourceAgentId ?? task.agente_id ?? "copywriter",
    ...(extracted.arquivoRelativo ? { legenda_arquivo: extracted.arquivoRelativo } : {}),
    legenda_gerada_em: new Date().toISOString(),
  });
  args.wsHub.broadcast("task:updated", {
    tarefa: updated,
    origem: "caption_sync",
  });
  return { tarefa: updated, legenda: extracted.legenda };
}

export async function generateTaskCaptionWithCopywriterOp(
  deps: GenerateCaptionWithCopywriterDeps,
  existing: TarefaRegistro,
): Promise<GenerateCaptionWithCopywriterResult> {
  const copywriter = findCopywriterAgent(deps.db);
  if (!copywriter) {
    return {
      status: 422,
      error: "Agente Copywriter não encontrado no estúdio para gerar a legenda.",
    };
  }

  if (!deps.captionGenerator && !deps.studioDeps) {
    return {
      status: 500,
      error: "Motor do Copywriter indisponível nesta rota.",
    };
  }

  const resultado = (existing.resultado ?? {}) as Record<string, unknown>;
  const payload = (existing.payload ?? {}) as Record<string, unknown>;
  const artifacts = extractArtifactsFromTaskResult(resultado);
  const visualAnexos = buildRoutineChatAnexosFromArtifacts(deps.db, artifacts);

  const originalTema =
    typeof payload.tema === "string" && payload.tema.trim()
      ? payload.tema.trim()
      : existing.titulo;
  const rawContextCopy =
    typeof resultado.copy === "string" && resultado.copy.trim()
      ? stripTechnicalArtifactLines(resultado.copy)
      : typeof resultado.texto === "string" && resultado.texto.trim()
        ? stripTechnicalArtifactLines(resultado.texto)
        : "";

  const prompt = [
    "Crie APENAS a legenda final pronta para publicação no Instagram para a arte anexada.",
    "",
    `Formato do conteúdo: ${existing.tipo}`,
    `Pedido / tema de origem: ${originalTema}`,
    rawContextCopy ? `Contexto da arte e pauta:\n${rawContextCopy.slice(0, 1400)}` : "",
    "",
    "Regras obrigatórias:",
    "- Responda SOMENTE com a legenda pronta para copiar/publicar no Instagram em português (pt-BR).",
    "- Comece direto no gancho forte da primeira linha.",
    "- Estruture em parágrafos curtos e escaneáveis com CTA ao final e 3 a 5 hashtags relevantes.",
    "- NÃO inclua saudações, comentários internos, tabelas, caminhos de arquivo (file:///) nem explicações.",
  ]
    .filter(Boolean)
    .join("\n");

  let rawMarkdown = "";
  try {
    if (deps.captionGenerator) {
      const generated = await deps.captionGenerator({
        agente: copywriter,
        prompt,
        anexos: visualAnexos,
      });
      rawMarkdown = generated.markdown;
    } else if (deps.studioDeps) {
      const { generateAgentChatReply } = await import("./routes/agent-reply-runner.ts");
      const generated = await generateAgentChatReply(
        deps.studioDeps,
        copywriter,
        prompt,
        visualAnexos,
        [],
        undefined,
        { channelOrigin: "web", fastCaptionMode: true },
      );
      rawMarkdown = generated.markdown;
    }
  } catch (err) {
    return {
      status: 422,
      error:
        err instanceof Error
          ? err.message
          : "Falha ao acionar o Copywriter para gerar a legenda.",
    };
  }

  const ctx = { titulo: existing.titulo, tema: originalTema };
  if (/\| Etapa do Plano \|/i.test(rawMarkdown) || isLikelyNonCaptionText(rawMarkdown, ctx)) {
    const cleanAttempt = sanitizeCopywriterCaptionOutput(rawMarkdown, ctx);
    if (
      /\| Etapa do Plano \|/i.test(cleanAttempt) ||
      isLikelyNonCaptionText(cleanAttempt, ctx)
    ) {
      return {
        status: 422,
        error:
          "O Copywriter não conseguiu gerar uma legenda válida no momento (verifique a conta/modelo conectado do Copywriter ou escreva a legenda manualmente).",
      };
    }
  }

  const cleanCaption = sanitizeCopywriterCaptionOutput(rawMarkdown, ctx);
  if (
    !cleanCaption ||
    /\| Etapa do Plano \|/i.test(cleanCaption) ||
    isLikelyNonCaptionText(cleanCaption, ctx)
  ) {
    return {
      status: 422,
      error:
        "O Copywriter não retornou uma legenda utilizável. Tente novamente ou escreva manualmente antes de publicar.",
    };
  }

  const updated = deps.queue.updateTaskStatus(existing.tarefa_id, existing.status, {
    ...resultado,
    legenda: cleanCaption,
    legenda_origem: "copywriter",
    legenda_agente_id: copywriter.agente_id,
    legenda_gerada_em: new Date().toISOString(),
  });
  deps.wsHub.broadcast("task:updated", {
    tarefa: updated,
    origem: "copywriter",
  });

  return {
    status: 200,
    tarefa: updated,
    legenda: cleanCaption,
    agente_id: copywriter.agente_id,
  };
}
