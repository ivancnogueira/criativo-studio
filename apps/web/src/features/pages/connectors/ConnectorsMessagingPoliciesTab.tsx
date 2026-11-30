import React, { useEffect, useState } from "react";
import type {
  AgenteRegistro,
  MessagingAllowlistRole,
  MessagingChannelPolicy,
  MessagingPlatform,
} from "@criativo/contracts";
import { MessageSquare, Plus, Save, Trash2 } from "lucide-react";
import { CarbonSelect, type CarbonSelectOption } from "../../../components/ui/CarbonControls";
import { daemonApi } from "../../../services/websocket-client";

const PLATFORM_LABELS: Record<MessagingPlatform, string> = {
  telegram: "Telegram Bot",
  slack: "Slack App",
  discord: "Discord Bot",
};

const ROLE_OPTIONS: CarbonSelectOption[] = [
  { value: "admin", label: "Admin" },
  { value: "operator", label: "Operador" },
  { value: "viewer", label: "Visualizador (somente leitura)" },
];

export const ConnectorsMessagingPoliciesTab: React.FC<{
  agentes: AgenteRegistro[];
  onToast: (msg: string) => void;
}> = ({ agentes, onToast }) => {
  const [policies, setPolicies] = useState<MessagingChannelPolicy[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<MessagingPlatform>("telegram");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [newSenderId, setNewSenderId] = useState("");
  const [newSenderRole, setNewSenderRole] = useState<MessagingAllowlistRole>("operator");
  const [newSenderLabel, setNewSenderLabel] = useState("");
  const [newChannelId, setNewChannelId] = useState("");

  useEffect(() => {
    let active = true;
    void daemonApi
      .listMessagingPolicies()
      .then((list) => {
        if (active) setPolicies(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const currentPolicy: MessagingChannelPolicy = policies.find(
    (p) => p.channelKind === selectedPlatform,
  ) ?? {
    channelKind: selectedPlatform,
    enabled: true,
    orchestratorAgentId: agentes[0]?.agente_id ?? "orquestrador_estrategista",
    replyInThreads: true,
    allowlist: [],
    allowedChannelIds: [],
  };

  const updateDraft = (updater: (prev: MessagingChannelPolicy) => MessagingChannelPolicy) => {
    setPolicies((prev) => {
      const exists = prev.some((p) => p.channelKind === selectedPlatform);
      if (!exists) {
        return [...prev, updater(currentPolicy)];
      }
      return prev.map((p) => (p.channelKind === selectedPlatform ? updater(p) : p));
    });
  };

  const agentOptions: CarbonSelectOption[] =
    agentes.length > 0
      ? agentes.map((ag) => ({ value: ag.agente_id, label: ag.nome }))
      : [{ value: "orquestrador_estrategista", label: "Orquestrador Estrategista" }];

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await daemonApi.saveMessagingPolicy(selectedPlatform, {
        enabled: currentPolicy.enabled,
        orchestratorAgentId: currentPolicy.orchestratorAgentId,
        replyInThreads: currentPolicy.replyInThreads,
        allowlist: currentPolicy.allowlist,
        allowedChannelIds: currentPolicy.allowedChannelIds,
      });
      setPolicies((prev) => {
        const next = prev.filter((p) => p.channelKind !== saved.channelKind);
        return [...next, saved];
      });
      onToast(`Política conversacional do ${PLATFORM_LABELS[selectedPlatform]} salva.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Erro ao salvar política.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 pb-6" data-testid="messaging-policies-tab">
      <div className="rounded-2xl bg-studio-surface border border-studio p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="h-4 w-4 text-studio-info" />
            <div>
              <h3 className="text-[14px] font-semibold text-studio-primary">
                Políticas Conversacionais Multicanal
              </h3>
              <p className="text-[12px] text-studio-muted">
                Configure allowlist, papéis, thread nativa e Criativo orquestrador padrão para Telegram, Slack e Discord.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl bg-studio-frame p-1 border border-studio">
            {(["telegram", "slack", "discord"] as const).map((plat) => (
              <button
                key={plat}
                type="button"
                onClick={() => setSelectedPlatform(plat)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                  selectedPlatform === plat
                    ? "bg-studio-control-active text-studio-primary"
                    : "text-studio-muted hover:text-studio-primary"
                }`}
              >
                {PLATFORM_LABELS[plat]}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="text-[12px] text-studio-muted py-4">Carregando políticas...</div>
        ) : (
          <div className="space-y-4 pt-1">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="flex items-center justify-between rounded-xl bg-studio-frame border border-studio px-3 py-2.5 text-[12.5px] text-studio-primary cursor-pointer">
                <span>Canal ativo</span>
                <input
                  type="checkbox"
                  checked={currentPolicy.enabled}
                  onChange={(e) =>
                    updateDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[var(--studio-success)]"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl bg-studio-frame border border-studio px-3 py-2.5 text-[12.5px] text-studio-primary cursor-pointer">
                <span>Responder em thread nativa</span>
                <input
                  type="checkbox"
                  checked={currentPolicy.replyInThreads}
                  onChange={(e) =>
                    updateDraft((prev) => ({ ...prev, replyInThreads: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[var(--studio-info)]"
                />
              </label>

              <div className="space-y-1">
                <span className="block text-[11px] text-studio-muted">Orquestrador fallback</span>
                <CarbonSelect
                  ariaLabel="Selecionar Criativo orquestrador padrão"
                  value={currentPolicy.orchestratorAgentId}
                  options={agentOptions}
                  onChange={(val) =>
                    updateDraft((prev) => ({ ...prev, orchestratorAgentId: val }))
                  }
                />
              </div>
            </div>

            {/* Allowlist de remetentes */}
            <div className="rounded-xl bg-studio-frame border border-studio p-3.5 space-y-3">
              <div className="text-[12.5px] font-semibold text-studio-primary">
                Allowlist de remetentes ({currentPolicy.allowlist.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  value={newSenderId}
                  onChange={(e) => setNewSenderId(e.target.value)}
                  placeholder="ID do remetente (ou *)"
                  className="rounded-lg bg-studio-native-canvas border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim"
                />
                <input
                  type="text"
                  value={newSenderLabel}
                  onChange={(e) => setNewSenderLabel(e.target.value)}
                  placeholder="Rótulo opcional"
                  className="rounded-lg bg-studio-native-canvas border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim"
                />
                <CarbonSelect
                  ariaLabel="Papel do remetente na allowlist"
                  value={newSenderRole}
                  options={ROLE_OPTIONS}
                  onChange={(val) => setNewSenderRole(val as MessagingAllowlistRole)}
                />
                <button
                  type="button"
                  onClick={() => {
                    const id = newSenderId.trim();
                    if (!id) return;
                    updateDraft((prev) => ({
                      ...prev,
                      allowlist: [
                        ...prev.allowlist.filter((e) => e.senderId !== id),
                        { senderId: id, role: newSenderRole, label: newSenderLabel.trim() || null },
                      ],
                    }));
                    setNewSenderId("");
                    setNewSenderLabel("");
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-studio-control hover:bg-studio-control-hover px-3 py-1.5 text-[12px] font-medium text-studio-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Adicionar</span>
                </button>
              </div>

              {currentPolicy.allowlist.length > 0 ? (
                <div className="divide-y divide-studio">
                  {currentPolicy.allowlist.map((entry) => (
                    <div
                      key={entry.senderId}
                      className="py-2 flex items-center justify-between gap-2 text-[12px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-studio-primary truncate">{entry.senderId}</span>
                        {entry.label && (
                          <span className="text-studio-muted truncate">({entry.label})</span>
                        )}
                        <span className="rounded-full bg-studio-control px-2 py-0.5 text-[10.5px] text-studio-secondary">
                          {entry.role}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remover ${entry.senderId}`}
                        onClick={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            allowlist: prev.allowlist.filter((e) => e.senderId !== entry.senderId),
                          }))
                        }
                        className="text-studio-muted hover:text-studio-danger p-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11.5px] text-studio-muted">
                  Allowlist vazia: qualquer remetente em canais autorizados responde como operador.
                </p>
              )}
            </div>

            {/* Canais permitidos */}
            <div className="rounded-xl bg-studio-frame border border-studio p-3.5 space-y-2.5">
              <div className="text-[12.5px] font-semibold text-studio-primary">
                IDs de canais/chats autorizados ({currentPolicy.allowedChannelIds.length})
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newChannelId}
                  onChange={(e) => setNewChannelId(e.target.value)}
                  placeholder="Ex.: -100123456 (Telegram) ou C012345 (Slack)"
                  className="flex-1 rounded-lg bg-studio-native-canvas border border-studio-strong px-3 py-1.5 text-[12px] text-studio-primary placeholder:text-studio-dim"
                />
                <button
                  type="button"
                  onClick={() => {
                    const ch = newChannelId.trim();
                    if (!ch) return;
                    updateDraft((prev) => ({
                      ...prev,
                      allowedChannelIds: Array.from(new Set([...prev.allowedChannelIds, ch])),
                    }));
                    setNewChannelId("");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-studio-control hover:bg-studio-control-hover px-3 py-1.5 text-[12px] font-medium text-studio-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Incluir canal</span>
                </button>
              </div>
              {currentPolicy.allowedChannelIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {currentPolicy.allowedChannelIds.map((ch) => (
                    <span
                      key={ch}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-studio-native-canvas border border-studio-strong px-2.5 py-1 text-[11.5px] font-mono text-studio-secondary"
                    >
                      {ch}
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            allowedChannelIds: prev.allowedChannelIds.filter((c) => c !== ch),
                          }))
                        }
                        className="text-studio-muted hover:text-studio-primary"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-light hover:bg-studio-light-hover px-4 py-2 text-[12.5px] font-semibold text-studio-on-light disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Salvando..." : "Salvar política"}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
