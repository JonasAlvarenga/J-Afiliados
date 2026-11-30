// Pontuação de potencial comercial (0–100), transparente e só com dados reais.
// Critério sem dado é IGNORADO (não vira zero nem estimativa) e os pesos são
// redistribuídos entre os critérios presentes. A "confiança" informa quanto
// do peso total teve dado de verdade.

export interface DadosPontuacao {
  preco_centavos: number | null;
  taxa_comissao_percentual: number | null;
  vendas_informadas: number | null;
  avaliacao: number | null;
}

export interface Pesos {
  comissao_valor: number;
  taxa_comissao: number;
  vendas: number;
  avaliacao: number;
  faixa_preco: number;
}

export interface ConfigPontuacao {
  pesos: Pesos;
  comissao_referencia_reais: number;   // comissão por venda que vale nota 100
  taxa_referencia_percentual: number;  // taxa que vale nota 100
  vendas_referencia: number;           // vendas informadas que valem nota 100
  faixa_preco_ideal_reais: [number, number];
  boa_relacao_taxa_minima: number;     // % mínima para "boa relação preço × comissão"
  boa_relacao_comissao_minima_reais: number;
}

export const CONFIG_PADRAO: ConfigPontuacao = {
  pesos: { comissao_valor: 35, taxa_comissao: 15, vendas: 25, avaliacao: 15, faixa_preco: 10 },
  comissao_referencia_reais: 50,
  taxa_referencia_percentual: 20,
  vendas_referencia: 10000,
  faixa_preco_ideal_reais: [20, 150],
  boa_relacao_taxa_minima: 10,
  boa_relacao_comissao_minima_reais: 5,
};

export const VERSAO_PONTUACAO = "1.0";

export interface ResultadoPontuacao {
  pontuacao: number | null;
  criterios: {
    versao: string;
    notas: Partial<Record<keyof Pesos, number>>;
    ausentes: (keyof Pesos)[];
    pesos: Pesos;
    confianca: number;
    boa_relacao_preco_comissao: boolean | null;
    comissao_por_venda_centavos: number | null;
  };
}

const limitar = (n: number) => Math.max(0, Math.min(100, n));
const escalaLog = (v: number, ref: number) => limitar((Math.log10(1 + v) / Math.log10(1 + ref)) * 100);
const arred = (n: number) => Math.round(n * 100) / 100;

/** Mescla config parcial (vinda das automações) com o padrão, ignorando valores inválidos. */
export function mesclarConfig(parcial: unknown): ConfigPontuacao {
  const p = (parcial && typeof parcial === "object" ? parcial : {}) as Record<string, unknown>;
  const pesosIn = (p.pesos && typeof p.pesos === "object" ? p.pesos : {}) as Record<string, unknown>;
  const pesos = { ...CONFIG_PADRAO.pesos };
  for (const k of Object.keys(pesos) as (keyof Pesos)[]) {
    const v = Number(pesosIn[k]);
    if (Number.isFinite(v) && v >= 0 && v <= 100) pesos[k] = v;
  }
  const num = (k: keyof ConfigPontuacao, min: number) => {
    const v = Number(p[k]);
    return Number.isFinite(v) && v > min ? v : CONFIG_PADRAO[k];
  };
  let faixa = CONFIG_PADRAO.faixa_preco_ideal_reais;
  if (Array.isArray(p.faixa_preco_ideal_reais) && p.faixa_preco_ideal_reais.length === 2) {
    const [a, b] = p.faixa_preco_ideal_reais.map(Number);
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > a) faixa = [a, b];
  }
  return {
    pesos,
    comissao_referencia_reais: num("comissao_referencia_reais", 0) as number,
    taxa_referencia_percentual: num("taxa_referencia_percentual", 0) as number,
    vendas_referencia: num("vendas_referencia", 0) as number,
    faixa_preco_ideal_reais: faixa,
    boa_relacao_taxa_minima: num("boa_relacao_taxa_minima", -1) as number,
    boa_relacao_comissao_minima_reais: num("boa_relacao_comissao_minima_reais", -1) as number,
  };
}

export function pontuar(d: DadosPontuacao, cfg: ConfigPontuacao = CONFIG_PADRAO): ResultadoPontuacao {
  const notas: Partial<Record<keyof Pesos, number>> = {};
  const precoReais = d.preco_centavos !== null ? d.preco_centavos / 100 : null;
  const comissaoCentavos = d.preco_centavos !== null && d.taxa_comissao_percentual !== null
    ? Math.round(d.preco_centavos * d.taxa_comissao_percentual / 100) : null;

  if (comissaoCentavos !== null) notas.comissao_valor = escalaLog(comissaoCentavos / 100, cfg.comissao_referencia_reais);
  if (d.taxa_comissao_percentual !== null) notas.taxa_comissao = limitar(d.taxa_comissao_percentual / cfg.taxa_referencia_percentual * 100);
  if (d.vendas_informadas !== null) notas.vendas = escalaLog(d.vendas_informadas, cfg.vendas_referencia);
  if (d.avaliacao !== null) notas.avaliacao = limitar((d.avaliacao - 3) / 2 * 100);
  if (precoReais !== null) {
    const [min, max] = cfg.faixa_preco_ideal_reais;
    notas.faixa_preco = precoReais >= min && precoReais <= max ? 100
      : precoReais < min ? limitar(precoReais / min * 100)
      : limitar(100 - ((precoReais - max) / max) * 100);
  }

  const chaves = Object.keys(cfg.pesos) as (keyof Pesos)[];
  const pesoTotal = chaves.reduce((s, k) => s + cfg.pesos[k], 0);
  let pesoPresente = 0, soma = 0;
  const ausentes: (keyof Pesos)[] = [];
  for (const k of chaves) {
    if (notas[k] === undefined) { ausentes.push(k); continue; }
    pesoPresente += cfg.pesos[k];
    soma += cfg.pesos[k] * notas[k]!;
    notas[k] = arred(notas[k]!);
  }

  return {
    pontuacao: pesoPresente > 0 ? arred(soma / pesoPresente) : null,
    criterios: {
      versao: VERSAO_PONTUACAO,
      notas,
      ausentes,
      pesos: cfg.pesos,
      confianca: pesoTotal > 0 ? arred(pesoPresente / pesoTotal) : 0,
      boa_relacao_preco_comissao: comissaoCentavos === null ? null
        : d.taxa_comissao_percentual! >= cfg.boa_relacao_taxa_minima
          && comissaoCentavos / 100 >= cfg.boa_relacao_comissao_minima_reais,
      comissao_por_venda_centavos: comissaoCentavos,
    },
  };
}
