/**
 * Serviço de conectores diretos opcionais (Slack, Discord e GitHub) com tokens
 * armazenados no VaultService (AES-256-GCM) e validação criptográfica de webhooks (UX-04 / D-07).
 */
import type { OptionalConnectorWebhookEvent } from "@criativo/contracts";
import type { CriativoDatabase } from "../database/client.ts";
import type { VaultService } from "../vault/vault-service.ts";
import type { WebSocketHub } from "./websocket-hub.ts";
import {
  executeGitHubIssueActionHelper,
  maskSecretValue,
  postDiscordChannelMessage,
  postSlackChatMessage,
  processDiscordWebhookHelper,
  processGitHubWebhookHelper,
  processSlackWebhookHelper,
  sendDiscordSimpleMessageHelper,
  testDiscordAuthHelper,
  testGitHubAuthHelper,
  testSlackAuthHelper,
  verifyDiscordEd25519Signature,
  verifyGitHubHmacSignature,
  verifySlackHmacSignature,
} from "./connectors-webhook-helpers.ts";

export interface ConnectorsWebhookServiceDeps {
  db: CriativoDatabase;
  vault: VaultService;
  wsHub?: WebSocketHub;
  onTriggerWorkflow?: (event: OptionalConnectorWebhookEvent) => Promise<void> | void;
}

export const VAULT_KEY_SLACK_BOT_TOKEN = "slack_bot_token";
export const VAULT_KEY_SLACK_SIGNING_SECRET = "slack_signing_secret";
export const VAULT_KEY_DISCORD_BOT_TOKEN = "discord_bot_token";
export const VAULT_KEY_DISCORD_APP_ID = "discord_application_id";
export const VAULT_KEY_DISCORD_PUBLIC_KEY = "discord_public_key";
export const VAULT_KEY_DISCORD_WEBHOOK_URL = "discord_webhook_url";
export const VAULT_KEY_GITHUB_TOKEN = "github_token";
export const VAULT_KEY_GITHUB_WEBHOOK_SECRET = "github_webhook_secret";

const CONFIG_SLACK_META = "conector_slack_meta";
const CONFIG_DISCORD_META = "conector_discord_meta";
const CONFIG_GITHUB_META = "conector_github_meta";

export class ConnectorsWebhookService {
  private readonly db: CriativoDatabase;
  private readonly vault: VaultService;
  private readonly wsHub?: WebSocketHub;
  private readonly onTriggerWorkflow?: (
    event: OptionalConnectorWebhookEvent,
  ) => Promise<void> | void;
  private onSlackVerifiedPayload?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
  private onDiscordVerifiedPayload?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;

  constructor(deps: ConnectorsWebhookServiceDeps) {
    this.db = deps.db;
    this.vault = deps.vault;
    this.wsHub = deps.wsHub;
    this.onTriggerWorkflow = deps.onTriggerWorkflow;
  }

  public attachMessagingHandlers(handlers: {
    onSlackEvent?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
    onDiscordEvent?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
  }): void {
    this.onSlackVerifiedPayload = handlers.onSlackEvent;
    this.onDiscordVerifiedPayload = handlers.onDiscordEvent;
  }

  private readMeta(chave: string): Record<string, unknown> {
    const row = this.db.connection
      .prepare("SELECT valor_json FROM projecao_studio_config WHERE chave = ?")
      .get(chave) as { valor_json: string } | undefined;
    if (!row) return {};
    try {
      const parsed = JSON.parse(row.valor_json);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  private writeMeta(chave: string, meta: Record<string, unknown>): void {
    const now = new Date().toISOString();
    this.db.connection
      .prepare(`
        INSERT INTO projecao_studio_config (chave, valor_json, atualizado_em)
        VALUES (?, ?, ?)
        ON CONFLICT(chave) DO UPDATE SET
          valor_json = excluded.valor_json,
          atualizado_em = excluded.atualizado_em
      `)
      .run(chave, JSON.stringify(meta), now);
  }

  public getStatusSnapshot(): {
    slack: {
      configured: boolean;
      hasBotToken: boolean;
      hasSigningSecret: boolean;
      defaultChannel: string | null;
      maskedBotToken: string | null;
      teamName: string | null;
    };
    discord: {
      configured: boolean;
      hasBotToken: boolean;
      hasPublicKey: boolean;
      hasWebhookUrl: boolean;
      applicationId: string | null;
      maskedBotToken: string | null;
      botUsername: string | null;
    };
    github: {
      configured: boolean;
      hasToken: boolean;
      hasWebhookSecret: boolean;
      defaultRepo: string | null;
      maskedToken: string | null;
      username: string | null;
    };
  } {
    const slackBot = this.vault.getSecret(VAULT_KEY_SLACK_BOT_TOKEN);
    const slackSecret = this.vault.getSecret(VAULT_KEY_SLACK_SIGNING_SECRET);
    const slackMeta = this.readMeta(CONFIG_SLACK_META);

    const discordBot = this.vault.getSecret(VAULT_KEY_DISCORD_BOT_TOKEN);
    const discordAppId = this.vault.getSecret(VAULT_KEY_DISCORD_APP_ID);
    const discordPubKey = this.vault.getSecret(VAULT_KEY_DISCORD_PUBLIC_KEY);
    const discordWebhook = this.vault.getSecret(VAULT_KEY_DISCORD_WEBHOOK_URL);
    const discordMeta = this.readMeta(CONFIG_DISCORD_META);

    const githubToken = this.vault.getSecret(VAULT_KEY_GITHUB_TOKEN);
    const githubSecret = this.vault.getSecret(VAULT_KEY_GITHUB_WEBHOOK_SECRET);
    const githubMeta = this.readMeta(CONFIG_GITHUB_META);

    return {
      slack: {
        configured: Boolean(slackBot || slackSecret),
        hasBotToken: Boolean(slackBot),
        hasSigningSecret: Boolean(slackSecret),
        defaultChannel:
          typeof slackMeta.defaultChannel === "string" ? slackMeta.defaultChannel : null,
        maskedBotToken: maskSecretValue(slackBot),
        teamName: typeof slackMeta.teamName === "string" ? slackMeta.teamName : null,
      },
      discord: {
        configured: Boolean(discordBot || discordPubKey || discordWebhook),
        hasBotToken: Boolean(discordBot),
        hasPublicKey: Boolean(discordPubKey),
        hasWebhookUrl: Boolean(discordWebhook),
        applicationId: discordAppId,
        maskedBotToken: maskSecretValue(discordBot),
        botUsername: typeof discordMeta.botUsername === "string" ? discordMeta.botUsername : null,
      },
      github: {
        configured: Boolean(githubToken || githubSecret),
        hasToken: Boolean(githubToken),
        hasWebhookSecret: Boolean(githubSecret),
        defaultRepo: typeof githubMeta.defaultRepo === "string" ? githubMeta.defaultRepo : null,
        maskedToken: maskSecretValue(githubToken),
        username: typeof githubMeta.username === "string" ? githubMeta.username : null,
      },
    };
  }

  public configureSlack(params: {
    botToken?: string;
    signingSecret?: string;
    defaultChannel?: string | null;
  }): ReturnType<ConnectorsWebhookService["getStatusSnapshot"]>["slack"] {
    if (typeof params.botToken === "string") {
      const val = params.botToken.trim();
      if (val) this.vault.setSecret(VAULT_KEY_SLACK_BOT_TOKEN, val);
      else this.vault.deleteSecret(VAULT_KEY_SLACK_BOT_TOKEN);
    }
    if (typeof params.signingSecret === "string") {
      const val = params.signingSecret.trim();
      if (val) this.vault.setSecret(VAULT_KEY_SLACK_SIGNING_SECRET, val);
      else this.vault.deleteSecret(VAULT_KEY_SLACK_SIGNING_SECRET);
    }
    const prevMeta = this.readMeta(CONFIG_SLACK_META);
    if (params.defaultChannel !== undefined) {
      prevMeta.defaultChannel = params.defaultChannel?.trim() || null;
      this.writeMeta(CONFIG_SLACK_META, prevMeta);
    }
    return this.getStatusSnapshot().slack;
  }

  public async testSlack(
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ ok: boolean; status: string; team?: string | null; user?: string | null; erro?: string }> {
    return await testSlackAuthHelper(
      this.vault.getSecret(VAULT_KEY_SLACK_BOT_TOKEN),
      (teamName) => this.writeMeta(CONFIG_SLACK_META, { ...this.readMeta(CONFIG_SLACK_META), teamName }),
      fetchImpl,
    );
  }

  public verifySlackSignature(
    rawBody: string,
    timestampHeader: string | undefined,
    signatureHeader: string | undefined,
    nowMs = Date.now(),
  ): boolean {
    return verifySlackHmacSignature(
      this.vault.getSecret(VAULT_KEY_SLACK_SIGNING_SECRET),
      rawBody,
      timestampHeader,
      signatureHeader,
      nowMs,
    );
  }

  public async handleSlackWebhook(params: {
    rawBody: string;
    timestampHeader?: string;
    signatureHeader?: string;
    nowMs?: number;
  }): Promise<{
    ok: boolean;
    statusCode: number;
    body: Record<string, unknown>;
    event?: OptionalConnectorWebhookEvent;
  }> {
    return await processSlackWebhookHelper({
      isSignatureValid: this.verifySlackSignature(
        params.rawBody,
        params.timestampHeader,
        params.signatureHeader,
        params.nowMs,
      ),
      rawBody: params.rawBody,
      onTriggerWorkflow: this.onTriggerWorkflow,
      onSlackVerifiedPayload: this.onSlackVerifiedPayload,
    });
  }

  public async sendSlackMessageWithThread(params: {
    channel?: string;
    text: string;
    threadTs?: string | null;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; ts?: string; erro?: string }> {
    const token = this.vault.getSecret(VAULT_KEY_SLACK_BOT_TOKEN);
    const meta = this.readMeta(CONFIG_SLACK_META);
    const channel =
      params.channel?.trim() ||
      (typeof meta.defaultChannel === "string" ? meta.defaultChannel : "");
    if (!token || !channel) {
      return { ok: false, erro: "Token ou canal padrão do Slack não configurados." };
    }
    return postSlackChatMessage({
      token,
      channel,
      text: params.text,
      threadTs: params.threadTs,
      fetchImpl: params.fetchImpl,
    });
  }

  public async sendSlackMessage(params: {
    channel?: string;
    text: string;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; ts?: string; erro?: string }> {
    return this.sendSlackMessageWithThread(params);
  }

  public configureDiscord(params: {
    botToken?: string;
    applicationId?: string;
    publicKey?: string;
    webhookUrl?: string;
  }): ReturnType<ConnectorsWebhookService["getStatusSnapshot"]>["discord"] {
    if (typeof params.botToken === "string") {
      const val = params.botToken.trim();
      if (val) this.vault.setSecret(VAULT_KEY_DISCORD_BOT_TOKEN, val);
      else this.vault.deleteSecret(VAULT_KEY_DISCORD_BOT_TOKEN);
    }
    if (typeof params.applicationId === "string") {
      const val = params.applicationId.trim();
      if (val) this.vault.setSecret(VAULT_KEY_DISCORD_APP_ID, val);
      else this.vault.deleteSecret(VAULT_KEY_DISCORD_APP_ID);
    }
    if (typeof params.publicKey === "string") {
      const val = params.publicKey.trim();
      if (val) this.vault.setSecret(VAULT_KEY_DISCORD_PUBLIC_KEY, val);
      else this.vault.deleteSecret(VAULT_KEY_DISCORD_PUBLIC_KEY);
    }
    if (typeof params.webhookUrl === "string") {
      const val = params.webhookUrl.trim();
      if (val) this.vault.setSecret(VAULT_KEY_DISCORD_WEBHOOK_URL, val);
      else this.vault.deleteSecret(VAULT_KEY_DISCORD_WEBHOOK_URL);
    }
    return this.getStatusSnapshot().discord;
  }

  public async testDiscord(
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ ok: boolean; status: string; username?: string | null; erro?: string }> {
    return await testDiscordAuthHelper({
      token: this.vault.getSecret(VAULT_KEY_DISCORD_BOT_TOKEN),
      webhookUrl: this.vault.getSecret(VAULT_KEY_DISCORD_WEBHOOK_URL),
      writeBotUsername: (botUsername) =>
        this.writeMeta(CONFIG_DISCORD_META, { ...this.readMeta(CONFIG_DISCORD_META), botUsername }),
      fetchImpl,
    });
  }

  public verifyDiscordSignature(
    rawBody: string,
    signatureHex: string | undefined,
    timestamp: string | undefined,
  ): boolean {
    return verifyDiscordEd25519Signature(
      this.vault.getSecret(VAULT_KEY_DISCORD_PUBLIC_KEY),
      rawBody,
      signatureHex,
      timestamp,
    );
  }

  public async handleDiscordWebhook(params: {
    rawBody: string;
    signatureHeader?: string;
    timestampHeader?: string;
  }): Promise<{
    ok: boolean;
    statusCode: number;
    body: Record<string, unknown>;
    event?: OptionalConnectorWebhookEvent;
  }> {
    return await processDiscordWebhookHelper({
      isSignatureValid: this.verifyDiscordSignature(
        params.rawBody,
        params.signatureHeader,
        params.timestampHeader,
      ),
      rawBody: params.rawBody,
      onTriggerWorkflow: this.onTriggerWorkflow,
      onDiscordVerifiedPayload: this.onDiscordVerifiedPayload,
    });
  }

  public async sendDiscordReply(params: {
    channelId?: string;
    content: string;
    replyToMessageId?: string | null;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; erro?: string }> {
    const token = this.vault.getSecret(VAULT_KEY_DISCORD_BOT_TOKEN);
    if (!token || !params.channelId) {
      return this.sendDiscordMessage(params);
    }
    return postDiscordChannelMessage({
      token,
      channelId: params.channelId,
      content: params.content,
      replyToMessageId: params.replyToMessageId,
      fetchImpl: params.fetchImpl,
    });
  }

  public async sendDiscordMessage(params: {
    channelId?: string;
    content: string;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; erro?: string }> {
    return await sendDiscordSimpleMessageHelper({
      webhookUrl: this.vault.getSecret(VAULT_KEY_DISCORD_WEBHOOK_URL),
      botToken: this.vault.getSecret(VAULT_KEY_DISCORD_BOT_TOKEN),
      channelId: params.channelId,
      content: params.content,
      fetchImpl: params.fetchImpl,
    });
  }

  public configureGitHub(params: {
    token?: string;
    webhookSecret?: string;
    defaultRepo?: string | null;
  }): ReturnType<ConnectorsWebhookService["getStatusSnapshot"]>["github"] {
    if (typeof params.token === "string") {
      const val = params.token.trim();
      if (val) this.vault.setSecret(VAULT_KEY_GITHUB_TOKEN, val);
      else this.vault.deleteSecret(VAULT_KEY_GITHUB_TOKEN);
    }
    if (typeof params.webhookSecret === "string") {
      const val = params.webhookSecret.trim();
      if (val) this.vault.setSecret(VAULT_KEY_GITHUB_WEBHOOK_SECRET, val);
      else this.vault.deleteSecret(VAULT_KEY_GITHUB_WEBHOOK_SECRET);
    }
    if (params.defaultRepo !== undefined) {
      const prevMeta = this.readMeta(CONFIG_GITHUB_META);
      this.writeMeta(CONFIG_GITHUB_META, {
        ...prevMeta,
        defaultRepo: params.defaultRepo?.trim() || null,
      });
    }
    return this.getStatusSnapshot().github;
  }

  public async testGitHub(
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ ok: boolean; status: string; login?: string | null; erro?: string }> {
    return await testGitHubAuthHelper(
      this.vault.getSecret(VAULT_KEY_GITHUB_TOKEN),
      (username) =>
        this.writeMeta(CONFIG_GITHUB_META, { ...this.readMeta(CONFIG_GITHUB_META), username }),
      fetchImpl,
    );
  }

  public verifyGitHubSignature(rawBody: string, signatureHeader: string | undefined): boolean {
    return verifyGitHubHmacSignature(
      this.vault.getSecret(VAULT_KEY_GITHUB_WEBHOOK_SECRET),
      rawBody,
      signatureHeader,
    );
  }

  public async handleGitHubWebhook(params: {
    rawBody: string;
    signatureHeader?: string;
    eventHeader?: string;
  }): Promise<{
    ok: boolean;
    statusCode: number;
    body: Record<string, unknown>;
    event?: OptionalConnectorWebhookEvent;
  }> {
    return await processGitHubWebhookHelper({
      isSignatureValid: this.verifyGitHubSignature(params.rawBody, params.signatureHeader),
      rawBody: params.rawBody,
      eventHeader: params.eventHeader,
      onTriggerWorkflow: this.onTriggerWorkflow,
    });
  }

  public async executeGitHubAction(params: {
    action: "create_issue" | "comment_issue";
    repo?: string;
    title?: string;
    body: string;
    issueNumber?: number;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; url?: string; erro?: string }> {
    const meta = this.readMeta(CONFIG_GITHUB_META);
    const repo =
      params.repo?.trim() || (typeof meta.defaultRepo === "string" ? meta.defaultRepo : "");
    return await executeGitHubIssueActionHelper({
      token: this.vault.getSecret(VAULT_KEY_GITHUB_TOKEN),
      repo,
      action: params.action,
      title: params.title,
      body: params.body,
      issueNumber: params.issueNumber,
      fetchImpl: params.fetchImpl,
    });
  }
}
