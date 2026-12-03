import type { IncomingMessage } from "node:http";

/**
 * Rate limiter em memória por janela fixa deslizante (por IP + categoria de rota)
 * para proteção contra abuso/DoS em uploads, webhooks, licenciamento e chamadas de IA.
 */

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

interface BucketState {
  count: number;
  resetAtMs: number;
}

interface RouteRatePolicy {
  category: string;
  maxRequests: number;
  windowMs: number;
}

const MAX_TRACKED_BUCKETS = 4_096;

export class HttpRateLimiter {
  private readonly buckets = new Map<string, BucketState>();
  private readonly enabled: boolean;

  constructor(enabled?: boolean) {
    if (typeof enabled === "boolean") {
      this.enabled = enabled;
    } else {
      const isTestEnv =
        Boolean(process.env.NODE_TEST_CONTEXT) ||
        process.env.NODE_ENV === "test" ||
        process.env.CRIATIVO_DISABLE_RATE_LIMIT === "1";
      this.enabled = !isTestEnv;
    }
  }

  public resolvePolicy(method: string, path: string): RouteRatePolicy | null {
    if (method === "POST" && path === "/api/arquivos/upload") {
      return { category: "upload", maxRequests: 30, windowMs: 60_000 };
    }
    if (method === "POST" && path.startsWith("/api/studio/license/")) {
      return { category: "license", maxRequests: 20, windowMs: 60_000 };
    }
    if (
      path === "/api/instagram/webhook" ||
      path.startsWith("/api/conectores/") && path.endsWith("/webhook") ||
      path === "/api/mensageria/telegram/webhook" ||
      path.startsWith("/api/workflows/webhook/") ||
      path.startsWith("/api/webhooks/disparo/")
    ) {
      return { category: "webhook", maxRequests: 120, windowMs: 60_000 };
    }
    if (method === "POST" && /^\/api\/agentes\/[^/]+\/mensagens$/.test(path)) {
      return { category: "agent_turn", maxRequests: 40, windowMs: 60_000 };
    }
    if (method === "POST" && path === "/api/studio/updates/apply") {
      return { category: "updates", maxRequests: 6, windowMs: 60_000 };
    }
    if (method === "POST" && path === "/api/sistema/escolher-pasta") {
      return { category: "system_picker", maxRequests: 10, windowMs: 60_000 };
    }
    if (method === "GET" && path === "/api/sistema/explorar-pastas") {
      return { category: "folder_browse", maxRequests: 120, windowMs: 60_000 };
    }
    if (path.startsWith("/api/")) {
      return { category: "api_general", maxRequests: 600, windowMs: 60_000 };
    }
    return null;
  }

  public check(req: IncomingMessage, method: string, path: string, nowMs = Date.now()): RateLimitDecision {
    if (!this.enabled) {
      return { allowed: true, limit: 0, remaining: 0, retryAfterSec: 0 };
    }
    const policy = this.resolvePolicy(method, path);
    if (!policy) {
      return { allowed: true, limit: 0, remaining: 0, retryAfterSec: 0 };
    }

    const remoteIp = String(req.socket?.remoteAddress ?? "unknown").trim().toLowerCase();
    const key = `${policy.category}:${remoteIp}`;

    let bucket = this.buckets.get(key);
    if (!bucket || nowMs >= bucket.resetAtMs) {
      if (this.buckets.size >= MAX_TRACKED_BUCKETS) {
        this.pruneExpired(nowMs);
        if (this.buckets.size >= MAX_TRACKED_BUCKETS) {
          const oldest = this.buckets.keys().next().value;
          if (oldest !== undefined) this.buckets.delete(oldest);
        }
      }
      bucket = { count: 0, resetAtMs: nowMs + policy.windowMs };
      this.buckets.set(key, bucket);
    }

    bucket.count += 1;
    if (bucket.count > policy.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        limit: policy.maxRequests,
        remaining: 0,
        retryAfterSec,
      };
    }

    return {
      allowed: true,
      limit: policy.maxRequests,
      remaining: Math.max(0, policy.maxRequests - bucket.count),
      retryAfterSec: 0,
    };
  }

  private pruneExpired(nowMs: number): void {
    for (const [k, v] of this.buckets.entries()) {
      if (nowMs >= v.resetAtMs) {
        this.buckets.delete(k);
      }
    }
  }
}
