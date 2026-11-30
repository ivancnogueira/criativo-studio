import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AgenteRegistro,
  AnexoChat,
  ArquivoStudio,
  BibliotecasPastasSnapshot,
} from "@criativo/contracts";
import {
  ChevronRight,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { VideoThumbnail } from "../../components/VideoThumbnail";
import { daemonApi } from "../../services/websocket-client";
import { resolveActiveServerUrl } from "../../services/http-client";
import {
  LibraryFolderTree,
  type LibraryFolderSelection,
} from "../files/LibraryFolderTree";

export type VaultUploadCategory =
  | "logo"
  | "foto"
  | "referencia"
  | "personagem"
  | "ficha_pdf"
  | "upload";

export interface FilesVaultPageProps {
  arquivos: ArquivoStudio[];
  onUploadFile: (file: File, categoria?: VaultUploadCategory) => Promise<AnexoChat>;
  onDeleteFile?: (arquivoId: string) => Promise<void>;
  agentes?: AgenteRegistro[];
  foldersSnapshot?: BibliotecasPastasSnapshot | null;
  onRefreshFolders?: () => Promise<void> | void;
  onPreviewFile?: (arquivo: ArquivoStudio) => void;
}

const EMPTY_SNAPSHOT: BibliotecasPastasSnapshot = {
  folders: [],
  placement: {},
  unfiledByAgent: {},
};

/**
 * Pagina de Biblioteca Hierarquica em 2 colunas (CHAT-03):
 * LibraryFolderTree ate 4 niveis a esquerda + grade com breadcrumbs, busca,
 * proveniencia (Gerado por IA vs Arquivo enviado), movimentacao sem dropdown nativo e previa rica.
 */
export const FilesVaultPage: React.FC<FilesVaultPageProps> = ({
  arquivos,
  onUploadFile,
  onDeleteFile,
  agentes = [],
  foldersSnapshot,
  onRefreshFolders,
  onPreviewFile,
}) => {
  const [filter, setFilter] = useState<
    "todos" | "fotos_reais" | "referencia" | "gerado" | "video"
  >("todos");
  const [uploadCategory, setUploadCategory] = useState<"foto" | "referencia" | "logo">("foto");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selection, setSelection] = useState<LibraryFolderSelection>({ kind: "all" });
  const [localSnapshot, setLocalSnapshot] = useState<BibliotecasPastasSnapshot>(
    foldersSnapshot ?? EMPTY_SNAPSHOT,
  );
  const [moveOpenForFileId, setMoveOpenForFileId] = useState<string | null>(null);
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (foldersSnapshot) {
      setLocalSnapshot(foldersSnapshot);
    }
  }, [foldersSnapshot]);

  const fetchSnapshotFallback = useCallback(async () => {
    try {
      const snap = await daemonApi.listLibraryFolders();
      setLocalSnapshot(snap);
    } catch {
      // ambiente SSR ou offline mantem estado atual
    }
  }, []);

  useEffect(() => {
    if (foldersSnapshot !== undefined) return;
    void fetchSnapshotFallback();
  }, [fetchSnapshotFallback, foldersSnapshot]);

  const effectiveSnapshot = foldersSnapshot ?? localSnapshot;

  const selectedFolderSubtreeIds = useMemo(() => {
    if (selection.kind !== "folder") return null;
    const set = new Set<string>([selection.pastaId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of effectiveSnapshot.folders) {
        if (f.parent_id && set.has(f.parent_id) && !set.has(f.pasta_id)) {
          set.add(f.pasta_id);
          changed = true;
        }
      }
    }
    return set;
  }, [effectiveSnapshot.folders, selection]);

  const breadcrumbs = useMemo(() => {
    if (selection.kind === "all") return ["Todos os arquivos"];
    if (selection.kind === "removed_agents") return ["Todos os arquivos", "Criativos removidos"];
    if (selection.kind === "agent") {
      const agName =
        agentes.find((a) => a.agente_id === selection.agenteId)?.nome ?? selection.agenteId;
      return ["Todos os arquivos", agName];
    }
    const folder = effectiveSnapshot.folders.find((f) => f.pasta_id === selection.pastaId);
    if (!folder) return ["Todos os arquivos"];
    const agName =
      agentes.find((a) => a.agente_id === folder.agente_id)?.nome ?? folder.agente_id;
    return ["Todos os arquivos", agName, ...folder.caminho_completo.split("/")];
  }, [agentes, effectiveSnapshot.folders, selection]);

  const activeAgentSet = useMemo(() => new Set(agentes.map((a) => a.agente_id)), [agentes]);

  const visible = useMemo(() => {
    const lowerQ = searchQuery.trim().toLowerCase();
    return arquivos.filter((arq) => {
      if (filter === "fotos_reais") {
        const isRealPhoto =
          arq.caminho_relativo.startsWith("recursos/fotos/") ||
          arq.caminho_relativo.startsWith("recursos/personagens/") ||
          arq.tipo_uso === "personagem";
        if (!isRealPhoto) return false;
      } else if (filter !== "todos" && arq.tipo_uso !== filter) {
        return false;
      }
      if (lowerQ && !arq.nome_original.toLowerCase().includes(lowerQ)) return false;

      if (selection.kind === "agent") {
        return arq.agente_id === selection.agenteId;
      }
      if (selection.kind === "removed_agents") {
        return Boolean(arq.agente_id && !activeAgentSet.has(arq.agente_id));
      }
      if (selection.kind === "folder" && selectedFolderSubtreeIds) {
        const placedId = arq.pasta_id ?? effectiveSnapshot.placement[arq.arquivo_id] ?? null;
        return Boolean(placedId && selectedFolderSubtreeIds.has(placedId));
      }
      return true;
    });
  }, [
    activeAgentSet,
    arquivos,
    effectiveSnapshot.placement,
    filter,
    searchQuery,
    selectedFolderSubtreeIds,
    selection,
  ]);

  const handleUpload = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setUploading(true);
    setDeleteError(null);
    try {
      for (const file of Array.from(list)) {
        await onUploadFile(file, uploadCategory);
      }
      await onRefreshFolders?.();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Falha ao enviar arquivo.");
    } finally {
      setUploading(false);
    }
  };

  const handleConfirmDeleteFile = async (arquivoId: string) => {
    setDeletingFileId(arquivoId);
    setDeleteError(null);
    try {
      if (onDeleteFile) {
        await onDeleteFile(arquivoId);
      } else {
        await daemonApi.deleteFile(arquivoId);
      }
      setConfirmDeleteFileId(null);
      await onRefreshFolders?.();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Falha ao excluir arquivo.");
    } finally {
      setDeletingFileId(null);
    }
  };

  const handleCreateFolder = async (input: {
    agenteId: string;
    nome: string;
    parentId?: string | null;
  }) => {
    const res = await daemonApi.createLibraryFolder({
      agente_id: input.agenteId,
      nome: input.nome,
      parent_id: input.parentId ?? null,
    });
    setLocalSnapshot(res.snapshot);
    await onRefreshFolders?.();
  };

  const handleRenameFolder = async (pastaId: string, nome: string) => {
    const res = await daemonApi.updateLibraryFolder(pastaId, { nome });
    setLocalSnapshot(res.snapshot);
    await onRefreshFolders?.();
  };

  const handleDeleteFolder = async (pastaId: string) => {
    const res = await daemonApi.deleteLibraryFolder(pastaId);
    setLocalSnapshot(res.snapshot);
    if (selection.kind === "folder" && selection.pastaId === pastaId) {
      setSelection({ kind: "all" });
    }
    await onRefreshFolders?.();
  };

  const handleMoveFile = async (arquivoId: string, pastaId: string | null) => {
    const res = await daemonApi.moveFilesToLibraryFolder([arquivoId], pastaId);
    setLocalSnapshot(res.snapshot);
    setMoveOpenForFileId(null);
    await onRefreshFolders?.();
  };

  return (
    <div className="flex-1 h-full bg-studio-canvas flex flex-col md:flex-row overflow-hidden">
      <LibraryFolderTree
        arquivos={arquivos}
        agentes={agentes}
        snapshot={effectiveSnapshot}
        selection={selection}
        onSelect={setSelection}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
        onDropFileToFolder={handleMoveFile}
      />

      <div className="flex-1 h-full overflow-y-auto p-6">
        <div className="w-full flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1 flex-wrap text-[12px] font-semibold text-studio-muted">
                {breadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={`${crumb}-${idx}`}>
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5" />}
                    <span className={idx === breadcrumbs.length - 1 ? "text-studio-info" : ""}>
                      {crumb}
                    </span>
                  </React.Fragment>
                ))}
              </div>
              <h1 className="text-[28px] font-semibold leading-[1.29] text-studio-primary flex items-center gap-2">
                <FolderOpen className="h-6 w-6 text-studio-info" />
                Arquivos, ImagePaths &amp; Entregáveis
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Destino do upload"
                className="inline-flex items-center rounded-lg bg-studio-native-canvas border border-studio p-0.5"
              >
                {[
                  { id: "foto" as const, label: "Foto real (recursos/fotos)" },
                  { id: "referencia" as const, label: "Referência (recursos/referencias)" },
                  { id: "logo" as const, label: "Logo" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setUploadCategory(opt.id)}
                    className={`rounded-md px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors ${
                      uploadCategory === opt.id
                        ? "bg-studio-control-active text-studio-primary"
                        : "text-studio-muted hover:text-studio-primary"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <input
                ref={inputRef}
                id="files-page-upload"
                name="files_page_upload"
                aria-label="Selecionar arquivo para upload"
                type="file"
                multiple
                accept="image/*,video/mp4,.pdf,.csv,.tsv,.md,.json,.txt,.srt"
                className="hidden"
                onChange={(e) => {
                  void handleUpload(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                className="studio-btn-primary rounded-lg bg-studio-light px-4 py-2 text-[14px] font-semibold text-studio-on-light inline-flex items-center gap-2"
              >
                <Upload className="h-4 w-4" />
                {uploading ? "Enviando arquivo..." : "Enviar arquivo"}
              </button>
            </div>
          </div>

          {deleteError && (
            <div className="rounded-lg border border-studio-danger/40 bg-studio-danger/10 px-3 py-2 text-[12px] text-studio-danger">
              {deleteError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { id: "todos", label: `Todos (${arquivos.length})` },
                { id: "fotos_reais", label: "Fotos reais" },
                { id: "referencia", label: "Referências" },
                { id: "gerado", label: "Artes Geradas" },
                { id: "video", label: "Vídeos MP4" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id as typeof filter)}
                  className={`px-4 py-2 rounded-full text-[12px] font-semibold transition-colors ${
                    filter === tab.id
                      ? "bg-studio-light text-studio-on-light"
                      : "bg-studio-surface text-studio-muted hover:text-studio-primary"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[220px]">
              <Search className="w-4 h-4 text-studio-dim absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nome..."
                className="w-full rounded-lg bg-studio-inset border border-studio-strong pl-9 pr-4 py-2 text-[14px] text-studio-primary placeholder:text-studio-dim focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-info"
              />
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="rounded-[14px] border border-dashed border-studio-strong bg-studio-native-canvas p-12 text-center flex flex-col items-center gap-4">
              <ImageIcon className="h-8 w-8 text-studio-dim" />
              <p className="text-[14px] text-studio-secondary font-semibold">
                Nenhum arquivo encontrado nesta pasta
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilter("todos");
                  setSearchQuery("");
                  setSelection({ kind: "all" });
                }}
                className="rounded-lg bg-studio-control hover:bg-studio-control-active border border-studio-strong px-4 py-2 text-[14px] font-semibold text-studio-primary"
              >
                Limpar filtro
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
              {visible.map((arq) => {
                const isImg = arq.mime_type.startsWith("image/");
                const isVid = arq.mime_type.startsWith("video/");
                const isAiGenerated = arq.tipo_uso === "gerado" || arq.tipo_uso === "video";
                const isMoveOpen = moveOpenForFileId === arq.arquivo_id;

                return (
                  <div
                    key={arq.arquivo_id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/criativo-arquivo-id", arq.arquivo_id);
                    }}
                    className="relative rounded-[14px] bg-studio-surface border border-studio overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewFile?.(arq)}
                      aria-label={`Expandir prévia de ${arq.nome_original}`}
                      className="aspect-[4/3] bg-studio-inset flex items-center justify-center overflow-hidden relative group"
                    >
                      {isImg ? (
                        <img
                          src={resolveActiveServerUrl(arq.url)}
                          alt={arq.nome_original}
                          className="h-full w-full object-cover"
                        />
                      ) : isVid ? (
                        <VideoThumbnail
                          src={resolveActiveServerUrl(arq.url)}
                          title={arq.nome_original}
                          size="lg"
                          className="h-full w-full"
                        />
                      ) : (
                        <FolderOpen className="h-8 w-8 text-studio-info" />
                      )}
                      <span className="absolute bottom-2 right-2 rounded-md bg-studio-surface/90 border border-studio-strong px-2 py-1 text-[12px] font-semibold text-studio-primary inline-flex items-center gap-1">
                        <Eye className="w-3.5 h-3.5 text-studio-info" />
                        Expandir prévia
                      </span>
                    </button>

                    <div className="p-4 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        {isAiGenerated ? (
                          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-studio-info">
                            <Sparkles className="w-3.5 h-3.5" />
                            Gerado por IA
                          </span>
                        ) : (
                          <span className="text-[12px] font-normal text-studio-muted">
                            Arquivo enviado
                          </span>
                        )}
                        <span className="text-[12px] font-normal text-studio-dim">
                          {(arq.tamanho_bytes / 1024).toFixed(1)} KB
                        </span>
                      </div>

                      <div className="text-[14px] font-semibold text-studio-primary truncate">
                        {arq.nome_original}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-studio">
                        <button
                          type="button"
                          onClick={() =>
                            setMoveOpenForFileId(isMoveOpen ? null : arq.arquivo_id)
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-studio-control hover:bg-studio-control-active px-2 py-1 text-[12px] font-semibold text-studio-secondary"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                          Mover arquivo
                        </button>

                        <div className="flex items-center gap-1.5">
                          <a
                            href={arq.url}
                            download={arq.nome_original}
                            title="Baixar arquivo"
                            aria-label="Baixar arquivo"
                            className="inline-flex items-center gap-1 rounded-md bg-studio-control-active hover:bg-studio-control px-2 py-1 text-[12px] font-semibold text-studio-primary"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Baixar
                          </a>

                          {confirmDeleteFileId === arq.arquivo_id ? (
                            <div className="inline-flex items-center gap-1 rounded-md bg-studio-native-canvas border border-studio-danger/40 px-1.5 py-0.5 text-[11px]">
                              <span className="text-studio-danger font-medium">Excluir?</span>
                              <button
                                type="button"
                                disabled={deletingFileId === arq.arquivo_id}
                                onClick={() => void handleConfirmDeleteFile(arq.arquivo_id)}
                                className="rounded px-1.5 py-0.5 bg-studio-danger text-white font-semibold hover:opacity-90"
                              >
                                Sim
                              </button>
                              <button
                                type="button"
                                disabled={deletingFileId === arq.arquivo_id}
                                onClick={() => setConfirmDeleteFileId(null)}
                                className="rounded px-1.5 py-0.5 bg-studio-control-active text-studio-secondary hover:bg-studio-control-hover"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              title={`Excluir ${arq.nome_original}`}
                              aria-label={`Excluir ${arq.nome_original}`}
                              onClick={() => {
                                setDeleteError(null);
                                setConfirmDeleteFileId(arq.arquivo_id);
                              }}
                              className="inline-flex items-center justify-center rounded-md bg-studio-control hover:bg-studio-danger/20 hover:text-studio-danger p-1.5 text-studio-muted transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isMoveOpen && (
                        <div
                          role="listbox"
                          aria-label="Selecionar pasta de destino"
                          className="rounded-lg bg-studio-inset border border-studio-strong p-2 flex flex-col gap-1 max-h-40 overflow-y-auto"
                        >
                          <button
                            type="button"
                            role="option"
                            aria-selected={!arq.pasta_id}
                            onClick={() => void handleMoveFile(arq.arquivo_id, null)}
                            className="w-full text-left rounded px-2 py-1 text-[12px] text-studio-secondary hover:bg-studio-control"
                          >
                            Raiz (Sem pasta)
                          </button>
                          {effectiveSnapshot.folders.map((fld) => (
                            <button
                              key={fld.pasta_id}
                              type="button"
                              role="option"
                              aria-selected={arq.pasta_id === fld.pasta_id}
                              onClick={() => void handleMoveFile(arq.arquivo_id, fld.pasta_id)}
                              className="w-full text-left rounded px-2 py-1 text-[12px] text-studio-secondary hover:bg-studio-control truncate"
                            >
                              {fld.caminho_completo}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
