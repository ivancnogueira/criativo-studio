import React, { useState } from "react";
import type { AutomationFolderRecord } from "@criativo/contracts";
import { Check, Folder, FolderPlus, Pencil, Trash2, X } from "lucide-react";

export interface AutomationFoldersBarProps {
  folders: AutomationFolderRecord[];
  activeFolderId: string | null;
  viewingTrash: boolean;
  trashedCount: number;
  totalActiveCount: number;
  onSelectFolder: (folderId: string | null) => void;
  onToggleTrash: (next: boolean) => void;
  onCreateFolder: (nome: string) => Promise<void>;
  onRenameFolder: (folderId: string, nome: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
}

export const AutomationFoldersBar: React.FC<AutomationFoldersBarProps> = ({
  folders,
  activeFolderId,
  viewingTrash,
  trashedCount,
  totalActiveCount,
  onSelectFolder,
  onToggleTrash,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);

  const submitCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onCreateFolder(trimmed);
      setNewName("");
      setCreating(false);
    } finally {
      setBusy(false);
    }
  };

  const submitRename = async (folderId: string) => {
    const trimmed = editName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onRenameFolder(folderId, trimmed);
      setEditingId(null);
      setEditName("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onToggleTrash(false);
            onSelectFolder(null);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
            !viewingTrash && activeFolderId === null
              ? "border-studio-info/45 bg-studio-info/12 text-studio-info font-semibold"
              : "border-studio bg-studio-native-canvas text-studio-secondary hover:bg-studio-control-hover"
          }`}
        >
          <span>Todas</span>
          <span className="rounded-full bg-studio-control px-1.5 py-0.2 text-[10px] text-studio-muted">
            {totalActiveCount}
          </span>
        </button>

        {folders.map((folder) => {
          const selected = !viewingTrash && activeFolderId === folder.folder_id;
          if (editingId === folder.folder_id) {
            return (
              <div
                key={folder.folder_id}
                className="inline-flex items-center gap-1 rounded-lg border border-studio-info bg-studio-native-canvas px-2 py-1"
              >
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitRename(folder.folder_id);
                    if (e.key === "Escape") setEditingId(null);
                  }}
                  autoFocus
                  className="w-28 bg-transparent text-xs text-studio-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void submitRename(folder.folder_id)}
                  className="p-0.5 text-studio-success hover:opacity-80"
                  aria-label="Confirmar nome da pasta"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="p-0.5 text-studio-muted hover:text-studio-primary"
                  aria-label="Cancelar"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          }

          return (
            <div
              key={folder.folder_id}
              className={`group inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                selected
                  ? "border-studio-info/45 bg-studio-info/12 text-studio-info font-semibold"
                  : "border-studio bg-studio-native-canvas text-studio-secondary hover:bg-studio-control-hover"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onToggleTrash(false);
                  onSelectFolder(folder.folder_id);
                }}
                className="inline-flex items-center gap-1.5"
              >
                <Folder className="h-3.5 w-3.5 shrink-0" />
                <span>{folder.nome}</span>
                <span className="rounded-full bg-studio-control px-1.5 text-[10px] text-studio-muted">
                  {folder.rule_count ?? 0}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingId(folder.folder_id);
                  setEditName(folder.nome);
                }}
                title="Renomear pasta"
                className="opacity-0 group-hover:opacity-100 p-0.5 text-studio-muted hover:text-studio-primary transition-opacity"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => void onDeleteFolder(folder.folder_id)}
                title="Excluir pasta (automações voltam para a raiz)"
                className="opacity-0 group-hover:opacity-100 p-0.5 text-studio-muted hover:text-studio-danger transition-opacity"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        {creating ? (
          <div className="inline-flex items-center gap-1 rounded-lg border border-studio-info bg-studio-native-canvas px-2.5 py-1">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitCreate();
                if (e.key === "Escape") {
                  setCreating(false);
                  setNewName("");
                }
              }}
              placeholder="Nome da pasta..."
              autoFocus
              className="w-32 bg-transparent text-xs text-studio-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void submitCreate()}
              disabled={busy || !newName.trim()}
              className="p-0.5 text-studio-success disabled:opacity-40"
              aria-label="Criar pasta"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setNewName("");
              }}
              className="p-0.5 text-studio-muted hover:text-studio-primary"
              aria-label="Cancelar"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-studio-info/50 bg-studio-info/[0.04] px-3 py-1.5 text-xs font-medium text-studio-info hover:bg-studio-info/10 transition-colors"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>Nova Pasta</span>
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => onToggleTrash(!viewingTrash)}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
          viewingTrash
            ? "border-studio-danger/45 bg-studio-danger/12 text-studio-danger font-semibold"
            : "border-transparent text-studio-muted hover:border-studio hover:bg-studio-surface hover:text-studio-primary"
        }`}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>Lixeira</span>
        {trashedCount > 0 && (
          <span className="rounded-full bg-studio-control px-1.5 text-[10px] text-studio-secondary">
            {trashedCount}
          </span>
        )}
      </button>
    </div>
  );
};
