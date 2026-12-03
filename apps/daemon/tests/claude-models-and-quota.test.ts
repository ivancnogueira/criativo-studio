import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  fetchCliClaudeQuotaHttp,
  formatClaudeModelLabel,
  formatClaudeSubscriptionPlan,
  inspectLocalClaudeAuthFile,
  mapClaudeInitializeModelsToInfo,
  parseClaudeUsageLimitsToGroups,
  probeCliClaudeSession,
  type RawClaudeInitModel,
} from "../src/providers/cli-oauth/claude-cli-probe.ts";

const SAMPLE_RAW_MODELS: RawClaudeInitModel[] = [
  {
    value: "default",
    resolvedModel: "claude-opus-5-5",
    displayName: "Default (recommended)",
    description: "Use the default model (currently Opus 5.5) · $4/$20 per Mtok",
    supportedEffortLevels: ["low", "medium", "high"],
  },
  {
    value: "opus",
    resolvedModel: "claude-opus-5-5",
    displayName: "Opus",
    description: "Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok",
    supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    value: "claude-fable-5-2[1m]",
    resolvedModel: "claude-fable-5-2",
    displayName: "Fable",
    description: "Fable 5.2 · Most capable for your hardest and longest-running tasks",
    supportedEffortLevels: ["low", "medium", "high", "max"],
  },
  {
    value: "sonnet",
    resolvedModel: "claude-sonnet-5-5",
    displayName: "Sonnet",
    description: "Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok",
    supportedEffortLevels: ["low", "medium", "high"],
  },
  {
    value: "haiku",
    resolvedModel: "claude-haiku-5-5",
    displayName: "Haiku",
    description: "Haiku 5.5 · Fastest for quick answers",
    supportedEffortLevels: ["low", "medium"],
  },
];

describe("Claude Modelos Reais, Cotas Reais e Estado OAuth Universal", () => {
  it("1. Normaliza modelos do initialize mesclando default+opus, versões reais, suporte a imagem e esforços (com e sem cache)", () => {
    const semCache = mapClaudeInitializeModelsToInfo(SAMPLE_RAW_MODELS, {
      configDir: null,
    });
    assert.equal(semCache.length, 4);
    assert.deepEqual(
      semCache.map((m) => ({
        id: m.id,
        rotulo: m.rotulo,
        padrao: Boolean(m.padrao),
        suporta_imagem: m.suporta_imagem,
      })),
      [
        { id: "claude-opus-5-5", rotulo: "Claude Opus 5.5", padrao: true, suporta_imagem: true },
        { id: "claude-fable-5-2", rotulo: "Claude Fable 5.2", padrao: false, suporta_imagem: true },
        { id: "claude-sonnet-5-5", rotulo: "Claude Sonnet 5.5", padrao: false, suporta_imagem: true },
        { id: "claude-haiku-5-5", rotulo: "Claude Haiku 5.5", padrao: false, suporta_imagem: true },
      ],
    );
    assert.deepEqual(semCache[0]?.esforcos_suportados, ["baixo", "medio", "alto", "extra_alto"]);

    const tempDir = mkdtempSync(join(tmpdir(), "criativo-claude-catalog-"));
    try {
      const catDir = join(tempDir, "cache", "model-catalog");
      mkdirSync(catDir, { recursive: true });
      writeFileSync(
        join(catDir, "org-cc.json"),
        JSON.stringify({
          catalog: {
            config: {
              models: [
                {
                  id: "claude-opus-5-5",
                  name: "Opus 5.5",
                  section: "main",
                  capabilities: { mm_images: true },
                  runtime: { effort_levels: ["low", "medium", "high", "xhigh", "max"] },
                },
                {
                  id: "claude-sonnet-5-5",
                  name: "Sonnet 5.5",
                  section: "main",
                  capabilities: { mm_images: true },
                },
              ],
            },
            state: { model: "claude-sonnet-5-5" },
          },
        }),
        "utf8",
      );

      const comCache = mapClaudeInitializeModelsToInfo(
        SAMPLE_RAW_MODELS.map((m) => ({ ...m, description: undefined })),
        { configDir: tempDir },
      );
      assert.equal(comCache[0]?.rotulo, "Claude Opus 5.5");
      assert.equal(comCache[0]?.descoberto_em_conta, true);
      assert.equal(comCache[1]?.rotulo, "Claude Fable 5.2");
      assert.equal(comCache[2]?.rotulo, "Claude Sonnet 5.5");
      assert.equal(comCache[3]?.rotulo, "Claude Haiku 5.5");
      assert.equal(formatClaudeModelLabel({ id: "claude-haiku-4-5-20251001" }), "Claude Haiku 4.5");
      assert.equal(formatClaudeModelLabel({ id: "claude-3-7-sonnet-latest" }), "Claude 3.7 Sonnet");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("2. Converte rate_limits de get_usage e /api/oauth/usage respeitando janelas 5h, semanal, limites por família e extremos", () => {
    const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const futureEpochSec = Math.floor((Date.now() + 3 * 24 * 60 * 60_000) / 1000);

    const parsed = parseClaudeUsageLimitsToGroups({
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 25, resets_at: futureIso },
        seven_day: { utilization: 40, resetsAt: futureEpochSec },
        seven_day_opus: { utilization: 100, resets_at: futureIso },
        seven_day_sonnet: { utilization: 0, resets_at: futureIso },
      },
    });
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0]?.nome, "Claude");
    assert.equal(parsed[0]?.janela_5h?.restante_percentual, 75);
    assert.equal(parsed[0]?.janela_semanal?.restante_percentual, 60);
    assert.equal(parsed[0]?.janela_semanal?.reseta_em, new Date(futureEpochSec * 1000).toISOString());
    assert.equal(parsed[1]?.nome, "Claude Opus");
    assert.equal(parsed[1]?.janela_semanal?.restante_percentual, 0);
    assert.equal(parsed[2]?.nome, "Claude Sonnet");
    assert.equal(parsed[2]?.janela_semanal?.restante_percentual, 100);

    assert.deepEqual(
      parseClaudeUsageLimitsToGroups({ rate_limits_available: false, rate_limits: null }),
      [],
    );
  });

  it("3. Executa probeCliClaudeSession único (initialize + get_usage) em binário multiplataforma simulado para conta ativa e expirada", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "criativo-claude-probe-"));
    try {
      const binDir = join(tempDir, "node_modules", ".bin");
      const pkgDir = join(tempDir, "node_modules", "@anthropic-ai", "claude-code");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(pkgDir, { recursive: true });

      const fakeCliJs = join(pkgDir, "cli.js");
      writeFileSync(
        fakeCliJs,
        `#!/usr/bin/env node
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
const expired = process.env.CLAUDE_CONFIG_DIR === "EXPIRED_DIR";
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.request?.subtype === "initialize") {
    process.stdout.write(JSON.stringify({
      type: "control_response",
      request_id: msg.request_id,
      response: {
        subtype: "success",
        request_id: msg.request_id,
        response: {
          account: {
            email: expired ? null : "usuario@exemplo.com",
            subscriptionType: expired ? null : "pro",
            tokenSource: expired ? "none" : "claude.ai"
          },
          models: [
            { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", description: "Use the default model (currently Opus 5.5)", supportedEffortLevels: ["low", "medium", "high"] },
            { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet", description: "Sonnet 5.5 · Fast", supportedEffortLevels: ["low", "medium", "high"] }
          ]
        }
      }
    }) + "\\n");
  } else if (msg.request?.subtype === "get_usage") {
    process.stdout.write(JSON.stringify({
      type: "control_response",
      request_id: msg.request_id,
      response: {
        subtype: "success",
        request_id: msg.request_id,
        response: {
          subscription_type: "max",
          rate_limits_available: true,
          rate_limits: {
            five_hour: { utilization: 18, resets_at: new Date(Date.now() + 90 * 60_000).toISOString() },
            seven_day: { utilization: 32, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString() }
          }
        }
      }
    }) + "\\n");
  }
});
`,
        "utf8",
      );

      let executable = fakeCliJs;
      if (process.platform === "win32") {
        const cmdPath = join(binDir, "claude.cmd");
        writeFileSync(
          cmdPath,
          `@ECHO off\r\n"%~dp0\\..\\@anthropic-ai\\claude-code\\cli.js" %*\r\n`,
          "utf8",
        );
        executable = cmdPath;
      } else {
        chmodSync(fakeCliJs, 0o755);
      }

      const activeRes = await probeCliClaudeSession({
        executable,
        configDir: tempDir,
        workspaceCwd: tempDir,
        includeUsage: true,
      });
      assert.equal(activeRes.authenticated, true);
      assert.equal(activeRes.email, "usuario@exemplo.com");
      assert.equal(activeRes.subscriptionType, "max");
      assert.equal(activeRes.rawUsageAvailable, true);
      assert.equal(activeRes.modelos.length, 2);
      assert.equal(activeRes.modelos[0]?.rotulo, "Claude Opus 5.5");
      assert.equal(activeRes.grupos.length, 1);
      assert.equal(activeRes.grupos[0]?.janela_5h?.restante_percentual, 82);
      assert.equal(activeRes.grupos[0]?.janela_semanal?.restante_percentual, 68);

      const expiredRes = await probeCliClaudeSession({
        executable,
        configDir: "EXPIRED_DIR",
        workspaceCwd: tempDir,
        includeUsage: true,
      });
      assert.equal(expiredRes.authenticated, false);
      assert.deepEqual(expiredRes.grupos, []);
      assert.equal(expiredRes.modelos.length, 2);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("4. Executa fallback fetchCliClaudeQuotaHttp com headers corretos e trata 200 OK e 401", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "criativo-claude-http-"));
    try {
      writeFileSync(
        join(tempDir, ".credentials.json"),
        JSON.stringify({
          claudeAiOauth: {
            accessToken: "tok-exemplo-123",
            refreshToken: "ref-exemplo-123",
            subscriptionType: "pro",
          },
        }),
        "utf8",
      );

      let seenAuth = "";
      let seenUa = "";
      let seenBeta = "";
      const okGroups = await fetchCliClaudeQuotaHttp({
        configDir: tempDir,
        cliVersion: "2.1.335",
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          const h = (init?.headers ?? {}) as Record<string, string>;
          seenAuth = h.Authorization ?? "";
          seenUa = h["User-Agent"] ?? "";
          seenBeta = h["anthropic-beta"] ?? "";
          return new Response(
            JSON.stringify({
              five_hour: { utilization: 15, resets_at: new Date(Date.now() + 60_000).toISOString() },
              seven_day: { utilization: 50, resets_at: new Date(Date.now() + 120_000).toISOString() },
            }),
            { status: 200 },
          );
        }) as typeof fetch,
      });

      assert.equal(seenAuth, "Bearer tok-exemplo-123");
      assert.equal(seenUa, "claude-code/2.1.335");
      assert.equal(seenBeta, "oauth-2025-04-20");
      assert.equal(okGroups.length, 1);
      assert.equal(okGroups[0]?.janela_5h?.restante_percentual, 85);
      assert.equal(okGroups[0]?.janela_semanal?.restante_percentual, 50);

      const unauthGroups = await fetchCliClaudeQuotaHttp({
        configDir: tempDir,
        fetchImpl: (async () => new Response("unauthorized", { status: 401 })) as typeof fetch,
      });
      assert.deepEqual(unauthGroups, []);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("5. Detecta sessão expirada em Linux/Windows sem confundir Keychain (macOS) ou Windows CredMan e formata plano legível", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "criativo-claude-auth-"));
    try {
      writeFileSync(
        join(tempDir, ".credentials.json"),
        JSON.stringify({
          claudeAiOauth: {
            accessToken: "",
            refreshToken: "",
            subscriptionType: "pro",
          },
        }),
        "utf8",
      );
      writeFileSync(
        join(tempDir, ".claude.json"),
        JSON.stringify({
          oauthAccount: {
            emailAddress: "conta@exemplo.com",
            billingType: "stripe_subscription",
          },
          cachedGrowthBookFeatures: {
            tengu_windows_credman: false,
          },
        }),
        "utf8",
      );

      assert.equal(inspectLocalClaudeAuthFile(tempDir, "linux").explicitlyExpired, true);
      assert.equal(inspectLocalClaudeAuthFile(tempDir, "win32").explicitlyExpired, true);
      assert.equal(inspectLocalClaudeAuthFile(tempDir, "darwin").explicitlyExpired, false);

      writeFileSync(
        join(tempDir, ".claude.json"),
        JSON.stringify({
          oauthAccount: { emailAddress: "conta@exemplo.com" },
          cachedGrowthBookFeatures: { tengu_windows_credman: true },
        }),
        "utf8",
      );
      assert.equal(inspectLocalClaudeAuthFile(tempDir, "win32").explicitlyExpired, false);

      assert.equal(formatClaudeSubscriptionPlan("pro", "stripe_subscription"), "Claude Pro");
      assert.equal(formatClaudeSubscriptionPlan("max", "stripe_subscription"), "Claude Max");
      assert.equal(formatClaudeSubscriptionPlan(null, "stripe_subscription"), "Claude.ai");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
