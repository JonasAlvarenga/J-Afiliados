// Escolhe o provedor pelas variáveis de ambiente (secrets das Edge Functions).
// IA_PROVEDOR_TEXTO / IA_PROVEDOR_VOZ: hoje só "gemini". Novos adaptadores entram aqui.
import { criarGeminiTexto, criarGeminiVoz, MODELO_TEXTO_PADRAO, MODELO_VOZ_PADRAO } from "./gemini.ts";
import { ErroProvedorIA, type ProvedorTexto, type ProvedorVoz } from "./provedores.ts";

type LerEnv = (nome: string) => string | undefined;

function chaveGemini(env: LerEnv): string {
  const chave = env("GEMINI_API_KEY");
  if (!chave) throw new ErroProvedorIA("config", "GEMINI_API_KEY não configurada nos secrets das Edge Functions.", false);
  return chave;
}

export function provedorTexto(env: LerEnv): ProvedorTexto {
  const nome = env("IA_PROVEDOR_TEXTO") ?? "gemini";
  if (nome === "gemini") return criarGeminiTexto(chaveGemini(env), env("GEMINI_MODELO_TEXTO") ?? MODELO_TEXTO_PADRAO);
  throw new ErroProvedorIA("config", `Provedor de texto desconhecido: ${nome}`, false);
}

export function provedorVoz(env: LerEnv): ProvedorVoz {
  const nome = env("IA_PROVEDOR_VOZ") ?? "gemini";
  if (nome === "gemini") return criarGeminiVoz(chaveGemini(env), env("GEMINI_MODELO_VOZ") ?? MODELO_VOZ_PADRAO);
  throw new ErroProvedorIA("config", `Provedor de voz desconhecido: ${nome}`, false);
}
