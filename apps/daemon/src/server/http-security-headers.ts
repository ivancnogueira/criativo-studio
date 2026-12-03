import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Helpers defensivos de cabeçalhos HTTP, validação de `Origin` (CORS + WebSocket),
 * verificação de bind loopback, redação de segredos em URLs e classificação de webhooks externos.
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "api_key",
  "apikey",
  "key",
  "code",
  "hub.verify_token",
  "claim",
]);

export function isLoopbackBindHost(host: string): boolean {
  const normalized = String(host ?? "").trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized);
}

export function parseAllowedExtraOrigins(): string[] {
  const raw = String(process.env.CRIATIVO_ALLOWED_ORIGINS ?? "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseTrustedHosts(): string[] {
  const fromEnv = String(process.env.CRIATIVO_TRUSTED_HOSTS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const fromOrigins = parseAllowedExtraOrigins().flatMap((originUrl) => {
    try {
      return [new URL(originUrl).host.toLowerCase()];
    } catch {
      return [];
    }
  });
  return Array.from(new Set([...fromEnv, ...fromOrigins]));
}

/**
 * Proteção anti-DNS Rebinding: quando o daemon roda localmente sem token administrativo
 * (`CRIATIVO_SERVER_ACCESS_TOKEN`), aceita apenas cabeçalho `Host` loopback confiável
 * (mesma porta ativa ou portas Vite dev fora de produção) ou explicitamente listado em
 * `CRIATIVO_TRUSTED_HOSTS` / `CRIATIVO_ALLOWED_ORIGINS`.
 */
export function isTrustedHostHeader(
  hostHeader: string | undefined,
  activePort: number,
  options?: { allowProxyWithToken?: boolean; trustedHosts?: readonly string[] },
): boolean {
  if (!hostHeader || !hostHeader.trim()) return true;
  if (options?.allowProxyWithToken) return true;

  let parsed: URL;
  try {
    parsed = new URL(`http://${hostHeader.trim()}`);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  const port = Number(parsed.port || 80);
  if (LOOPBACK_HOSTS.has(host)) {
    if (activePort <= 0 || port === activePort) return true;
    if (process.env.NODE_ENV !== "production" && (port === 5173 || port === 4173)) return true;
  }

  const extraHosts = options?.trustedHosts ?? parseTrustedHosts();
  return extraHosts.includes(parsed.host.toLowerCase());
}

/**
 * Valida se o cabeçalho `Origin` pertence à origem local do próprio daemon (mesma porta),
 * ao servidor de desenvolvimento Vite (apenas fora de produção), a proxy reverso autenticado
 * por token ou à allowlist explícita `CRIATIVO_ALLOWED_ORIGINS`.
 */
export function isAllowedStudioOrigin(
  originHeader: string | undefined,
  activePort: number,
  extraOrigins: readonly string[] = parseAllowedExtraOrigins(),
  requestHostHeader?: string,
  allowProxyWithToken = false,
): boolean {
  if (!originHeader || !originHeader.trim()) return true;
  if (originHeader.trim().toLowerCase() === "null") return false;

  let parsed: URL;
  try {
    parsed = new URL(originHeader.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  // Só confia em Origin.host === Host quando há token de servidor (VPS atrás de proxy) ou Host confiável
  if (requestHostHeader) {
    const cleanHost = requestHostHeader.trim().toLowerCase();
    if (
      cleanHost &&
      parsed.host.toLowerCase() === cleanHost &&
      isTrustedHostHeader(cleanHost, activePort, { allowProxyWithToken })
    ) {
      return true;
    }
  }

  const host = parsed.hostname.toLowerCase();
  const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));

  if (LOOPBACK_HOSTS.has(host)) {
    if (activePort > 0 && port === activePort) {
      return true;
    }
    // Permite servidor Vite de desenvolvimento apenas fora de produção
    if (process.env.NODE_ENV !== "production" && (port === 5173 || port === 4173)) {
      return true;
    }
  }

  return extraOrigins.some((allowed) => {
    try {
      return new URL(allowed).origin === parsed.origin;
    } catch {
      return false;
    }
  });
}

export function applyDefaultSecurityHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  activePort: number,
  allowProxyWithToken = false,
): { originAllowed: boolean; hostAllowed: boolean; originHeader: string | undefined } {
  const rawOrigin = req.headers.origin;
  const originHeader = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  const rawHost = req.headers.host;
  const hostHeader = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const hostAllowed = isTrustedHostHeader(hostHeader, activePort, { allowProxyWithToken });
  const originAllowed =
    hostAllowed &&
    isAllowedStudioOrigin(
      originHeader,
      activePort,
      parseAllowedExtraOrigins(),
      hostHeader,
      allowProxyWithToken,
    );

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Vary", "Origin");

  if (originHeader && originAllowed) {
    res.setHeader("Access-Control-Allow-Origin", originHeader);
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type,Authorization,X-Criativo-Server-Id,X-Criativo-Mcp-Token,X-Criativo-Synced-License,X-Criativo-Member-Token",
    );
  }

  return { originAllowed, hostAllowed, originHeader };
}

/**
 * Redige parâmetros sensíveis de query string (`?token=...`, `?code=...`) antes de gravar em logs.
 */
export function redactUrlQuerySecrets(rawUrl: string | undefined): string {
  if (!rawUrl) return "/";
  try {
    const parsed = new URL(rawUrl, "http://localhost");
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.replace(/([?&](?:token|access_token|secret|code|key)=)[^&]*/gi, "$1[REDACTED]");
  }
}

/**
 * Rotas de webhook externo que possuem validação criptográfica ou de token própria (fail-closed)
 * e portanto não recebem o cabeçalho `Authorization: Bearer <CRIATIVO_SERVER_ACCESS_TOKEN>` em VPS.
 */
export function isExternalAuthenticatedWebhookPath(method: string, path: string): boolean {
  if (path === "/api/instagram/webhook") return method === "GET" || method === "POST";
  if (method !== "POST") return false;
  return (
    path === "/api/conectores/slack/webhook" ||
    path === "/api/conectores/discord/webhook" ||
    path === "/api/conectores/github/webhook" ||
    path === "/api/mensageria/telegram/webhook" ||
    path.startsWith("/api/workflows/webhook/") ||
    path.startsWith("/api/webhooks/disparo/") ||
    path.startsWith("/api/rotinas/webhooks/")
  );
}

/**
 * Decodifica segmento de URI com proteção contra `URIError` (retorna null em encoding inválido).
 */
export function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
