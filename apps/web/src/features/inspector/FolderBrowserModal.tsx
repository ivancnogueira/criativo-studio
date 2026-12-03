import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  Check,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Home,
  Loader2,
  Monitor,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { daemonApi } from "../../services/websocket-client";

export interface FolderBrowserModalProps {
  open: boolean;
  initialPath?: string | null;
  onClose: () => void;
  onSelect: (folderPath: string) => void;
}

type BrowseSnapshot = Awaited<ReturnType<typeof daemonApi.browseLocalFolders>>;

function ShortcutIcon({ kind }: { kind: BrowseSnapshot["shortcuts"][number]["kind"] }) {
  if (kind === "home") return <Home className="h-3.5 w-3.5 shrink-0 text-studio-muted" />;
  if (kind === "desktop") return <Monitor className="h-3.5 w-3.5 shrink-0 text-studio-muted" />;
  if (kind === "documents") return <FileText className="h-3.5 w-3.5 shrink-0 text-studio-muted" />;
  if (kind === "downloads") return <Download className="h-3.5 w-3.5 shrink-0 text-studio-muted" />;
  return <HardDrive className="h-3.5 w-3.5 shrink-0 text-studio-muted" />;
}

export function FolderBrowserModal({
  open,
  initialPath = null,
  onClose,
  onSelect,
}: FolderBrowserModalProps) {
  const [snapshot, setSnapshot] = useState<BrowseSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState("");

  const loadDirectory = useCallback(async (targetPath?: string | null, fallbackToDefault = false) => {
    setLoading(true);
    setError(null);
    try {
      const next = await daemonApi.browseLocalFolders(targetPath ?? undefined);
      setSnapshot(next);
      setFilterText("");
    } catch (err) {
      if (fallbackToDefault && targetPath) {
        try {
          const fallback = await daemonApi.browseLocalFolders();
          setSnapshot(fallback);
          setFilterText("");
          return;
        } catch {
          // cai para a mensagem de erro abaixo
        }
      }
      setError(
        err instanceof Error ? err.message : "Não foi possível abrir este diretório.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadDirectory(initialPath, true);
  }, [open, initialPath, loadDirectory]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filteredDirs = useMemo(() => {
    if (!snapshot) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return snapshot.directories;
    return snapshot.directories.filter((d) => d.name.toLowerCase().includes(q));
  }, [snapshot, filterText]);

  const quickShortcuts = useMemo(
    () => (snapshot?.shortcuts ?? []).filter((s) => s.kind !== "drive" && s.kind !== "root"),
    [snapshot],
  );
  const driveShortcuts = useMemo(
    () => (snapshot?.shortcuts ?? []).filter((s) => s.kind === "drive" || s.kind === "root"),
    [snapshot],
  );

  if (!open || typeof document === "undefined") return null;

  const currentNorm = (snapshot?.currentPath ?? "").toLowerCase();

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-studio-overlay p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Escolher pasta do computador"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[min(560px,85vh)] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-studio-strong bg-studio-surface shadow-studio-dialog">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-3 border-b border-studio bg-studio-surface px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="h-4 w-4 text-studio-info shrink-0" />
            <h2 className="text-[13.5px] font-semibold text-studio-primary truncate">
              Escolher pasta do computador
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar explorador de pastas"
            onClick={onClose}
            className="rounded-lg p-1 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Barra de navegação (subir nível + breadcrumbs + filtro) */}
        <div className="flex flex-wrap items-center gap-2 border-b border-studio bg-studio-surface px-4 py-2.5">
          <button
            type="button"
            disabled={!snapshot?.parentPath || loading}
            onClick={() => snapshot?.parentPath && void loadDirectory(snapshot.parentPath)}
            title="Subir um nível"
            aria-label="Subir um nível"
            className="inline-flex items-center justify-center rounded-lg border border-studio bg-studio-native-canvas p-1.5 text-studio-secondary hover:bg-studio-control-hover disabled:opacity-40 transition-colors"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>

          <div className="flex flex-1 min-w-[200px] items-center gap-0.5 overflow-x-auto rounded-lg border border-studio bg-studio-native-canvas px-2 py-1 text-[11.5px]">
            {(snapshot?.breadcrumbs ?? []).map((crumb, idx, arr) => {
              const isLast = idx === arr.length - 1;
              return (
                <div key={crumb.path} className="flex items-center shrink-0">
                  {idx > 0 && <ChevronRight className="h-3 w-3 text-studio-dim mx-0.5" />}
                  <button
                    type="button"
                    onClick={() => void loadDirectory(crumb.path)}
                    className={`rounded px-1.5 py-0.5 transition-colors ${
                      isLast
                        ? "font-semibold text-studio-primary"
                        : "text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
                    }`}
                  >
                    {crumb.label}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="relative w-full sm:w-48">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-studio-dim" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filtrar subpastas..."
              aria-label="Filtrar subpastas"
              className="w-full rounded-lg border border-studio bg-studio-native-canvas py-1 pl-8 pr-2.5 text-[11.5px] text-studio-primary placeholder:text-studio-dim focus:border-studio-info focus:outline-none"
            />
          </div>
        </div>

        {/* Corpo: atalhos/discos + lista de subpastas */}
        <div className="flex flex-1 min-h-0 overflow-hidden bg-studio-surface">
          {/* Lateral de atalhos e unidades */}
          <aside className="hidden sm:flex w-52 shrink-0 flex-col gap-3 overflow-y-auto border-r border-studio bg-studio-native-canvas p-2.5">
            {quickShortcuts.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-studio-dim">
                  Acesso rápido
                </div>
                {quickShortcuts.map((sc) => {
                  const active = sc.path.toLowerCase() === currentNorm;
                  return (
                    <button
                      key={sc.path}
                      type="button"
                      onClick={() => void loadDirectory(sc.path)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors ${
                        active
                          ? "bg-studio-control-active font-semibold text-studio-primary"
                          : "text-studio-secondary hover:bg-studio-control-hover"
                      }`}
                    >
                      <ShortcutIcon kind={sc.kind} />
                      <span className="truncate">{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {driveShortcuts.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-studio-dim">
                  Unidades
                </div>
                {driveShortcuts.map((sc) => {
                  const active = sc.path.toLowerCase() === currentNorm;
                  return (
                    <button
                      key={sc.path}
                      type="button"
                      onClick={() => void loadDirectory(sc.path)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors ${
                        active
                          ? "bg-studio-control-active font-semibold text-studio-primary"
                          : "text-studio-secondary hover:bg-studio-control-hover"
                      }`}
                    >
                      <ShortcutIcon kind={sc.kind} />
                      <span className="truncate">{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Lista principal de diretórios */}
          <div className="flex flex-1 flex-col min-w-0 overflow-y-auto p-3 space-y-1.5">
            {/* Atalhos compactos em telas muito estreitas */}
            {driveShortcuts.length > 0 && (
              <div className="flex sm:hidden flex-wrap gap-1 pb-2 border-b border-studio">
                {[...quickShortcuts, ...driveShortcuts].map((sc) => (
                  <button
                    key={sc.path}
                    type="button"
                    onClick={() => void loadDirectory(sc.path)}
                    className="rounded-lg border border-studio bg-studio-surface px-2 py-1 text-[11px] text-studio-secondary hover:bg-studio-control-hover"
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-studio-danger/40 bg-studio-danger/10 px-3 py-2 text-[12px] text-studio-danger">
                {error}
              </div>
            )}

            {loading && !snapshot ? (
              <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-studio-muted">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Carregando pastas...</span>
              </div>
            ) : filteredDirs.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-1 py-10 text-center text-[12px] text-studio-dim">
                <FolderOpen className="h-7 w-7 opacity-40" />
                <span>
                  {filterText.trim()
                    ? "Nenhuma subpasta encontrada com esse filtro."
                    : "Nenhuma subpasta aqui. Você pode selecionar esta pasta abaixo."}
                </span>
              </div>
            ) : (
              <div className="space-y-0.5">
                {filteredDirs.map((dir) => (
                  <div
                    key={dir.path}
                    className="group flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 hover:bg-studio-control-hover transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => void loadDirectory(dir.path)}
                      className="flex flex-1 min-w-0 items-center gap-2.5 text-left"
                    >
                      <Folder className="h-4 w-4 shrink-0 text-studio-info" />
                      <span className="truncate text-[12.5px] text-studio-primary">{dir.name}</span>
                      {dir.restricted && (
                        <span className="rounded bg-studio-control px-1.5 py-0.5 text-[10px] text-studio-dim shrink-0">
                          Sistema
                        </span>
                      )}
                    </button>

                    {!dir.restricted && (
                      <button
                        type="button"
                        onClick={() => onSelect(dir.path)}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 rounded-lg bg-studio-info/15 hover:bg-studio-info hover:text-white px-2 py-1 text-[11px] font-semibold text-studio-info transition-all shrink-0"
                      >
                        <Check className="h-3 w-3" />
                        <span>Selecionar</span>
                      </button>
                    )}
                  </div>
                ))}
                {snapshot?.truncated && (
                  <p className="pt-2 text-center text-[11px] text-studio-dim">
                    Exibindo as primeiras 300 subpastas. Use o filtro acima para refinar.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Rodapé com caminho atual e confirmação */}
        <div className="flex flex-col gap-2 border-t border-studio bg-studio-surface px-4 py-3">
          {snapshot?.currentRestricted && snapshot.currentRestrictedReason && (
            <div className="flex items-center gap-1.5 text-[11.5px] text-studio-danger">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>{snapshot.currentRestrictedReason}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] text-studio-dim">Pasta atual</div>
              <div
                className="truncate font-mono text-[12px] text-studio-primary"
                title={snapshot?.currentPath ?? ""}
              >
                {snapshot?.currentPath ?? "..."}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-studio-control-active hover:bg-studio-control-hover px-3.5 py-1.5 text-[12px] font-medium text-studio-secondary transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!snapshot || snapshot.currentRestricted || loading}
                onClick={() => snapshot && !snapshot.currentRestricted && onSelect(snapshot.currentPath)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info hover:opacity-90 disabled:opacity-40 px-4 py-1.5 text-[12px] font-semibold text-white transition-opacity"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Selecionar esta pasta</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
