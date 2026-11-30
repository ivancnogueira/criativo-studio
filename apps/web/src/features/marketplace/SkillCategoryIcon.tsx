import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  Code2,
  Compass,
  FileText,
  Palette,
  Settings2,
  Sparkles,
  Workflow,
  Zap,
} from "lucide-react";

type VisualEntry = readonly [tokens: readonly string[], Icon: LucideIcon, toneClass: string];

const CATEGORY_VISUALS: readonly VisualEntry[] = [
  [["produtividade"], Zap, "bg-orange-500/12 text-orange-500 border-orange-500/25"],
  [["documentos", "copy", "conteudo", "conteúdo"], FileText, "bg-violet-500/12 text-violet-500 border-violet-500/25"],
  [["design", "criacao", "criação", "video", "vídeo"], Palette, "bg-pink-500/12 text-pink-500 border-pink-500/25"],
  [["codigo", "código", "engenharia", "gsd", "sistema"], Code2, "bg-blue-500/12 text-blue-500 border-blue-500/25"],
  [["pesquisa", "estrategia", "estratégia"], Compass, "bg-amber-500/12 text-amber-500 border-amber-500/25"],
  [["automacao", "automação", "rotinas"], Workflow, "bg-emerald-500/12 text-emerald-500 border-emerald-500/25"],
  [["dados", "analytics", "integracao", "integração"], BarChart3, "bg-cyan-500/12 text-cyan-500 border-cyan-500/25"],
  [["operacoes", "operações"], Settings2, "bg-teal-500/12 text-teal-500 border-teal-500/25"],
];

const FALLBACK_TONE = "bg-studio-info/12 text-studio-info border-studio-info/25";

/**
 * Tile `38x38px` (`rounded-[11px]`) em soft-tint translúcido para categorias de habilidades.
 */
export function SkillCategoryIcon({ category }: { category: string }) {
  const normalized = category.trim().toLowerCase();
  const matched = normalized
    ? CATEGORY_VISUALS.find(([tokens]) => tokens.some((t) => normalized.includes(t)))
    : undefined;
  const Icon = matched?.[1] ?? Sparkles;
  const toneClass = matched?.[2] ?? FALLBACK_TONE;

  return (
    <span
      aria-hidden="true"
      className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] border ${toneClass}`}
    >
      <Icon size={18} strokeWidth={1.9} />
    </span>
  );
}
