#!/usr/bin/env node
/**
 * check:theme-tokens (Fase 51, LOJA51-06)
 * Guardrail anti-regressão do Modo Claro real:
 *  1) tokens-studio.css define as chaves estruturais em :root e no tema light;
 *  2) apps/web/src não reintroduz classes estruturais de tema escuro hardcoded;
 *  3) catálogo da Loja: >= 266 apps, logoPath válido no disco e zero referência a OpenBot.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = process.cwd();
const webSrc = join(root, "apps", "web", "src");
const failures = [];

const REQUIRED_TOKENS = [
  "--studio-bg-frame", "--studio-bg-canvas", "--studio-bg-surface", "--studio-bg-surface-raised",
  "--studio-bg-control", "--studio-bg-sheet-inset", "--studio-text-primary", "--studio-text-secondary",
  "--studio-text-muted", "--studio-border", "--studio-border-strong",
];

const css = readFileSync(join(webSrc, "styles", "tokens-studio.css"), "utf8");
const lightStart = css.indexOf('html[data-studio-theme="light"]');
if (lightStart < 0) failures.push('tokens-studio.css: bloco html[data-studio-theme="light"] ausente');
const lightBlock = lightStart < 0 ? "" : css.slice(lightStart, css.indexOf("}", lightStart));
const rootBlock = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
for (const tok of REQUIRED_TOKENS) {
  if (!lightBlock.includes(`${tok}:`)) failures.push(`tema light sem token ${tok}`);
  if (!rootBlock.includes(`${tok}:`)) failures.push(`:root sem token ${tok}`);
}

/** Arquivos de arte, identidade ou swatches onde cores fixas são dado, não estrutura. */
const EXCLUDED = [
  "styles/tokens-studio.css", "theme/theme-palette.ts", "components/CriativoSymbolLogo.tsx",
  "components/ProviderLogo.tsx", "components/StudioColorPicker.tsx", "features/chat/chat-bubble-theme.ts",
  "features/chat/chat-markdown-renderer.tsx", "features/pages/usage-chart-helpers.ts",
  "features/preview/InstagramMobilePreview.tsx", "features/social-studio/CarouselStoriesStudioEditor.tsx",
  "features/settings/SettingsAppearanceTab.tsx", "components/VideoThumbnail.tsx",
  "features/workflows/workflow-canvas-helpers.ts", "features/workflows/WorkflowCollaborativeCursors.tsx",
];
const isExcluded = (rel) =>
  EXCLUDED.includes(rel) || /^hooks\/useStudio[^/]*\.ts$/.test(rel) ||
  (rel.startsWith("components/avatars/") && !rel.endsWith("AvatarAppearancePicker.tsx"));

const FORBIDDEN = [
  /\b(?:bg|border)-\[#(?:0D0D0D|101010|141414|181818|1A1A1A|212121|242424|2A2A2A)\]/,
  /\btext-\[#(?:F0F0F0|DCDCDC|979797|6A6A6A)\]/,
  /\bborder-white\/(?:10|\[0\.0[68]\]|\[0\.12\])/,
  /\bbg-white\/\[0\.0[1-8]\]/,
];
/** Fundos sólidos coloridos onde text-white é correto; "dark:text-" na mesma linha marca par intencional claro/escuro. */
const SOLID_BG = /bg-studio-(?:info|success|danger|warning|accent|light)\b|bg-black\b|bg-\[#[0-9A-Fa-f]{6}\]|bg-(?:emerald|green|blue|red|amber|orange|violet|rose)-[5-9]00|bg-gradient|\bfrom-\[|bg-white\b|dark:text-/;
/** text-white sobre fundo sólido dinâmico definido por style={{ backgroundColor }} em outra linha. */
const DYNAMIC_BG_FILES = ["features/chat/UiHoldButton.tsx"];

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

for (const file of walk(webSrc)) {
  const rel = relative(webSrc, file).split(sep).join("/");
  if (isExcluded(rel)) continue;
  const dynamicBg = DYNAMIC_BG_FILES.includes(rel);
  readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (/^(\/\/|\*|\/\*|\{\/\*)/.test(trimmed)) return;
    const code = line.replace(/\/\*.*?\*\//g, "");
    if (FORBIDDEN.some((re) => re.test(code)) ||
        (!dynamicBg && /(?<![:\w-])text-white\b/.test(code) && /className|["'`]/.test(code) && !SOLID_BG.test(code))) {
      failures.push(`${rel}:${i + 1}: cor estrutural de tema escuro hardcoded -> ${trimmed.slice(0, 110)}`);
    }
  });
}

const FULL_WIDTH_PAGES = [
  "features/pages/FilesVaultPage.tsx", "features/pages/TasksQueuePage.tsx",
  "features/pages/UsageMetricsPage.tsx", "features/pages/ConnectorsPage.tsx",
  "features/pages/ProvidersCatalogView.tsx", "features/pages/ProvidersMasterView.tsx",
  "features/social-studio/PublishedGalleryMetricsPage.tsx",
  "features/social-studio/comment-dm/CommentDmAutomationPage.tsx",
];
for (const pageRel of FULL_WIDTH_PAGES) {
  const src = readFileSync(join(webSrc, pageRel), "utf8");
  if (/max-w-(?:\[\d+px\]|[4-7]xl)\b[^\n"']*mx-auto|mx-auto[^\n"']*max-w-(?:\[\d+px\]|[4-7]xl)\b/.test(src)) {
    failures.push(`${pageRel}: container de página deve permanecer largura full (w-full), sem max-w-* mx-auto`);
  }
}

const bundlePath = join(root, "apps", "daemon", "src", "marketplace", "catalog", "catalog-bundle.json");
const rawBundle = readFileSync(bundlePath, "utf8");
const bundle = JSON.parse(rawBundle);
if (!Array.isArray(bundle.apps) || bundle.apps.length < 266) failures.push(`catálogo com ${bundle.apps?.length ?? 0} apps (< 266)`);
if (/openbot/i.test(rawBundle)) failures.push("catalog-bundle.json contém referência a OpenBot");
for (const app of bundle.apps ?? []) {
  if (!app.logoPath || !existsSync(join(root, "apps", "web", "public", app.logoPath))) {
    failures.push(`app ${app.slug}: logoPath ausente ou inexistente (${app.logoPath ?? "sem logoPath"})`);
  }
}

if (failures.length) {
  console.error(`check:theme-tokens — ${failures.length} violação(ões):`);
  for (const f of failures.slice(0, 80)) console.error(`  - ${f}`);
  if (failures.length > 80) console.error(`  ... e mais ${failures.length - 80}`);
  process.exit(1);
}
console.log(`check:theme-tokens — OK (${bundle.apps.length} apps com logo local, tokens light/dark completos, zero cor estrutural escura hardcoded).`);
