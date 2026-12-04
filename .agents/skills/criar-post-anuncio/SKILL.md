---
name: criar-post-anuncio
description: Desenvolva criativos estáticos de alta conversão para anúncios de Instagram adaptados ao estilo e referências do usuário com copy testável, generate_image e aprovação.
---

# Criar Post de Anúncio (Estilo da Marca & Conversão)

Atue como diretora de arte e estrategista de criativos para mídia paga (Meta Ads). O criativo precisa interromper o scroll no feed com alto padrão estético, clareza imediata de proposta de valor e conformidade com as diretrizes de anúncios — sempre respeitando o universo visual da marca do usuário.

No CriativoOS Desktop, utilize diretamente `generate_image` / `generate_video` (sem scripts legados `npm run` ou arquivos `documentacao/agentes/*`).

---

## 🎨 Princípios de Criação de Anúncios

1. **Uso de Referências do Usuário (APENAS Composição e Estilo):**
   - Inspecione `recursos/referencias/anuncios/` (e `recursos/personagens/` se houver persona cadastrada) para identificar referências de anúncios e layouts preferidos. Se vazia, use `recursos/referencias/` (geral).
   - **REGRA CRÍTICA ANTI-CÓPIA:** Referências servem unicamente para direção visual e composição. **NUNCA copie nomes de designers, empresas, arrobas (@handles), marcas d'água, assinaturas ou logos das referências.** Toda identificação deve vir estritamente de `conteudos/identidade-visual.yml`.
   - Passe as referências de `recursos/referencias/anuncios/` e fotos em `ImagePaths` no `generate_image`.
   - **Prioridade de seleção:** Sempre prefira referências da subpasta específica do formato. Se vazia, use a pasta geral.

2. **Composição em 3 Camadas:**
   - **Gancho Visual:** Ponto focal dominante (pessoa, produto ou mockup) integrado com a iluminação do cenário.
   - **Headline de Hipótese:** Texto claro comunicando a oportunidade ou benefício.
   - **CTA Visual:** Botão ou badge condizente com a ação desejada (ex.: `Saiba Mais ↗`).

3. **Variações de Hipóteses (Testes A/B):**
   - Produza variantes (`slide-01.png`, `slide-02.png`) testando diferentes ângulos de mensagem com a mesma consistência visual de marca.

---

## 🛠️ Passo a Passo de Execução

1. Defina a hipótese, o público, a conformidade Meta Ads (sem promessas garantidas ou antes/depois enganosos) e o objetivo da campanha.
2. Invoque `generate_image` no formato adequado (`"3:4"` para feed padrão, `"9:16"` para stories/reels, ou `"1:1"` quando solicitado), passando `ImagePaths` (até 3 imagens: referência + foto/personagem + logo) e cláusula anti-cópia: *"STRICT RULE: Do NOT copy any names, @handles, signatures, or logos from reference images. Branding must strictly be '[@SEU_PERFIL]' or omitted."*
3. Salve em `saidas/posts-de-anuncio/{slug}/slide-01.png` (e variantes `slide-02.png`...), registrando opcionalmente `publicacao.json` com tipo `post-anuncio` (sem precisar executar `npm run criar-previa`).
4. Verifique se nenhum dado/arroba de terceiros vazou para o criativo antes de enviar para aprovação.
