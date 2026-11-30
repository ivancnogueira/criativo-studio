import {
  RefreshCw,
} from "lucide-react";
import { daemonApi } from "../../services/websocket-client";
import { SwitchPill, formatPlatformLabel } from "./providers-catalog-helpers";
import type { ProvidersCatalogController } from "./useProvidersCatalogController";

export function ProviderDetailConfigSection({ ctrl }: { ctrl: ProvidersCatalogController }) {
  const {
    onConnectApiKey,
    onDisconnectProvider,
    onRefreshProviders,
    onSetModelsVisibility,
    activeServerName,
    onShowToast,
    modelQuery,
    setModelQuery,
    editingKey,
    setEditingKey,
    keyDraft,
    setKeyDraft,
    refreshingRuntime,
    setRefreshingRuntime,
    detailProvider,
    filteredModels,
    totalModels,
    visibleModelsCount,
    handleToggleAllModels,
    handleToggleSingleModel,
  } = ctrl;
  if (!detailProvider) return null;
  return (
    <>
        {/* Seção API key (compacta igual Screenshot 1 & 3) */}
        {detailProvider.provedor !== "ollama" && (
          <section className="space-y-2">
            <h4 className="text-[13px] font-medium text-studio-primary">Chave de API</h4>
            <div className="rounded-2xl bg-studio-surface border border-studio px-4 py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-studio-primary">
                    {detailProvider.vault_configurado ? "Chave ativa no Cofre" : "Sem chave"}
                  </div>
                  <p className="text-[11.5px] text-studio-muted mt-0.5">
                    {detailProvider.provedor === "opencode"
                      ? "Opcional. Uma chave adiciona modelos pagos do OpenCode Go."
                      : `Ou cole uma chave de API ${detailProvider.rotulo} no Cofre AES-256-GCM.`}
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {detailProvider.provedor === "opencode" && !detailProvider.vault_configurado && (
                    <span className="text-[11.5px] font-medium text-studio-muted">Grátis</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingKey((v) => !v)}
                    className="rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3 py-1.5 text-[12px] font-medium text-studio-primary"
                  >
                    {detailProvider.vault_configurado ? "Alterar key" : "Add key"}
                  </button>
                </div>
              </div>

              {editingKey && (
                <div className="pt-2.5 border-t border-studio flex flex-col sm:flex-row gap-2">
                  <input
                    id={`studio-key-${detailProvider.provedor}`}
                    name={`studio_key_${detailProvider.provedor}`}
                    aria-label={`Chave API de ${detailProvider.rotulo}`}
                    type="password"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder={`Cole sua chave ${detailProvider.rotulo}...`}
                    className="flex-1 rounded-xl bg-studio-frame border border-studio-strong px-3 py-2 text-[12px] text-studio-primary placeholder:text-studio-dim"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKey(false);
                        setKeyDraft("");
                      }}
                      className="rounded-xl bg-studio-control hover:bg-studio-control-hover px-3 py-2 text-[12px] text-studio-secondary"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const clean = keyDraft.trim();
                        if (!clean) {
                          onShowToast("Cole uma chave válida antes de salvar.");
                          return;
                        }
                        await onConnectApiKey(detailProvider.provedor, clean);
                        setKeyDraft("");
                        setEditingKey(false);
                        onShowToast(`Chave ${detailProvider.rotulo} salva no Cofre.`);
                      }}
                      className="rounded-xl bg-studio-light hover:bg-studio-light-hover text-studio-on-light px-3.5 py-2 text-[12px] font-semibold"
                    >
                      Salvar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Seção Runtime */}
        <section className="space-y-2">
          <h4 className="text-[13px] font-medium text-studio-primary">Runtime</h4>
          <div className="rounded-2xl bg-studio-surface border border-studio divide-y divide-studio">
            <div className="px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-studio-primary">Versão</div>
                <p className="text-[11.5px] text-studio-muted mt-0.5 truncate">
                  {detailProvider.cli_detectado
                    ? `${detailProvider.cli_versao ?? "Instalada no servidor"}${
                        detailProvider.cli_executavel
                          ? ` · ${detailProvider.cli_executavel}`
                          : ""
                      }`
                    : "CLI não detectada neste servidor"}
                </p>
                {(activeServerName || detailProvider.runtime_platform || detailProvider.runtime_host) && (
                  <p className="text-[11px] text-studio-dim mt-0.5 truncate">
                    Ambiente:{" "}
                    {[
                      activeServerName,
                      formatPlatformLabel(detailProvider.runtime_platform),
                      detailProvider.runtime_host,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>
              {onRefreshProviders && (
                <button
                  type="button"
                  disabled={refreshingRuntime}
                  onClick={async () => {
                    setRefreshingRuntime(true);
                    try {
                      if (
                        detailProvider.provedor === "openai" ||
                        detailProvider.provedor === "claude" ||
                        detailProvider.provedor === "gemini" ||
                        detailProvider.provedor === "opencode"
                      ) {
                        const up = await daemonApi.upgradeProviderRuntime(detailProvider.provedor);
                        await onRefreshProviders();
                        if (up.ok) {
                          onShowToast(
                            `CLI atualizada (${up.versao ?? "última versão"}) e modelos recarregados.`
                          );
                        } else {
                          onShowToast(up.erro ?? "Detecção de runtime atualizada.");
                        }
                      } else {
                        await onRefreshProviders();
                        onShowToast("Detecção de runtime atualizada.");
                      }
                    } finally {
                      setRefreshingRuntime(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-studio-control hover:bg-studio-control-hover border border-studio-strong px-3 py-1.5 text-[12px] font-medium text-studio-primary shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingRuntime ? "animate-spin" : ""}`} />
                  <span>Atualizar</span>
                </button>
              )}
            </div>

            {detailProvider.conectado && (
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-studio-primary">Desconectar sessão</div>
                  <p className="text-[11.5px] text-studio-muted mt-0.5">
                    Remove credenciais e contas salvas no Studio para este provedor.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await onDisconnectProvider(detailProvider.provedor);
                    onShowToast(`${detailProvider.rotulo} desconectado.`);
                  }}
                  className="rounded-xl bg-studio-control hover:bg-studio-danger/20 border border-studio-strong hover:border-studio-danger/40 px-3 py-1.5 text-[12px] font-medium text-studio-secondary hover:text-studio-danger shrink-0"
                >
                  Desconectar
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Seção Modelos (lista vertical 1-por-linha com switches + Ocultar todos) */}
        <section className="space-y-2.5 pb-6">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h4 className="text-[13px] font-medium text-studio-primary">Modelos</h4>
              <p className="text-[11.5px] text-studio-muted mt-0.5">
                {visibleModelsCount} de {totalModels} modelos aparecem no seletor de modelos.
              </p>
            </div>
            {totalModels > 0 && onSetModelsVisibility && (
              <button
                type="button"
                onClick={() => void handleToggleAllModels()}
                className="text-[12px] font-medium text-studio-muted hover:text-studio-primary transition-colors"
              >
                {visibleModelsCount > 0 ? "Ocultar todos" : "Mostrar todos"}
              </button>
            )}
          </div>

          <input
            id="studio-search-models"
            name="studio_search_models"
            aria-label="Buscar modelos"
            type="text"
            value={modelQuery}
            onChange={(e) => setModelQuery(e.target.value)}
            placeholder="Buscar modelos"
            className="w-full rounded-xl bg-studio-surface border border-studio-strong px-3.5 py-2 text-[12.5px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info"
          />

          <div className="rounded-2xl bg-studio-surface border border-studio divide-y divide-studio">
            {filteredModels.map((model) => {
              const isVisible = !model.oculto;
              return (
                <div
                  key={model.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex flex-wrap items-baseline gap-2 min-w-0">
                    <span className="text-[12.5px] font-medium text-studio-primary truncate">
                      {model.rotulo}
                    </span>
                    <span className="text-[11.5px] font-mono text-studio-dim truncate">
                      {model.id}
                    </span>
                    {model.suporta_imagem && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-studio-info/15 text-studio-info">
                        Imagem
                      </span>
                    )}
                    {model.gratuito && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-studio-success/15 text-studio-success">
                        Grátis
                      </span>
                    )}
                    {typeof model.restante_percentual === "number" && (
                      <span className="text-[10.5px] font-semibold text-studio-success tabular-nums">
                        {model.restante_percentual}%
                      </span>
                    )}
                  </div>
                  <SwitchPill
                    checked={isVisible}
                    onChange={() => void handleToggleSingleModel(model.id, Boolean(model.oculto))}
                    ariaLabel={`Exibir modelo ${model.rotulo}`}
                    disabled={!onSetModelsVisibility}
                  />
                </div>
              );
            })}
            {filteredModels.length === 0 && (
              <div className="px-4 py-6 text-center text-[12px] text-studio-dim">
                Nenhum modelo encontrado para &ldquo;{modelQuery}&rdquo;.
              </div>
            )}
          </div>
        </section>
    </>
  );
}
