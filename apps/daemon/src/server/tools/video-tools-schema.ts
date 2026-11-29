import type { ToolDefinition } from "@criativo/contracts";

export const VIDEO_STUDIO_TOOLS_SCHEMA: ToolDefinition[] = [
  {
    name: "exec_remotion_render",
    description:
      "Renderiza um vídeo MP4 1080x1920 a 30fps usando o projeto Remotion gerenciado do CriativoOS (composições ReelsFaceless/FacelessReels ou ReelsTalkingHead/TalkingHeadReels), salvando em saidas/videos/.",
    parameters: {
      type: "object",
      properties: {
        composicao: {
          type: "string",
          enum: ["ReelsFaceless", "ReelsTalkingHead", "FacelessReels", "TalkingHeadReels"],
          description: "Composição Remotion alvo.",
        },
        audio_path: {
          type: "string",
          description: "Caminho do áudio/locução principal ou vídeo base.",
        },
        legendas_srt_path: {
          type: "string",
          description: "Caminho opcional do arquivo de legendas .srt.",
        },
        output_path: {
          type: "string",
          description: "Caminho de saída do MP4 (padrão em saidas/videos/).",
        },
        props: {
          type: "object",
          description: "Propriedades JSON da composição (scenes, infographics, subtitlesWords, brandHighlightColor, zoomMoments, brolls, backgroundMusicUrl).",
        },
        background: {
          type: "boolean",
          description: "Se true, executa o render em segundo plano gerenciado pelo CriativoOS e acorda automaticamente o agente nesta conversa quando o MP4 finalizar.",
        },
        on_complete_instruction: {
          type: "string",
          description: "Instrução do próximo passo a executar automaticamente quando o render em background terminar (usada quando background=true).",
        },
      },
      required: ["composicao", "audio_path"],
    },
  },
  {
    name: "video_inspect_and_silences",
    description:
      "Inspeciona um arquivo de vídeo/áudio com ffprobe (duração, resolução, fps, streams) e detecta intervalos de silêncio/pausas com ffmpeg silencedetect. Aceita arquivos do workspace ou de Pastas Autorizadas (mesmo >100 MB).",
    parameters: {
      type: "object",
      properties: {
        input_path: {
          type: "string",
          description: "Caminho relativo no workspace ou caminho absoluto dentro de Pastas Autorizadas.",
        },
        noise_db: {
          type: "number",
          description: "Limiar de silêncio em dB (padrão -32).",
        },
        min_silence_duration: {
          type: "number",
          description: "Duração mínima da pausa em segundos (padrão 0.45).",
        },
      },
      required: ["input_path"],
    },
  },
  {
    name: "video_transcribe_words",
    description:
      "Extrai áudio do vídeo e transcreve com timestamps palavra-por-palavra (Groq Whisper via Cofre ou fallback local) para legendas karaokê e detecção de cortes.",
    parameters: {
      type: "object",
      properties: {
        input_path: {
          type: "string",
          description: "Caminho relativo no workspace ou caminho absoluto em Pastas Autorizadas.",
        },
        language: {
          type: "string",
          description: "Código de idioma opcional (ex.: 'pt').",
        },
      },
      required: ["input_path"],
    },
  },
  {
    name: "exec_ffmpeg_edit",
    description:
      "Edita e renderiza vídeo MP4 via FFmpeg local sem shell injection (corta pausas, aplica aspecto, queima legendas e mixa trilha) ou extrai o último frame em PNG (operation='extract_last_frame' com -sseof -0.1) para continuidade entre cenas.",
    parameters: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["edit_video", "extract_last_frame"],
          description:
            "Operação desejada: 'edit_video' (padrão, renderiza MP4) ou 'extract_last_frame' (extrai o último frame PNG em saidas/artes/ usando -sseof -0.1).",
        },
        input_path: {
          type: "string",
          description: "Caminho do vídeo bruto (workspace ou Pasta Autorizada).",
        },
        output_filename: {
          type: "string",
          description:
            "Nome opcional do arquivo de saída (.mp4 em saidas/videos/ ou .png em saidas/artes/ quando operation='extract_last_frame').",
        },
        keep_segments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              start: { type: "number" },
              end: { type: "number" },
            },
            required: ["start", "end"],
          },
          description: "Trechos [start, end] em segundos a manter após remover pausas/erros.",
        },
        subtitles_path: {
          type: "string",
          description: "Caminho opcional para arquivo .ass (karaokê) ou .srt.",
        },
        background_music_path: {
          type: "string",
          description: "Caminho opcional para trilha sonora em loop.",
        },
        music_volume: {
          type: "number",
          description: "Volume da trilha (0.02 a 1.0, padrão 0.12).",
        },
        aspect: {
          type: "string",
          enum: ["9:16", "16:9", "1:1", "original"],
          description: "Proporção de saída (padrão original).",
        },
        background: {
          type: "boolean",
          description: "Se true, executa a renderização em segundo plano gerenciado pelo CriativoOS e acorda automaticamente o agente nesta conversa quando o MP4 finalizar.",
        },
        on_complete_instruction: {
          type: "string",
          description: "Instrução do próximo passo a executar automaticamente quando o render em background terminar (usada quando background=true).",
        },
      },
      required: ["input_path"],
    },
  },
  {
    name: "list_video_techniques",
    description:
      "Consulta o catálogo nativo com 39 técnicas cinematográficas ('camera', 'product', 'transition', 'image') e retorna uso recomendado, requisitos e prompt_tecnica em inglês para aplicar 1 técnica por cena.",
    parameters: {
      type: "object",
      properties: {
        categoria: {
          type: "string",
          enum: ["camera", "product", "transition", "image"],
          description: "Categoria opcional para filtrar técnicas cinematográficas.",
        },
        busca: {
          type: "string",
          description: "Termo opcional para buscar por id, nome ou caso de uso.",
        },
      },
    },
  },
];
