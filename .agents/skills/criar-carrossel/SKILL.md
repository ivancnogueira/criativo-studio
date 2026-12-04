---
name: criar-carrossel
description: Crie carrosséis premium de Instagram (1080x1350) adaptados fielmente ao estilo, cores e referências do usuário usando generate_image do Antigravity, fotos reais, logos, design system, preview mobile e aprovação.
---

# Criar Carrossel (Estilo Próprio do Usuário)

Atue como diretora de arte de carrosséis de alto engajamento. A entrega consiste em uma sequência de PNGs `1080x1350` (3:4) onde a estética, a iluminação e as cores refletem **fielmente as referências e a identidade visual fornecidas pelo usuário**.

No CriativoOS Desktop, utilize diretamente a ferramenta nativa `generate_image` (sem depender de scripts externos `npm run` ou arquivos legados de documentação).

---

## 🎨 Como Estruturar a Sequência Visual

1. **Absorver o Estilo das Referências e Selecionar Fotos:**
   - Inspecione `recursos/referencias/carrosseis/` para entender a diagramação dos slides (fundo claro/escuro, uso de caixas, divisórias, tipografia, fotos). Se vazia, use `recursos/referencias/` (geral).
   - **Variação de Fotos e Personas:** Inspecione `recursos/fotos/` e `recursos/personagens/` e selecione referências variadas do acervo para os slides que exigirem foto da pessoa/produto. Não repita sempre a mesma imagem.
   - **REGRA CRÍTICA ANTI-CÓPIA:** Referências servem **EXCLUSIVAMENTE** para inspiração visual de iluminação, diagramação e estética. **NUNCA copie nomes de designers, empresas, @handles, assinaturas, logos ou textos presentes nas referências** (ex.: `[@EXEMPLO_TERCEIRO]`, marca d'água de terceiros). Toda assinatura de marca deve ser estritamente o `@usuario` oficial do projeto (`conteudos/identidade-visual.yml` ou `[@SEU_PERFIL]`). Se não houver, deixe sem @.
   - Passe as referências de `recursos/referencias/carrosseis/`, as fotos selecionadas e o logo (`recursos/logos/`) em `ImagePaths` no `generate_image`.
   - **Prioridade de seleção:** Sempre prefira referências da subpasta específica do formato. Se vazia, use a pasta geral.

2. **Capa de Alto Impacto (Slide 1):**
   - Ponto focal envolvente, headline com alto contraste e gancho irresistível, adaptado às cores da marca (`tokens.css`).
   - Se houver foto da pessoa, preserve a fidelidade fisionômica (`FACIAL CONSISTENCY`).
   - Indicador visual sutil para passar para o lado (`Arraste para o lado ➔` ou seta minimalista).

3. **Slides de Conteúdo (2 a N-1):**
   - 1 ideia ou passo por slide.
   - Textos concisos (15 a 25 palavras por slide) diagramados com clareza.
   - Consistência de fundo, cores, fontes e estilo em toda a sequência.

4. **Slide Final (Fechamento & CTA):**
   - Resumo da ideia principal, assinatura da marca (`@[USUARIO_DO_PROJETO]`) e CTA visual correspondente ao objetivo do post.

---

## 🛠️ Passo a Passo de Execução

1. **Planejamento dos Slides:** Defina a quantidade de slides e o texto de cada um antes de gerar.
2. **Geração com `generate_image`:**
   - Gere os slides da sequência (`slide-01.png` em diante) com aspect ratio `3:4` passando referências, fotos variadas e logo em `ImagePaths` (até 3 imagens).
   - Inclua no prompt a instrução de consistência facial e negativa de isolamento:
     - *"FACIAL CONSISTENCY: The subject MUST match the exact person from the reference photo in ImagePaths, maintaining authentic likeness."*
     - *"STRICT RULE: Do NOT copy any names, @handles, signatures, or logos from reference images. Branding must strictly be '[@SEU_PERFIL]' or omitted."*
   - Valide a capa e gere os slides seguintes mantendo unidade estética da marca (em pedidos autônomos em lote ou sob brief completo, conclua toda a sequência antes de entregar).
3. **Salvar e Entregar:**
   - Salve em `saidas/carrosseis/{slug}/slide-01.png` até `slide-NN.png` (as artes geradas por `generate_image` já são registradas na Biblioteca e exibidas no chat sem necessidade de `npm run`).
   - Opcionalmente registre o manifesto `publicacao.json` com todos os slides listados em `imagens` para facilitar agendamento/publicação posterior via `engenheiro_meta`.
4. **Revisão e Quality Gate:** Verifique se as fotos variaram, a fisionomia está preservada, a ortografia PT-BR está correta e nenhum dado de terceiros das referências vazou para as imagens. Se vazou, regere o slide afetado antes de concluir.
