export type BrowserChallengeKind =
  | "recaptcha"
  | "hcaptcha"
  | "turnstile"
  | "2fa"
  | "login_wall"
  | "anti_bot";

export interface BrowserChallengeInspectionInput {
  url: string;
  title?: string;
  textSnippet?: string;
  selectorHits?: string[];
}

export interface BrowserChallengeDetectionResult {
  detected: boolean;
  kind?: BrowserChallengeKind;
  action: "continue" | "pause_for_human";
  bypassAttempted: false;
  reason?: string;
  url: string;
  title: string;
}

const CHALLENGE_PATTERNS: Array<{
  kind: BrowserChallengeKind;
  reason: string;
  urlPatterns: RegExp[];
  textPatterns: RegExp[];
  selectors: string[];
}> = [
  {
    kind: "turnstile",
    reason: "Cloudflare Turnstile / verificação anti-bot detectada. Intervenção humana necessária.",
    urlPatterns: [/\/cdn-cgi\/challenge-platform/i, /challenges\.cloudflare\.com/i],
    textPatterns: [/just a moment\.\.\./i, /verify you are human/i, /checking your browser before accessing/i],
    selectors: ['iframe[src*="challenges.cloudflare.com"]', ".cf-turnstile", "#cf-challenge-running"],
  },
  {
    kind: "recaptcha",
    reason: "Google reCAPTCHA detectado na página. Pausado para resolução humana.",
    urlPatterns: [/google\.com\/recaptcha/i, /sorry\/index/i],
    textPatterns: [/i'?m not a robot/i, /não sou um robô/i],
    selectors: ['iframe[src*="recaptcha"]', ".g-recaptcha", "#recaptcha"],
  },
  {
    kind: "hcaptcha",
    reason: "hCaptcha detectado na página. Pausado para resolução humana.",
    urlPatterns: [/hcaptcha\.com/i],
    textPatterns: [/hcaptcha/i, /please complete the security check/i],
    selectors: ['iframe[src*="hcaptcha.com"]', ".h-captcha"],
  },
  {
    kind: "2fa",
    reason: "Solicitação de autenticação em duas etapas (2FA/OTP) detectada.",
    urlPatterns: [/two[-_]?factor|2fa|otp|verification[-_]?code|checkpoint/i],
    textPatterns: [/two[- ]factor authentication/i, /código de verificação/i, /autenticação em duas etapas/i],
    selectors: ['input[autocomplete="one-time-code"]', 'input[name*="totp"]', 'input[name*="otp"]'],
  },
  {
    kind: "login_wall",
    reason: "Tela de login obrigatória ou sessão expirada detectada.",
    urlPatterns: [/\/accounts\/login/i, /\/login\?/i, /checkpoint\/challenge/i],
    textPatterns: [],
    selectors: ['input[type="password"]'],
  },
];

/**
 * Inspeciona passivamente sinais de desafios anti-bot/CAPTCHA/2FA.
 * REGRA DE SEGURANÇA: nunca clica, resolve, aguarda ou tenta burlar nenhum desafio;
 * apenas detecta e sinaliza pausa limpa para takeover humano.
 */
export function inspectBrowserChallenge(
  input: BrowserChallengeInspectionInput
): BrowserChallengeDetectionResult {
  const url = String(input.url ?? "");
  const title = String(input.title ?? "");
  const textSnippet = String(input.textSnippet ?? "");
  const selectorHits = new Set((input.selectorHits ?? []).map((s) => s.toLowerCase()));
  const combinedText = `${title}\n${textSnippet}`;

  for (const rule of CHALLENGE_PATTERNS) {
    if (rule.urlPatterns.some((re) => re.test(url))) {
      return {
        detected: true,
        kind: rule.kind,
        action: "pause_for_human",
        bypassAttempted: false,
        reason: rule.reason,
        url,
        title,
      };
    }
    if (rule.selectors.some((sel) => selectorHits.has(sel.toLowerCase()))) {
      return {
        detected: true,
        kind: rule.kind,
        action: "pause_for_human",
        bypassAttempted: false,
        reason: rule.reason,
        url,
        title,
      };
    }
    if (rule.textPatterns.some((re) => re.test(combinedText))) {
      return {
        detected: true,
        kind: rule.kind,
        action: "pause_for_human",
        bypassAttempted: false,
        reason: rule.reason,
        url,
        title,
      };
    }
  }

  return {
    detected: false,
    action: "continue",
    bypassAttempted: false,
    url,
    title,
  };
}

/**
 * Lê passivamente URL, título e seletores conhecidos de uma página CDP/Playwright para detectar desafios.
 */
export async function detectPageChallenge(page: {
  url?: () => string;
  title?: () => Promise<string>;
  evaluate?: <T>(fn: (sels: string[]) => T, arg: string[]) => Promise<T>;
}): Promise<BrowserChallengeDetectionResult> {
  const url = typeof page.url === "function" ? page.url() : "";
  const title = typeof page.title === "function" ? await page.title().catch(() => "") : "";
  const candidateSelectors = CHALLENGE_PATTERNS.flatMap((r) => r.selectors);
  let textSnippet = "";
  let selectorHits: string[] = [];

  if (typeof page.evaluate === "function") {
    try {
      const domProbe = await page.evaluate((sels: string[]) => {
        interface DomRectLike {
          width: number;
          height: number;
          top: number;
          left: number;
          right: number;
          bottom: number;
        }
        interface DomStyleLike {
          display?: string;
          visibility?: string;
          opacity?: string;
        }
        interface DomElementLike {
          tagName?: string;
          parentElement?: DomElementLike | null;
          hasAttribute?: (name: string) => boolean;
          getAttribute?: (name: string) => string | null;
          closest?: (selector: string) => unknown;
          getBoundingClientRect?: () => DomRectLike;
        }
        interface DomDocLike {
          body?: { innerText?: string };
          documentElement?: { clientWidth?: number; clientHeight?: number };
          querySelector?: (q: string) => DomElementLike | null;
          querySelectorAll?: (q: string) => ArrayLike<DomElementLike>;
        }
        const g = globalThis as unknown as {
          document?: DomDocLike;
          innerWidth?: number;
          innerHeight?: number;
          getComputedStyle?: (el: DomElementLike) => DomStyleLike;
        };
        const doc = g.document;
        if (!doc) return { text: "", hits: [] as string[] };

        const isPassiveInvisibleRecaptcha = (node: DomElementLike): boolean => {
          if (node.closest?.(".grecaptcha-badge")) return true;
          const dataSize = String(node.getAttribute?.("data-size") || "").toLowerCase();
          if (dataSize === "invisible") return true;
          if (String(node.tagName || "").toUpperCase() === "IFRAME") {
            const src = String(node.getAttribute?.("src") || "").toLowerCase();
            if (src.includes("recaptcha")) {
              if (src.includes("size=invisible")) return true;
              if (src.includes("/anchor") && src.includes("badge=") && !src.includes("/bframe")) {
                return true;
              }
            }
          }
          return false;
        };

        const isVisibleInViewport = (node: DomElementLike): boolean => {
          const getStyle = typeof g.getComputedStyle === "function" ? g.getComputedStyle : null;
          if (getStyle) {
            let cur: DomElementLike | null | undefined = node;
            while (cur) {
              if (cur.hasAttribute?.("hidden") || cur.getAttribute?.("aria-hidden") === "true") {
                return false;
              }
              const st = getStyle(cur);
              if (
                st?.display === "none" ||
                st?.visibility === "hidden" ||
                st?.visibility === "collapse" ||
                Number.parseFloat(st?.opacity || "1") <= 0.01
              ) {
                return false;
              }
              cur = cur.parentElement ?? null;
            }
          }
          if (typeof node.getBoundingClientRect === "function") {
            const rect = node.getBoundingClientRect();
            if (!rect || rect.width < 8 || rect.height < 8) return false;
            const vw = g.innerWidth || doc.documentElement?.clientWidth || 1280;
            const vh = g.innerHeight || doc.documentElement?.clientHeight || 800;
            if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= vh || rect.left >= vw) {
              return false;
            }
          }
          return true;
        };

        const hits: string[] = [];
        for (const s of sels) {
          try {
            const list: DomElementLike[] =
              typeof doc.querySelectorAll === "function"
                ? Array.from(doc.querySelectorAll(s))
                : (() => {
                    const single = doc.querySelector?.(s);
                    return single ? [single] : [];
                  })();
            const matched = list.some(
              (el) => Boolean(el) && !isPassiveInvisibleRecaptcha(el) && isVisibleInViewport(el)
            );
            if (matched) hits.push(s);
          } catch {
            // seletor inválido ignorado
          }
        }
        return {
          text: String(doc.body?.innerText ?? "").slice(0, 1200),
          hits,
        };
      }, candidateSelectors);
      textSnippet = domProbe?.text ?? "";
      selectorHits = Array.isArray(domProbe?.hits) ? domProbe.hits : [];
    } catch {
      // falha passiva de inspeção nunca quebra o runtime
    }
  }

  return inspectBrowserChallenge({
    url,
    title,
    textSnippet,
    selectorHits,
  });
}
