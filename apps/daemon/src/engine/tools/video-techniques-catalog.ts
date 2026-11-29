export type VideoTechniqueCategory = "camera" | "product" | "transition" | "image";

export interface VideoTechnique {
  id: string;
  categoria: VideoTechniqueCategory;
  nome_pt: string;
  quando_usar: string;
  requisitos?: string;
  prompt_tecnica: string;
}

export interface QueryVideoTechniquesInput {
  categoria?: string;
  busca?: string;
}

export interface QueryVideoTechniquesResult {
  total: number;
  categoria: VideoTechniqueCategory | "todas";
  tecnicas: VideoTechnique[];
}

const VALID_CATEGORIES = new Set<VideoTechniqueCategory>(["camera", "product", "transition", "image"]);

function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/**
 * Catálogo nativo com as 39 técnicas cinematográficas de câmera, produto, transição e imagem.
 * Regra operacional: aplicar apenas 1 técnica de movimento por cena para evitar conflito de câmera.
 */
export const VIDEO_TECHNIQUES_CATALOG: readonly VideoTechnique[] = [
  // camera (14)
  { id: "dolly-zoom", categoria: "camera", nome_pt: "Dolly Zoom (Vertigo)",
    quando_usar: "Criar tensão psicológica ou choque de revelação mantendo o sujeito no mesmo tamanho enquanto o fundo estica.",
    prompt_tecnica: "Dolly zoom: the camera tracks backward while zooming in, the subject stays the same size in frame while the background stretches away behind them." },
  { id: "snap-zoom-eyes", categoria: "camera", nome_pt: "Snap Zoom nos Olhos",
    quando_usar: "Gerar choque imediato de gancho cortando de plano médio direto para close extremo nos olhos com foco cravado.",
    prompt_tecnica: "Sudden snap zoom from a medium shot straight into an extreme close-up of the eyes, ending perfectly sharp." },
  { id: "crash-zoom", categoria: "camera", nome_pt: "Crash Zoom",
    quando_usar: "Enfatizar impacto repentino, reação forte ou entrada de gancho energético nos primeiros segundos.",
    prompt_tecnica: "Aggressive crash zoom toward the subject that stops abruptly with a slight impact shake." },
  { id: "orbit-360", categoria: "camera", nome_pt: "Órbita 360° (Bullet-Time)",
    quando_usar: "Mostrar tridimensionalidade total com a câmera girando 360° em torno do sujeito congelado.",
    prompt_tecnica: "The camera orbits a full 360 degrees around the subject at constant height while the subject stays frozen in place, bullet-time style." },
  { id: "frozen-time", categoria: "camera", nome_pt: "Tempo Congelado",
    quando_usar: "Destacar gotas, tecidos ou partículas suspensas no ar enquanto a câmera desliza pela cena.",
    prompt_tecnica: "Time is frozen: droplets, debris and fabric hang motionless in the air while the camera glides slowly through the scene." },
  { id: "speed-ramp", categoria: "camera", nome_pt: "Speed Ramp",
    quando_usar: "Dar ritmo dinâmico em plano único alternando câmera lenta, aceleração e câmera lenta sem cortes.",
    prompt_tecnica: "One continuous shot with a speed ramp: slow motion, a burst of fast motion, then slow motion again, no cuts." },
  { id: "fpv-flythrough", categoria: "camera", nome_pt: "Voo FPV Contínuo",
    quando_usar: "Abrir cenas de ação, arquitetura ou eventos com imersão rápida desviando de obstáculos.",
    prompt_tecnica: "FPV drone shot flying fast and low, weaving between obstacles in a single continuous take." },
  { id: "pull-back-reveal", categoria: "camera", nome_pt: "Afastamento Revelador (Pull-Back)",
    quando_usar: "Revelar contexto e escala real recuando de um detalhe fechado até um plano aberto amplo.",
    prompt_tecnica: "The camera pulls straight back from a close-up to a very wide shot, revealing the true scale of the surroundings." },
  { id: "static", categoria: "camera", nome_pt: "Câmera Fixa em Tripé",
    quando_usar: "Falas diretas, talking head ou demonstrações que exigem estabilidade total sem movimento de câmera.",
    prompt_tecnica: "Locked-off static camera on a tripod, no camera movement, no cuts, a single framing for the whole shot." },
  { id: "handheld", categoria: "camera", nome_pt: "Câmera na Mão Documental",
    quando_usar: "Passar autenticidade, estilo UGC ou sensação observacional realista com leve vibração orgânica.",
    prompt_tecnica: "Handheld documentary camera with subtle natural shake and small reframing, observational feel." },
  { id: "lateral-track", categoria: "camera", nome_pt: "Travelling Lateral",
    quando_usar: "Acompanhar deslocamento paralelo criando profundidade por paralaxe com elementos em primeiro plano.",
    prompt_tecnica: "The camera tracks sideways parallel to the subject at a steady pace, foreground elements sliding past for parallax." },
  { id: "crane-up", categoria: "camera", nome_pt: "Subida de Grua (Crane Up)",
    quando_usar: "Encerrar ou abrir sequência elevando o ponto de vista do nível dos olhos para plano alto amplo.",
    prompt_tecnica: "The camera cranes smoothly upward from eye level to a high angle, opening the scene from above." },
  { id: "top-down", categoria: "camera", nome_pt: "Plano Zenital (Top-Down)",
    quando_usar: "Enquadramentos perpendiculares de cima para baixo sobre mesa, bancada, unboxing ou composição geométrica.",
    prompt_tecnica: "Strict top-down overhead shot, camera pointing straight down, perfectly perpendicular to the surface." },
  { id: "zoom-out-to-space", categoria: "camera", nome_pt: "Zoom Out até o Espaço",
    quando_usar: "Transição épica de escala global partindo do sujeito até atravessar nuvens e exibir a Terra.",
    prompt_tecnica: "One continuous pull-back that starts on the subject and rises through the clouds until the whole Earth is visible from space." },

  // product (8)
  { id: "hero-rotation", categoria: "product", nome_pt: "Rotação Hero de Produto",
    quando_usar: "Apresentar produto em destaque premium sobre pedestal escuro com recorte de luz e rótulo intacto.",
    requisitos: "1 foto real do produto em imagens_referencia (ou modo Elementos no Flow).",
    prompt_tecnica: "The exact product from the reference image rotates slowly on a dark studio pedestal, rim light tracing its edges, shape and label unchanged." },
  { id: "levitation", categoria: "product", nome_pt: "Levitação de Produto",
    quando_usar: "Comunicar leveza, sofisticação e valor aspiracional com o produto flutuando e girando devagar.",
    requisitos: "1 foto real do produto em imagens_referencia (ou modo Elementos no Flow).",
    prompt_tecnica: "The exact product from the reference image floats in mid-air and turns slowly, soft shadow beneath it, premium studio look." },
  { id: "liquid-splash", categoria: "product", nome_pt: "Respingo Líquido em Slow Motion",
    quando_usar: "Destacar frescor, hidratação ou energia com gotas e líquidos ao redor do produto em super câmera lenta.",
    requisitos: "1 foto real do produto em imagens_referencia (ou modo Elementos no Flow).",
    prompt_tecnica: "Liquid splashes around the product in extreme slow motion, droplets catching the light, the product stays sharp and unchanged." },
  { id: "macro-bokeh", categoria: "product", nome_pt: "Macro com Bokeh Dourado",
    quando_usar: "Valorizar textura, acabamento, vidro ou detalhes finos com profundidade rasa e brilho suave ao fundo.",
    requisitos: "1 foto real do produto em imagens_referencia (ou modo Elementos no Flow).",
    prompt_tecnica: "Extreme macro close-up gliding across the product surface, shallow depth of field, golden bokeh highlights in the background." },
  { id: "turntable", categoria: "product", nome_pt: "Base Giratória Limpa",
    quando_usar: "Exibir catálogo de e-commerce em giro uniforme 360° sobre fundo infinito neutro e luz suave.",
    requisitos: "1 foto real do produto em imagens_referencia (ou modo Elementos no Flow).",
    prompt_tecnica: "The product sits on a slowly rotating turntable, camera completely static, clean seamless backdrop, even soft light." },
  { id: "bloom", categoria: "product", nome_pt: "Desabrochar em Timelapse",
    quando_usar: "Associar o produto a ingredientes naturais, renovação ou vitalidade com flores abrindo ao redor.",
    prompt_tecnica: "Flower buds around the product open in timelapse, fresh natural light, the product stays still in the centre." },
  { id: "inner-glow", categoria: "product", nome_pt: "Brilho Interno Pulsante",
    quando_usar: "Simbolizar energia, tecnologia ou efeito ativo fazendo o produto irradiar luz de dentro para fora.",
    requisitos: "1 foto real do produto em imagens_referencia (ou modo Elementos no Flow).",
    prompt_tecnica: "The product begins to glow from within, light pulsing softly through it and spilling onto the dark surroundings." },
  { id: "talking-avatar", categoria: "product", nome_pt: "Avatar Falante (Lip Sync)",
    quando_usar: "Fazer apresentador ou avatar falar uma frase curta olhando para a lente com expressão natural.",
    requisitos: "1 retrato como first_frame e fala exata entre aspas no prompt.",
    prompt_tecnica: "The person looks into the camera and speaks the quoted line with natural facial expressions and accurate lip sync, static medium close-up." },

  // transition (8)
  { id: "whip-pan", categoria: "transition", nome_pt: "Chicote de Câmera (Whip Pan)",
    quando_usar: "Trocar de cena com energia alta usando desfoque rápido de movimento entre dois quadros definidos.",
    requisitos: "first_frame (cena inicial) e last_frame (cena final).",
    prompt_tecnica: "A fast whip pan with heavy motion blur sweeps the first scene away and lands on the final frame." },
  { id: "into-the-screen", categoria: "transition", nome_pt: "Mergulho na Tela",
    quando_usar: "Entrar por um celular, monitor ou vitrine da primeira cena até preencher todo o quadro com a segunda.",
    requisitos: "first_frame (cena com tela) e last_frame (conteúdo que preenche a tela).",
    prompt_tecnica: "The camera pushes into a screen inside the first frame until its image fills the view and becomes the final frame." },
  { id: "seamless-loop", categoria: "transition", nome_pt: "Loop Contínuo Sem Corte",
    quando_usar: "Criar vídeos curtos hipnóticos onde o final retorna exatamente ao ponto de partida sem salto visível.",
    requisitos: "Mesma imagem configurada como first_frame e last_frame.",
    prompt_tecnica: "The motion ends exactly where it started so the clip loops seamlessly with no visible seam." },
  { id: "before-after", categoria: "transition", nome_pt: "Transformação Antes e Depois",
    quando_usar: "Provar resultado visual contínuo entre estado inicial e final com câmera imóvel.",
    requisitos: "first_frame (antes) e last_frame (depois).",
    prompt_tecnica: "The first frame transforms smoothly and continuously into the final frame, camera static, a clear before-and-after change." },
  { id: "match-cut", categoria: "transition", nome_pt: "Match Cut por Morfose",
    quando_usar: "Conectar duas cenas distintas pelas formas equivalentes de objetos ou silhuetas em quadro.",
    requisitos: "first_frame e last_frame com formas geométricas compatíveis.",
    prompt_tecnica: "The main shapes of the first frame flow and morph into the matching shapes of the final frame." },
  { id: "logo-resolve", categoria: "transition", nome_pt: "Fechamento com Logotipo",
    quando_usar: "Finalizar comerciais transformando elementos da cena nas formas exatas do logotipo da marca.",
    requisitos: "Imagem do logotipo configurada como last_frame.",
    prompt_tecnica: "The elements of the scene break apart, swirl together and assemble into the logo shown in the final frame." },
  { id: "particle-dissolve", categoria: "transition", nome_pt: "Dissolução em Partículas",
    quando_usar: "Trocar de sujeito ou produto de forma mágica ou tecnológica por dispersão e reagrupamento.",
    requisitos: "first_frame (sujeito inicial) e last_frame (sujeito final).",
    prompt_tecnica: "The subject disintegrates into fine particles that drift and reassemble into the subject of the final frame." },
  { id: "axis-flip", categoria: "transition", nome_pt: "Giro no Eixo da Lente",
    quando_usar: "Mudar ambiente ou momento narrativo girando a câmera 360° sobre o eixo óptico.",
    requisitos: "first_frame e last_frame.",
    prompt_tecnica: "The camera rolls a full turn around its lens axis and settles on the final frame as the new scene." },

  // image (9)
  { id: "img-hero-shot", categoria: "image", nome_pt: "Keyframe Hero de Produto",
    quando_usar: "Preparar keyframe inicial gratuito de produto em pedestal escuro antes de animar o vídeo.",
    requisitos: "Foto do produto em imagens_referencia.",
    prompt_tecnica: "Turn this product photo into a premium studio hero shot on a dark pedestal with controlled rim lighting; keep the product identical." },
  { id: "img-white-bg", categoria: "image", nome_pt: "Fundo Branco Infinito",
    quando_usar: "Gerar still limpo estilo e-commerce com sombra suave natural preservando 100% o produto.",
    requisitos: "Foto do produto em imagens_referencia.",
    prompt_tecnica: "Place the same product on a pure white seamless background with a soft natural shadow, marketplace listing style; keep the product identical." },
  { id: "img-cleanup", categoria: "image", nome_pt: "Limpeza de Cenário",
    quando_usar: "Remover objetos soltos ou poluição visual de uma foto de referência antes de levá-la para vídeo.",
    requisitos: "Foto original em imagens_referencia.",
    prompt_tecnica: "Remove clutter and stray objects from the image; leave everything else exactly as it is." },
  { id: "img-restore", categoria: "image", nome_pt: "Restauração de Foto",
    quando_usar: "Recuperar nitidez e cores naturais de retratos antigos ou desgastados preservando traços faciais.",
    requisitos: "Foto original em imagens_referencia.",
    prompt_tecnica: "Restore this old photograph: remove scratches and dust, recover natural colour, keep every face exactly as it is." },
  { id: "img-figurine", categoria: "image", nome_pt: "Miniatura Colecionável",
    quando_usar: "Transformar pessoa real em boneco colecionável realista sobre base redonda para anúncios e conteúdos criativos.",
    requisitos: "Retrato da pessoa em imagens_referencia.",
    prompt_tecnica: "Turn the person in the photo into a detailed collectible figurine on a round display stand, on a desk, realistic product photography." },
  { id: "img-outfit", categoria: "image", nome_pt: "Troca de Figurino",
    quando_usar: "Adaptar roupa de personagem ou apresentador mantendo rosto, pose e cenário idênticos.",
    requisitos: "Retrato em imagens_referencia e descrição detalhada do figurino.",
    prompt_tecnica: "Keep the same person, face, pose and background; change only the clothing as described." },
  { id: "img-flat-lay", categoria: "image", nome_pt: "Composição Flat Lay",
    quando_usar: "Organizar itens vistos de cima com simetria limpa e iluminação suave para keyframes ou stills.",
    prompt_tecnica: "Neat flat lay of the items shot strictly from above on a clean surface, even soft light." },
  { id: "img-cinematic", categoria: "image", nome_pt: "Keyframe Cinematográfico 85mm",
    quando_usar: "Gerar quadro inicial fotorrealista com lente 85mm, bokeh curto e grão sutil antes de animar.",
    prompt_tecnica: "Cinematic film still, 85mm lens, shallow depth of field, golden hour light, subtle film grain." },
  { id: "img-insert-person", categoria: "image", nome_pt: "Inserir Pessoa em Cenário",
    quando_usar: "Compor keyframe unindo pessoa da 1ª referência ao ambiente da 2ª com luz e perspectiva coerentes.",
    requisitos: "2 imagens_referencia: 1ª foto da pessoa, 2ª foto do cenário.",
    prompt_tecnica: "Place the person from the first image into the scene from the second image with matching light and perspective; keep the face unchanged." },
];

export function findVideoTechniqueById(id: string): VideoTechnique | undefined {
  const cleanId = String(id ?? "").trim().toLowerCase();
  return VIDEO_TECHNIQUES_CATALOG.find((item) => item.id === cleanId);
}

export function queryVideoTechniques(input?: QueryVideoTechniquesInput): QueryVideoTechniquesResult {
  const rawCat = normalizeSearchText(String(input?.categoria ?? ""));
  const categoria: VideoTechniqueCategory | "todas" =
    VALID_CATEGORIES.has(rawCat as VideoTechniqueCategory) ? (rawCat as VideoTechniqueCategory) : "todas";
  const term = normalizeSearchText(String(input?.busca ?? ""));

  const tecnicas = VIDEO_TECHNIQUES_CATALOG.filter((item) => {
    if (categoria !== "todas" && item.categoria !== categoria) return false;
    if (!term) return true;
    const hay = normalizeSearchText([item.id, item.nome_pt, item.quando_usar, item.requisitos ?? "", item.prompt_tecnica].join(" "));
    return hay.includes(term);
  });

  return { total: tecnicas.length, categoria, tecnicas };
}
