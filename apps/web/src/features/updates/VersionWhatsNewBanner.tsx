import React, { useEffect, useMemo, useState } from "react";
import type { WhatsNewReleaseInfo } from "@criativo/contracts";
import { ChevronDown, ChevronUp, ExternalLink, X } from "lucide-react";
import { CriativoSymbolLogo } from "../../components/CriativoSymbolLogo";
import { getCriativoDesktopBridge } from "../../types/desktop-bridge";

const CHANGELOG_BASE_URL = "https://criativoos.com.br/changelog";
const DISMISSED_VERSION_STORAGE_KEY = "criativo:whats-new-dismissed-version";
const LAST_SEEN_VERSION_STORAGE_KEY = "criativo:last-seen-app-version";

export function buildChangelogAnchorUrl(version?: string | null): string {
  const clean = String(version ?? "")
    .trim()
    .replace(/^v/i, "");
  if (!clean) return CHANGELOG_BASE_URL;
  return `${CHANGELOG_BASE_URL}#v${clean.replace(/[^0-9a-z]+/gi, "-").toLowerCase()}`;
}

export function openExternalChangelogUrl(url: string): void {
  const desktop = getCriativoDesktopBridge();
  if (desktop?.openExternalSafe) {
    void desktop.openExternalSafe(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveDismissedVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_VERSION_STORAGE_KEY, version);
  } catch {
    // ignora ambientes sem localStorage
  }
}

function readLastSeenAppVersion(): string | null {
  try {
    return localStorage.getItem(LAST_SEEN_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveLastSeenAppVersion(version: string): void {
  try {
    localStorage.setItem(LAST_SEEN_VERSION_STORAGE_KEY, version);
  } catch {
    // ignora ambientes sem localStorage
  }
}

export interface VersionWhatsNewBannerProps {
  whatsNew: WhatsNewReleaseInfo | null;
  currentVersion?: string | null;
  onOpenUpdatesSettings?: () => void;
}

export const VersionWhatsNewBanner: React.FC<VersionWhatsNewBannerProps> = ({
  whatsNew,
  currentVersion,
  onOpenUpdatesSettings,
}) => {
  const activeVersion = (
    whatsNew?.versao_atual ||
    currentVersion ||
    whatsNew?.notas?.[0]?.versao ||
    ""
  )
    .trim()
    .replace(/^v/i, "");

  const [dismissedVersion, setDismissedVersion] = useState<string | null>(() =>
    readDismissedVersion(),
  );
  const [previousVersionForModal, setPreviousVersionForModal] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setDismissedVersion(readDismissedVersion());
    if (!activeVersion) return;
    const prevSeen = readLastSeenAppVersion();
    if (prevSeen && prevSeen !== activeVersion && readDismissedVersion() !== activeVersion) {
      setPreviousVersionForModal(prevSeen);
    } else if (!prevSeen) {
      saveLastSeenAppVersion(activeVersion);
    }
  }, [activeVersion]);

  const activeNote = useMemo(() => {
    const notas = whatsNew?.notas ?? [];
    if (notas.length === 0) return null;
    return (
      notas.find((n) => n.versao.replace(/^v/i, "") === activeVersion) ?? notas[0]
    );
  }, [whatsNew, activeVersion]);

  if (!activeVersion || !activeNote) return null;
  if (dismissedVersion === activeVersion) return null;

  const added = activeNote.added ?? [];
  const changed = activeNote.changed ?? [];
  const fixed = activeNote.fixed ?? [];
  const totalItems = added.length + changed.length + fixed.length;
  if (totalItems === 0) return null;

  const headline =
    added[0] ??
    changed[0] ??
    fixed[0] ??
    `Confira todas as melhorias da versão v${activeVersion}.`;

  const changelogUrl = buildChangelogAnchorUrl(activeVersion);

  const handleDismiss = () => {
    saveDismissedVersion(activeVersion);
    saveLastSeenAppVersion(activeVersion);
    setDismissedVersion(activeVersion);
    setPreviousVersionForModal(null);
    setExpanded(false);
  };

  if (previousVersionForModal && previousVersionForModal !== activeVersion) {
    const mergedHighlights = [...added, ...changed, ...fixed];
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Novidades do CriativoOS v${activeVersion}`}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
      >
        <div className="relative w-full max-w-[460px] rounded-2xl border border-studio-strong bg-studio-canvas p-6 shadow-studio-dialog text-studio-primary">
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Fechar novidades"
            className="absolute right-4 top-4 rounded-lg p-1 text-studio-muted hover:bg-studio-control hover:text-studio-primary"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="flex flex-col items-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-studio-strong bg-studio-surface shadow-sm">
              <CriativoSymbolLogo size={28} />
            </div>
            <h2 className="text-[17px] font-bold text-studio-primary">Novidades do CriativoOS</h2>
            <p className="mt-1 text-[12px] text-studio-muted">
              Atualizado de v{previousVersionForModal} para v{activeVersion} · {activeNote.data}
            </p>
          </div>

          <div className="mt-4 max-h-[260px] space-y-2.5 overflow-y-auto pr-1 text-[12.5px]">
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-studio-info">
              Novidades ({mergedHighlights.length})
            </p>
            <ul className="space-y-2">
              {mergedHighlights.map((item, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2 rounded-xl border border-studio bg-studio-surface px-3 py-2 text-studio-secondary leading-relaxed"
                >
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-studio-accent shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => openExternalChangelogUrl(changelogUrl)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-studio-secondary hover:text-studio-primary"
            >
              <span>Todas as alterações</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              className="rounded-xl bg-studio-accent hover:opacity-90 px-4 py-2 text-[12.5px] font-bold text-studio-on-accent"
            >
              Entendi
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label={`Novidades da versão v${activeVersion}`}
      className="shrink-0 border-b border-studio-accent/25 bg-studio-frame text-studio-primary"
    >
      <div className="px-4 py-1.5 flex items-center justify-between gap-3 text-[12px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-studio-accent/40 bg-studio-accent/10 px-2 py-0.5 font-mono text-[10.5px] font-bold text-studio-accent shrink-0">
            <CriativoSymbolLogo size={14} />
            <span>Novidades v{activeVersion}</span>
          </span>
          <span className="truncate text-studio-secondary">{headline}</span>
          {totalItems > 1 && (
            <span className="hidden sm:inline-block shrink-0 font-mono text-[10.5px] text-studio-muted">
              +{totalItems - 1} {totalItems - 1 === 1 ? "item" : "itens"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md border border-studio-strong bg-studio-control hover:bg-studio-control-hover px-2.5 py-0.5 text-[11.5px] font-medium text-studio-primary transition-colors"
          >
            <span>{expanded ? "Ocultar detalhes" : "Ver detalhes"}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-studio-accent" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-studio-accent" />
            )}
          </button>

          <button
            type="button"
            onClick={() => openExternalChangelogUrl(changelogUrl)}
            className="inline-flex items-center gap-1 rounded-md bg-studio-accent hover:opacity-90 px-2.5 py-0.5 text-[11.5px] font-bold text-studio-on-accent transition-colors"
          >
            <span>Changelog</span>
            <ExternalLink className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dispensar novidades desta versão"
            className="rounded p-0.5 text-studio-muted hover:text-studio-primary transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-studio bg-studio-canvas px-4 py-3 text-[12px] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-studio-primary">
                O que há de novo no CriativoOS v{activeVersion}
              </p>
              <p className="text-[11px] text-studio-muted">
                Publicado em {activeNote.data}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {onOpenUpdatesSettings && (
                <button
                  type="button"
                  onClick={onOpenUpdatesSettings}
                  className="text-[11.5px] font-medium text-studio-muted hover:text-studio-primary underline underline-offset-2"
                >
                  Ir para Atualizações
                </button>
              )}
              <button
                type="button"
                onClick={() => openExternalChangelogUrl(changelogUrl)}
                className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-studio-accent hover:underline underline-offset-2"
              >
                <span>Abrir página completa de changelogs</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {added.length > 0 && (
              <div className="rounded-xl border border-studio-accent/25 bg-studio-accent/10 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-studio-accent">
                  <span className="h-1.5 w-1.5 rounded-full bg-studio-accent" />
                  <span>Novidades ({added.length})</span>
                </p>
                <ul className="mt-2 space-y-1.5 text-studio-secondary leading-relaxed">
                  {added.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-studio-accent/70 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {changed.length > 0 && (
              <div className="rounded-xl border border-studio-info/25 bg-studio-info/10 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-studio-info">
                  <span className="h-1.5 w-1.5 rounded-full bg-studio-info" />
                  <span>Melhorias ({changed.length})</span>
                </p>
                <ul className="mt-2 space-y-1.5 text-studio-secondary leading-relaxed">
                  {changed.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-studio-info/70 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {fixed.length > 0 && (
              <div className="rounded-xl border border-studio-success/25 bg-studio-success/10 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-studio-success">
                  <span className="h-1.5 w-1.5 rounded-full bg-studio-success" />
                  <span>Correções ({fixed.length})</span>
                </p>
                <ul className="mt-2 space-y-1.5 text-studio-secondary leading-relaxed">
                  {fixed.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-studio-success/70 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleDismiss}
              className="rounded-lg border border-studio-strong bg-studio-control hover:bg-studio-control-hover px-3 py-1 text-[11px] font-medium text-studio-secondary hover:text-studio-primary"
            >
              Entendi, dispensar aviso desta versão
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
