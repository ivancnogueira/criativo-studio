import type { StudioServerRecord } from "@criativo/contracts";
import type { FetchLike } from "../engine/providers/provider-interface.ts";

export interface PropagatePeerCertificateOptions {
  peers: StudioServerRecord[];
  certificateBase64: string;
  fetchImpl?: FetchLike;
  getAccessToken: (serverId: string) => string | null;
}

export interface PropagatePeerCertificateResult {
  attempted: number;
  synced: number;
}

/**
 * Propaga um certificado Ed25519 atualizado para filhos locais online e VPS remotas não pausadas.
 * Falhas de rede em peers individuais não interrompem o daemon principal.
 */
export async function propagateCertificateToPeers(
  options: PropagatePeerCertificateOptions,
): Promise<PropagatePeerCertificateResult> {
  const cleanCert = String(options.certificateBase64 || "").trim();
  if (!cleanCert) {
    return { attempted: 0, synced: 0 };
  }

  const fetchFn = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const targets = options.peers.filter((peer) => {
    if (peer.is_paused || peer.status === "paused") return false;
    if (!peer.base_url) return false;
    if (peer.kind === "local_child") return peer.status === "online";
    return peer.kind === "remote_vps";
  });

  if (targets.length === 0) {
    return { attempted: 0, synced: 0 };
  }

  const outcomes = await Promise.allSettled(
    targets.map(async (peer) => {
      const token = options.getAccessToken(peer.server_id);
      const baseUrl = peer.base_url.replace(/\/+$/, "");
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Criativo-Synced-License": cleanCert,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
      try {
        const res = await fetchFn(`${baseUrl}/api/studio/license/peer-sync`, {
          method: "POST",
          headers,
          body: JSON.stringify({ certificate_base64: cleanCert }),
          ...(controller ? { signal: controller.signal } : {}),
        });
        return Boolean(res && res.ok);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }),
  );

  let synced = 0;
  for (const outcome of outcomes) {
    if (outcome.status === "fulfilled" && outcome.value) {
      synced += 1;
    }
  }
  return { attempted: targets.length, synced };
}
