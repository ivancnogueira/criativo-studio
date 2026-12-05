import React, { useEffect, useState } from "react";
import { type AgenteRegistro, isSystemManagedVaultKey } from "@criativo/contracts";
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { AgentCustomPicker, type VaultSecretEntry } from "./connectors-types";
import { VAULT_QUICK_PRESETS, classifyVaultSecret } from "./vault-helpers";

export interface VaultEditorModalProps {
  mode: "create" | "edit";
  initialEntry: VaultSecretEntry | null;
  agentes: AgenteRegistro[];
  onClose: () => void;
  onSubmitCreate: (chaveNome: string, valor: string) => Promise<void>;
  onSubmitEdit: (payload: {
    chave_nome: string;
    novo_nome?: string;
    valor?: string;
  }) => Promise<void>;
}

export const VaultSecretEditorModal: React.FC<VaultEditorModalProps> = ({
  mode,
  initialEntry,
  agentes,
  onClose,
  onSubmitCreate,
  onSubmitEdit,
}) => {
  const [keyName, setKeyName] = useState(initialEntry?.chave_nome ?? "");
  const [secretValue, setSecretValue] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [scopeMode, setScopeMode] = useState<"global" | "agent">("global");
  const [selectedAgentId, setSelectedAgentId] = useState(agentes[0]?.agente_id ?? "");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isUnreadable = mode === "edit" && initialEntry?.legivel === false;
  const classification = initialEntry ? classifyVaultSecret(initialEntry.chave_nome) : null;
  const isNameLocked = mode === "edit" && Boolean(classification?.lockKeyName);
  const isReadOnlySystem = mode === "edit" && Boolean(classification?.readOnlySystem);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);

  const computeFinalCreateKeyName = (): string => {
    const clean = keyName.trim();
    if (!clean) return "";
    if (scopeMode === "agent" && selectedAgentId && !clean.includes(":") && !clean.includes("/")) {
      return `agente:${selectedAgentId}:${clean}`;
    }
    return clean;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === "create") {
      const targetName = computeFinalCreateKeyName();
      if (!targetName) {
        setErrorMsg("Informe o nome da chave para salvar no Cofre.");
        return;
      }
      if (isSystemManagedVaultKey(targetName)) {
        setErrorMsg(
          "Este prefixo é reservado para chaves internas do sistema (licenciamento/infraestrutura).",
        );
        return;
      }
      if (secretValue.length === 0) {
        setErrorMsg("Informe o valor secreto que será cifrado.");
        return;
      }
      setSaving(true);
      try {
        await onSubmitCreate(targetName, secretValue);
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Erro ao salvar chave no Cofre.");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!initialEntry) return;
    if (isReadOnlySystem) {
      setErrorMsg("Chaves gerenciadas pelo sistema são somente leitura neste painel.");
      return;
    }
    const cleanNewName = isNameLocked ? initialEntry.chave_nome : keyName.trim();
    if (!cleanNewName) {
      setErrorMsg("O nome da chave não pode ficar vazio.");
      return;
    }
    if (cleanNewName !== initialEntry.chave_nome && isSystemManagedVaultKey(cleanNewName)) {
      setErrorMsg("Nome reservado para chaves gerenciadas automaticamente pelo sistema.");
      return;
    }
    const renamed = cleanNewName !== initialEntry.chave_nome;
    const hasNewSecret = secretValue.length > 0;
    if (isUnreadable && !hasNewSecret) {
      setErrorMsg("Esta chave precisa de um novo valor secreto para voltar a ficar legível.");
      return;
    }
    if (!renamed && !hasNewSecret) {
      setErrorMsg("Altere o nome da chave ou informe um novo valor para salvar.");
      return;
    }

    setSaving(true);
    try {
      await onSubmitEdit({
        chave_nome: initialEntry.chave_nome,
        ...(renamed ? { novo_nome: cleanNewName } : {}),
        ...(hasNewSecret ? { valor: secretValue } : {}),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao atualizar chave no Cofre.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-editor-modal-title"
      data-testid="vault-editor-modal"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-studio-surface border border-studio-strong shadow-studio-dialog p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-studio-info/15 border border-studio-info/30 text-studio-info flex items-center justify-center shrink-0">
              {mode === "create" ? <Plus className="h-5 w-5" /> : <Pencil className="h-4 w-4" />}
            </div>
            <div>
              <h3
                id="vault-editor-modal-title"
                className="text-[15px] font-semibold text-studio-primary"
              >
                {mode === "create" ? "Adicionar nova chave ao Cofre" : "Editar chave do Cofre"}
              </h3>
              <p className="text-[12px] text-studio-muted">
                Cifrado localmente com AES-256-GCM; valores nunca são reexibidos em claro.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Fechar modal"
            className="rounded-lg p-1.5 text-studio-muted hover:text-studio-primary hover:bg-studio-control-hover transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === "edit" && isUnreadable && (
          <div className="rounded-xl bg-studio-warning/10 border border-studio-warning/30 px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-studio-warning">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Esta entrada foi cifrada com outra chave mestra e não pôde ser lida. Informe um novo valor abaixo para re-cifrá-la nesta máquina.
            </span>
          </div>
        )}

        {mode === "edit" && classification?.lockKeyName && !isUnreadable && (
          <div className="rounded-xl bg-studio-frame border border-studio px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-studio-secondary">
            <ShieldCheck className="h-4 w-4 text-studio-info shrink-0 mt-0.5" />
            <span>
              Identificador vinculado ao ID desta integração; apenas o valor secreto pode ser atualizado aqui.
            </span>
          </div>
        )}

        {mode === "create" && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-studio-muted uppercase tracking-wide">
              Modelos comuns (clique para preencher)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {VAULT_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => setKeyName(preset.name)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-mono border transition-colors ${
                    keyName.trim() === preset.name
                      ? "bg-studio-info/15 border-studio-info text-studio-info font-semibold"
                      : "bg-studio-frame border-studio text-studio-secondary hover:border-studio-strong"
                  }`}
                  title={preset.hint}
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1.5">
            <label
              htmlFor="vault-modal-key-name"
              className="flex items-center gap-1.5 text-[12px] font-medium text-studio-secondary"
            >
              <span>Nome da chave / variável</span>
              {isNameLocked && (
                <span className="inline-flex items-center gap-1 rounded-md bg-studio-control px-1.5 py-0.5 text-[10.5px] text-studio-muted">
                  <Lock className="h-3 w-3" />
                  Identificador fixo
                </span>
              )}
            </label>
            <input
              id="vault-modal-key-name"
              type="text"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Ex: GEMINI_API_KEY"
              disabled={isNameLocked || isReadOnlySystem}
              autoFocus={!isNameLocked}
              className="w-full rounded-xl bg-studio-frame border border-studio-strong px-3 py-2 text-[13px] font-mono text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info disabled:opacity-65 disabled:cursor-not-allowed"
            />
          </div>

          {mode === "create" && agentes.length > 0 && (
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-studio-secondary">
                Escopo de acesso dos Criativos
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScopeMode("global")}
                  className={`rounded-xl px-3 py-2 text-[12px] font-medium border transition-colors ${
                    scopeMode === "global"
                      ? "bg-studio-control border-studio-strong text-studio-primary"
                      : "bg-studio-frame border-studio text-studio-muted hover:text-studio-secondary"
                  }`}
                >
                  Todos os Criativos (Global)
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode("agent")}
                  className={`rounded-xl px-3 py-2 text-[12px] font-medium border transition-colors ${
                    scopeMode === "agent"
                      ? "bg-studio-control border-studio-strong text-studio-primary"
                      : "bg-studio-frame border-studio text-studio-muted hover:text-studio-secondary"
                  }`}
                >
                  Criativo específico
                </button>
              </div>
              {scopeMode === "agent" && (
                <AgentCustomPicker
                  agentes={agentes}
                  selectedId={selectedAgentId}
                  onSelect={setSelectedAgentId}
                />
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="vault-modal-secret-val"
              className="block text-[12px] font-medium text-studio-secondary"
            >
              {mode === "create"
                ? "Valor secreto"
                : isUnreadable
                  ? "Novo valor secreto (obrigatório)"
                  : "Novo valor secreto (opcional)"}
            </label>
            <div className="relative">
              <input
                id="vault-modal-secret-val"
                type={showSecret ? "text" : "password"}
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder={
                  mode === "edit" && !isUnreadable
                    ? "Deixe em branco para manter o segredo atual cifrado"
                    : "Cole aqui o token ou chave de API"
                }
                className="w-full rounded-xl bg-studio-frame border border-studio-strong pl-3 pr-10 py-2 text-[13px] font-mono text-studio-primary placeholder:text-studio-dim focus:outline-none focus:border-studio-info"
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                aria-label={showSecret ? "Ocultar valor" : "Visualizar valor digitado"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-studio-muted hover:text-studio-primary"
              >
                {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-studio-danger/10 border border-studio-danger/30 px-3 py-2 text-[12px] text-studio-danger">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl bg-studio-frame hover:bg-studio-control border border-studio px-4 py-2 text-[12.5px] font-medium text-studio-secondary transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-studio-info hover:bg-studio-info/90 disabled:opacity-60 text-white px-4 py-2 text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {saving
                ? "Salvando..."
                : mode === "create"
                  ? "Salvar no Cofre"
                  : "Salvar alterações"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export interface VaultDeleteConfirmModalProps {
  target: VaultSecretEntry;
  onClose: () => void;
  onConfirmDelete: (chaveNome: string) => Promise<void>;
}

export const VaultDeleteConfirmModal: React.FC<VaultDeleteConfirmModalProps> = ({
  target,
  onClose,
  onConfirmDelete,
}) => {
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const classification = classifyVaultSecret(target.chave_nome);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, deleting]);

  const handleConfirm = async () => {
    setErrorMsg(null);
    setDeleting(true);
    try {
      await onConfirmDelete(target.chave_nome);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao excluir chave do Cofre.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-delete-modal-title"
      data-testid="vault-delete-modal"
      onClick={() => {
        if (!deleting) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-studio-surface border border-studio-strong shadow-studio-dialog p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-studio-danger/15 border border-studio-danger/30 text-studio-danger flex items-center justify-center shrink-0">
            <Trash2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              id="vault-delete-modal-title"
              className="text-[15px] font-semibold text-studio-primary"
            >
              Excluir chave do Cofre?
            </h3>
            <p className="text-[12.5px] text-studio-secondary mt-1">
              O segredo cifrado será removido permanentemente desta máquina:
            </p>
            <div className="mt-2 rounded-xl bg-studio-frame border border-studio px-3 py-2 text-[12.5px] font-mono text-studio-primary break-all">
              {target.chave_nome}
            </div>
          </div>
        </div>

        {classification.isProtectedSystem && (
          <div className="rounded-xl bg-studio-warning/10 border border-studio-warning/30 px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-studio-warning">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Atenção: esta chave pertence a uma licença ou conector integrado. Excluí-la pode exigir nova ativação ou reconexão.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-studio-danger/10 border border-studio-danger/30 px-3 py-2 text-[12px] text-studio-danger">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="rounded-xl bg-studio-frame hover:bg-studio-control border border-studio px-4 py-2 text-[12.5px] font-medium text-studio-secondary transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={deleting}
            data-testid="vault-confirm-delete-btn"
            className="rounded-xl bg-studio-danger hover:bg-studio-danger/90 disabled:opacity-60 text-white px-4 py-2 text-[12.5px] font-semibold transition-colors"
          >
            {deleting ? "Excluindo..." : "Excluir chave"}
          </button>
        </div>
      </div>
    </div>
  );
};
