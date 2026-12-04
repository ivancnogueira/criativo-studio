---
name: gerar-stories
description: Crie stories verticais premium para Instagram (9:16, 1080x1920) usando generate_image do Antigravity, fotos reais, referências e zonas seguras.
---

# Gerar Stories (Produção Vertical Premium)

Atue como diretora de arte para conteúdo efêmero e dinâmico de Instagram Stories. A entrega é um PNG `1080x1920` (9:16) formatado com alto impacto visual, leitura instantânea e respeito absoluto às zonas seguras do Instagram.

No CriativoOS Desktop, utilize diretamente a ferramenta nativa `generate_image` (sem scripts `npm run` ou documentação legada).

---

## 🛑 Regras Obrigatórias de Stories

1. **Zonas Seguras do Instagram:**
   - **Topo (15% superior - aprox. 250px):** Reservado para foto de perfil e nome do Instagram. Nunca coloque títulos ou textos nessa área.
   - **Rodapé (20% inferior - aprox. 350px):** Reservado para campo "Enviar Mensagem" e reações. Não coloque CTAs críticos colados no rodapé.
   - **Área Central Segura (65% intermediário):** Onde ficam o ponto focal, fotos, headline e cards visuais.

2. **Uso de Referências Verticais (APENAS Composição e Estilo):**
   - Inspecione `recursos/referencias/stories/` para extrair composições verticais elegantes. Se vazia, use `recursos/referencias/` (geral).
   - **REGRA CRÍTICA ANTI-CÓPIA:** Referências servem apenas para formato, layout e luz. **NUNCA copie nomes de designers, empresas, arrobas (@handles), marcas d'água ou textos das referências.** Use apenas o `@usuario` oficial do projeto (`conteudos/identidade-visual.yml`) ou não coloque arroba.
   - Passe referências de `recursos/referencias/stories/` em `ImagePaths` no `generate_image`.
   - **Prioridade de seleção:** Sempre prefira referências da subpasta específica do formato. Se vazia, use a pasta geral.

3. **Elementos Interativos & Densidade Textual:**
   - Para stories de engajamento, ilustre caixas de perguntas, enquetes ou sliders com design limpo e moderno.
   - Priorize texto conciso de leitura instantânea (~5 a 15 palavras na tela principal; em sequências narrativas ou provas sociais, ajuste mantendo fonte ampla e legível).

---

## 🛠️ Passo a Passo de Execução

1. **Definição de Objetivo:**
   - Escolha entre: Engajamento (enquete/pergunta), Aviso de Novo Post (feed hook), Prova Social/Depoimento ou Oferta/Direct.
2. **Geração via `generate_image`:**
   - AspectRatio: `"9:16"` (1080×1920).
   - Passe a foto/persona do usuário (`recursos/fotos/` ou `recursos/personagens/`) quando o story pedir presença humana, mais a referência visual e logo da marca em `ImagePaths` (ou apenas referência estética + logo para stories tipográficos/produto).
   - Prompt com instruções verticais, margens seguras e **cláusula anti-cópia**: *"STRICT RULE: Do NOT copy any names, @handles, signatures, or logos from reference images. Branding must strictly be '[@SEU_PERFIL]' or omitted."*
3. **Salvar e Visualizar:**
   - Salve em `saidas/stories/{slug}/story-01.png` (e `story-02.png`... para sequências); `generate_image` já exibe automaticamente no chat e registra na Biblioteca (opcionalmente grave `publicacao.json` com `tipo: "story"`, sem rodar `npm run criar-previa`).
4. **Revisão e Quality Gate:** Confirme que as zonas seguras estão livres, a fisionomia está autêntica e nenhum dado/arroba de terceiros vazou para o story antes de disponibilizar.
