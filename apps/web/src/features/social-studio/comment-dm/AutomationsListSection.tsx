import React, { useMemo, useState } from "react";
import type {
  AutomationFolderRecord,
  AutomationTriggerType,
  CommentDmRule,
} from "@criativo/contracts";
import {
  FolderInput,
  LayoutGrid,
  List,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AutomationFoldersBar } from "./AutomationFoldersBar";
import { AutomationRowCard } from "./AutomationRowCard";
import { CommentDmSelect } from "./CommentDmSelect";

export interface AutomationsListSectionProps {
  rules: CommentDmRule[];
  trashedRules: CommentDmRule[];
  folders: AutomationFolderRecord[];
  activeFolderId: string | null;
  viewingTrash: boolean;
  onSelectFolder: (folderId: string | null) => void;
  onToggleTrash: (next: boolean) => void;
  onOpenNewModal: () => void;
  onEditRule: (rule: CommentDmRule) => void;
  onToggleRule: (rule: CommentDmRule) => Promise<void>;
  onDuplicateRule: (ruleId: string) => Promise<void>;
  onTrashOrPurgeRule: (ruleId: string, purge: boolean) => Promise<void>;
  onRestoreRule: (ruleId: string) => Promise<void>;
  onCreateFolder: (nome: string) => Promise<void>;
  onRenameFolder: (folderId: string, nome: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
  onBulkMove: (ruleIds: string[], folderId: string | null) => Promise<void>;
  onBulkTrash: (ruleIds: string[]) => Promise<void>;
}

export const AutomationsListSection: React.FC<AutomationsListSectionProps> = ({
  rules,
  trashedRules,
  folders,
  activeFolderId,
  viewingTrash,
  onSelectFolder,
  onToggleTrash,
  onOpenNewModal,
  onEditRule,
  onToggleRule,
  onDuplicateRule,
  onTrashOrPurgeRule,
  onRestoreRule,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onBulkMove,
  onBulkTrash,
}) => {
  const [search, setSearch] = useState("");
  const [triggerFilter, setTriggerFilter] = useState<"all" | AutomationTriggerType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "live" | "paused">("all");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveTargetFolder, setMoveTargetFolder] = useState<string>("__root__");

  const sourceList = viewingTrash ? trashedRules : rules;

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sourceList.filter((r) => {
      if (!viewingTrash && activeFolderId && r.folder_id !== activeFolderId) return false;
      if (triggerFilter !== "all" && (r.trigger_type ?? "comment") !== triggerFilter) return false;
      if (statusFilter === "live" && !r.ativo) return false;
      if (statusFilter === "paused" && r.ativo) return false;
      if (q) {
        const hay = `${r.nome} ${r.keywords.join(" ")} ${r.opening_message.text}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sourceList, viewingTrash, activeFolderId, triggerFilter, statusFilter, search]);

  const toggleSelect = (ruleId: string) => {
    setSelectedIds((prev) =>
      prev.includes(ruleId) ? prev.filter((id) => id !== ruleId) : [...prev, ruleId],
    );
  };

  const allChecked =
    filteredRules.length > 0 && filteredRules.every((r) => selectedIds.includes(r.rule_id));

  const toggleAll = () => {
    if (allChecked) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredRules.map((r) => r.rule_id));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-studio-primary">
            {viewingTrash ? "Lixeira de Automações" : "Minhas Automações"}
          </h2>
          <p className="text-xs text-studio-muted">
            {viewingTrash
              ? "Restaure automações removidas ou exclua definitivamente."
              : "Crie, organize em pastas e acompanhe Execuções e CTR real em tempo real."}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenNewModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90 shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Nova Automação
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-studio-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar todas as automações ou palavras-chave..."
            className="w-full rounded-xl border border-studio-strong bg-studio-native-canvas pl-9 pr-3 py-2 text-xs text-studio-primary placeholder:text-studio-dim focus:border-studio-info focus:outline-none"
          />
        </div>

        <div className="w-48">
          <CommentDmSelect
            value={triggerFilter}
            onChange={(v) => setTriggerFilter(v as "all" | AutomationTriggerType)}
            options={[
              { value: "all", label: "Qualquer gatilho" },
              { value: "comment", label: "Comentário em Post/Reel" },
              { value: "story_reply", label: "Resposta em Story" },
              { value: "story_mention", label: "Menção em Story" },
              { value: "dm_keyword", label: "Palavra-chave na DM" },
              { value: "default_reply", label: "Resposta Padrão" },
            ]}
          />
        </div>

        <div className="w-44">
          <CommentDmSelect
            value={statusFilter}
            onChange={(v) => setStatusFilter(v as "all" | "live" | "paused")}
            options={[
              { value: "all", label: "Todos os estados" },
              { value: "live", label: "Ativas (LIVE)" },
              { value: "paused", label: "Pausadas" },
            ]}
          />
        </div>

        <div className="inline-flex items-center rounded-xl border border-studio bg-studio-native-canvas p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("list")}
            title="Visualização em lista"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
              viewMode === "list"
                ? "bg-studio-control-active text-studio-primary font-medium"
                : "text-studio-muted hover:text-studio-primary"
            }`}
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode("grid")}
            title="Visualização em grade"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
              viewMode === "grid"
                ? "bg-studio-control-active text-studio-primary font-medium"
                : "text-studio-muted hover:text-studio-primary"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <AutomationFoldersBar
        folders={folders}
        activeFolderId={activeFolderId}
        viewingTrash={viewingTrash}
        trashedCount={trashedRules.length}
        totalActiveCount={rules.length}
        onSelectFolder={(id) => {
          setSelectedIds([]);
          onSelectFolder(id);
        }}
        onToggleTrash={(next) => {
          setSelectedIds([]);
          onToggleTrash(next);
        }}
        onCreateFolder={onCreateFolder}
        onRenameFolder={onRenameFolder}
        onDeleteFolder={onDeleteFolder}
      />

      {selectedIds.length > 0 && !viewingTrash && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-studio-info/35 bg-studio-info/10 px-4 py-2.5 text-xs">
          <span className="font-medium text-studio-info">
            {selectedIds.length} automação(ões) selecionada(s)
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-44">
              <CommentDmSelect
                value={moveTargetFolder}
                onChange={setMoveTargetFolder}
                options={[
                  { value: "__root__", label: "Raiz (Sem pasta)" },
                  ...folders.map((f) => ({ value: f.folder_id, label: f.nome })),
                ]}
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                await onBulkMove(selectedIds, moveTargetFolder === "__root__" ? null : moveTargetFolder);
                setSelectedIds([]);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-studio-info px-3 py-1.5 font-semibold text-white hover:opacity-90"
            >
              <FolderInput className="h-3.5 w-3.5" /> Mover
            </button>
            <button
              type="button"
              onClick={async () => {
                await onBulkTrash(selectedIds);
                setSelectedIds([]);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-studio-danger/35 bg-studio-danger/10 px-3 py-1.5 font-medium text-studio-danger"
            >
              <Trash2 className="h-3.5 w-3.5" /> Lixeira
            </button>
          </div>
        </div>
      )}

      {filteredRules.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-studio-strong bg-studio-native-canvas p-10 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-studio bg-studio-frame">
            <Sparkles className="h-5 w-5 text-studio-info" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-studio-primary">
              {viewingTrash
                ? "A lixeira está vazia"
                : "Nenhuma automação encontrada neste filtro"}
            </p>
            <p className="text-xs text-studio-muted">
              {viewingTrash
                ? "Automações removidas aparecerão aqui para restauração segura."
                : "Crie sua primeira automação usando um dos 5 modelos prontos ou comece do zero."}
            </p>
          </div>
          {!viewingTrash && (
            <button
              type="button"
              onClick={onOpenNewModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              <Plus className="h-4 w-4" /> Criar minha primeira automação
            </button>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredRules.map((rule) => (
            <AutomationRowCard
              key={rule.rule_id}
              rule={rule}
              viewMode="grid"
              selected={selectedIds.includes(rule.rule_id)}
              inTrash={viewingTrash}
              onToggleSelect={toggleSelect}
              onEdit={onEditRule}
              onToggleActive={(r) => void onToggleRule(r)}
              onDuplicate={(id) => void onDuplicateRule(id)}
              onTrashOrPurge={(id, purge) => void onTrashOrPurgeRule(id, purge)}
              onRestore={(id) => void onRestoreRule(id)}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="hidden lg:grid grid-cols-12 items-center gap-3 px-4 py-1 text-[11px] font-medium text-studio-dim">
            <div className="col-span-6 flex items-center gap-3">
              <input
                type="checkbox"
                checked={allChecked}
                onChange={toggleAll}
                aria-label="Selecionar todas"
                className="rounded border-studio-strong"
              />
              <span>Nome</span>
            </div>
            <div className="col-span-1 text-right">Execuções</div>
            <div className="col-span-1 text-right">CTR</div>
            <div className="col-span-2 text-right">Modificado</div>
            <div className="col-span-2 text-right">Ações</div>
          </div>
          {filteredRules.map((rule) => (
            <AutomationRowCard
              key={rule.rule_id}
              rule={rule}
              viewMode="list"
              selected={selectedIds.includes(rule.rule_id)}
              inTrash={viewingTrash}
              onToggleSelect={toggleSelect}
              onEdit={onEditRule}
              onToggleActive={(r) => void onToggleRule(r)}
              onDuplicate={(id) => void onDuplicateRule(id)}
              onTrashOrPurge={(id, purge) => void onTrashOrPurgeRule(id, purge)}
              onRestore={(id) => void onRestoreRule(id)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
