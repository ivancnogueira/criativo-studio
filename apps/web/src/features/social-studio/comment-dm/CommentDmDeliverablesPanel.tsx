import React, { useMemo, useState } from "react";
import type { PublicDeliverableRecord } from "@criativo/contracts";
import {
  AlertCircle,
  Bot,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Package,
  Plug,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { commentDmApi } from "../../../lib/comment-dm-api";
import { isSafeHttpsUrl } from "./builder/guided-flow-serializer";

export interface DeliverableGithubStatusView {
  connected: boolean;
  ready_for_pages: boolean;
  source: "apps_github" | "vault_legacy" | "none";
  owner: string | null;
  repo: string | null;
  branch: string;
}

export interface CommentDmDeliverablesPanelProps {
  deliverables: PublicDeliverableRecord[];
  githubStatus?: DeliverableGithubStatusView | null;
  onChanged: () => Promise<void>;
  onOpenGithubConfig?: () => void;
  onOpenDeliverablesAgent?: (prompt?: string) => void;
}

function getSourceBadge(sourceType: PublicDeliverableRecord["source_type"]): { label: string; cls: string } {
  if (sourceType === "github_pages") {
    return { label: "GitHub Pages", cls: "bg-studio-success/15 text-studio-success" };
  }
  if (sourceType === "showcase_https") {
    return { label: "Showcase HTTPS", cls: "bg-studio-info/15 text-studio-info" };
  }
  return { label: "Link Externo", cls: "bg-studio-control text-studio-secondary" };
}

export const CommentDmDeliverablesPanel: React.FC<CommentDmDeliverablesPanelProps> = ({
  deliverables,
  githubStatus,
  onChanged,
  onOpenGithubConfig,
  onOpenDeliverablesAgent,
}) => {
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [descricao, setDescricao] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return deliverables;
    return deliverables.filter((d) =>
      `${d.titulo} ${d.descricao} ${d.public_https_url}`.toLowerCase().includes(q),
    );
  }, [deliverables, search]);

  const copyUrl = (id: string, url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const handleSaveExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanTitle = titulo.trim();
    const cleanUrl = externalUrl.trim();
    if (!cleanTitle) {
      setErrorMsg("Informe um título para o entregável.");
      return;
    }
    if (!isSafeHttpsUrl(cleanUrl)) {
      setErrorMsg("Informe uma URL pública HTTPS válida (a Meta bloqueia http://, localhost e IPs brutos).");
      return;
    }
    setSaving(true);
    try {
      await commentDmApi.publishDeliverable({
        titulo: cleanTitle,
        descricao: descricao.trim(),
        source_type: "external_https",
        external_https_url: cleanUrl,
      });
      setTitulo("");
      setDescricao("");
      setExternalUrl("");
      setModalOpen(false);
      await onChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao cadastrar link no catálogo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho do Catálogo (zero formulários técnicos de infraestrutura) */}
      <div className="rounded-2xl border border-studio bg-studio-native-canvas p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-sm font-bold text-studio-primary">
              <Package className="h-4 w-4 text-studio-info" />
              Catálogo de Entregáveis Públicos ({deliverables.length})
            </h2>
            <p className="text-xs text-studio-muted">
              Materiais gerados pelo <strong>Agente de Entregáveis</strong> ou links HTTPS externos prontos para conectar em 1 clique nos botões das suas automações.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenDeliverablesAgent && (
              <button
                type="button"
                onClick={() => onOpenDeliverablesAgent()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:opacity-90"
              >
                <Bot className="h-3.5 w-3.5" />
                Criar com Agente de Entregáveis
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-3.5 py-2 text-xs font-semibold text-studio-primary hover:bg-studio-control-hover"
            >
              <Plus className="h-3.5 w-3.5 text-studio-info" />
              Cadastrar Link Externo
            </button>
          </div>
        </div>

        {/* Status discreto da conexão GitHub em Apps & Integrações */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-studio bg-studio-frame px-3.5 py-2 text-[11px]">
          <div className="flex items-center gap-2 text-studio-secondary">
            <Plug className="h-3.5 w-3.5 shrink-0 text-studio-info" />
            {githubStatus?.ready_for_pages ? (
              <span>
                Publicação automática ativa via <strong>GitHub Pages</strong> (
                <code className="text-studio-primary">
                  {githubStatus.owner}/{githubStatus.repo}
                </code>
                ) — gerenciado em Apps.
              </span>
            ) : githubStatus?.connected ? (
              <span>
                App <strong>GitHub</strong> conectado, mas falta definir o repositório padrão em Apps para publicar páginas automáticas.
              </span>
            ) : (
              <span>
                Quer hospedar PDFs e páginas de entrega grátis 24/7? Conecte o app <strong>GitHub</strong> na Loja de Apps — o Agente de Entregáveis gera o link automaticamente.
              </span>
            )}
          </div>
          {onOpenGithubConfig && (
            <button
              type="button"
              onClick={onOpenGithubConfig}
              className="shrink-0 rounded-lg border border-studio-strong bg-studio-surface px-2.5 py-1 text-[11px] font-semibold text-studio-info hover:bg-studio-control-hover"
            >
              {githubStatus?.ready_for_pages ? "Gerenciar GitHub em Apps" : "Conectar GitHub em Apps"}
            </button>
          )}
        </div>
      </div>

      {/* Busca quando há vários entregáveis */}
      {deliverables.length > 3 && (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-studio-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar no catálogo de entregáveis..."
            className="w-full rounded-xl border border-studio-strong bg-studio-inset py-2 pl-9 pr-3 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
          />
        </div>
      )}

      {/* Grid do Catálogo */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-studio-strong bg-studio-native-canvas p-10 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-studio-info/15 text-studio-info">
            <Package className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-studio-primary">
              {deliverables.length === 0
                ? "Seu catálogo de entregáveis está vazio"
                : "Nenhum entregável encontrado para esta busca"}
            </p>
            <p className="mx-auto max-w-md text-xs text-studio-muted">
              Peça ao <strong>Agente de Entregáveis</strong> para criar um PDF, checklist ou página de entrega (o link HTTPS aparece aqui automaticamente) ou cadastre um link externo do Drive, Notion ou seu site.
            </p>
          </div>
          {deliverables.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onOpenDeliverablesAgent && (
                <button
                  type="button"
                  onClick={() => onOpenDeliverablesAgent()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Bot className="h-3.5 w-3.5" />
                  Abrir Agente de Entregáveis
                </button>
              )}
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-surface px-4 py-2 text-xs font-semibold text-studio-primary hover:bg-studio-control-hover"
              >
                <Link2 className="h-3.5 w-3.5 text-studio-info" />
                Cadastrar Link Externo
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filtered.map((d) => {
            const badge = getSourceBadge(d.source_type);
            return (
              <div
                key={d.deliverable_id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-studio bg-studio-native-canvas p-4 shadow-xs transition-colors hover:border-studio-strong"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-xs font-bold text-studio-primary">{d.titulo}</h3>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  {d.descricao && <p className="line-clamp-2 text-[11px] text-studio-secondary">{d.descricao}</p>}
                  <a
                    href={d.public_https_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex max-w-full items-center gap-1 truncate text-[11px] font-medium text-studio-info hover:underline"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    <span className="truncate">{d.public_https_url}</span>
                  </a>
                </div>

                <div className="flex items-center justify-between border-t border-studio pt-2.5 text-[11px]">
                  <span className="text-studio-muted">
                    Disponível nos botões de link das automações
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => copyUrl(d.deliverable_id, d.public_https_url)}
                      className="inline-flex items-center gap-1 rounded-lg border border-studio-strong bg-studio-surface px-2 py-1 text-[11px] font-medium text-studio-primary hover:bg-studio-control-hover"
                    >
                      {copiedId === d.deliverable_id ? (
                        <>
                          <Check className="h-3 w-3 text-studio-success" /> Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copiar
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      title="Remover entregável do catálogo"
                      aria-label="Remover entregável do catálogo"
                      onClick={async () => {
                        await commentDmApi.deleteDeliverable(d.deliverable_id);
                        await onChanged();
                      }}
                      className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-danger/10 hover:text-studio-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal enxuto para cadastrar Link HTTPS Externo */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Cadastrar link externo no catálogo"
        >
          <form
            onSubmit={(e) => void handleSaveExternal(e)}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-studio-strong bg-studio-frame shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-studio px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-studio-info" />
                <h3 className="text-sm font-semibold text-studio-primary">Cadastrar Link Externo</h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-studio-muted hover:bg-studio-control-hover hover:text-studio-primary"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold text-studio-primary">Título do material</span>
                <input
                  required
                  value={titulo}
                  onChange={(e) => setTitulo(e.target.value)}
                  placeholder="Ex.: Guia Prático de Automação"
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-studio-primary">Link público HTTPS</span>
                <input
                  required
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://drive.google.com/... ou https://seusite.com/guia"
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-studio-primary">Descrição breve (opcional)</span>
                <input
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder="Ex.: PDF gratuito entregue após comentário no Reel"
                  className="w-full rounded-xl border border-studio-strong bg-studio-inset px-3 py-2 text-xs text-studio-primary focus:border-studio-info focus:outline-none"
                />
              </label>

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-studio-danger/40 bg-studio-danger/10 p-2.5 text-[11px] text-studio-danger">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-studio px-5 py-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-studio-strong px-3.5 py-1.5 text-xs font-medium text-studio-secondary hover:bg-studio-control-hover"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-studio-success px-4 py-1.5 text-xs font-semibold text-white dark:text-[#08120C] hover:opacity-90 disabled:opacity-50"
              >
                {saving ? "Salvando..." : "Adicionar ao Catálogo"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
