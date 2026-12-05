import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Copy,
  Globe,
  KeyRound,
  Lock,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { daemonApi } from "../../../services/websocket-client";
import type { ConnectorsPageProps, VaultSecretEntry } from "./connectors-types";
import type { ConnectorsController } from "./useConnectorsController";
import {
  VaultDeleteConfirmModal,
  VaultSecretEditorModal,
} from "./ConnectorsVaultModals";
import {
  VAULT_CATEGORY_TABS,
  type VaultCategoryId,
  classifyVaultSecret,
  formatVaultUpdatedDate,
  sortVaultSecrets,
} from "./vault-helpers";

function CategoryTileIcon({ category }: { category: Exclude<VaultCategoryId, "todas"> }) {
  switch (category) {
    case "api_ia":
      return <Sparkles className="h-4 w-4 text-studio-info" />;
    case "redes_meta":
      return <Globe className="h-4 w-4 text-studio-success" />;
    case "apps_mcp":
      return <Plug className="h-4 w-4 text-studio-warning" />;
    case "sistema":
      return <Settings2 className="h-4 w-4 text-studio-secondary" />;
  }
}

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
    onUpdateVaultSecret,
    onDeleteVaultSecret,
    agentes = [],
  } = props;
  const { hubTab, showToast } = ctrl;

  const [categoryFilter, setCategoryFilter] = useState<VaultCategoryId>("todas");
  const [searchQuery, setSearchQuery] = useState("");
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [editorState, setEditorState] = useState<{
    mode: "create" | "edit";
    entry: VaultSecretEntry | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VaultSecretEntry | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuKey) return;
    const handleOutside = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setOpenMenuKey(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [openMenuKey]);

  const agentNamesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ag of agentes) {
      map.set(ag.agente_id, ag.nome);
    }
    return map;
  }, [agentes]);

  const classifiedEntries = useMemo(() => {
    return sortVaultSecrets(vaultKeys).map((entry) => ({
      entry,
      meta: classifyVaultSecret(entry.chave_nome, agentNamesById),
    }));
  }, [vaultKeys, agentNamesById]);

  const categoryCounts = useMemo(() => {
    const counts: Record<VaultCategoryId, number> = {
      todas: classifiedEntries.length,
      api_ia: 0,
      redes_meta: 0,
      apps_mcp: 0,
      sistema: 0,
    };
    for (const item of classifiedEntries) {
      counts[item.meta.category] += 1;
    }
    return counts;
  }, [classifiedEntries]);

  const unreadableCount = useMemo(
    () => classifiedEntries.filter((item) => item.entry.legivel === false).length,
    [classifiedEntries],
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classifiedEntries.filter(({ entry, meta }) => {
      if (categoryFilter !== "todas" && meta.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.chave_nome.toLowerCase().includes(q) ||
        meta.typeLabel.toLowerCase().includes(q) ||
        meta.scopeLabel.toLowerCase().includes(q)
      );
    });
  }, [classifiedEntries, categoryFilter, searchQuery]);

  if (hubTab !== "cofre") {
    return null;
  }

  const handleCreateSecret = async (chaveNome: string, valor: string) => {
    await onSaveVaultSecret(chaveNome, valor);
    showToast("Segredo cifrado e salvo no Cofre.");
  };

  const handleEditSecret = async (payload: {
    chave_nome: string;
    novo_nome?: string;
    valor?: string;
  }) => {
    if (onUpdateVaultSecret) {
      await onUpdateVaultSecret(payload);
    } else if (!payload.novo_nome && payload.valor) {
      await onSaveVaultSecret(payload.chave_nome, payload.valor);
    } else {
      await daemonApi.updateVaultSecret(payload);
    }
    showToast(
      payload.novo_nome
        ? `Chave atualizada para ${payload.novo_nome}.`
        : `Segredo de ${payload.chave_nome} atualizado com segurança.`,
    );
  };

  const handleDeleteSecret = async (chaveNome: string) => {
    if (onDeleteVaultSecret) {
      await onDeleteVaultSecret(chaveNome);
    } else {
      await daemonApi.deleteVaultSecret(chaveNome);
    }
    showToast(`Chave ${chaveNome} removida do Cofre.`);
  };

  const handleCopyKeyName = async (chaveNome: string) => {
    try {
      await navigator.clipboard.writeText(chaveNome);
      showToast(`Nome '${chaveNome}' copiado para a área de transferência.`);
    } catch {
      showToast(`Copie o identificador manualmente: ${chaveNome}`);
    }
    setOpenMenuKey(null);
  };

  return (
    <div className="space-y-5 pb-8" data-testid="connectors-vault-tab">
      {/* Cabeçalho estilo catálogo limpo com descrição e CTA + Nova chave */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[16px] font-semibold text-studio-primary">
              Chaves e segredos salvos
            </h2>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-studio-success/15 border border-studio-success/25 px-2.5 py-0.5 text-[11px] font-medium text-studio-success">
              <ShieldCheck className="h-3.5 w-3.5" />
              AES-256-GCM Local
            </span>
            {unreadableCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-studio-warning/15 border border-studio-warning/30 px-2.5 py-0.5 text-[11px] font-medium text-studio-warning">
                <AlertTriangle className="h-3 w-3" />
                {unreadableCount} requer(em) regravação
              </span>
            )}
          </div>
          <p className="text-[13px] leading-relaxed text-studio-muted">
            Cada chave fica cifrada localmente apenas na sua máquina. Os Criativos utilizam as credenciais internamente na execução das ferramentas, sem jamais expor segredos em claro no chat ou na interface.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setEditorState({ mode: "create", entry: null })}
          data-testid="vault-new-key-btn"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-studio-info hover:bg-studio-info/90 text-white px-4 py-2 text-[13px] font-semibold shrink-0 transition-colors shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Nova chave
        </button>
      </div>

      {/* Barra de filtros segmentados e busca com controles customizados */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filtrar chaves do Cofre por categoria"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-studio-frame border border-studio p-1"
        >
          {VAULT_CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.id;
            const count = categoryCounts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategoryFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] transition-colors ${
                  active
                    ? "bg-studio-surface text-studio-primary font-semibold border border-studio-strong shadow-sm"
                    : "text-studio-muted hover:text-studio-secondary"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[11px] tabular-nums ${
                    active ? "text-studio-secondary" : "text-studio-dim"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="h-4 w-4 text-studio-dim absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Buscar chave no Cofre"
            placeholder="Buscar no Cofre..."
            data-testid="vault-search-input"
            className="w-full rounded-xl bg-studio-frame border border-studio-strong pl-9 pr-8 py-2 text-[12.5px] text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Limpar busca"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-studio-muted hover:text-studio-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Lista em cards limpos com escopo e menu de ações (Editar / Copiar nome / Excluir) */}
      <div className="space-y-2.5" ref={menuContainerRef}>
        {filteredEntries.map(({ entry, meta }) => {
          const isMenuOpen = openMenuKey === entry.chave_nome;
          const isUnreadable = entry.legivel === false;
          return (
            <div
              key={entry.chave_nome}
              data-testid={`vault-key-card-${entry.chave_nome}`}
              className={`group relative rounded-2xl bg-studio-surface border transition-colors px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                isUnreadable
                  ? "border-studio-warning/40 hover:border-studio-warning/70"
                  : "border-studio hover:border-studio-strong"
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-studio-frame border border-studio flex items-center justify-center shrink-0">
                  <CategoryTileIcon category={meta.category} />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="text-[13.5px] font-semibold font-mono text-studio-primary truncate"
                      title={entry.chave_nome}
                    >
                      {entry.chave_nome}
                    </span>
                    {isUnreadable && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-studio-warning/15 px-2 py-0.5 text-[10.5px] font-medium text-studio-warning shrink-0">
                        <AlertTriangle className="h-3 w-3" />
                        Requer regravação
                      </span>
                    )}
                  </div>
                  <div className="text-[12px] text-studio-muted flex flex-wrap items-center gap-1.5">
                    <span>{meta.typeLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>Atualizada em {formatVaultUpdatedDate(entry.atualizado_em)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 shrink-0">
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-studio-frame border border-studio px-2.5 py-1.5 text-[12px] font-medium text-studio-secondary">
                  {meta.agentId ? (
                    <Bot className="h-3.5 w-3.5 text-studio-info shrink-0" />
                  ) : meta.category === "sistema" ? (
                    <ShieldCheck className="h-3.5 w-3.5 text-studio-muted shrink-0" />
                  ) : (
                    <Users className="h-3.5 w-3.5 text-studio-success shrink-0" />
                  )}
                  <span className="max-w-[160px] truncate">{meta.scopeLabel}</span>
                </span>

                {meta.readOnlySystem ? (
                  <span
                    data-testid={`vault-readonly-badge-${entry.chave_nome}`}
                    title="Gerenciada automaticamente pelo sistema em Licença ou Proxies"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-studio-frame border border-studio px-2.5 py-1.5 text-[12px] font-medium text-studio-muted"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span className="hidden md:inline">Somente leitura</span>
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditorState({ mode: "edit", entry })}
                      aria-label={`Editar chave ${entry.chave_nome}`}
                      title="Editar chave ou atualizar segredo"
                      data-testid={`vault-edit-btn-${entry.chave_nome}`}
                      className="inline-flex items-center gap-1 rounded-xl bg-studio-frame hover:bg-studio-control-hover border border-studio px-2.5 py-1.5 text-[12px] font-medium text-studio-secondary hover:text-studio-primary transition-colors"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span className="hidden md:inline">Editar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(entry)}
                      aria-label={`Excluir chave ${entry.chave_nome}`}
                      title="Excluir chave"
                      data-testid={`vault-delete-btn-${entry.chave_nome}`}
                      className="inline-flex items-center justify-center rounded-xl bg-studio-frame hover:bg-studio-danger/15 border border-studio hover:border-studio-danger/40 p-1.5 text-studio-muted hover:text-studio-danger transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                <div className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenMenuKey((cur) => (cur === entry.chave_nome ? null : entry.chave_nome))
                    }
                    aria-label={`Mais ações para ${entry.chave_nome}`}
                    aria-expanded={isMenuOpen}
                    className={`inline-flex items-center justify-center rounded-xl border p-1.5 transition-colors ${
                      isMenuOpen
                        ? "bg-studio-control border-studio-strong text-studio-primary"
                        : "bg-studio-frame border-studio text-studio-muted hover:text-studio-primary hover:bg-studio-control-hover"
                    }`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>

                  {isMenuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 mt-1.5 w-60 rounded-2xl bg-studio-surface border border-studio-strong shadow-studio-popover p-1.5 z-30"
                    >
                      {!meta.readOnlySystem && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuKey(null);
                            setEditorState({ mode: "edit", entry });
                          }}
                          className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] text-studio-primary hover:bg-studio-control-hover transition-colors"
                        >
                          <Pencil className="h-3.5 w-3.5 text-studio-secondary" />
                          <span>{meta.lockKeyName ? "Atualizar valor secreto" : "Editar chave / segredo"}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleCopyKeyName(entry.chave_nome)}
                        className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] text-studio-primary hover:bg-studio-control-hover transition-colors"
                      >
                        <Copy className="h-3.5 w-3.5 text-studio-secondary" />
                        <span>Copiar nome da variável</span>
                      </button>
                      {meta.readOnlySystem ? (
                        <div className="mt-1 border-t border-studio px-3 py-1.5 text-[11px] text-studio-muted flex items-center gap-1.5">
                          <Lock className="h-3 w-3 shrink-0" />
                          <span>Gerenciada automaticamente pelo sistema</span>
                        </div>
                      ) : (
                        <>
                          <div className="my-1 border-t border-studio" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuKey(null);
                              setDeleteTarget(entry);
                            }}
                            className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] text-studio-danger hover:bg-studio-danger/10 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Excluir chave</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {vaultKeys.length === 0 && (
          <div className="rounded-2xl bg-studio-surface border border-studio px-6 py-10 text-center space-y-3">
            <div className="mx-auto h-11 w-11 rounded-2xl bg-studio-frame border border-studio flex items-center justify-center text-studio-info">
              <KeyRound className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <div className="text-[14px] font-semibold text-studio-primary">
                Nenhuma chave salva no Cofre
              </div>
              <p className="text-[12.5px] text-studio-muted max-w-md mx-auto">
                Adicione suas chaves de API ou tokens de publicação para que os Criativos operem com criptografia local AES-256-GCM.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditorState({ mode: "create", entry: null })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info hover:bg-studio-info/90 text-white px-4 py-2 text-[12.5px] font-semibold transition-colors"
            >
              <Plus className="h-4 w-4" />
              Adicionar primeira chave
            </button>
          </div>
        )}

        {vaultKeys.length > 0 && filteredEntries.length === 0 && (
          <div className="rounded-2xl bg-studio-surface border border-studio px-6 py-8 text-center space-y-2.5">
            <div className="text-[13.5px] font-medium text-studio-primary">
              Nenhuma chave encontrada para este filtro
            </div>
            <button
              type="button"
              onClick={() => {
                setCategoryFilter("todas");
                setSearchQuery("");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-frame hover:bg-studio-control-hover border border-studio px-3.5 py-1.5 text-[12px] font-medium text-studio-secondary transition-colors"
            >
              Limpar filtros
            </button>
          </div>
        )}
      </div>

      {editorState && (
        <VaultSecretEditorModal
          mode={editorState.mode}
          initialEntry={editorState.entry}
          agentes={agentes}
          onClose={() => setEditorState(null)}
          onSubmitCreate={handleCreateSecret}
          onSubmitEdit={handleEditSecret}
        />
      )}

      {deleteTarget && (
        <VaultDeleteConfirmModal
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirmDelete={handleDeleteSecret}
        />
      )}
    </div>
  );
}
