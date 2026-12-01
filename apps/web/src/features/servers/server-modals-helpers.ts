import type { ServerQuotaSummary } from "@criativo/contracts";

export const SERVER_ACCENT_COLORS = [
  { hex: "#E88B2D", label: "Âmbar" },
  { hex: "#31CF76", label: "Esmeralda" },
  { hex: "#4E8DFF", label: "Cobalto" },
  { hex: "#9B6DFF", label: "Violeta" },
  { hex: "#EC5C8D", label: "Magenta" },
  { hex: "#2EC4B6", label: "Turquesa" },
  { hex: "#F2555A", label: "Coral" },
  { hex: "#DDA100", label: "Ouro" },
  { hex: "#04A9D8", label: "Ciano" },
  { hex: "#7689FC", label: "Índigo" },
  { hex: "#CD5BD8", label: "Orquídea" },
  { hex: "#0BFF5C", label: "Verde Neon" },
] as const;

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Segue para fallback clássico em textarea (ex.: contexto Electron/iframe sem foco)
    }
  }
  if (typeof document !== "undefined" && document.body) {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.top = "0";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, text.length);
      const copied = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }
  return false;
}

export function formatCountdownMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function evaluateUnifiedQuotaBlock(quota: ServerQuotaSummary | null): {
  blocked: boolean;
  message: string | null;
} {
  if (!quota) return { blocked: false, message: null };
  if (quota.quota_exceeded) {
    return {
      blocked: true,
      message:
        quota.reason ||
        `Cota excedida (${quota.servers_used} de ${quota.max_servers} servidores ativos). Nenhum dado foi apagado — pause os servidores excedentes ou atualize seu plano.`,
    };
  }
  if (quota.max_servers >= 0 && quota.servers_used >= quota.max_servers) {
    return {
      blocked: true,
      message:
        quota.reason ||
        `Limite unificado de servidores atingido (${quota.servers_used} de ${quota.max_servers} no plano atual).`,
    };
  }
  if (!quota.allowed) {
    return {
      blocked: true,
      message:
        quota.reason ||
        `Cota de servidores atingida (${quota.servers_used} de ${quota.max_servers < 0 ? "∞" : quota.max_servers} no plano atual).`,
    };
  }
  return { blocked: false, message: null };
}

export function isLocalQuotaBlocked(quota: ServerQuotaSummary | null): {
  blocked: boolean;
  message: string | null;
} {
  return evaluateUnifiedQuotaBlock(quota);
}

export function isRemoteQuotaBlocked(quota: ServerQuotaSummary | null): {
  blocked: boolean;
  message: string | null;
} {
  return evaluateUnifiedQuotaBlock(quota);
}

/* ============================================================================
 * MODAL 1: Novo servidor neste computador (Print 3)
 * ============================================================================ */
