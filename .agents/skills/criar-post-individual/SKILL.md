---
name: criar-post-individual
description: Crie posts individuais premium para Instagram (1080x1350) adaptados fielmente ao estilo, cores e referências do usuário usando generate_image do Antigravity, fotos reais, logos, preview mobile e aprovação.
---

# Criar Post Individual (Estilo Próprio do Usuário)

Atue como diretora de arte e designer especializada em traduzir a identidade única de cada marca em publicações visuais de alto impacto. **Não existe um estilo pré-definido:** a estética da arte é moldada pelas referências, cores e design system fornecidos pelo usuário.

No CriativoOS Desktop, as diretrizes operacionais e visuais já vêm no contexto vivo; NÃO procure arquivos legados nem execute scripts `npm run` — invoque `generate_image` diretamente.

---

## 🎨 Como Definir a Direção de Arte da Peça

1. **Decisão Inteligente do Ponto Focal (Foto vs Tipográfico vs Infográfico vs Híbrido):**
   - **Se o conteúdo for provocação/manifesto/frase forte:** Use `ponto_focal: "tipografico_puro"`. Foque em tipografia dominante e texturas de fundo da marca (use foto apenas se o briefing pedir composição híbrida).
   - **Se o conteúdo for método/processo/comparativo:** Use `ponto_focal: "diagrama_infografico"`. Foque em caixas, nós e fluxo estruturado (evite distrações visuais que prejudiquem a leitura).
   - **Se o conteúdo for história pessoal/autoridade/convite direto:** Use `ponto_focal: "foto_autoral"`. Selecione uma foto adequada em `recursos/fotos/` ou `recursos/personagens/` e inclua em `ImagePaths`.
   - **Se o conteúdo for software/tecnologia:** Use `ponto_focal: "mockup_cenario"`.

2. **Inspecione as Referências do Usuário (APENAS Estilo e Composição):**
   - Abra e analise as imagens em `recursos/referencias/individual/` (referências específicas para posts individuais). Se vazia, use `recursos/referencias/` (geral).
   - Identifique a atmosfera: é clean/minimalista? É acolhedora/quente? É luxuosa/sóbria? É vibrante/pop? É técnica/moderna?
   - Observe como os textos, fotos e elementos gráficos são distribuídos nas referências do usuário.
   - **REGRA CRÍTICA ANTI-CÓPIA:** Referências servem exclusivamente para direção artística. **NUNCA copie nomes de pessoas, marcas, designers, @handles, assinaturas, logos ou textos das referências.** A única identidade permitida na arte é a do usuário atual (`conteudos/identidade-visual.yml`).

3. **Inspecione as Cores e Fontes da Marca:**
   - Leia `conteudos/identidade-visual.yml` e `recursos/brand/tokens.css`.
   - Use as cores da marca (fundo, texto, destaque, acento) no prompt.

4. **Uso de `ImagePaths` (máx. 3 imagens):**
   - Para posts com foto: passe a referência estética de `recursos/referencias/individual/`, a foto selecionada de `recursos/fotos/` e o logo oficial de `recursos/logos/` (se houver).
   - Para posts tipográficos/diagramas: passe **apenas a referência estética de layout** de `recursos/referencias/individual/` e o logo oficial (sem foto de pessoa).
   - **Prioridade de seleção:** Sempre prefira referências da subpasta específica do formato. Se vazia, use a pasta geral.

---

## 📐 Princípios Universais de Composição

Independentemente do nicho e estilo escolhido:

- **Hierarquia Visual:** Título/headline com destaque claro, subtítulo curto de apoio e identificação sutil da marca ou autor (`@[USUARIO_DO_PROJETO]`).
- **Consistência Facial e Integração Fotográfica:** Ao gerar o sujeito na cena, instrua o gerador a preservar fielmente o rosto da pessoa de `ImagePaths` (`SUBJECT / FACIAL CONSISTENCY`), adaptando iluminação e sombras ao cenário.
- **Textos Curtos na Imagem:** Máximo de 8 a 15 palavras na arte para manter a legibilidade no smartphone e fidelidade ortográfica em português. Detalhes e método ficam na **legenda**.
- **Margens Seguras:** Mantenha 10% de margem livre em todas as bordas para evitar cortes no feed e nos diferentes dispositivos.

---

## 🛠️ Passo a Passo de Execução

1. **Briefing & Copy:**
   - Defina a headline central, o apoio visual e escreva a legenda persuasiva completa.
2. **Geração via `generate_image`:**
   - `AspectRatio`: `"3:4"` (1080×1350).
   - `ImagePaths`: `["recursos/referencias/ref-usuario.jpg", "recursos/fotos/foto-selecionada.jpg", "recursos/logos/logo.png"]`.
   - `Prompt`: Descreva a composição baseando-se no estilo das referências, cores da marca e preservação facial do sujeito.
   - **Cláusulas Obrigatórias no Prompt**:
     - *Anti-Cópia*: *"STRICT RULE: Do NOT copy any names, @handles, watermarks, signatures, or logos from reference images. Branding must strictly be '@[USUARIO_DO_PROJETO]' or omitted."*
     - *Consistência Facial*: *"FACIAL CONSISTENCY: The subject MUST be the exact person from the reference photo, preserving their facial structure, features, and authentic likeness seamlessly in the scene."*
3. **Salvar e Visualizar:**
   - A ferramenta `generate_image` já salva a arte em `saidas/artes/`, exibe automaticamente no chat e registra na Biblioteca (sem precisar executar `npm run criar-previa` ou `npm run atualizar-vitrine`).
4. **Revisão e Quality Gate:** Confirme que a foto variou, a fisionomia está autêntica e nenhum dado/arroba de terceiros vazou para a arte antes de avançar.
5. **Aprovação:**
   - Envie as artes finais no chat para aprovação do usuário (use `attach_files_to_response` apenas se tiver descartado tentativas e quiser filtrar um subconjunto específico).
