// Adaptador Google Gemini (plano gratuito) via Interactions API:
// POST https://generativelanguage.googleapis.com/v1beta/interactions
// Texto: steps[].content[] do tipo "text". Voz: conteúdo "audio" em base64
// (WAV 24 kHz, mono, 16-bit). Modelos configuráveis por variável de ambiente.
import { ErroProvedorIA, type ProvedorTexto, type ProvedorVoz, type ResultadoTexto,
  type ResultadoVoz } from "./provedores.ts";

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const MODELO_TEXTO_PADRAO = "gemini-3.1-flash-lite";
export const MODELO_VOZ_PADRAO = "gemini-3.1-flash-tts-preview";
export const VOZ_PADRAO = "Kore";

export const VOZES_GEMINI = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
  "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi",
  "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird",
  "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];

type Conteudo = { type?: string; text?: string; data?: string; mime_type?: string };
type Passo = { type?: string; content?: Conteudo[] };

/** Junta os conteúdos de saída do modelo de um tipo ("text" ou "audio"). */
export function extrairSaida(resposta: unknown, tipo: "text" | "audio"): Conteudo[] {
  const passos = (resposta as { steps?: Passo[] })?.steps;
  if (!Array.isArray(passos)) return [];
  return passos.filter((p) => p?.type === "model_output")
    .flatMap((p) => Array.isArray(p.content) ? p.content : [])
    .filter((c) => c?.type === tipo);
}

function base64ParaBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function lerUso(resposta: unknown): { entrada: number | null; saida: number | null } {
  const u = (resposta as { usage?: Record<string, unknown> })?.usage ?? {};
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { entrada: n(u.total_input_tokens ?? u.input_tokens), saida: n(u.total_output_tokens ?? u.output_tokens) };
}

async function chamar(chave: string, corpo: unknown, fetchFn: typeof fetch): Promise<unknown> {
  let resp: Response;
  try {
    resp = await fetchFn(GEMINI_URL, {
      method: "POST",
      headers: { "x-goog-api-key": chave, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new ErroProvedorIA("gemini", "Não foi possível contatar o Gemini.", true);
  }
  if (!resp.ok) {
    const detalhe = (await resp.text().catch(() => "")).slice(0, 300);
    if (resp.status === 429) {
      throw new ErroProvedorIA("gemini", "Limite gratuito do Gemini atingido. Tente mais tarde (a cota diária renova à meia-noite do horário do Pacífico).", true, 429);
    }
    if (resp.status === 401 || resp.status === 403) {
      throw new ErroProvedorIA("gemini", "Chave do Gemini inválida ou sem permissão.", false, resp.status);
    }
    throw new ErroProvedorIA("gemini", `Gemini respondeu HTTP ${resp.status}: ${detalhe}`, resp.status >= 500, resp.status);
  }
  return await resp.json();
}

export function criarGeminiTexto(chave: string, modelo = MODELO_TEXTO_PADRAO, fetchFn: typeof fetch = fetch): ProvedorTexto {
  return {
    nome: "gemini",
    async gerarTexto(prompt: string): Promise<ResultadoTexto> {
      const json = await chamar(chave, {
        model: modelo,
        input: [{ type: "user_input", content: [{ type: "text", text: prompt }] }],
      }, fetchFn);
      const texto = extrairSaida(json, "text").map((c) => c.text ?? "").join("").trim();
      if (!texto) throw new ErroProvedorIA("gemini", "O Gemini não devolveu texto.", true);
      const uso = lerUso(json);
      return { texto, modelo, tokensEntrada: uso.entrada, tokensSaida: uso.saida };
    },
  };
}

export function criarGeminiVoz(chave: string, modelo = MODELO_VOZ_PADRAO, fetchFn: typeof fetch = fetch): ProvedorVoz {
  return {
    nome: "gemini",
    async sintetizar(texto: string, opcoes: { voz?: string; estilo?: string }): Promise<ResultadoVoz> {
      const voz = opcoes.voz && VOZES_GEMINI.includes(opcoes.voz) ? opcoes.voz : VOZ_PADRAO;
      const conteudo: Record<string, unknown> = { type: "text", text: texto };
      if (opcoes.estilo) conteudo.annotations = [{ type: "speech_metadata", style: opcoes.estilo.slice(0, 200) }];
      const json = await chamar(chave, {
        model: modelo,
        input: [{ type: "user_input", content: [conteudo] }],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice: voz }] },
      }, fetchFn);
      const audio = extrairSaida(json, "audio").at(-1);
      if (!audio?.data) throw new ErroProvedorIA("gemini", "O Gemini não devolveu áudio.", true);
      return { wav: base64ParaBytes(audio.data), modelo, voz };
    },
  };
}
