// Roteiro de vídeo curto (15–30 s) a partir SOMENTE dos dados reais do produto.
// A IA escreve; este módulo verifica. Roteiro que inventa números, depoimentos
// ou promessas é recusado antes de chegar ao banco.

export interface FatosProduto {
  nome: string;
  plataforma: string;
  preco_centavos: number | null;
  categoria: string | null;
  descricao: string | null;   // texto da loja/API ou digitado pelo usuário
  loja: string | null;
  avaliacao: number | null;
  vendas_informadas: number | null;
}

export interface RoteiroGerado {
  titulo: string;
  gancho: string;
  corpo: string;
  chamada_acao: string;
  descricao: string;
  hashtags: string[];
}

export interface Verificacao {
  erros: string[];
  avisos: string[];
  duracao_estimada_segundos: number;
  palavras: number;
}

export const VERSAO_PROMPT = "roteiro-1.0";
export const PALAVRAS_POR_SEGUNDO = 2.5; // fala natural em pt-BR (~150 palavras/min)
export const DURACAO_MIN = 15;
export const DURACAO_MAX = 30;
export const AVISO_AFILIADO = "Link de afiliado: posso receber comissão pelas compras feitas por ele.";

export function precoBR(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function montarPrompt(f: FatosProduto, duracaoAlvo = 25, feedback: string[] = []): string {
  const alvo = Math.min(Math.max(Math.round(duracaoAlvo), DURACAO_MIN), DURACAO_MAX);
  const palavras = Math.round(alvo * PALAVRAS_POR_SEGUNDO);
  const fatos: string[] = [`Nome: ${f.nome}`, `Plataforma: ${f.plataforma}`];
  if (f.preco_centavos !== null) fatos.push(`Preço informado pela loja: R$ ${precoBR(f.preco_centavos)}`);
  if (f.categoria) fatos.push(`Categoria: ${f.categoria}`);
  if (f.loja) fatos.push(`Loja: ${f.loja}`);
  if (f.descricao) fatos.push(`Descrição oficial: ${f.descricao.slice(0, 1500)}`);
  if (f.avaliacao !== null) fatos.push(`Nota média informada pela plataforma: ${f.avaliacao.toLocaleString("pt-BR")}`);

  return [
    "Você escreve roteiros de vídeos curtos verticais em português do Brasil para divulgar produtos como afiliado.",
    "",
    "FATOS DO PRODUTO (a única fonte de informação permitida):",
    ...fatos.map((x) => `- ${x}`),
    "",
    "REGRAS OBRIGATÓRIAS:",
    `- Texto falado (gancho + corpo + chamada) com cerca de ${palavras} palavras, para ${alvo} segundos de narração.`,
    "- Use somente os fatos acima. Não invente características, medidas, materiais, benefícios, resultados, prazos, brindes ou descontos.",
    "- Não escreva nenhum número que não esteja nos fatos.",
    "- Não finja experiência pessoal: nada de 'eu usei', 'testei', 'comprei', 'minha experiência', depoimentos ou opiniões de clientes.",
    "- Não use promessas absolutas ou de saúde: 'garantido', 'milagroso', 'cura', 'o melhor do mundo', '100%'.",
    "- Não mencione avaliações, estrelas ou quantidade de vendas, a menos que estejam nos fatos.",
    "- Tom: claro, animado e honesto. Frases curtas, uma ideia por frase.",
    "- Chamada para ação neutra, por exemplo: 'Confira os detalhes no link.'",
    "- Título com até 80 caracteres. Descrição com até 300 caracteres, sem hashtags.",
    "- De 3 a 6 hashtags relevantes ao produto e à categoria, sem acentos e sem espaços.",
    ...(feedback.length ? ["", "CORRIJA OS PROBLEMAS DA TENTATIVA ANTERIOR:", ...feedback.map((x) => `- ${x}`)] : []),
    "",
    "Responda APENAS com um JSON válido, sem comentários, neste formato:",
    '{"titulo":"...","gancho":"...","corpo":"...","chamada_acao":"...","descricao":"...","hashtags":["#..."]}',
  ].join("\n");
}

/** Extrai o JSON da resposta (tolera cercas ```json). */
export function interpretarResposta(texto: string): RoteiroGerado {
  const limpo = texto.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const ini = limpo.indexOf("{"), fim = limpo.lastIndexOf("}");
  if (ini < 0 || fim <= ini) throw new Error("A IA não devolveu um JSON.");
  const o = JSON.parse(limpo.slice(ini, fim + 1)) as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string).trim() : "");
  const tags = Array.isArray(o.hashtags) ? o.hashtags.map(String) : [];
  return {
    titulo: s("titulo"), gancho: s("gancho"), corpo: s("corpo"), chamada_acao: s("chamada_acao"),
    descricao: s("descricao"), hashtags: tags,
  };
}

export function normalizarHashtags(tags: string[]): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const limpa = t.normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (limpa.length < 2 || limpa.length > 30 || vistos.has(limpa)) continue;
    vistos.add(limpa);
    out.push(`#${limpa}`);
    if (out.length === 6) break;
  }
  return out;
}

export function textoFalado(r: Pick<RoteiroGerado, "gancho" | "corpo" | "chamada_acao">): string {
  return [r.gancho, r.corpo, r.chamada_acao].map((x) => x.trim()).filter(Boolean).join(" ");
}

export function contarPalavras(t: string): number {
  return (t.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/** Números permitidos: os que aparecem nos fatos (inclusive o preço formatado). */
function numerosPermitidos(f: FatosProduto): Set<string> {
  const fontes = [f.nome, f.descricao ?? "", f.categoria ?? "", f.loja ?? ""];
  if (f.preco_centavos !== null) {
    const p = precoBR(f.preco_centavos);
    fontes.push(p, p.replace(",00", ""), String(Math.floor(f.preco_centavos / 100)));
  }
  if (f.avaliacao !== null) fontes.push(String(f.avaliacao), f.avaliacao.toLocaleString("pt-BR"));
  if (f.vendas_informadas !== null) fontes.push(String(f.vendas_informadas));
  const set = new Set<string>();
  for (const t of fontes) for (const n of t.match(/\d+(?:[.,]\d+)*/g) ?? []) {
    set.add(n);
    for (const parte of n.split(/[.,]/)) set.add(parte);
  }
  return set;
}

const PROIBIDOS: [RegExp, string][] = [
  [/\b(eu|a gente)\s+(j[aá]\s+)?(usei|uso|testei|comprei|amei|adorei|recomendo)\b/i, "experiência pessoal inventada"],
  [/\bminha experi[eê]ncia\b|\btestad[oa]s?\s+por\s+mim\b/i, "experiência pessoal inventada"],
  [/\b(clientes|compradores|pessoas)\s+(dizem|amam|aprovam|elogiam)\b/i, "depoimento de clientes"],
  [/\bgarantid[oa]s?\b|\b100\s*%|\bmilagr|\bcura(r|m)?\b|\bemagrec/i, "promessa absoluta ou de saúde"],
  [/\bo\s+melhor\s+d[oa]\s+(mundo|brasil|mercado|planeta)\b/i, "superlativo sem comprovação"],
  // \b do JavaScript não reconhece letras acentuadas: usar lookbehind Unicode.
  [/(?<!\p{L})[uú]ltimas?\s+unidades(?!\p{L})|(?<!\p{L})s[oó]\s+hoje(?!\p{L})|(?<!\p{L})acaba\s+hoje(?!\p{L})/iu,
    "urgência ou escassez não informada"],
];

export function verificarRoteiro(r: RoteiroGerado, f: FatosProduto): Verificacao {
  const erros: string[] = [], avisos: string[] = [];
  const falado = textoFalado(r);
  const tudo = `${r.titulo} ${falado} ${r.descricao}`;
  const palavras = contarPalavras(falado);
  const duracao = Math.round((palavras / PALAVRAS_POR_SEGUNDO) * 10) / 10;

  if (!r.gancho || !r.corpo || !r.chamada_acao) erros.push("Roteiro incompleto (gancho, corpo e chamada são obrigatórios).");
  if (duracao < DURACAO_MIN) erros.push(`Fala curta demais: ~${duracao}s (mínimo ${DURACAO_MIN}s). Escreva mais, sem inventar fatos.`);
  if (duracao > DURACAO_MAX) erros.push(`Fala longa demais: ~${duracao}s (máximo ${DURACAO_MAX}s). Encurte.`);
  if (r.titulo.length > 100) erros.push("Título com mais de 100 caracteres.");
  if (r.descricao.length > 2000) erros.push("Descrição longa demais.");

  for (const [re, motivo] of PROIBIDOS) {
    const m = tudo.match(re);
    if (m) erros.push(`Trecho proibido (${motivo}): "${m[0]}".`);
  }
  if (f.avaliacao === null && /\b(estrelas?|avalia[cç](ão|ões)|nota\s+m[eé]dia)\b/i.test(tudo)) {
    erros.push("Menciona avaliações sem que a plataforma tenha informado nota.");
  }
  if (f.vendas_informadas === null && /\b(vendid[oa]s|mais\s+vendid)/i.test(tudo)) {
    erros.push("Menciona vendas sem dado informado pela plataforma.");
  }
  const permitidos = numerosPermitidos(f);
  const inventados = [...new Set(tudo.match(/\d+(?:[.,]\d+)*/g) ?? [])].filter((n) => !permitidos.has(n));
  if (inventados.length) erros.push(`Números que não estão nos dados do produto: ${inventados.join(", ")}.`);

  if (normalizarHashtags(r.hashtags).length < 3) avisos.push("Menos de 3 hashtags válidas.");
  if (f.preco_centavos !== null && !falado.includes(precoBR(f.preco_centavos).split(",")[0])) {
    avisos.push("O preço não foi citado (opcional).");
  }
  return { erros, avisos, duracao_estimada_segundos: duracao, palavras };
}

/** Descrição final: texto da IA + aviso de link de afiliado (transparência). */
export function descricaoFinal(r: RoteiroGerado): string {
  const base = r.descricao.trim().slice(0, 1800);
  return base ? `${base}\n\n${AVISO_AFILIADO}` : AVISO_AFILIADO;
}
