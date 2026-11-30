// Cliente da Shopee Affiliate Open API (Brasil) — somente API oficial.
// Endpoint e assinatura conforme a documentação do painel de afiliados
// (affiliate.shopee.com.br → Open API). Sem scraping.
// Módulo puro: roda em Deno (Edge Functions) e em Node 22 (testes).

export const SHOPEE_ENDPOINT_BR = "https://open-api.affiliate.shopee.com.br/graphql";

export interface CredencialShopee {
  app_id: string;
  secret: string;
}

export interface ParametrosBuscaShopee {
  keyword?: string;
  listType?: number; // 0 recomendados, 1 maior comissão, 2 melhor desempenho
  sortType?: number; // 1 relevância, 2 vendidos, 3 maior preço, 4 menor preço, 5 comissão
  page?: number;
  limit?: number;
}

/** Candidato normalizado — campos desconhecidos ficam null, nunca estimados. */
export interface CandidatoNormalizado {
  id_externo: string;
  nome: string;
  url: string | null;
  url_imagem: string | null;
  link_afiliado: string | null;
  loja_nome: string | null;
  categoria_plataforma: string | null;
  preco_centavos: number | null;
  preco_original_centavos: number | null;
  taxa_comissao_percentual: number | null;
  vendas_informadas: number | null;
  avaliacao: number | null;
  quantidade_avaliacoes: number | null;
  dados_origem: Record<string, unknown>;
  avisos: string[];
}

const CAMPOS_OFERTA = [
  "itemId", "productName", "productLink", "offerLink", "imageUrl",
  "priceMin", "priceMax", "priceDiscountRate", "sales", "ratingStar",
  "commissionRate", "commission", "shopId", "shopName",
].join(" ");

async function sha256Hex(texto: string): Promise<string> {
  const dados = new TextEncoder().encode(texto);
  const hash = await crypto.subtle.digest("SHA-256", dados);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Authorization: SHA256 Credential=<appId>, Timestamp=<s>, Signature=sha256(appId+ts+payload+secret) */
export async function cabecalhoAutorizacao(
  cred: CredencialShopee, payload: string, timestampSegundos: number,
): Promise<string> {
  const assinatura = await sha256Hex(`${cred.app_id}${timestampSegundos}${payload}${cred.secret}`);
  return `SHA256 Credential=${cred.app_id}, Timestamp=${timestampSegundos}, Signature=${assinatura}`;
}

function inteiroEntre(v: unknown, min: number, max: number, padrao: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : padrao;
}

/** Monta o corpo GraphQL. Argumentos validados e textos escapados via JSON. */
export function montarConsultaProdutos(p: ParametrosBuscaShopee): string {
  const args: string[] = [];
  const palavra = (p.keyword ?? "").trim().slice(0, 100);
  if (palavra) args.push(`keyword: ${JSON.stringify(palavra)}`);
  args.push(`listType: ${inteiroEntre(p.listType, 0, 2, 0)}`);
  args.push(`sortType: ${inteiroEntre(p.sortType, 1, 5, 2)}`);
  args.push(`page: ${inteiroEntre(p.page, 1, 50, 1)}`);
  args.push(`limit: ${inteiroEntre(p.limit, 1, 50, 20)}`);
  const query = `{ productOfferV2(${args.join(", ")}) { nodes { ${CAMPOS_OFERTA} } pageInfo { page limit hasNextPage } } }`;
  return JSON.stringify({ query });
}

/** "29.90" → 2990. Valor inválido ou negativo → null. */
export function precoParaCentavos(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/**
 * A API informa a taxa como fração em texto ("0.0850" = 8,5%).
 * Valor fora de [0,1] tem formato desconhecido: fica null com aviso,
 * em vez de adivinhar a escala.
 */
export function taxaFracaoParaPercentual(v: unknown): { valor: number | null; aviso?: string } {
  if (v === null || v === undefined || v === "") return { valor: null };
  const n = Number(String(v).trim());
  if (!Number.isFinite(n) || n < 0) return { valor: null, aviso: `taxa de comissão inválida: ${String(v)}` };
  if (n > 1) return { valor: null, aviso: `taxa de comissão em formato inesperado: ${String(v)}` };
  return { valor: Math.round(n * 10000) / 100 };
}

function textoOuNull(v: unknown, max = 500): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function urlHttps(v: unknown): string | null {
  const s = textoOuNull(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function inteiroNaoNegativo(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function avaliacao0a5(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 5) return null;
  return n === 0 ? null : Math.round(n * 100) / 100; // 0 = sem avaliações, não nota zero
}

export function normalizarOfertaShopee(no: Record<string, unknown>): CandidatoNormalizado | null {
  const id = textoOuNull(no.itemId, 64);
  const nome = textoOuNull(no.productName, 300);
  if (!id || !nome) return null;
  const avisos: string[] = [];
  const taxa = taxaFracaoParaPercentual(no.commissionRate);
  if (taxa.aviso) avisos.push(taxa.aviso);
  return {
    id_externo: id,
    nome,
    url: urlHttps(no.productLink),
    url_imagem: urlHttps(no.imageUrl),
    link_afiliado: urlHttps(no.offerLink),
    loja_nome: textoOuNull(no.shopName, 160),
    categoria_plataforma: null,
    preco_centavos: precoParaCentavos(no.priceMin),
    // A API não informa o preço "de"; não derivamos a partir do desconto.
    preco_original_centavos: null,
    taxa_comissao_percentual: taxa.valor,
    vendas_informadas: inteiroNaoNegativo(no.sales),
    avaliacao: avaliacao0a5(no.ratingStar),
    quantidade_avaliacoes: null,
    dados_origem: { fonte: "shopee_affiliate_open_api", ...no },
    avisos,
  };
}

export class ErroShopee extends Error {
  codigo: string;
  temporario: boolean;
  constructor(codigo: string, mensagem: string, temporario: boolean) {
    super(mensagem);
    this.codigo = codigo;
    this.temporario = temporario;
  }
}

const ERROS_CONHECIDOS: Record<string, [string, boolean]> = {
  "10020": ["Assinatura inválida: confira App ID e Secret.", false],
  "10030": ["Limite de requisições da Shopee atingido. Tente mais tarde.", true],
  "10035": ["Esta conta não tem acesso à Open API de afiliados.", false],
  "11001": ["Parâmetros recusados pela Shopee.", false],
  "10000": ["Erro interno da Shopee.", true],
};

export function interpretarErros(errors: unknown): ErroShopee {
  const primeiro = Array.isArray(errors) ? (errors[0] as Record<string, unknown>) : undefined;
  const ext = (primeiro?.extensions ?? {}) as Record<string, unknown>;
  const codigo = String(ext.code ?? "desconhecido");
  const [msg, temp] = ERROS_CONHECIDOS[codigo] ??
    [`Shopee recusou a consulta: ${String(primeiro?.message ?? "sem detalhe")}`, false];
  return new ErroShopee(codigo, msg, temp);
}

export interface ResultadoBusca {
  candidatos: CandidatoNormalizado[];
  descartados: number;
  temProximaPagina: boolean;
}

export async function buscarProdutosShopee(
  cred: CredencialShopee,
  params: ParametrosBuscaShopee,
  fetchFn: typeof fetch = fetch,
  agoraSegundos: () => number = () => Math.floor(Date.now() / 1000),
): Promise<ResultadoBusca> {
  const corpo = montarConsultaProdutos(params);
  const resposta = await fetchFn(SHOPEE_ENDPOINT_BR, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: await cabecalhoAutorizacao(cred, corpo, agoraSegundos()),
    },
    body: corpo,
    signal: AbortSignal.timeout(20000),
  });
  if (!resposta.ok) {
    throw new ErroShopee(`http_${resposta.status}`, `Shopee respondeu HTTP ${resposta.status}.`,
      resposta.status >= 500 || resposta.status === 429);
  }
  const json = await resposta.json() as Record<string, unknown>;
  if (json.errors) throw interpretarErros(json.errors);
  const bloco = ((json.data ?? {}) as Record<string, unknown>).productOfferV2 as Record<string, unknown> | undefined;
  const nos = Array.isArray(bloco?.nodes) ? bloco!.nodes as Record<string, unknown>[] : [];
  const candidatos: CandidatoNormalizado[] = [];
  let descartados = 0;
  for (const no of nos) {
    const c = normalizarOfertaShopee(no);
    if (c) candidatos.push(c); else descartados++;
  }
  const pageInfo = (bloco?.pageInfo ?? {}) as Record<string, unknown>;
  return { candidatos, descartados, temProximaPagina: pageInfo.hasNextPage === true };
}

/** "1234567" → "12…67" para exibir no painel sem revelar o valor. */
export function mascarar(valor: string): string {
  const v = valor.trim();
  return v.length <= 4 ? "…" : `${v.slice(0, 2)}…${v.slice(-2)}`;
}
