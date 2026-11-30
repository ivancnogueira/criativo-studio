import type {
  AutomationTriggerType,
  CreateCommentDmRuleInput,
} from "@criativo/contracts";

export interface InstagramAutomationTemplate {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  triggerType: AutomationTriggerType;
  stepsSummary: string[];
  buildPayload: (folderId?: string | null) => CreateCommentDmRuleInput;
}

export const INSTAGRAM_AUTOMATION_TEMPLATES: readonly InstagramAutomationTemplate[] = [
  {
    id: "comment_link_auto_dm",
    title: "Auto-DM de links dos comentários",
    subtitle: "Responde o comentário, abre a janela de 24h com boas-vindas e entrega seu link na Direct.",
    badge: "Mais usado",
    triggerType: "comment",
    stepsSummary: ["Post/Reel alvo", "Resposta no comentário", "Boas-vindas CTA", "DM com link"],
    buildPayload: (folderId = null) => ({
      conta_id: "principal",
      nome: "Auto-DM de links dos comentários",
      ativo: false,
      trigger_type: "comment",
      folder_id: folderId,
      match_mode: "contains",
      keywords: ["eu quero", "link"],
      negative_keywords: [],
      post_scope: "specific_posts",
      target_media_ids: [],
      include_comment_replies: false,
      allow_live_comments: false,
      reply_once_per_user_per_post: true,
      require_human_approval: false,
      public_replies: [
        "Obrigado! Por favor, veja suas DMs ✨",
        "Acabei de te enviar uma mensagem! Confira lá 📩",
        "Que bom! Verifique sua Direct!",
      ],
      opening_message: {
        text: "Olá! Muito obrigado pelo seu interesse 😊\n\nClique abaixo e eu vou te mandar o link em um segundo ✨",
        button_label: "Me envie o link",
        next_node_id: "node_link_1",
      },
      flow_nodes: [
        {
          node_id: "node_link_1",
          type: "send_message",
          label: "DM contendo um link",
          messages: ["Aqui está o link que você pediu:"],
          buttons: [
            {
              id: "lnk_1",
              label: "Acessar agora",
              kind: "web_url",
              url: "https://seusite.com/material",
            },
          ],
          next_node_id: null,
        },
      ],
      crm_tags: ["instagram_comentario"],
      builder_mode: "guided",
    }),
  },
  {
    id: "comment_follow_gate",
    title: "Seguir para desbloquear material",
    subtitle: "Pede para seguir seu perfil antes de liberar o link e envia lembrete se não clicar.",
    badge: "Crescimento",
    triggerType: "comment",
    stepsSummary: ["Comentário", "Boas-vindas", "Pedir para seguir", "Link + Lembrete"],
    buildPayload: (folderId = null) => ({
      conta_id: "principal",
      nome: "Seguir para desbloquear material",
      ativo: false,
      trigger_type: "comment",
      folder_id: folderId,
      match_mode: "contains",
      keywords: ["quero", "guia"],
      negative_keywords: [],
      post_scope: "all_posts",
      target_media_ids: [],
      include_comment_replies: false,
      allow_live_comments: false,
      reply_once_per_user_per_post: true,
      require_human_approval: false,
      public_replies: ["Te mandei no Direct! Confira lá ✨", "Enviado nas suas DMs! 📩"],
      opening_message: {
        text: "Oi! Vi seu comentário 👋 Toque no botão abaixo para liberar o acesso exclusivo:",
        button_label: "Liberar acesso",
        next_node_id: "node_follow_1",
      },
      flow_nodes: [
        {
          node_id: "node_follow_1",
          type: "follow_gate",
          label: "Pedir para seguir perfil",
          follow_prompt_text: "Antes de enviar seu link, confirme que você já segue o nosso perfil para receber novidades 👇",
          follow_button_label: "Já estou seguindo",
          follow_not_following_text: "Ainda não apareceu aqui 😅 Siga o perfil e toque novamente no botão abaixo:",
          follow_check_mode: "api_with_fallback",
          next_node_id: "node_link_1",
        },
        {
          node_id: "node_link_1",
          type: "send_message",
          label: "DM contendo um link",
          messages: ["Tudo certo! Aqui está o seu acesso liberado 🎉"],
          buttons: [
            {
              id: "lnk_1",
              label: "Abrir material",
              kind: "web_url",
              url: "https://seusite.com/guia",
            },
          ],
          next_node_id: "node_followup_1",
        },
        {
          node_id: "node_followup_1",
          type: "delay_followup",
          label: "Lembrete se não clicou",
          followup_delay_minutes: 60,
          followup_text: "Oi! Vi que você ainda não abriu o link 👀 Deixei ele aqui embaixo para facilitar:",
          followup_buttons: [
            {
              id: "lnk_f1",
              label: "Acessar material",
              kind: "web_url",
              url: "https://seusite.com/guia",
            },
          ],
          cancel_if_clicked: true,
          cancel_if_replied: true,
          next_node_id: null,
        },
      ],
      crm_tags: ["crescimento_seguir"],
      builder_mode: "guided",
    }),
  },
  {
    id: "comment_lead_capture",
    title: "Captura de Lead E-mail/WhatsApp + Material",
    subtitle: "Coleta o e-mail no Direct, salva automaticamente no CRM com tags e entrega o material.",
    badge: "Leads & CRM",
    triggerType: "comment",
    stepsSummary: ["Comentário", "Boas-vindas", "Capturar E-mail (CRM)", "Entregar link"],
    buildPayload: (folderId = null) => ({
      conta_id: "principal",
      nome: "Captura de Lead + Material",
      ativo: false,
      trigger_type: "comment",
      folder_id: folderId,
      match_mode: "contains",
      keywords: ["ebook", "quero"],
      negative_keywords: [],
      post_scope: "all_posts",
      target_media_ids: [],
      include_comment_replies: false,
      allow_live_comments: false,
      reply_once_per_user_per_post: true,
      require_human_approval: false,
      public_replies: ["Acabei de te chamar na DM! 📩"],
      opening_message: {
        text: "Oi! Tenho o material pronto para você. Clique abaixo para receber:",
        button_label: "Quero o material",
        next_node_id: "node_email_1",
      },
      flow_nodes: [
        {
          node_id: "node_email_1",
          type: "collect_input",
          label: "Coletar E-mail (CRM)",
          input_kind: "email",
          prompt_text: "Qual é o seu melhor e-mail para enviarmos o material completo?",
          invalid_retry_text: "Parece que esse e-mail não é válido 😅 Pode digitar novamente?",
          crm_tags: ["lead_instagram"],
          next_node_id: "node_link_1",
        },
        {
          node_id: "node_link_1",
          type: "send_message",
          label: "DM contendo um link",
          messages: ["Perfeito, anotado! Aqui está o seu link de acesso imediato:"],
          buttons: [
            {
              id: "lnk_1",
              label: "Baixar material",
              kind: "web_url",
              url: "https://seusite.com/ebook",
            },
          ],
          next_node_id: null,
        },
      ],
      crm_tags: ["lead_instagram"],
      builder_mode: "guided",
    }),
  },
  {
    id: "story_mention_welcome",
    title: "Boas-vindas para Menção em Story",
    subtitle: "Agradece automaticamente quem mencionar seu perfil nos Stories e envia um convite/link.",
    badge: "Stories",
    triggerType: "story_mention",
    stepsSummary: ["Menção no Story", "Agradecimento DM", "Botão de link"],
    buildPayload: (folderId = null) => ({
      conta_id: "principal",
      nome: "Boas-vindas para Menção em Story",
      ativo: false,
      trigger_type: "story_mention",
      folder_id: folderId,
      match_mode: "any",
      keywords: [],
      negative_keywords: [],
      post_scope: "all_posts",
      target_media_ids: [],
      include_comment_replies: false,
      allow_live_comments: false,
      reply_once_per_user_per_post: false,
      require_human_approval: false,
      public_replies: [],
      opening_message: {
        text: "Muito obrigado por marcar a gente no seu Story! 💛",
        button_label: "Ver presente",
        next_node_id: "node_story_1",
      },
      flow_nodes: [
        {
          node_id: "node_story_1",
          type: "send_message",
          label: "Mensagem para Story",
          messages: ["Que incrível ver seu Story! Como agradecimento, deixamos um link especial para você:"],
          buttons: [
            {
              id: "lnk_s1",
              label: "Abrir link",
              kind: "web_url",
              url: "https://seusite.com/presente",
            },
          ],
          next_node_id: null,
        },
      ],
      crm_tags: ["mencao_story"],
      builder_mode: "guided",
    }),
  },
  {
    id: "dm_keyword_assistant",
    title: "Atendimento por Palavra-chave na DM",
    subtitle: "Responde palavras-chave direto na Direct com menu de botões e ramificação inteligente.",
    badge: "Direct",
    triggerType: "dm_keyword",
    stepsSummary: ["Palavra na DM", "Menu de botões", "Ramificação"],
    buildPayload: (folderId = null) => ({
      conta_id: "principal",
      nome: "Atendimento por Palavra-chave na DM",
      ativo: false,
      trigger_type: "dm_keyword",
      folder_id: folderId,
      match_mode: "contains",
      keywords: ["preço", "valor", "info"],
      negative_keywords: [],
      post_scope: "all_posts",
      target_media_ids: [],
      include_comment_replies: false,
      allow_live_comments: false,
      reply_once_per_user_per_post: false,
      require_human_approval: false,
      public_replies: [],
      opening_message: {
        text: "Oi! Como posso te ajudar hoje?",
        button_label: "Ver opções",
        next_node_id: "node_branch_1",
      },
      flow_nodes: [
        {
          node_id: "node_branch_1",
          type: "branch_buttons",
          label: "Menu principal DM",
          branch_prompt: "Escolha abaixo o que você procura para eu te responder na hora:",
          buttons: [
            { id: "opt_1", label: "Ver planos", kind: "postback", target_node_id: "node_planos" },
            { id: "opt_2", label: "Tirar dúvida", kind: "postback", target_node_id: "node_duvida" },
          ],
          next_node_id: null,
        },
        {
          node_id: "node_planos",
          type: "send_message",
          label: "Link de planos",
          messages: ["Aqui está a página completa com planos e detalhes:"],
          buttons: [
            { id: "lnk_p1", label: "Ver planos", kind: "web_url", url: "https://seusite.com/planos" },
          ],
          next_node_id: null,
        },
        {
          node_id: "node_duvida",
          type: "send_message",
          label: "Resposta rápida",
          messages: ["Pode mandar sua dúvida por aqui mesmo que nossa equipe responde rapidinho!"],
          next_node_id: null,
        },
      ],
      crm_tags: ["atendimento_dm"],
      builder_mode: "graph",
    }),
  },
];

export function buildBlankRulePayload(
  triggerType: AutomationTriggerType = "comment",
  folderId: string | null = null,
): CreateCommentDmRuleInput {
  return {
    conta_id: "principal",
    nome:
      triggerType === "story_mention" || triggerType === "story_reply"
        ? "Nova Automação de Story"
        : triggerType === "dm_keyword"
          ? "Nova Automação de Palavra-chave na DM"
          : triggerType === "default_reply"
            ? "Resposta Padrão do Instagram"
            : "Nova Automação Instagram",
    ativo: false,
    trigger_type: triggerType,
    folder_id: folderId,
    match_mode: triggerType === "default_reply" || triggerType === "story_mention" ? "any" : "contains",
    keywords: triggerType === "comment" || triggerType === "dm_keyword" ? ["eu quero"] : [],
    negative_keywords: [],
    post_scope: "specific_posts",
    target_media_ids: [],
    include_comment_replies: false,
    allow_live_comments: false,
    reply_once_per_user_per_post: true,
    require_human_approval: false,
    public_replies:
      triggerType === "comment"
        ? ["Obrigado! Por favor, veja suas DMs ✨", "Enviei uma mensagem no seu Direct! 📩"]
        : [],
    opening_message: {
      text: "Olá! Muito obrigado pelo seu interesse 😊\n\nClique abaixo para receber o acesso:",
      button_label: "Me envie o link",
      next_node_id: "node_msg_1",
    },
    flow_nodes: [
      {
        node_id: "node_msg_1",
        type: "send_message",
        label: "DM contendo um link",
        messages: ["Aqui está o link:"],
        buttons: [],
        next_node_id: null,
      },
    ],
    crm_tags: ["instagram"],
    builder_mode: "guided",
  };
}
