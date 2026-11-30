import {
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import type { ConnectorsPageProps } from "./connectors-types";
import type { ConnectorsController } from "./useConnectorsController";

export function ConnectorsVaultTab({
  ctrl,
  props,
}: {
  ctrl: ConnectorsController;
  props: ConnectorsPageProps;
}) {
  const {
    vaultKeys,
    onSaveVaultSecret,
  } = props;
  const {
    hubTab,
    vaultKeyDraftName,
    setVaultKeyDraftName,
    vaultKeyDraftVal,
    setVaultKeyDraftVal,
    showToast,
  } = ctrl;

  return (
    <>
            {/* ABA 4: COFRE (Vault AES-256-GCM) */}
            {hubTab === "cofre" && (
              <div className="space-y-5 pb-6">
                <div className="rounded-2xl bg-studio-surface border border-studio px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="h-5 w-5 text-studio-success shrink-0" />
                    <div className="text-[12.5px] text-studio-secondary">
                      <strong>Cofre Local AES-256-GCM:</strong> todas as chaves de API e segredos de publicação são armazenados cifrados apenas na sua máquina.
                    </div>
                  </div>
                  <span className="rounded-full bg-studio-success/15 px-2.5 py-0.5 text-[11px] font-medium text-studio-success shrink-0">
                    {vaultKeys.length} chave(s)
                  </span>
                </div>

                <div className="rounded-2xl bg-studio-surface border border-studio divide-y divide-studio">
                  {vaultKeys.map((item) => (
                    <div
                      key={item.chave_nome}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <KeyRound className="h-4 w-4 text-studio-info shrink-0" />
                        <span className="text-[13px] font-mono text-studio-primary truncate">
                          {item.chave_nome}
                        </span>
                      </div>
                      <span className="text-[11.5px] text-studio-muted shrink-0">
                        Atualizada em {new Date(item.atualizado_em).toLocaleDateString("pt-BR")}
                      </span>
                    </div>
                  ))}
                  {vaultKeys.length === 0 && (
                    <div className="px-4 py-5 text-[12.5px] text-studio-muted">
                      Nenhuma chave salva no Cofre até o momento.
                    </div>
                  )}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!vaultKeyDraftName.trim() || !vaultKeyDraftVal.trim()) return;
                    await onSaveVaultSecret(vaultKeyDraftName.trim(), vaultKeyDraftVal.trim());
                    setVaultKeyDraftName("");
                    setVaultKeyDraftVal("");
                    showToast("Segredo cifrado e salvo no Cofre.");
                  }}
                  className="rounded-2xl bg-studio-surface border border-studio p-4 space-y-3"
                >
                  <div className="text-[13px] font-medium text-studio-primary">Adicionar ou atualizar segredo</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      id="vault-secret-name"
                      name="vault_secret_name"
                      aria-label="Nome da chave no Cofre"
                      type="text"
                      value={vaultKeyDraftName}
                      onChange={(e) => setVaultKeyDraftName(e.target.value)}
                      placeholder="Ex: elevenlabs_api_key"
                      className="rounded-xl bg-studio-frame border border-studio-strong px-3 py-2 text-[12.5px] text-studio-primary placeholder:text-studio-dim"
                    />
                    <input
                      id="vault-secret-val"
                      name="vault_secret_val"
                      aria-label="Valor da chave no Cofre"
                      type="password"
                      value={vaultKeyDraftVal}
                      onChange={(e) => setVaultKeyDraftVal(e.target.value)}
                      placeholder="Valor secreto"
                      className="rounded-xl bg-studio-frame border border-studio-strong px-3 py-2 text-[12.5px] text-studio-primary placeholder:text-studio-dim"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="rounded-xl bg-studio-light hover:bg-studio-light-hover text-studio-on-light px-4 py-1.5 text-[12px] font-semibold"
                    >
                      Salvar no Cofre
                    </button>
                  </div>
                </form>
              </div>
            )}
    </>
  );
}
