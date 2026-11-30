import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FolderGit2, Globe, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { CarbonSelect } from "../../components/ui/CarbonControls";
import { commentDmApi } from "../../lib/comment-dm-api";

type GithubRepoItem = Awaited<ReturnType<typeof commentDmApi.listDeliverablesGithubRepos>>["repos"][number];

export interface ConnectedGithubAccountView {
  server: {
    mcp_id: string;
    nome: string;
  };
  contaRotulo: string | null;
}

export interface GithubPagesPublishCardProps {
  accounts: ConnectedGithubAccountView[];
}

export const GithubPagesPublishCard: React.FC<GithubPagesPublishCardProps> = ({ accounts }) => {
  const [selectedMcpId, setSelectedMcpId] = useState<string>(accounts[0]?.server.mcp_id ?? "");
  const [owner, setOwner] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [enablePages, setEnablePages] = useState(true);
  const [readyForPages, setReadyForPages] = useState(false);

  const [repos, setRepos] = useState<GithubRepoItem[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [showCreateBox, setShowCreateBox] = useState(false);
  const [newRepoName, setNewRepoName] = useState("entregaveis-publicos");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [pagesNote, setPagesNote] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void commentDmApi
      .getDeliverablesGithubPagesConfig()
      .then((st) => {
        if (!active) return;
        if (st.mcp_id) setSelectedMcpId(st.mcp_id);
        else if (accounts[0]?.server.mcp_id) setSelectedMcpId(accounts[0].server.mcp_id);
        if (st.owner) setOwner(st.owner);
        if (st.repo) setRepo(st.repo);
        if (st.branch) setBranch(st.branch);
        if (st.custom_base_url) setCustomBaseUrl(st.custom_base_url);
        setReadyForPages(st.ready_for_pages);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [accounts]);

  const handleLoadRepos = async () => {
    setLoadingRepos(true);
    setFeedback(null);
    try {
      const res = await commentDmApi.listDeliverablesGithubRepos(selectedMcpId || undefined);
      setRepos(res.repos);
      if (res.login && !owner.trim()) {
        setOwner(res.login);
      }
      if (res.repos.length === 0) {
        setFeedback({ ok: false, text: "Nenhum repositório encontrado nesta conta GitHub." });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Falha ao listar repositórios do GitHub.",
      });
    } finally {
      setLoadingRepos(false);
    }
  };

  const handleSelectRepo = (fullName: string) => {
    const found = repos.find((r) => r.full_name === fullName);
    if (!found) return;
    setOwner(found.owner);
    setRepo(found.name);
    setBranch(found.default_branch || "main");
    setFeedback(null);
    setPagesNote(
      found.private
        ? "Atenção: repositórios privados exigem GitHub Pro/Team para GitHub Pages. Prefira um repositório público dedicado."
        : found.has_pages
          ? "Este repositório já tem GitHub Pages habilitado."
          : "Ao salvar, o CriativoOS tentará ativar o GitHub Pages neste repositório automaticamente.",
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    setPagesNote(null);
    try {
      const res = await commentDmApi.saveDeliverablesGithubPagesConfig({
        mcp_id: selectedMcpId || null,
        owner: owner.trim(),
        repo: repo.trim(),
        branch: branch.trim() || "main",
        custom_base_url: customBaseUrl.trim() || null,
        enable_pages: enablePages,
      });
      setReadyForPages(res.status.ready_for_pages);
      setFeedback({
        ok: true,
        text: `Destino oficial salvo: ${res.status.owner}/${res.status.repo} (branch ${res.status.branch}).`,
      });
      if (res.pages?.enabled) {
        setPagesNote(
          `GitHub Pages confirmado${res.pages.html_url ? ` em ${res.pages.html_url}` : ""} (${res.pages.status ?? "ativo"}).`,
        );
      } else if (res.pages?.error) {
        setPagesNote(`Aviso GitHub Pages: ${res.pages.error}`);
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Erro ao salvar configuração de GitHub Pages.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDedicatedRepo = async () => {
    setCreatingRepo(true);
    setFeedback(null);
    setPagesNote(null);
    try {
      const res = await commentDmApi.createDeliverablesGithubRepo({
        mcp_id: selectedMcpId || null,
        repo_name: newRepoName.trim() || "entregaveis-publicos",
        custom_base_url: customBaseUrl.trim() || null,
      });
      setOwner(res.status.owner ?? "");
      setRepo(res.status.repo ?? "");
      setBranch(res.status.branch || "main");
      setReadyForPages(res.status.ready_for_pages);
      setShowCreateBox(false);
      setFeedback({
        ok: true,
        text: `Repositório dedicado ${res.status.owner}/${res.status.repo} criado e salvo como destino exclusivo!`,
      });
      if (res.pages?.enabled) {
        setPagesNote(`GitHub Pages ativado automaticamente (${res.pages.html_url ?? res.status.preview_base_url ?? "ativo"}).`);
      } else if (res.pages?.error) {
        setPagesNote(`Repositório criado, mas revise GitHub Pages: ${res.pages.error}`);
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Erro ao criar repositório dedicado no GitHub.",
      });
    } finally {
      setCreatingRepo(false);
    }
  };

  const previewUrl = (() => {
    const cleanCustom = customBaseUrl.trim().replace(/\/+$/, "");
    if (cleanCustom) return `${cleanCustom}/entregaveis/seu-guia/`;
    if (owner.trim() && repo.trim()) {
      const isRoot = repo.trim().toLowerCase() === `${owner.trim().toLowerCase()}.github.io`;
      return isRoot
        ? `https://${owner.trim()}.github.io/entregaveis/seu-guia/`
        : `https://${owner.trim()}.github.io/${repo.trim()}/entregaveis/seu-guia/`;
    }
    return null;
  })();

  return (
    <section className="space-y-4 rounded-[14px] border border-studio bg-studio-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-[20px] font-semibold text-studio-primary">
              <FolderGit2 className="h-5 w-5 text-studio-info" />
              Publicação Pública de Entregáveis (GitHub Pages)
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                readyForPages
                  ? "bg-studio-success/15 text-studio-success"
                  : "bg-studio-warning/15 text-studio-warning"
              }`}
            >
              {readyForPages && owner && repo ? `Autorizado: ${owner}/${repo}` : "Repositório pendente"}
            </span>
          </div>
          <p className="text-[12px] text-studio-muted">
            Trava de segurança (whitelist): o <strong>Agente de Entregáveis</strong> só poderá publicar PDFs e páginas HTTPS dentro deste único repositório, mantendo seus outros repositórios protegidos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loadingRepos}
            onClick={() => void handleLoadRepos()}
            className="inline-flex items-center gap-1.5 rounded-full border border-studio bg-studio-control px-3.5 py-1.5 text-[12px] font-semibold text-studio-primary hover:bg-studio-control-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingRepos ? "animate-spin" : ""}`} />
            {loadingRepos ? "Carregando..." : "Carregar meus repositórios"}
          </button>
          <button
            type="button"
            onClick={() => setShowCreateBox((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-studio-info/40 bg-studio-info/10 px-3.5 py-1.5 text-[12px] font-semibold text-studio-info hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            Criar repositório dedicado
          </button>
        </div>
      </div>

      {showCreateBox && (
        <div className="flex flex-wrap items-end gap-2 rounded-[10px] border border-studio-info/40 bg-studio-info/5 p-3.5 text-[12px]">
          <label className="min-w-[220px] flex-1 space-y-1">
            <span className="font-semibold text-studio-primary">Nome do novo repositório público dedicado</span>
            <input
              value={newRepoName}
              onChange={(e) => setNewRepoName(e.target.value)}
              placeholder="entregaveis-publicos"
              className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 text-[12px] text-studio-primary"
            />
          </label>
          <button
            type="button"
            disabled={creatingRepo}
            onClick={() => void handleCreateDedicatedRepo()}
            className="rounded-full bg-studio-info px-4 py-2 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {creatingRepo ? "Criando e ativando Pages..." : "Criar e definir como destino"}
          </button>
        </div>
      )}

      {accounts.length > 1 && (
        <div className="space-y-1 text-[12px]">
          <span className="font-medium text-studio-secondary">Conta GitHub conectada para publicação</span>
          <CarbonSelect
            value={selectedMcpId}
            onChange={setSelectedMcpId}
            options={accounts.map((a, idx) => ({
              value: a.server.mcp_id,
              label: `${a.contaRotulo || a.server.nome} (#account-${idx + 1})`,
            }))}
          />
        </div>
      )}

      {repos.length > 0 && (
        <div className="space-y-1 text-[12px]">
          <span className="font-medium text-studio-secondary">Selecionar repositório da sua conta ({repos.length} carregados)</span>
          <CarbonSelect
            value={owner && repo ? `${owner}/${repo}` : ""}
            onChange={handleSelectRepo}
            placeholder="Escolha o repositório exclusivo para entregáveis..."
            options={repos.map((r) => ({
              value: r.full_name,
              label: `${r.full_name} · ${r.private ? "Privado" : "Público"}${r.has_pages ? " · Pages ativo" : ""}`,
            }))}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-[12px]">
        <label className="space-y-1">
          <span className="font-medium text-studio-secondary">Proprietário (usuário ou organização)</span>
          <input
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            placeholder="Ex.: sua-conta-github"
            className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 text-[12px] text-studio-primary focus:border-studio-info focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium text-studio-secondary">Repositório exclusivo (whitelist)</span>
          <input
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="Ex.: entregaveis-publicos"
            className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 text-[12px] text-studio-primary focus:border-studio-info focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium text-studio-secondary">Branch de publicação</span>
          <input
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="main"
            className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 text-[12px] text-studio-primary focus:border-studio-info focus:outline-none"
          />
        </label>
      </div>

      <label className="block space-y-1 text-[12px]">
        <span className="font-medium text-studio-secondary">
          URL base / Domínio customizado do GitHub Pages (opcional — deixe em branco para usar github.io)
        </span>
        <input
          value={customBaseUrl}
          onChange={(e) => setCustomBaseUrl(e.target.value)}
          placeholder="https://materiais.seudominio.com.br (opcional)"
          className="w-full rounded-[8px] border border-studio bg-studio-control px-3 py-2 text-[12px] text-studio-primary focus:border-studio-info focus:outline-none"
        />
      </label>

      {previewUrl && (
        <div className="flex items-center gap-2 rounded-[10px] border border-studio bg-studio-canvas px-3.5 py-2 text-[12px] text-studio-secondary">
          <Globe className="h-4 w-4 shrink-0 text-studio-info" />
          <span className="truncate">
            Prévia dos links gerados: <code className="text-studio-primary">{previewUrl}</code>
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <label className="inline-flex items-center gap-2 text-[12px] text-studio-secondary">
          <input
            type="checkbox"
            checked={enablePages}
            onChange={(e) => setEnablePages(e.target.checked)}
          />
          <span>Verificar / ativar GitHub Pages automaticamente ao salvar</span>
        </label>
        <button
          type="button"
          disabled={saving || !owner.trim() || !repo.trim()}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-full bg-studio-success px-4 py-2 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {saving ? "Salvando..." : "Salvar destino autorizado"}
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[12px] font-medium ${
            feedback.ok
              ? "border-studio-success/35 bg-studio-success/10 text-studio-success"
              : "border-studio-danger/35 bg-studio-danger/10 text-studio-danger"
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}
      {pagesNote && <p className="text-[11px] text-studio-muted">{pagesNote}</p>}
    </section>
  );
};
