import React, { useEffect, useId, useRef, useState } from "react";
import { Blocks, Check, ChevronDown, Plug } from "lucide-react";

export interface CarbonSelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
  badgeColor?: string;
  disabled?: boolean;
}

interface CarbonSelectProps<T extends string = string> {
  id?: string;
  ariaLabel?: string;
  value: T;
  options: readonly CarbonSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

function getOptionBadgeStyle(badgeColor?: string): React.CSSProperties {
  return {
    backgroundColor: badgeColor
      ? `${badgeColor}20`
      : "color-mix(in srgb, var(--studio-success) 16%, transparent)",
    color: badgeColor ?? "var(--studio-success-text)",
  };
}

/**
 * Seletor dropdown customizado adaptado aos temas Claro e Escuro do CriativoOS.
 * Utiliza `role="listbox"` e navegação por teclado sem usar elemento select nativo.
 */
export function CarbonSelect<T extends string = string>({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  placeholder = "Selecionar opção",
  disabled = false,
  className = "",
}: CarbonSelectProps<T>) {
  const autoId = useId();
  const controlId = id ?? `carbon-select-${autoId}`;
  const listboxId = `${controlId}-listbox`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const [activeIndex, setActiveIndex] = useState<number>(selectedIndex);

  useEffect(() => {
    setActiveIndex(selectedIndex);
  }, [selectedIndex, open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const currentOption = options.find((opt) => opt.value === value);

  const commitSelection = (opt: CarbonSelectOption<T> | undefined) => {
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) => {
        for (let step = 1; step <= options.length; step += 1) {
          const idx = (prev + step) % options.length;
          if (!options[idx]?.disabled) return idx;
        }
        return prev;
      });
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) => {
        for (let step = 1; step <= options.length; step += 1) {
          const idx = (prev - step + options.length) % options.length;
          if (!options[idx]?.disabled) return idx;
        }
        return prev;
      });
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      if (open) {
        event.preventDefault();
        commitSelection(options[activeIndex]);
      } else {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        id={controlId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className="w-full flex items-center justify-between gap-2 rounded-[10px] border border-studio-grouped bg-studio-control px-3 py-2 text-left text-[13px] font-normal text-studio-primary transition-colors hover:border-studio-info/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info disabled:opacity-50"
      >
        <span className="flex items-center gap-2 truncate">
          <span className="truncate">{currentOption ? currentOption.label : placeholder}</span>
          {currentOption?.badge && (
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={getOptionBadgeStyle(currentOption.badgeColor)}
            >
              {currentOption.badge}
            </span>
          )}
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 text-studio-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ?? "Opções disponíveis"}
          className="absolute left-0 right-0 z-50 mt-1.5 max-h-64 overflow-y-auto rounded-[12px] border border-studio-grouped bg-studio-surface p-1 shadow-studio-popover"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isFocused = idx === activeIndex;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => commitSelection(opt)}
                className={`w-full flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] transition-colors ${
                  isFocused
                    ? "bg-studio-control-active text-studio-primary"
                    : "text-studio-secondary hover:bg-studio-control"
                } disabled:opacity-45`}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-normal">{opt.label}</span>
                    {opt.badge && (
                      <span
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                        style={getOptionBadgeStyle(opt.badgeColor)}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </span>
                  {opt.description && (
                    <span className="mt-0.5 block truncate text-[11px] text-studio-muted">
                      {opt.description}
                    </span>
                  )}
                </span>
                {isSelected && <Check size={14} className="shrink-0 text-studio-info" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface SlidingTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  disabled?: boolean;
}

interface SlidingTabsProps<T extends string = string> {
  ariaLabel?: string;
  value: T;
  tabs: readonly SlidingTabItem<T>[];
  onChange: (id: T) => void;
  variant?: "light" | "subtle";
  className?: string;
}

/**
 * Alternador segmentado temático (`role="tablist"` e `role="tab"`).
 */
export function SlidingTabs<T extends string = string>({
  ariaLabel = "Seletor de abas",
  value,
  tabs,
  onChange,
  variant = "light",
  className = "",
}: SlidingTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-1 rounded-[12px] border border-studio-grouped bg-studio-control p-1 ${className}`}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        const activeClasses =
          variant === "light"
            ? "bg-studio-light text-studio-on-light font-semibold shadow-sm"
            : "bg-studio-control-active text-studio-primary font-semibold";
        const idleClasses = "text-studio-muted hover:text-studio-primary font-normal";

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={tab.disabled}
            onClick={() => !tab.disabled && onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info disabled:opacity-45 ${
              active ? activeClasses : idleClasses
            }`}
          >
            <span>{tab.label}</span>
            {typeof tab.count === "number" && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                  active
                    ? variant === "light"
                      ? "bg-studio-canvas/20 text-studio-on-light"
                      : "bg-studio-canvas text-studio-secondary"
                    : "bg-studio-canvas text-studio-muted"
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const SVG_LOGO_SLUGS = new Set(
  "whatsapp,instagram,telegram,github,google-calendar,google-drive,postgresql,notion,obsidian,trello,honcho,apple-apps,sentry,appsignal,netlify,render,huggingface,stripe,postiz,robinhood,ahrefs,akiflow,algolia,artie,basecamp,bird,browserless,calendly,clerk,convex,datadog,dropbox,evernote,fanvue,gitbook,godaddy,grafana,helpscout,hex,hostinger,ifttt,invideo,kit,magnific,meta-ads,mixpanel,mobbin,pennylane,picsart,roam,salesloft,seranking,tinyfish,upwork,zapier,datadog-eu,hubspot,mem0".split(",")
);
const ICO_LOGO_SLUGS = new Set(["slack", "exa", "magicpatterns"]);
const PNG_LOGO_SLUGS = new Set(
  "fish-audio,aave,canva,linear,atlassian,todoist,ticktick,cobrain,hindsight,figma,paper,higgsfield,sunra,elevenlabs,gitlab,vercel,cloudflare,supabase,neon,prisma,railway,cloud66,context7,revenuecat,posthog,airtable,firecrawl,brave-search,resend,omnisend,trypost,composio,clickup,coinbase,1inch,21st,2chat,adobe-analytics,adspirer,affinity,agentmail,airwallex,aleph,allo,alphavantage,amplemarket,amplitude,ando,apify,apollo,atlan,attio,aws-knowledge,base44,beehiiv,betterstack,blotato,brex,brightdata,buffer,buildkite,cartesia,circleback,clarify,clickhouse,close,cloudinary,coda,coingecko,craft,crustdata,customerio,dart,dataforseo,dealroom,deepledger,deepwiki,dida365,digitalocean,eden,era,etoro,excalidraw,extend,fal,fastmail,fathom,feishu,fellow,fireflies,floot,folk,freee,futu,gojiberry,granola,greenhouse,guru,harmonic,helium10,heyreach,highlevel,hospitable,ibkr,incidentio,instantly,intercom,jobtread,kajabi,kensho,klaviyo,knowify,krisp,lark,launchdarkly,lemlist,littlebird,localmcp,longbridge,lovable,lusha,mailerlite,make,massive,mem,mercury,metricool,miro,monarch,monday,moomoo,mural,navan,northbeam,omneky,openart,opusclip,otter,pandadoc,parallel,pipedrive,planetscale,planningcenter,plaud,postman,profound,public,pylon,qonto,quo,raindrop,ramp,readai,readwise,refero,restream,riverside,runpod,runway,ryze,sanity,scrapecreators,searchatlas,semrush,servicem8,smartlead,snaptrade,sonarqube,spacefast,speko,square,statsig,sunsama,superhuman,superme,supermemory,svelte,syncro,tableau,tavily,tessie,tradingview,transcriptapi,truthifi,turso,twilio-docs,typeform,typefully,ubersuggest,videogen,vidiq,webflow,wellnessproject,whop,windsor,withings,wix,wordpress,workable,workos,wpvibe,ynab,you,zoominfo,coinmarketcap".split(",")
);

function resolveCatalogLogoPath(slugKey: string): string | null {
  if (!slugKey) return null;
  if (SVG_LOGO_SLUGS.has(slugKey)) return `/logos/${slugKey}.svg`;
  if (PNG_LOGO_SLUGS.has(slugKey)) return `/logos/${slugKey}.png`;
  if (ICO_LOGO_SLUGS.has(slugKey)) return `/logos/${slugKey}.ico`;
  return null;
}

const BRAND_SVG_FALLBACKS: Record<string, { bg: string; fg: string; pathD: string }> = {
  figma: { bg: "hsl(0 0% 12%)", fg: "hsl(14 89% 53%)", pathD: "M9 3h3a2 2 0 1 1 0 4H9V3Zm0 4h3a2 2 0 1 1 0 4H9V7Zm0 4h1.5a2 2 0 1 1 0 4H9v-4ZM6 5a2 2 0 0 1 2-2h1v4H8a2 2 0 0 1-2-2Zm0 4a2 2 0 0 1 2-2h1v4H8a2 2 0 0 1-2-2Z" },
  "google-drive": { bg: "hsl(215 28% 17%)", fg: "hsl(136 53% 43%)", pathD: "M9 3h4l5 9h-4L9 3Zm-5 9 4-7 2 3.5-4 7L4 12Zm3 4h11l-2 3.5H5L7 16Z" },
  instagram: { bg: "hsl(340 75% 54%)", fg: "hsl(0 0% 100%)", pathD: "M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm5 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm5-1.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" },
  elevenlabs: { bg: "hsl(0 0% 8%)", fg: "hsl(0 0% 100%)", pathD: "M8 5h2.5v14H8V5Zm5.5 0H16v14h-2.5V5Z" },
  github: { bg: "hsl(213 13% 16%)", fg: "hsl(0 0% 100%)", pathD: "M12 3a9 9 0 0 0-2.8 17.5c.4.1.6-.2.6-.4v-1.5c-2.5.5-3-1-3-1-.4-1-.9-1.3-.9-1.3-.8-.5.1-.5.1-.5.8.1 1.3.9 1.3.9.8 1.3 2 .9 2.5.7.1-.6.3-.9.6-1.1-2-.2-4-1-4-4.4 0-1 .4-1.8.9-2.4-.1-.2-.4-1.1.1-2.3 0 0 .8-.2 2.5.9a8.6 8.6 0 0 1 4.6 0c1.7-1.1 2.5-.9 2.5-.9.5 1.2.2 2.1.1 2.3.6.6.9 1.4.9 2.4 0 3.4-2.1 4.2-4.1 4.4.3.3.6.8.6 1.7v2.4c0 .2.2.5.6.4A9 9 0 0 0 12 3Z" },
  whatsapp: { bg: "hsl(142 70% 49%)", fg: "hsl(203 41% 7%)", pathD: "M12 4a8 8 0 0 0-6.8 12.2L4 20l4-.9A8 8 0 1 0 12 4Zm-2.5 4.7c.2 0 .4 0 .6.4l.7 1.7c.1.2 0 .4-.1.5l-.5.6c.5.9 1.3 1.7 2.2 2.2l.6-.5c.1-.1.3-.2.5-.1l1.7.7c.3.2.4.4.4.6 0 .7-.5 1.3-1.2 1.4-1.5.2-3.4-.6-4.8-2-1.4-1.4-2.2-3.3-2-4.8.1-.7.7-1.2 1.4-1.2Z" },
  telegram: { bg: "hsl(199 74% 49%)", fg: "hsl(0 0% 100%)", pathD: "M20 5 3.5 11.4c-.9.4-.9 1.1 0 1.4l4.2 1.3 1.6 5c.2.5.7.6 1.1.3l2.3-2.1 4.4 3.2c.8.4 1.3.2 1.5-.7L21.3 6c.2-.9-.4-1.4-1.3-1Z" },
};

function buildMonogramSpec(slugKey: string, name?: string) {
  const seed = slugKey || (name ?? "").trim().toLowerCase() || "app";
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const cleanWords = (name || slugKey).replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  const glyph =
    cleanWords.length >= 2
      ? `${cleanWords[0][0]}${cleanWords[1][0]}`.toUpperCase()
      : (cleanWords[0] || seed).slice(0, 2).toUpperCase();
  return { bg: `hsl(${hash % 360} 62% 40%)`, fg: "hsl(0 0% 100%)", glyph };
}

interface AppBrandIconProps {
  slug?: string | null;
  name?: string;
  logoPath?: string | null;
  size?: number;
  kind?: "app" | "mcp";
}

/**
 * Ícone de marca local servido de `apps/web/public/logos/` com fallback em SVG ou monograma.
 */
export function AppBrandIcon({ slug, name, logoPath, size = 32, kind = "app" }: AppBrandIconProps) {
  const key = (slug ?? "").trim().toLowerCase();
  const resolvedLogoPath = logoPath?.trim() || (key ? resolveCatalogLogoPath(key) : null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(resolvedLogoPath) && failedSrc !== resolvedLogoPath;

  if (showImage && resolvedLogoPath) {
    const padClass = size <= 24 ? "p-0.5" : "p-1";
    return (
      <span
        aria-label={name ? `Ícone de ${name}` : `Ícone ${key}`}
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-studio bg-[var(--studio-logo-tile-bg,hsl(0_0%_100%/0.96))] ${padClass}`}
      >
        <img
          src={resolvedLogoPath}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(resolvedLogoPath)}
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  const svgSpec = key ? BRAND_SVG_FALLBACKS[key] : undefined;
  if (svgSpec) {
    return (
      <span
        aria-label={name ? `Ícone de ${name}` : `Ícone ${key}`}
        style={{ width: size, height: size, backgroundColor: svgSpec.bg, color: svgSpec.fg }}
        className="inline-flex shrink-0 items-center justify-center rounded-[8px] border border-studio font-semibold"
      >
        <svg width={Math.round(size * 0.6)} height={Math.round(size * 0.6)} viewBox="0 0 24 24" fill="currentColor">
          <path d={svgSpec.pathD} />
        </svg>
      </span>
    );
  }

  if (key || name?.trim()) {
    const mono = buildMonogramSpec(key, name);
    return (
      <span
        aria-label={name ? `Ícone de ${name}` : `Ícone ${key}`}
        style={{ width: size, height: size, backgroundColor: mono.bg, color: mono.fg }}
        className="inline-flex shrink-0 items-center justify-center rounded-[8px] border border-studio font-semibold tracking-tight"
      >
        <span style={{ fontSize: Math.max(9, Math.round(size * 0.36)) }}>{mono.glyph}</span>
      </span>
    );
  }

  const Fallback = kind === "mcp" ? Plug : Blocks;
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-[8px] border border-studio-grouped bg-studio-control text-studio-info"
    >
      <Fallback size={Math.max(14, Math.round(size * 0.52))} />
    </span>
  );
}
