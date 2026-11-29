import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { CriativoDatabase } from "../src/database/client.ts";
import { HistorySearchService } from "../src/engine/runner/history-search-service.ts";
import {
  detectPageChallenge,
  inspectBrowserChallenge,
} from "../src/engine/tools/browser-challenge-detector.ts";
import { BrowserPolicyGuard } from "../src/engine/tools/browser-policy-guard.ts";

test("HistorySearchService.searchGlobalStudio retorna agentes/workflows/arquivos e aplica redacao de segredos", () => {
  const db = new CriativoDatabase({ dbPath: ":memory:" });
  db.initializeDatabase();
  const now = new Date().toISOString();

  db.connection
    .prepare(
      `INSERT INTO projecao_agentes (
        agente_id, nome, papel, modelo_padrao, status, skills_paths_json, config_json, ordem_exibicao, atualizado_em
      ) VALUES ('estrategista', 'Estrategista Editorial', 'Planejamento', 'gemini-2.5-flash', 'ocioso', '[]', '{}', 1, ?);`
    )
    .run(now);

  db.connection
    .prepare(
      `INSERT INTO projecao_conversas_chat (
        mensagem_id, canal_id, agente_id, autor, autor_nome, conteudo_markdown,
        anexos_json, steps_json, lida, criado_em, item_type, status, ordinal, metadados_json
      ) VALUES (?, 'agente:estrategista', 'estrategista', 'usuario', 'Você', ?, '[]', '[]', 1, ?, 'mensagem', 'completed', 0, '{}');`
    )
    .run(
      `msg-${randomUUID().slice(0, 8)}`,
      "Campanha editorial com token secreto sk-segredo1234567890abcd",
      now
    );

  const search = new HistorySearchService({
    db,
    redactSecrets: (txt) => txt.replace(/sk-[a-z0-9]+/gi, "[REDACTED]"),
  });

  // Busca por segredo não encontra correspondência e não vaza
  const oracleAttempt = search.searchGlobalStudio("sk-segredo1234567890abcd", 5);
  assert.equal(oracleAttempt.grupos.mensagens.length, 0);

  // Busca legítima retorna agente e mensagem redigida
  const out = search.searchGlobalStudio("editorial", 5);
  assert.equal(out.grupos.agentes.length, 1);
  assert.equal(out.grupos.mensagens.length, 1);
  assert.ok(!out.grupos.mensagens[0]!.titulo.includes("sk-segredo1234567890abcd"));
  assert.ok(out.grupos.mensagens[0]!.titulo.includes("[REDACTED]"));
});

test("BrowserChallengeDetector identifica Turnstile, reCAPTCHA, hCaptcha e 2FA pausando para humano sem bypass", () => {
  const turnstile = inspectBrowserChallenge({
    url: "https://example.com/cdn-cgi/challenge-platform/h/b/orchestrate",
    title: "Just a moment...",
    selectorHits: [".cf-turnstile"],
  });
  assert.equal(turnstile.detected, true);
  assert.equal(turnstile.kind, "turnstile");
  assert.equal(turnstile.action, "pause_for_human");
  assert.equal(turnstile.bypassAttempted, false);

  const recaptcha = inspectBrowserChallenge({
    url: "https://example.com/checkout",
    selectorHits: [".g-recaptcha"],
  });
  assert.equal(recaptcha.detected, true);
  assert.equal(recaptcha.kind, "recaptcha");
  assert.equal(recaptcha.bypassAttempted, false);

  const hcaptcha = inspectBrowserChallenge({
    url: "https://example.com/verify",
    textSnippet: "Please complete the security check via hCaptcha",
  });
  assert.equal(hcaptcha.detected, true);
  assert.equal(hcaptcha.kind, "hcaptcha");

  const twoFa = inspectBrowserChallenge({
    url: "https://example.com/2fa/verify",
    selectorHits: ['input[autocomplete="one-time-code"]'],
  });
  assert.equal(twoFa.detected, true);
  assert.equal(twoFa.kind, "2fa");

  const clean = inspectBrowserChallenge({
    url: "https://instagram.example/explore",
    title: "Feed Público",
  });
  assert.equal(clean.detected, false);
  assert.equal(clean.action, "continue");
});

test("detectPageChallenge ignora reCAPTCHA Enterprise invisível/oculto e pausa apenas quando desafio visual está visível", async () => {
  type MockDomEl = {
    tagName: string;
    attrs: Record<string, string>;
    closestBadge?: boolean;
    parentElement?: MockDomEl | null;
    style: { display: string; visibility: string; opacity: string };
    rect: { width: number; height: number; top: number; left: number; right: number; bottom: number };
    hasAttribute: (n: string) => boolean;
    getAttribute: (n: string) => string | null;
    closest: (sel: string) => unknown;
    getBoundingClientRect: () => MockDomEl["rect"];
  };

  const makeEl = (opts: Partial<MockDomEl>): MockDomEl => {
    const attrs = opts.attrs ?? {};
    const style = opts.style ?? { display: "block", visibility: "visible", opacity: "1" };
    const rect = opts.rect ?? { width: 320, height: 480, top: 100, left: 100, right: 420, bottom: 580 };
    return {
      tagName: opts.tagName ?? "IFRAME",
      attrs,
      closestBadge: opts.closestBadge ?? false,
      parentElement: opts.parentElement ?? null,
      style,
      rect,
      hasAttribute: (n) => n in attrs,
      getAttribute: (n) => attrs[n] ?? null,
      closest: (sel) => (sel === ".grecaptcha-badge" && opts.closestBadge ? {} : null),
      getBoundingClientRect: () => rect,
    };
  };

  const runWithElements = async (elements: MockDomEl[]) => {
    const g = globalThis as unknown as {
      document?: unknown;
      innerWidth?: number;
      innerHeight?: number;
      getComputedStyle?: (el: MockDomEl) => MockDomEl["style"];
    };
    const prevDoc = g.document;
    const prevW = g.innerWidth;
    const prevH = g.innerHeight;
    const prevStyle = g.getComputedStyle;
    g.innerWidth = 1280;
    g.innerHeight = 800;
    g.getComputedStyle = (el: MockDomEl) => el.style;
    g.document = {
      body: { innerText: "Projeto pronto" },
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      querySelectorAll: (sel: string) =>
        sel === 'iframe[src*="recaptcha"]' ? elements : [],
    };
    try {
      return await detectPageChallenge({
        url: "https://flow.example/project/demo",
        title: () => Promise.resolve("Studio Flow"),
        evaluate: async <T>(fn: (sels: string[]) => T, arg: string[]) => fn(arg),
      });
    } finally {
      g.document = prevDoc;
      g.innerWidth = prevW;
      g.innerHeight = prevH;
      g.getComputedStyle = prevStyle;
    }
  };

  const hiddenParent = makeEl({
    tagName: "DIV",
    style: { display: "block", visibility: "hidden", opacity: "1" },
  });
  const anchorPassive = makeEl({
    attrs: { src: "https://www.google.com/recaptcha/enterprise/anchor?k=abc&size=invisible&badge=bottomright" },
    closestBadge: true,
    rect: { width: 256, height: 60, top: 720, left: 1000, right: 1256, bottom: 780 },
  });
  const bframeHidden = makeEl({
    attrs: { src: "https://www.google.com/recaptcha/enterprise/bframe?k=abc" },
    parentElement: hiddenParent,
    rect: { width: 400, height: 580, top: -10000, left: 0, right: 400, bottom: -9420 },
  });

  const passiveRes = await runWithElements([anchorPassive, bframeHidden]);
  assert.equal(passiveRes.detected, false);
  assert.equal(passiveRes.action, "continue");

  const visibleChallenge = makeEl({
    attrs: { src: "https://www.google.com/recaptcha/api2/bframe?k=abc" },
    rect: { width: 400, height: 580, top: 100, left: 200, right: 600, bottom: 680 },
  });
  const visibleRes = await runWithElements([anchorPassive, visibleChallenge]);
  assert.equal(visibleRes.detected, true);
  assert.equal(visibleRes.kind, "recaptcha");
  assert.equal(visibleRes.action, "pause_for_human");
  assert.equal(visibleRes.bypassAttempted, false);
});

test("BrowserPolicyGuard bloqueia dominios fora da allowlist, dominios bloqueados e acoes de pagamento", () => {
  const guard = new BrowserPolicyGuard({
    allowedDomains: ["instagram.com", "developers.facebook.com"],
    blockedDomains: ["evil.instagram.com", "tracker.example"],
    blockSensitiveActions: true,
  });

  guard.assertUrlAllowed("https://www.instagram.com/accounts/login/");
  guard.assertUrlAllowed("https://developers.facebook.com/docs");

  assert.throws(
    () => guard.assertUrlAllowed("https://evil.instagram.com/phishing"),
    (err: unknown) => err instanceof Error && err.message.includes("CRV-AUTH-002")
  );
  assert.throws(
    () => guard.assertUrlAllowed("https://untrusted-site.example/"),
    (err: unknown) => err instanceof Error && err.message.includes("CRV-AUTH-002")
  );
  assert.throws(
    () => guard.assertSensitiveActionAllowed("payment_submit", "Finalizar compra"),
    (err: unknown) => err instanceof Error && err.message.includes("CRV-AUTH-002")
  );
});
