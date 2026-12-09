import type { WhatsNewReleaseInfo } from "@criativo/contracts";

export const CRIATIVOOS_CHANGELOG_BASE_URL = "https://criativoos.com.br/changelog";

export type ReleaseNoteEntry = WhatsNewReleaseInfo["notas"][number];

/**
 * Gera o link direto para a âncora da versão na página oficial de changelogs.
 */
export function buildChangelogUrl(version?: string | null): string {
  const clean = String(version ?? "")
    .trim()
    .replace(/^v/i, "");
  if (!clean) return CRIATIVOOS_CHANGELOG_BASE_URL;
  const anchor = `v${clean.replace(/[^0-9a-z]+/gi, "-").toLowerCase()}`;
  return `${CRIATIVOOS_CHANGELOG_BASE_URL}#${anchor}`;
}

export const RELEASE_NOTES_CATALOG: readonly ReleaseNoteEntry[] = [
  {
    versao: "1.2.11",
    data: "2026-12-09",
    added: [],
    changed: [
      "Etapa final do Onboarding agora exibe erros de rede/servidor visivelmente na tela e isola o carregamento pós-conclusão para nunca travar a entrada no Estúdio.",
      "Chaves internas de servidores locais/remotos (server_token_* e server_vault_key_*) passaram a ficar protegidas em modo somente leitura no Cofre.",
    ],
    fixed: [
      "Corrigido o erro HTTP 403 silencioso ao finalizar o Onboarding (Finalizar e entrar no Estúdio / Pular e configurar depois) ou enviar mutações PUT/POST/DELETE para novos servidores locais e remotos: o proxy multi-servidor agora remove os cabeçalhos Origin, Referer e Sec-Fetch-* já validados no servidor principal.",
      "Corrigida a persistência do Cofre em servidores locais filhos: a chave mestra server_vault_key_<id> agora é preservada no Cofre do servidor principal em vez de ser regenerada a cada reinício.",
    ],
  },
  {
    versao: "1.2.10",
    data: "2026-12-05",
    added: [],
    changed: [
      "Detecção de runtimes gerenciados (Claude/Codex/OpenCode) no macOS atualizada para diferenciar arquitetura Intel (darwin-x64) e Apple Silicon (darwin-arm64).",
    ],
    fixed: [
      "Corrigido o empacotamento macOS no script dist:desktop:mac adicionando a flag --universal no electron-builder, gerando binário Universal real (Intel x64 + Apple Silicon arm64) para os instaladores .dmg e .zip.",
    ],
  },
  {
    versao: "1.2.9",
    data: "2026-12-04",
    added: [
      "Edição, renomeio seguro (preservando o segredo cifrado) e exclusão de chaves no Cofre (Vault) via rotas protegidas PUT/DELETE /api/vault/chave, mantendo chaves internas de sistema (licenciamento e proxies) em modo somente leitura e identificadores de MCP/apps travados para evitar quebras.",
    ],
    changed: [
      "Tela Cofre (Vault) completamente redesenhada com botão destacado + Nova chave, abas por categoria com contadores (Todas, APIs & IA, Meta & Redes, Apps & MCP, Sistema), campo de busca, pílulas de escopo por agente, menu de ações rápido e modal de confirmação.",
      "Identidade visual no banner e modal Novidades do CriativoOS atualizada para exibir o símbolo oficial oO no cabeçalho.",
      "Ícones da bandeja do sistema (Tray) e da barra de título/topo do aplicativo Desktop regenerados direto do vetor SVG oficial em pacotes multi-resolução (.ico 16–256px e PNG @1x/@2x), eliminando pixelização em qualquer DPI do Windows.",
    ],
    fixed: [
      "Auto-update NSIS no Windows agora pula automaticamente a seleção de escopo (Para todos / Apenas para mim) via flags /currentuser ou /allusers e macro customInstallMode durante atualizações, indo direto para a barra de instalação e reiniciando o app sozinho.",
    ],
  },
  {
    versao: "1.2.8",
    data: "2026-12-04",
    added: [],
    changed: [
      "HUD superior, barra de ferramentas inferior, widget Uso, busca, minimapa/zoom e drawer do inspetor da tela Fluxos Criativos reposicionados para dentro do quadro com quebra responsiva (flex-wrap), mantendo todos os controles visíveis dentro da área útil.",
    ],
    fixed: [
      "Corrigido o posicionamento fixed no editor de Fluxos Criativos que fazia as pílulas e botões vazarem e se sobreporem ao cabeçalho principal, ao banner de novidades e à coluna lateral de Automações.",
      "Corrigida a macro NSIS do instalador desktop Windows (ExecShellAsUser direto em installer.nsh) garantindo empacotamento e relançamento automático após atualização.",
    ],
  },
  {
    versao: "1.2.7",
    data: "2026-12-04",
    added: [
      "Orquestração autônoma da agência: conversa viva 1-para-1 fora de equipe com revisão de Diretores, modo opcional Mesa Redonda (1 a 4 rodadas) nos canais de equipe e acompanhamento ao vivo de rotinas no chat com botão de parada.",
      "Publicação Meta Graph API completa (Carrossel multi-lâmina, Reels com Resumable Upload e permalink real) via ponte pública automatizada, com diferenciação entre legenda pronta e pedido do usuário mais botão para gerar legenda com o Copywriter.",
      "Cartão interativo de resposta estilo WhatsApp no compositor, barra funcional de ações no hover de mensagens do usuário (copiar, fixar, responder, ramificar), publicação assíncrona em segundo plano (202) e conclusão celebrativa no Assistente de Configuração.",
    ],
    changed: [
      "Auto-update nativo desktop reescrito para Windows NSIS, macOS e Linux: progresso ao vivo em MB e KB/s, botão único para reiniciar e aplicar a atualização abrindo o instalador e reabrindo o app automaticamente, e modal Novidades com as notas da versão.",
      "Diretrizes dos 16 especialistas (Diretores vs Especialistas Autônomos), catálogo das 16 habilidades e uso nativo de Pastas Autorizadas em modo workspace com Cofre obrigatório e mascaramento das chaves no histórico de migração de licença.",
      "Descoberta e atualização semver do OpenCode CLI estabilizadas e propagação determinística no GitHub Pages evitando commits redundantes por SHA-256.",
    ],
    fixed: [
      "Failover multi-conta Gemini e Antigravity imediato em erros 403 de verificação, créditos ou cota esgotada (com cooldown separado para texto/imagem e carga compatível em loadCodeAssist), sem derrubar a sessão ACP de texto durante falhas em generate_image.",
      "Preview mobile do Instagram blindado e isolado por agente tanto no chat quanto na tela de Rotinas: bloqueia arquivos .md como imagem e oculta anexos quebrados sem afetar o layout.",
      "Eliminada execução dupla entre chat runner e fila FIFO, garantida a leitura da logo da marca acima de 100 arquivos em /api/onboarding e corrigido o desbloqueio/isolamento de ramificações fora de rotinas.",
    ],
  },
  {
    versao: "1.2.6",
    data: "2026-12-03",
    added: [],
    changed: [],
    fixed: [
      "Corrigido timeout fatal na inicialização do CriativoOS Desktop (v1.2.5) onde waitForDaemonHealthy e checkDaemonHealthNow exigiam ok === true enquanto /health retornava status === \"ok\". Agora GET /health envia ok: true + status: \"ok\" e o launcher do Electron aceita ambos.",
    ],
  },
  {
    versao: "1.2.5",
    data: "2026-12-03",
    added: [
      "Seletor nativo de pastas do sistema operacional (Windows Explorer / Finder / seletor desktop) direto no painel de Pastas Autorizadas com alternativa de navegador local seguro.",
      "Leitura e exibição de cota real do OpenCode nos anéis de uso e paginação explícita (startPage/endPage e offsetBytes) para leitura integral de documentos PDF extensos.",
      "Diagnóstico granular de saúde do Cofre SQLite em /api/vault/status indicando chaves legíveis e ilegíveis separadamente.",
    ],
    changed: [
      "Hardening completo de segurança no daemon local, Electron, WebSocket, Docker e instaladores (CORS/Origin estrito, fail-closed em bind remoto, RBAC fail-closed, proteção XSS em arquivos raw, rate limit em rotas sensíveis, sanitização de ambiente de processos filhos e validação HMAC de webhooks).",
      "Abertura de conversas já posicionada diretamente no final do histórico mais recente, preservando o estado da rolagem ao trocar de agente.",
    ],
    fixed: [
      "Resiliência do Cofre SQLite (CRV-VAULT-002): uma credencial antiga cifrada com outra chave mestra (ex.: troca de PC/perfil Windows ou migração dev/prod) não derruba mais conversas no chat, listagem de contas nativas, MCPs nem provedores gratuitos como OpenCode.",
      "Corrigido ponto final duplicado nas mensagens de falha do chat e o carregamento de documentos PDF grandes acima de 25 páginas.",
    ],
  },
  {
    versao: "1.2.4",
    data: "2026-12-03",
    added: [
      "Descoberta universal das cotas reais do Claude (janelas de 5h e semanal, além de limites específicos por família quando enviados) via protocolo nativo get_usage do Claude CLI com auto-refresh OAuth em Windows, Linux e macOS (com fallback HTTP em /api/oauth/usage) e deduplicação de processos concorrentes.",
    ],
    changed: [
      "Normalização completa dos modelos reais do Claude exibindo família e versão completas (ex.: Claude Opus 5.5, Claude Sonnet 5.5, Claude Fable 5.2, Claude Haiku 5.5), indicador Suporta imagem e esforços suportados a partir do catálogo oficial e do CLI.",
      "Formatação legível do plano da conta Claude (Claude Pro, Claude Max, Claude Team, etc.) no lugar de stripe_subscription e ocultação do título redundante no popover de cotas.",
    ],
    fixed: [
      "Detecção real de sessão OAuth expirada nas contas Claude (respeitando Windows Credential Manager e macOS Keychain), exibindo Sessão expirada com atalho direto para Conexões no anel de uso e nos detalhes da conta, em vez de mascarar como Conectada com anel vazio.",
    ],
  },
  {
    versao: "1.2.3",
    data: "2026-12-02",
    added: [
      "Leitura universal automática de arquivos PDF anexados no chat para todos os provedores (Claude, OpenCode, ChatGPT/Codex, Google Antigravity/Gemini e APIs), extraindo o conteúdo das páginas via unpdf multiplataforma tanto no envio direto quanto a partir de PDFs recentes no contexto da conversa (como em tente novamente e perguntas de acompanhamento).",
      "Suporte a leitura de arquivos .pdf em fs_read dentro de Pastas Autorizadas sem bloqueio de arquivo binário.",
      "Nova ferramenta request_folder_access no chat que exibe um cartão de confirmação e, ao ser aprovada, grava a pasta em Pastas Autorizadas do agente no SQLite, invalida caches de sessão e libera fs_list e fs_read imediatamente no mesmo turno.",
    ],
    changed: [
      "Envio nativo de imagens anexadas como blocos multimodais no OpenCode ACP (com fallback automático para texto em modelos text-only que recusarem blocos de imagem) e inclusão dos caminhos absolutos dos anexos no contexto do turno.",
      "Claude CLI passa a habilitar leitura segura de anexos (--tools Read e --add-dir na pasta recursos) somente quando o turno possui anexos locais, preservando o isolamento padrão sem ferramentas quando não há pastas autorizadas nem anexos.",
    ],
    fixed: [
      "Corrigido o erro INVALID_ARGUMENT (code 400): Unable to process input image no Gemini e Antigravity filtrando estritamente arquivos não-imagem em selectBalancedVisualAssets, agent-reply-visual-intent, codeassist-executor e antigravity-acp-connection.",
      "Corrigida a desconexão onde aprovar o acesso a uma pasta via ask_ui no chat não gravava a permissão em Pastas Autorizadas nem liberava ferramentas de leitura na sessão ativa.",
      "Filtragem estrita de extensões de imagem no preparo de anexos visuais em todos os provedores (Codex, OpenCode e Antigravity), evitando enviar arquivos .pdf como imagem.",
    ],
  },
  {
    versao: "1.2.2",
    data: "2026-12-02",
    added: [
      "Prévia nativa inline de arquivos PDF diretamente no painel de prévia do chat com barra de ações (recarregar, abrir em nova aba e baixar) e cabeçalho HTTP Content-Disposition: inline.",
      "Abertura automática do link público no navegador integrado assim que um entregável é publicado no GitHub Pages (publish_deliverable).",
      "Ferramenta extract_design no navegador integrado (criativo_browser) para extrair paleta de cores, variáveis CSS, tipografia e estilo visual de páginas web em uma única chamada.",
    ],
    changed: [
      "Caixa de digitação do chat redesenhada em formato expansível (cresce automaticamente entre 44px e 260px conforme múltiplas linhas são digitadas, mantendo os controles organizados na base).",
      "Navegador integrado passa a reutilizar abas já abertas na mesma URL ao receber comandos open, evitando abas duplicadas.",
    ],
    fixed: [
      "Eliminado o travamento de CPU e os timeouts de 15s (e RPC initialize do Codex) introduzidos na v1.2.1 com cache limitado em memória no Cofre AES-256-GCM (VaultService), otimização de validação de upgrades de licença e estabilização do hook useLicenseAutoSync.",
      "Corrigida a janela destacada do navegador integrado (?detachedBrowser=1) que permanecia aguardando o primeiro quadro por falta de ws.connect(), adicionando ressincronização automática em reconexão.",
      "Recuperação automática de sessão Antigravity ACP quando o modelo conclui chamadas de ferramentas mas retorna resposta final vazia, executando uma solicitação automática de síntese final.",
    ],
  },
  {
    versao: "1.2.1",
    data: "2026-12-01",
    added: [
      "Licenciamento dinâmico com suporte a planos customizados e intermediários, rotação automática de chave/prefixo na migração de plano com aliases transparentes e atualização silenciosa sem exigir reativação manual.",
      "Add-ons cumulativos de servidores/marcas extras (+1, +2, +3) e limites personalizados por licença exibidos dinamicamente em Configurações -> Licença, no Workspace Rail e nos modais de criação/conexão.",
      "Downgrade não-destrutivo de licença: servidores excedentes são preservados em disco, sinalizados por banner orientativo no topo do Cockpit e podem ser pausados ou retomados inline no seletor de servidores conforme a cota ativa.",
      "Sincronização inteligente de licença: polling automático a cada 5 minutos, revalidação ao retornar o foco para a aba do Cockpit, checagem silenciosa sob demanda ao atingir o limite de servidores e propagação automática entre peers.",
    ],
    changed: [
      "Cota de servidores/marcas unificada em uma contagem única de servidores próprios ativos (locais + VPS, desconsiderando servidores pausados e de equipe) validada diretamente contra o limite assinado na licença.",
      "Aba Configurações -> Licença e seletor de servidores atualizados para exibir o nome dinâmico do plano, o detalhamento base + extras e avisos imediatos de migração de chave ou alteração de limite.",
    ],
    fixed: [
      "Eliminada a necessidade de desativar e reativar manualmente a licença após upgrades de plano no Painel ou add-ons de servidores via webhook.",
      "Corrigidos falsos bloqueios de cota ao abrir os modais de Novo Servidor Local ou Conectar VPS logo após um upgrade ou liberação de servidores extras.",
    ],
  },
  {
    versao: "1.2.0",
    data: "2026-11-30",
    added: [
      "Fluxos Instagram Pro promovidos para produção (fora do BETA), com Central 'Minhas Automações' em largura total, Dual-Theme Claro/Escuro, busca, filtros por gatilho/estado, visualização Lista e Grade, Pastas, Lixeira com restauração/exclusão definitiva, duplicação e 5 templates prontos em 1 clique.",
      "Catálogo real de Posts e Reels do Instagram carregado diretamente da Meta Graph API (compatível com Instagram Login e Facebook Page), com miniaturas e avatar servidos via proxy seguro anti-CORS/anti-SSRF e diagnóstico imediato de saúde + botão 'Sincronizar Comentários Agora'.",
      "Construtor Guiado Split-Screen estilo ManyChat com seletor visual de publicações, chips de palavras-chave, respostas públicas rotativas, Follow-Gate ('Seguir antes do link'), coleta de e-mail/WhatsApp para o CRM, modal 'Adicionar um link' (até 3 botões) e Mockup Interativo de iPhone ao vivo (Publicação, Comentários e DM).",
      "Construtor Visual em Grafo (Canvas Híbrido) sincronizado sem perda com o Modo Guiado, oferecendo pan/zoom, auto-layout Organizar (Tidy), conexões por botão, inspetor completo de 9 blocos (incluindo ramificação branch_buttons editável), validador pré-ativação Meta e botão Simular (Dry-Run) direto na barra superior.",
      "Novos gatilhos oficiais para Stories (Resposta e Menção em Story), Palavra-chave na DM e Resposta Padrão (aba Básico) com cooldown anti-spam por contato.",
      "Moderação automática de comentários (ocultação fail-open de links, telefones, palavras proibidas ou após responder), rastreamento seguro de cliques/CTR (Zero-IP, anti-open-redirect) e follow-up cancelável automaticamente após clique ou resposta.",
      "Publicação de Entregáveis Públicos (PDF A4 nativo + página web) via whitelist do GitHub Pages gerenciada direto em Apps -> GitHub, com verificação automática de propagação e integração em 1 clique nos botões das automações.",
    ],
    changed: [
      "Conexão com a Meta simplificada em 2 modos principais (PC e VPS) com Relay SSE em tempo real (<1s), reconexão escalável com backoff exponencial + jitter e opção de fallback automático para Modo 1 caso o Relay fique offline.",
      "Métricas e logs de Fluxos Instagram migrados para consultas SQL precisas (separando DMs reais enviadas de eventos de infraestrutura) com filtros por categoria e paginação server-side configurável (25/50/100/200 itens por página).",
      "Painel de Fluxos Instagram atualizado automaticamente em tempo real via WebSocket (comment_dm:updated) e handoff de DM para Criativos IA conectado ao executor nativo dentro da janela oficial de 24h.",
    ],
    fixed: [
      "Proteção completa contra envio duplicado de DMs em eventos simultâneos (standby + messaging + poller), divergência de IGSID entre comentário e Direct, re-cliques rápidos e mensagens espelho de botões.",
      "Corrigida a varredura SQL de comentários no Modo Polling, a normalização unificada de conta_id em todas as rotas/analytics e o isolamento de cliques em botões postback de send_message e branch_buttons.",
      "Eliminados disparos indevidos de autenticação OAuth no navegador para aplicativos configurados com API Key/PAT (como GitHub) e corrigido o auto-bootstrap do GitHub Pages em repositórios recém-criados.",
    ],
  },
  {
    versao: "1.1.9",
    data: "2026-11-29",
    added: [
      "Modo Claro real em todo o aplicativo, com botão circular animado no cabeçalho para alternar entre claro e escuro com transição suave e preferência salva automaticamente.",
      "Logos reais e locais para os 266 aplicativos da Loja, que funcionam sem internet e aparecem nítidos nos temas claro e escuro.",
      "Tooltips globais arredondados com desfoque sutil em todo o aplicativo, seguindo o mesmo estilo visual do card de Uso e Cotas, além de popover animado revelando todos os Criativos vinculados em cada habilidade.",
      "Quatro novos conectores na Loja (CoinMarketCap, Datadog EU, HubSpot e Mem0) e conexão em um clique para os servidores MCP públicos que não exigem login.",
      "Síntese de voz real com Fish Audio e validação de chave de API para Fish Audio e ElevenLabs direto na Loja.",
      "Suporte a identificação de cliente por documento de metadados (CIMD) e relay de callback configuráveis, com opção de informar um Client ID próprio nos aplicativos OAuth.",
      "Descoberta sob demanda de habilidades pelos Criativos com a ferramenta list_skills via tool_search, mantendo o orçamento enxuto de contexto e o respeito às licenças ativas.",
    ],
    changed: [
      "Aba Habilidades redesenhada e unificada em Catálogo, com grade em 3 colunas, cartões em três zonas, ícones por categoria, filtros rápidos, pacotes modulares, inspeção do SKILL.md, contagem sincronizada com o disco e avatares com lista expansiva no hover.",
      "Modelos prontos de Criativos e importação por repositório foram unificados dentro do Criador de Criativos (Formulário Manual), deixando a Loja dedicada a Apps e Habilidades.",
      "Páginas secundárias do Cockpit (Biblioteca, Fila, Uso, Integrações, Galeria, Configurações e Automações) padronizadas em largura total e barra lateral com marcador de seleção em destaque.",
      "GitHub passa a priorizar o Token Pessoal e aplicativos exclusivos do macOS exibem um aviso claro nas demais plataformas.",
    ],
    fixed: [
      "Autenticação corrigida para Omnisend, HighLevel e Tessie, que usam chave de API.",
      "Configurações de aparência agora aplicam o tema escolhido a toda a interface, e não apenas ao canvas de Fluxos.",
      "Contagem de Criativos vinculados nas Habilidades agora ignora assistentes internos ocultos para manter o indicador do cartão idêntico ao popover.",
    ],
  },
  {
    versao: "1.1.8",
    data: "2026-11-29",
    added: [
      "Instalador Claude Code 100% standalone sem exigir Node ou npm, baixando o pacote oficial por plataforma com validação criptográfica e detecção direta em node_modules.",
      "Ferramentas seguras de sistema de arquivos (fs_list, fs_read, fs_mkdir, fs_move, fs_delete) expostas condicionalmente apenas para agentes com Pasta Autorizada ou acesso ampliado, com proteção anti-symlink e confirmação humana obrigatória antes de exclusões.",
      "Paridade nativa de Pastas Autorizadas nos provedores CLI (Codex com workspace-write e writable_roots, Claude Code com --add-dir e ferramentas filtradas por leitura/escrita, e OpenCode/Antigravity ACP com additionalDirectories e validação granular de permissões).",
      "Índice compacto de catálogo (Catalogo:) no tool_search com busca BM25 lexical e expansão de sinônimos em português e inglês sem aumentar o uso de contexto padrão.",
      "Miniaturas com o primeiro frame real dos vídeos MP4 na lista lateral da Biblioteca e na galeria Arquivos, ImagePaths & Entregáveis, usando streaming por faixa (HTTP 206) com selo discreto de reprodução.",
    ],
    changed: [
      "Pré-instalação e auto-reparo sequencial silencioso em segundo plano no boot para os runtimes OpenCode, Antigravity, Codex e Claude sem bloquear a abertura do Cockpit Web nem exibir janelas no Windows.",
      "Compactação automática de subdescrições de ferramentas extensas (criativo_browser) no catálogo MCP padrão para preservar folga no orçamento de contexto.",
    ],
    fixed: [
      "Pacote standalone completo do Codex CLI (codex-package preservando codex-code-mode-host.exe, rg.exe e recursos irmãos) com auto-reparo de instalações parciais, mantendo code_mode_host ativo em turnos de ação para as ferramentas MCP dos modelos GPT e desligado em respostas leves.",
      "Suporte no read_video para caminhos locais autorizados, file:// e URLs internas /api/arquivos/raw?path=, mantendo a proteção anti-SSRF intacta para endereços externos.",
      "Remoção de nomes de ferramentas inexistentes do núcleo lazy e visibilidade explícita das Pastas Autorizadas no contexto completo de turno e no executor de rotinas.",
    ],
  },
  {
    versao: "1.1.7",
    data: "2026-11-28",
    added: [
      "Criador de Criativos & Equipes (`arquiteto_criativos`): assistente sob demanda na aba '+ Novo Criativo' (modo padrão 'Criar com IA' ao lado de 'Formulário Manual') capaz de criar Criativos individuais ou equipes inteiras com pastas, habilidades e canais compartilhados usando trava anti-escalonamento e confirmação humana.",
      "Produtor de Cenas IA (`produtor_cenas_ia`) no pacote Estúdio de Vídeo com catálogo nativo de 39 técnicas cinematográficas (`list_video_techniques`), protocolo duplo Gemini API (`generate_video`) e Google Flow (`criativo_browser`), continuidade pelo último frame e handoff integrado com `editor_video` e roteiristas.",
      "Tela de Atualizações redesenhada no estilo editorial do site oficial, com filtros por categoria (Tudo, Novidades, Melhorias, Correções), busca rápida e chips de navegação por versão.",
      "Botão explícito 'Encerrar' (nos cards da Fila e no painel lateral) para forçar o encerramento e descarte de tarefas presas ou com falha, sincronizando o contador do topo em tempo real.",
      "Novo card de prévia visual animada ao vivo durante a geração de vídeos no chat (generate_video, Remotion e FFmpeg) e exibição explícita do motivo da falha nas etapas de ferramentas.",
      "Painel de Prévia de arquivos com renderização interativa de documentos .html (alternância Prévia | Código e Recarregar) e etapas de execução ao vivo em modo compacto expansível.",
    ],
    changed: [
      "Lançador de auto-update no Windows migrado para execução desacoplada via WScript/VBS invisível (com fallback cmd /d /c start), mantendo a versão instalada real enquanto o instalador nativo não é aplicado.",
      "Priorização automática da conta Google/Antigravity conectada para modelos exclusivos da família Antigravity antes da chave de API paga, timeouts de 4s no setup de contexto e remoção do limite de 180s nas chamadas de chat HTTP.",
      "Exibição explícita do motivo da falha diretamente abaixo das etapas de ferramenta com erro e migração de transcrição de áudio/vídeo e fallbacks Gemini 2.5 para gemini-3.8-flash e gemini-3-pro-image.",
      "Transmissão interativa do navegador integrado acelerada (~20 FPS) com atualização imediata após cliques e teclas, além de servidor HTTP de mídia (/api/arquivos/raw) com suporte a HTTP 206 Partial Content (Range) e preload=metadata para vídeos MP4 no chat.",
      "Diretor & Editor de Vídeo aprimorado com regras de direção cinematográfica em 3 atos, continuidade por último frame e animações Remotion suavizadas com pan e easing cúbico.",
    ],
    fixed: [
      "Falso positivo de reCAPTCHA Enterprise invisível no navegador integrado ao inspecionar visibilidade real na viewport e ignorar selos passivos (.grecaptcha-badge / size=invisible).",
      "Vazamento do indicador 'Executando...' entre chats diferentes (estado sending isolado por conversa), botão 'Interromper turno' com aborto instantâneo (incluindo cancelamento de background jobs da conversa) e falhas silenciosas substituídas por erro visível.",
      "Preservação de thoughtSignature no GeminiProvider para chamadas de ferramenta em streaming e multi-turn via API Key.",
      "Parser, polling e imagens de referência do generate_video (Gemini Omni 1.2 Flash) corrigidos para extrair steps[].content[].uri e enviar imagens no array multimodal input[] sem erro Unknown parameter 'image_inputs'.",
      "Ativação automática da ferramenta criativo_browser em pedidos envolvendo Google Flow, labs.google e navegação web, suporte a upload via FileChooser CDP tanto pelo agente quanto pelo usuário, estabilidade keepAliveTimeout (120s) na ponte MCP contra Transport send error e tela cheia liberada para vídeos no App Desktop.",
    ],
  },
  {
    versao: "1.1.6",
    data: "2026-11-28",
    added: [
      "Exposição direta (eager) da ferramenta generate_video (OmniFlash) para o Diretor & Editor de Vídeo no catálogo MCP, mantendo o limite de até 15 ferramentas diretas e dentro do orçamento de contexto.",
      "Parâmetro alternativo arguments_json (JSON serializado) em tool_call no MCP e no LazyToolRouter como fallback automático quando arguments chegar vazio ou serializado.",
    ],
    changed: [
      "Sanitizador de schema Gemini e formatador MCP tools/list atualizados para marcar objetos livres aninhados com additionalProperties: true, remover properties vazio ({}) e inferir fallback { type: \"object\" } em arrays sem items.",
    ],
    fixed: [
      "Erro de validação \"additional properties 'prompt' not allowed\" (e bloqueios equivalentes em exec_remotion_render, exec_ffmpeg_edit, read_image e list_library_folders) ao chamar ferramentas lazy via mcp_criativo_studio_tool_call no Antigravity.",
    ],
  },
  {
    versao: "1.1.5",
    data: "2026-11-28",
    added: [
      "Envio progressivo em tempo real das falas intermediárias no chat: textos falados pelo agente antes ou entre chamadas de ferramentas já aparecem e são salvos no chat sem aguardar o fim do turno (mantendo o card de ferramentas em execução logo abaixo e sem duplicar na conclusão).",
      "Streaming ao vivo (onDelta) conectado ao ChatGPT/Codex App Server e anexos visuais nativos por blocos localImage com fallback automático.",
      "Captura automática de imagens residuais salvas pelo Antigravity em diretórios internos (dados/.light-cwd, agent-sandbox ou antigravity-acp/brain) para saidas/artes/ com registro na Biblioteca e deduplicação SHA-1.",
    ],
    changed: [
      "Remoção do corte artificial de caracteres por mensagem no modo de ação (historyMaxChars: 0, historyLimit: 20) e atualização dos orçamentos de janela para até 1 milhão de tokens com preservação head + tail em turnos leves.",
      "Rótulo detalhado de etapas no Codex revelando a ferramenta executada via roteador lazy (tool_call:<nome>) e parada imediata em erros de conta/cota (403/429/chave ausente) em vez de repetir falhas em sequência.",
    ],
    fixed: [
      "Preservação exata da seleção feita por attach_files_to_response no CriativoStudioMcpBridge (evitando exibir tentativas descartadas ou duplicadas no chat) e correção da URL /api/arquivos/raw?path=.",
      "Retomadas visuais curtas como 'tente novamente' e 'novamente' mantidas no modo completo com MCP ativo e bloqueio do subagente nativo image-generator no Antigravity.",
    ],
  },
  {
    versao: "1.1.4",
    data: "2026-11-28",
    added: [
      "Esforços dinâmicos reais por modelo (incluindo Extra Alto / -xhigh): o seletor de modelos exibe exatamente os níveis suportados pelo modelo selecionado e respeita a escolha mesmo em turnos leves.",
      "Colagem direta de prints e imagens no chat com Ctrl+V (extração automática da área de transferência, envio imediato e miniatura).",
      "Comando /compact disponível no menu '/' do composer e interceptado no envio direto para compactar/reiniciar o contexto preservando o histórico visual.",
    ],
    changed: [
      "OpenCode 100% isolado em caixa fechada XDG (dados/opencode/{config,data,state,cache}) com permissão negada no modo leve, eliminando herança de configurações e MCPs globais da máquina.",
      "Antigravity/Gemini leve com 42 ferramentas internas desativadas, descoberta ACP sem pré-carregamento de MCPs, uso direto do Code Assist REST em texto leve compatível e prioridade da conta conectada/nativa antes de API Keys pagas no generate_image (com timeout de 120s e sem pré-geração duplicada quando há MCP nativo).",
    ],
    fixed: [
      "Desbloqueio integral dos modelos GPT/Codex: handshake initialize com experimentalApi: true, approvalPolicy 'on-request' em ações, annotations MCP seguras e auto-aprovação das ferramentas criativo_studio (generate_image) mantendo comandos arbitrários de shell bloqueados.",
      "Failover automático no pool Antigravity para HTTP 403 / Verification Required com cooldown de 15 minutos e troca imediata para outra conta saudável.",
      "Previews multi-servidor corrigidos com resolveActiveServerUrl (composer, Biblioteca & Mídias, Galeria, Workflows, Social Studio e rota /api/arquivos/raw), encerramento automático de tarefas da Fila FIFO em falha/cancelamento, janelas de cota hidratadas instantaneamente do cache e renderização de separadores --- fora de bolhas sem criar balões vazios pós-tabela.",
    ],
  },
  {
    versao: "1.1.3",
    data: "2026-11-28",
    added: [
      "Motor Universal Multiplataforma (universal-turn-policy.ts): orçamento leve uniforme de histórico, esforço baixo, diretório isolado (.light-cwd) e zero ferramentas/MCPs ociosos em saudações para Codex/ChatGPT, Claude CLI, Antigravity/Gemini, OpenCode e API Direta/Ollama.",
    ],
    changed: [
      "Codex App Server com baseInstructions compacto e features/plugins pesados desativados no modo leve, Claude CLI com --setting-sources '' e --effort low (com fallback automático), além de corte de diretrizes longas no OpenCode/Antigravity/APIs locais.",
      "Auto-update com download em streaming (progresso contínuo de 10% a 78%) e reaproveitamento imediato de instaladores já validados por SHA-256 em disco.",
    ],
    fixed: [
      "Fim definitivo da abertura do Windows Terminal em turnos Codex e Claude: priorização do layout real vendor/<arch>/bin/codex.exe e @anthropic-ai/claude-code-<plat> sem fallback para wrappers JS/CMD, além de evitar re-downloads quando o binário nativo já está presente.",
      "Auto-update 'Atualizar e reiniciar' corrigido no Windows via script .ps1 dedicado com encerramento de processos filhos da pasta de instalação, flags NSIS /S /currentuser --updated, log de atualização, retry e fallback assistido.",
      "Remoção da etapa falsa [userMessage] (e reasoning/plan) da lista de ferramentas executadas na interface durante turnos Codex App Server.",
    ],
  },
  {
    versao: "1.1.2",
    data: "2026-11-28",
    added: [
      "Motor persistente Codex App Server (codex app-server --listen stdio://) com reuso de thread, streaming em tempo real, compactação nativa (thread/compact/start) e fallback transparente para codex exec.",
      "Sessões persistentes e higiene nativa em todas as plataformas: Claude CLI (ENABLE_TOOL_SEARCH=true, --strict-mcp-config, --disallowedTools e --resume com recuperação automática), OpenCode ACP e Antigravity ACP com cache compartilhado por conversa.",
      "Descoberta Lazy MCP universal (tool_search com schemas e guias sob demanda, tool_describe, tool_call), compactação real /compact com pacote determinístico de handoff de 32k caracteres e trava automatizada check:context-budget.",
    ],
    changed: [
      "Turnos leves de conversa ('oi') isolados sem anexar schemas MCP ociosos, arquivos de marca completos ou regra anti-alucinação visual, reduzindo drasticamente o consumo de tokens e a latência de resposta.",
    ],
    fixed: [
      "Fim definitivo das janelas pretas de CMD/Terminal no Windows com resolução direta de binários nativos .exe, migração automática de instalações npm legadas para standalone e windowsHide: true absoluto.",
      "Fim do desaparecimento intermitente de agentes e provedores na UI com cache stale-while-revalidate no SQLite (timeout de 4s por sonda e fallback local sem rede), guarda de hidratação no frontend e isolamento Crashpad/Watchdog no daemon Desktop.",
    ],
  },
  {
    versao: "1.1.1",
    data: "2026-11-27",
    added: [
      "Automação Comentário → Direct [BETA] unificada em Automações (sub-sidebar Fluxos Criativos | Fluxos Instagram [BETA]) com regras por palavra-chave, escopo de publicações, aprovação humana opcional e Simulador Dry-Run.",
      "Motor de fluxos multi-etapa pós-abertura da janela de 24h (mensagens, delays, coleta CRM, ramificação por botões, cartões de entregáveis HTTPS, disparo de workflows e handoff para Criativo IA) com limite de 200 req/h.",
      "3 modos de recepção (Polling 7d local, Webhook Direto HMAC-SHA256 e Relay Zero-Trust no Painel Central), publicador público HTTPS (GitHub Pages via Cofre ou Showcase sob domínio válido sem expor IP) e ferramentas MCP com rascunhos sempre pausados.",
    ],
    changed: [],
    fixed: [
      "Fim do loop de inicialização/splash com timeout defensivo nas leituras HTTP (15s), sondagens de CLIs/cotas desacopladas em segundo plano, instância única de preloader e auto-recuperação do Watchdog Desktop (ensureRunning).",
      "Eliminação das janelas de console CMD no Windows ao iniciar o app ou abrir Configurações (windowsHide: true global em processos filhos e deduplicação de catálogo OpenCode em voo).",
    ],
  },
  {
    versao: "1.1.0",
    data: "2026-11-27",
    added: [
      "Estabilidade em Escala: Auto-Unload inteligente de abas CDP sob pressão de RAM com recarga sob demanda e Pool Multi-Conta Spread.",
      "Workflows Pro: 4 templates de marketing, Organizar (Tidy up), campos tipados {{campo}} (Answer fields), condições determinísticas Zero-IA, geração Batch 4x com retry individual e exportação/importação portável .workflow.json.",
      "Cockpit Pro & Observabilidade: Multi-split vertical (até 3 grupos), janela destacada multi-monitor, gráficos empilhados por provedor, VAD + fatiamento de ditado até 10 min, cursores colaborativos, preview .docx e miniaturas no chat.",
      "Meta Graph API 2026: Trial Reels (>= 1.000 seguidores), Primeiro Comentário automático com aprovação humana, Exclusão Controlada auditada, Skip Rate (3s), Reposts e Melhor Horário com IA.",
    ],
    changed: [
      "Payload ACP ampliado para 256 MB, cache SQLite até 64 MB com retenção indexada, sidebar enxuta (24-100) e compactação pré-expiração de cache 1h (>= 200K tokens).",
    ],
    fixed: [
      "Higienização Clean-Room integral da UI Web e sincronização em tempo real via WebSocket para abas suspensas (browser:tab_unloaded).",
    ],
  },
  {
    versao: "1.0.9",
    data: "2026-11-27",
    added: [
      "Auto-update silencioso com reinício assistido em 1 clique no Windows, macOS e Linux ('Reiniciar para atualizar').",
      "Codex CLI standalone: instalação e atualização direta sem depender de Node.js ou npm.",
      "Banner dedicado de atualização das CLIs de provedores no topo e suporte a envio de imagens nos modelos multimodais ChatGPT/Codex.",
    ],
    changed: [
      "Resolução dinâmica do modelo padrão para novos Criativos a partir das contas conectadas ou OpenCode gratuito.",
      "Limpeza automática do cache de modelos após atualizar o runtime de qualquer provedor.",
    ],
    fixed: [],
  },
  {
    versao: "1.0.8",
    data: "2026-11-27",
    added: [
      "Motor universal de tarefas em segundo plano com auto-despertar reativo para renderizações de vídeo e fluxos longos.",
    ],
    changed: [
      "Execução assíncrona em paralelo mantendo o chat livre para novos pedidos enquanto tarefas pesadas finalizam.",
    ],
    fixed: [],
  },
  {
    versao: "1.0.7",
    data: "2026-11-26",
    added: [
      "Animação Update Beam no banner de atualização e streaming por blocos com etapas reais em tempo real no ACP.",
    ],
    changed: [
      "Pipeline de validação automática para pacotes multiplataforma Windows, macOS e Linux.",
    ],
    fixed: [],
  },
  {
    versao: "1.0.6",
    data: "2026-11-26",
    added: [
      "Ferramentas nativas de edição de vídeo com Remotion e FFmpeg integradas ao estúdio de Reels.",
      "Upload ampliado de arquivos até 100 MB e watchdog inteligente de inatividade real sem teto fixo de turno.",
    ],
    changed: [],
    fixed: [
      "Compensação de hibernação do sistema operacional e isolamento de estabilidade ACP por agente.",
    ],
  },
  {
    versao: "1.0.5",
    data: "2026-11-26",
    added: [
      "Descoberta automática dos modelos reais da conta ChatGPT conectada e atualização automática das CLIs a cada 24h.",
    ],
    changed: [],
    fixed: [
      "Execução discreta no Windows sem janelas piscando do cmd.exe e sanitização aprimorada de tabelas no chat.",
    ],
  },
  {
    versao: "1.0.4",
    data: "2026-11-25",
    added: [
      "Auto-instalador local e detecção blindada multiplataforma para Antigravity CLI com fallback resiliente.",
    ],
    changed: [
      "Painel de contas conectadas por provedor mais claro na tela de Provedores.",
    ],
    fixed: [],
  },
  {
    versao: "1.0.3",
    data: "2026-11-22",
    added: [],
    changed: [
      "Vocabulário unificado CriativoOS e Criativos em toda a interface, skills e estúdio de vídeo, com guardrail automático de marca.",
    ],
    fixed: [],
  },
  {
    versao: "1.0.2",
    data: "2026-11-22",
    added: [],
    changed: [
      "Padronização dos diretórios de dados locais e executáveis oficiais para CriativoOS em Windows, macOS e Linux.",
    ],
    fixed: [],
  },
  {
    versao: "1.0.1",
    data: "2026-11-22",
    added: [
      "Design System Obsidian, Volt e Cobalt, busca global Ctrl+K, Calendário Editorial, Galeria Meta e Editor Visual 4:5 e 9:16 com Safe Zones.",
      "Hardening Desktop/Cofre, auto-compactação de contexto, descoberta lazy de ferramentas, navegador anti-CAPTCHA, Team RBAC, CUA e deep links criativo://.",
    ],
    changed: [],
    fixed: [],
  },
  {
    versao: "1.0.0",
    data: "2026-11-18",
    added: [
      "Lançamento oficial do CriativoOS para Windows, macOS, Linux e VPS 24h com 15 Criativos, +253 aplicativos, navegador inteligente e WhatsApp integrado.",
    ],
    changed: [],
    fixed: [],
  },
];

function normalizeVersionKey(version: string): string {
  return String(version ?? "")
    .trim()
    .replace(/^v/i, "");
}

/**
 * Retorna as notas de lançamento ordenadas com a versão em execução sempre em destaque no topo.
 */
export function getReleaseNotesForVersion(currentVersion: string): ReleaseNoteEntry[] {
  const cleanCurrent = normalizeVersionKey(currentVersion) || "1.0.0";
  const exactIndex = RELEASE_NOTES_CATALOG.findIndex(
    (entry) => normalizeVersionKey(entry.versao) === cleanCurrent,
  );

  if (exactIndex === 0) {
    return RELEASE_NOTES_CATALOG.map((entry) => structuredClone(entry));
  }

  if (exactIndex > 0) {
    const selected = RELEASE_NOTES_CATALOG[exactIndex];
    const remaining = RELEASE_NOTES_CATALOG.filter((_, idx) => idx !== exactIndex);
    return [selected, ...remaining].map((entry) => structuredClone(entry));
  }

  const fallbackCurrent: ReleaseNoteEntry = {
    versao: cleanCurrent,
    data: new Date().toISOString().slice(0, 10),
    added: [
      `CriativoOS v${cleanCurrent} ativo nesta instância com todas as melhorias acumuladas da série.`,
    ],
    changed: [],
    fixed: [],
  };

  return [fallbackCurrent, ...RELEASE_NOTES_CATALOG.map((entry) => structuredClone(entry))];
}
