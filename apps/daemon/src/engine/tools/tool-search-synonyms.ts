/**
 * Normalização lexical, sinônimos bidirecionais PT-BR ↔ EN e ranqueamento BM25 zero-dependências
 * para o `LazyToolRouter` (`tool_search` — Fase 50 / D-09).
 */

export interface SearchableToolDoc {
  name: string;
  category: string;
  summary: string;
  paramKeys: string[];
}

export interface WeightedQueryToken {
  token: string;
  weight: number;
}

export interface RankedToolMatch<T extends SearchableToolDoc> {
  doc: T;
  score: number;
  strong: boolean;
}

const GENERIC_SEARCH_VERBS = new Set([
  "get",
  "list",
  "read",
  "run",
  "set",
  "update",
  "create",
  "delete",
  "ver",
  "listar",
  "ler",
  "criar",
  "abrir",
]);

/** Grupos bidirecionais leves de sinônimos PT-BR ↔ EN usados na expansão de consultas. */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["arquivo", "arquivos", "pasta", "pastas", "diretorio", "downloads", "file", "files", "folder", "folders", "directory", "dir", "fs"],
  ["listar", "exibir", "list", "ls"],
  ["ler", "abrir", "ver", "inspecionar", "read", "inspect"],
  ["criar", "nova", "create", "mkdir"],
  ["mover", "renomear", "organizar", "move", "rename", "organize"],
  ["apagar", "deletar", "remover", "excluir", "delete", "remove", "rm"],
  ["video", "clipe", "filme", "reel", "reels", "cena", "cenas", "remotion", "ffmpeg"],
  ["imagem", "arte", "foto", "image", "picture"],
  ["navegador", "navegar", "site", "pagina", "aba", "url", "browser", "web", "tab", "navigate", "screenshot"],
  ["tabela", "planilha", "dados", "banco", "sql", "query", "table", "tables", "data", "execute"],
  ["rotina", "agendar", "horario", "cron", "routine", "schedule", "wakeup"],
  ["fluxo", "automacao", "pipeline", "workflow"],
  ["chave", "segredo", "senha", "token", "key", "vault"],
  ["agente", "equipe", "time", "canal", "agent", "channel", "section"],
  ["instagram", "publicar", "metrica", "meta", "publish", "insights"],
  ["habilidade", "habilidades", "skill", "skills", "manual", "manuais", "especialidade", "especialidades"],
];

const SYNONYM_LOOKUP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const existing = SYNONYM_LOOKUP.get(term) ?? [];
    for (const peer of group) {
      if (peer !== term && !existing.includes(peer)) {
        existing.push(peer);
      }
    }
    SYNONYM_LOOKUP.set(term, existing);
  }
}

export function normalizeSearchText(raw: string): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function tokenizeSearchText(raw: string): string[] {
  const splitCamel = String(raw ?? "").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const normalized = normalizeSearchText(splitCamel);
  const parts = normalized.split(/[^a-z0-9]+/).filter((tok) => tok.length >= 2);
  return parts;
}

export function expandQueryTokensWithSynonyms(tokens: string[]): WeightedQueryToken[] {
  const weights = new Map<string, number>();
  for (const rawTok of tokens) {
    const tok = normalizeSearchText(rawTok).trim();
    if (tok.length < 2) continue;
    weights.set(tok, 1.0);
    const synonyms = SYNONYM_LOOKUP.get(tok);
    if (!synonyms) continue;
    for (const syn of synonyms) {
      const prev = weights.get(syn) ?? 0;
      if (0.7 > prev) {
        weights.set(syn, 0.7);
      }
    }
  }
  return Array.from(weights.entries()).map(([token, weight]) => ({ token, weight }));
}

interface TokenizedDoc<T extends SearchableToolDoc> {
  doc: T;
  lowerName: string;
  nameTokens: string[];
  paramTokens: string[];
  categoryTokens: string[];
  summaryTokens: string[];
  allUniqueTokens: Set<string>;
}

function countTermFreq(tokens: readonly string[], term: string): number {
  let count = 0;
  for (const tok of tokens) {
    if (tok === term) {
      count += 1;
    } else if (tok.length > term.length && term.length >= 3 && tok.includes(term)) {
      count += 0.65;
    }
  }
  return count;
}

function bm25FieldScore(tf: number, dl: number, avgDl: number, idf: number, fieldWeight: number): number {
  if (tf <= 0) return 0;
  const k1 = 1.2;
  const b = 0.75;
  const norm = 1 - b + b * (dl / Math.max(1, avgDl));
  const sat = (tf * (k1 + 1)) / (tf + k1 * norm);
  return fieldWeight * idf * sat;
}

export function rankToolsBm25<T extends SearchableToolDoc>(
  docs: readonly T[],
  queryStrings: readonly string[],
  options?: { limit?: number },
): Array<RankedToolMatch<T>> {
  const limit = Math.max(1, Math.min(50, options?.limit ?? 10));
  if (docs.length === 0) return [];

  const cleanQueries = queryStrings.map((q) => normalizeSearchText(q).trim()).filter(Boolean);
  const rawTokens = Array.from(new Set(cleanQueries.flatMap((q) => tokenizeSearchText(q))));
  if (rawTokens.length === 0) {
    return docs.slice(0, limit).map((doc) => ({ doc, score: 1, strong: false }));
  }

  const expanded = expandQueryTokensWithSynonyms(rawTokens);
  const prepared: Array<TokenizedDoc<T>> = docs.map((doc) => {
    const nameTokens = tokenizeSearchText(doc.name);
    const paramTokens = doc.paramKeys.flatMap((k) => tokenizeSearchText(k));
    const categoryTokens = tokenizeSearchText(doc.category);
    const summaryTokens = tokenizeSearchText(doc.summary);
    return {
      doc,
      lowerName: normalizeSearchText(doc.name),
      nameTokens,
      paramTokens,
      categoryTokens,
      summaryTokens,
      allUniqueTokens: new Set([...nameTokens, ...paramTokens, ...categoryTokens, ...summaryTokens]),
    };
  });

  const nDocs = prepared.length;
  const avgName = prepared.reduce((acc, d) => acc + d.nameTokens.length, 0) / nDocs;
  const avgParam = prepared.reduce((acc, d) => acc + d.paramTokens.length, 0) / nDocs;
  const avgCat = prepared.reduce((acc, d) => acc + d.categoryTokens.length, 0) / nDocs;
  const avgSum = prepared.reduce((acc, d) => acc + d.summaryTokens.length, 0) / nDocs;

  const idfMap = new Map<string, number>();
  for (const { token } of expanded) {
    let df = 0;
    for (const item of prepared) {
      if (item.allUniqueTokens.has(token) || (token.length >= 3 && item.lowerName.includes(token))) {
        df += 1;
      }
    }
    idfMap.set(token, Math.log(1 + (nDocs - df + 0.5) / (df + 0.5)));
  }

  const scored: Array<RankedToolMatch<T>> = [];
  for (const item of prepared) {
    const exactHit = cleanQueries.some((q) => q === item.lowerName);
    const rawSubstringHit = cleanQueries.some((q) => q.length >= 4 && item.lowerName.includes(q));
    let score = exactHit ? 25 : rawSubstringHit ? 12 : 0;
    let nonGenericLiteralNameHits = 0;

    for (const { token, weight } of expanded) {
      const idf = idfMap.get(token) ?? 0.5;
      const nameTf = countTermFreq(item.nameTokens, token);
      const paramTf = countTermFreq(item.paramTokens, token);
      const catTf = countTermFreq(item.categoryTokens, token);
      const sumTf = countTermFreq(item.summaryTokens, token);

      score += weight * (
        bm25FieldScore(nameTf, item.nameTokens.length, avgName, idf, 3.0) +
        bm25FieldScore(paramTf, item.paramTokens.length, avgParam, idf, 1.5) +
        bm25FieldScore(catTf, item.categoryTokens.length, avgCat, idf, 1.5) +
        bm25FieldScore(sumTf, item.summaryTokens.length, avgSum, idf, 1.0)
      );

      if (weight >= 1.0 && !GENERIC_SEARCH_VERBS.has(token) && item.lowerName.includes(token)) {
        score += 10;
        nonGenericLiteralNameHits += 1;
      }
    }

    if (score <= 0) continue;

    const nonGenericParts = item.nameTokens.filter((p) => !GENERIC_SEARCH_VERBS.has(p));
    const allNonGenericMatched =
      nonGenericParts.length > 0 &&
      nonGenericLiteralNameHits > 0 &&
      nonGenericParts.every((part) => rawTokens.some((tok) => part.includes(tok) || tok.includes(part)));
    const topLiteralNameScore = nonGenericLiteralNameHits >= 1 && score >= 14;

    scored.push({
      doc: item.doc,
      score,
      strong: exactHit || rawSubstringHit || allNonGenericMatched || nonGenericLiteralNameHits >= 2 || topLiteralNameScore,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.doc.name.localeCompare(b.doc.name));
  return scored.slice(0, limit);
}
