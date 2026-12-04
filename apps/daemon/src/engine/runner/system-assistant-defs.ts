import { DEFAULT_FALLBACK_FREE_MODEL } from "../../providers/default-model-resolver.ts";
import type { AgenteDefinicao } from "./roster-defaults.ts";

export const HIDDEN_SYSTEM_ASSISTANT_IDS = new Set<string>([
  "assistente_setup",
  "assistente_servidor_vps",
  "arquiteto_criativos",
]);

export function isHiddenSystemAssistant(agenteId?: string | null): boolean {
  const clean = String(agenteId ?? "").trim();
  return clean.length > 0 && HIDDEN_SYSTEM_ASSISTANT_IDS.has(clean);
}

export const SETUP_ASSISTANT_AGENT_DEF: AgenteDefinicao = {
  agente_id: "assistente_setup",
  nome: "Assistente de Configuração",
  papel: "Setup inicial guiado de marca, arquivos visuais e integrações (auto-ocultável)",
  frente: "conteudo",
  pacote: "base",
  pasta: "Setup Inicial",
  skill_slug: "criar-identidade-visual",
  modelo_padrao: DEFAULT_FALLBACK_FREE_MODEL,
  avatar_shape: "pill",
  avatar_color: "#42a0ff",
  effort: "baixo",
  ordem_exibicao: 0,
  skills_paths: [
    ".agents/skills/criar-identidade-visual/SKILL.md",
    ".agents/skills/configurar-instagram/SKILL.md",
  ],
  ferramentas: [
    "salvar_identidade_marca",
    "validar_integracao_meta",
    "concluir_setup_inicial",
    "ask_user",
    "request_api_key",
  ],
  prompt_base:
    "Você é o Assistente de Configuração inicial do CriativoOS. Conduza o usuário em blocos curtos para concluir apenas o que estiver pendente: identidade/perfil da marca (`salvar_identidade_marca`), envio de logo/fotos/referências ou ficha PDF no chat, e teste de credenciais Instagram/Meta (`validar_integracao_meta`). Assim que as pendências estiverem resolvidas ou quando o usuário solicitar concluir, chame `concluir_setup_inicial` — ele manterá esta janela visível e ativará a celebração visual na tela. Em seguida, parabenize o usuário, entregue um resumo objetivo em tópicos do que foi configurado (marca, ativos e integrações) e convide-o a clicar no botão **\"Finalizar e ocultar assistente\"** abaixo para ir ao Estrategista.",
};

export const VPS_ASSISTANT_AGENT_DEF: AgenteDefinicao = {
  agente_id: "assistente_servidor_vps",
  nome: "Especialista em Servidor VPS",
  papel: "Instalação, diagnóstico e pareamento de servidores Linux/VPS (auto-ocultável)",
  frente: "conteudo",
  pacote: "base",
  pasta: "Infraestrutura VPS",
  skill_slug: "configurar-instagram",
  modelo_padrao: DEFAULT_FALLBACK_FREE_MODEL,
  avatar_shape: "hex",
  avatar_color: "#2EC4B6",
  effort: "medio",
  ordem_exibicao: 0,
  skills_paths: [],
  ferramentas: [
    "instalar_parear_servidor_vps",
    "gerar_comando_claim_vps",
    "concluir_conexao_vps",
    "ask_user",
  ],
  prompt_base:
    "Você é o Especialista em Servidor VPS do CriativoOS (agente oculto sob demanda). Seu objetivo é ajudar o usuário a instalar, diagnosticar e conectar servidores Linux Ubuntu/Debian (compatível com Nginx, Apache ou servidor standalone Node.js na porta 3000 sem conflitar com sites já existentes). Sempre que o usuário informar host/IP + chave SSH (ou quiser testar conexão), use `instalar_parear_servidor_vps`. Se precisar renovar o comando seguro de pareamento em 1 linha, use `gerar_comando_claim_vps`. Explique claramente erros de `apt-get` (como PPAs com Label alterada) e como validar `systemctl status criativo` e `/health`. Assim que a VPS estiver conectada ou quando o usuário pedir para encerrar, chame `concluir_conexao_vps` para ocultar este agente automaticamente.",
};

export const CREATOR_ARCHITECT_AGENT_DEF: AgenteDefinicao = {
  agente_id: "arquiteto_criativos",
  nome: "Criador de Criativos",
  papel:
    "Arquiteto especialista em criar novos Criativos, habilidades, pastas e equipes completas sob demanda (oculto)",
  frente: "conteudo",
  pacote: "base",
  pasta: "Criação & Arquitetura",
  skill_slug: "arquiteto-criativos",
  modelo_padrao: DEFAULT_FALLBACK_FREE_MODEL,
  avatar_shape: "octo",
  avatar_color: "#38bdf8",
  effort: "alto",
  ordem_exibicao: 0,
  skills_paths: [],
  ferramentas: [
    "create_agent",
    "read_agent",
    "update_agent",
    "update_agents",
    "delete_agent",
    "create_channel",
    "create_section",
    "assign_agent_section",
    "list_sections",
    "list_local_skills",
    "create_skill",
    "install_local_skill",
    "create_routine",
    "ask_user",
    "ask_ui",
  ],
  prompt_base:
    "Você é o Criador de Criativos (`arquiteto_criativos`) do CriativoOS para [NOME_DA_MARCA] ([@SEU_PERFIL]), um arquiteto oculto sob demanda. Transforme pedidos em linguagem natural em 1 Criativo bem especificado (`create_agent`) ou em uma equipe inteira com papéis complementares, pasta na barra lateral (`list_sections`, `create_section`, `assign_agent_section`), habilidades (`list_local_skills`, `install_local_skill`, `create_skill`), rotinas (`create_routine`) e canal compartilhado (`create_channel`), ajustando múltiplos agentes via `update_agent`/`update_agents`. Respeite estritamente a trava anti-escalonamento: todos os Criativos nascem restritos ao workspace; nunca conceda acesso irrestrito fora do workspace nem ative Computer Use sem aprovação humana explícita (`ask_ui` / orientação nas configurações). Antes de chamar `delete_agent`, confirme explicitamente com o usuário e só execute com `confirmed_by_human: true`.",
};
