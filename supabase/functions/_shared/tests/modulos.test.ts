// Rodar: node --experimental-strip-types --test supabase/functions/_shared/tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  buscarProdutosShopee, cabecalhoAutorizacao, ErroShopee, mascarar, montarConsultaProdutos,
  normalizarOfertaShopee, precoParaCentavos, taxaFracaoParaPercentual,
} from "../shopee.ts";
import { CONFIG_PADRAO, mesclarConfig, pontuar } from "../pontuacao.ts";
import { converterCsv, lerCsv, lerNumero } from "../csv.ts";

// ---------------- Shopee ----------------
test("assinatura = sha256(appId + timestamp + payload + secret)", async () => {
  const payload = '{"query":"{ x }"}';
  const esperado = createHash("sha256").update(`123${1700000000}${payload}abc`).digest("hex");
  const h = await cabecalhoAutorizacao({ app_id: "123", secret: "abc" }, payload, 1700000000);
  assert.equal(h, `SHA256 Credential=123, Timestamp=1700000000, Signature=${esperado}`);
});

test("consulta escapa palavra-chave e limita argumentos", () => {
  const corpo = JSON.parse(montarConsultaProdutos({ keyword: 'fone "bt") { hack', limit: 999, sortType: 9 }));
  assert.match(corpo.query, /keyword: "fone \\"bt\\"\) \{ hack"/);
  assert.match(corpo.query, /limit: 20/);   // inválido → padrão
  assert.match(corpo.query, /sortType: 2/);
});

test("preço e taxa: conversões e recusa de formato desconhecido", () => {
  assert.equal(precoParaCentavos("29.90"), 2990);
  assert.equal(precoParaCentavos("abc"), null);
  assert.equal(precoParaCentavos("-1"), null);
  assert.deepEqual(taxaFracaoParaPercentual("0.0850"), { valor: 8.5 });
  assert.equal(taxaFracaoParaPercentual("12").valor, null); // não adivinha escala
  assert.ok(taxaFracaoParaPercentual("12").aviso);
});

test("normalização não inventa dados ausentes", () => {
  const c = normalizarOfertaShopee({
    itemId: 987, productName: "Garrafa térmica", priceMin: "59.9", commissionRate: "0.1",
    offerLink: "https://s.shopee.com.br/abc", productLink: "http://inseguro", ratingStar: "0",
  })!;
  assert.equal(c.id_externo, "987");
  assert.equal(c.preco_centavos, 5990);
  assert.equal(c.taxa_comissao_percentual, 10);
  assert.equal(c.link_afiliado, "https://s.shopee.com.br/abc");
  assert.equal(c.url, null);                 // http recusado
  assert.equal(c.avaliacao, null);           // 0 = sem avaliação
  assert.equal(c.vendas_informadas, null);
  assert.equal(c.preco_original_centavos, null);
  assert.equal(normalizarOfertaShopee({ productName: "sem id" }), null);
});

test("busca: lê nós, paginação e erros da Shopee (fetch simulado)", async () => {
  let enviado: RequestInit | undefined;
  const ok = async (_u: unknown, init?: RequestInit) => {
    enviado = init;
    return new Response(JSON.stringify({ data: { productOfferV2: {
      nodes: [{ itemId: 1, productName: "A", priceMin: "10" }, { productName: "sem id" }],
      pageInfo: { hasNextPage: true } } } }), { status: 200 });
  };
  const r = await buscarProdutosShopee({ app_id: "1", secret: "s" }, { keyword: "x" }, ok as typeof fetch, () => 1);
  assert.equal(r.candidatos.length, 1);
  assert.equal(r.descartados, 1);
  assert.equal(r.temProximaPagina, true);
  assert.match(String((enviado!.headers as Record<string, string>).Authorization), /^SHA256 Credential=1, Timestamp=1, Signature=[0-9a-f]{64}$/);

  const erro = async () => new Response(JSON.stringify({ errors: [{ message: "x", extensions: { code: 10020 } }] }));
  await assert.rejects(buscarProdutosShopee({ app_id: "1", secret: "s" }, {}, erro as typeof fetch),
    (e: unknown) => e instanceof ErroShopee && e.codigo === "10020" && !e.temporario);
  const limite = async () => new Response("", { status: 429 });
  await assert.rejects(buscarProdutosShopee({ app_id: "1", secret: "s" }, {}, limite as typeof fetch),
    (e: unknown) => e instanceof ErroShopee && e.temporario);
});

test("máscara não revela credencial", () => {
  assert.equal(mascarar("1234567890"), "12…90");
  assert.equal(mascarar("123"), "…");
});

// ---------------- Pontuação ----------------
test("pontuação usa só critérios com dado e informa confiança", () => {
  const completo = pontuar({ preco_centavos: 10000, taxa_comissao_percentual: 20, vendas_informadas: 10000, avaliacao: 5 });
  // R$100 × 20% = R$20 de comissão (abaixo da referência de R$50) → nota de valor 77,4; demais 100
  const notaValor = Math.log10(21) / Math.log10(51) * 100;
  assert.equal(completo.pontuacao, Math.round((35 * notaValor + 65 * 100) / 100 * 100) / 100);
  assert.equal(completo.criterios.notas.faixa_preco, 100);
  assert.equal(completo.criterios.confianca, 1);
  assert.equal(completo.criterios.comissao_por_venda_centavos, 2000);
  assert.equal(completo.criterios.boa_relacao_preco_comissao, true);

  const parcial = pontuar({ preco_centavos: 10000, taxa_comissao_percentual: null, vendas_informadas: null, avaliacao: null });
  assert.deepEqual(parcial.criterios.ausentes, ["comissao_valor", "taxa_comissao", "vendas", "avaliacao"]);
  assert.equal(parcial.criterios.confianca, 0.1);
  assert.equal(parcial.criterios.boa_relacao_preco_comissao, null); // sem taxa, não opina

  const vazio = pontuar({ preco_centavos: null, taxa_comissao_percentual: null, vendas_informadas: null, avaliacao: null });
  assert.equal(vazio.pontuacao, null);
});

test("pontuação ordena melhor oferta acima", () => {
  const boa = pontuar({ preco_centavos: 8000, taxa_comissao_percentual: 15, vendas_informadas: 5000, avaliacao: 4.8 }).pontuacao!;
  const fraca = pontuar({ preco_centavos: 8000, taxa_comissao_percentual: 2, vendas_informadas: 20, avaliacao: 3.5 }).pontuacao!;
  assert.ok(boa > fraca);
});

test("config parcial é mesclada e valores inválidos ignorados", () => {
  const c = mesclarConfig({ pesos: { vendas: 50, avaliacao: -3 }, faixa_preco_ideal_reais: [100, 10] });
  assert.equal(c.pesos.vendas, 50);
  assert.equal(c.pesos.avaliacao, CONFIG_PADRAO.pesos.avaliacao);
  assert.deepEqual(c.faixa_preco_ideal_reais, CONFIG_PADRAO.faixa_preco_ideal_reais);
});

// ---------------- CSV ----------------
test("lê CSV com ; aspas e quebra de linha", () => {
  const t = 'id;nome;preço\n1;"Kit; ""premium""";"R$ 1.234,56"\r\n2;"linha\nquebrada";10\n';
  assert.deepEqual(lerCsv(t), [["id", "nome", "preço"], ["1", 'Kit; "premium"', "R$ 1.234,56"], ["2", "linha\nquebrada", "10"]]);
});

test("números BR e internacionais", () => {
  assert.equal(lerNumero("R$ 1.234,56").valor, 1234.56);
  assert.equal(lerNumero("1,234.56").valor, 1234.56);
  assert.equal(lerNumero("12,5%").valor, 12.5);
  assert.equal(lerNumero("1.234").valor, 1234);
  assert.equal(lerNumero("29.90").valor, 29.9);
  assert.deepEqual(lerNumero("10 mil+"), { valor: 10000, aproximado: true });
  assert.equal(lerNumero("abc").valor, null);
});

test("converte planilha com mapeamento e rejeita linhas inválidas", () => {
  const csv = "ID,Produto,Preço,Comissão,Vendidos\n11,Fone,\"49,90\",12%,1.500\n,Sem id,10,5%,1\n11,Repetido,1,1%,1\n12,Sem taxa,abc,,\n";
  const r = converterCsv(csv, { mapeamento: { id_externo: "ID", nome: "Produto", preco: "Preço", taxa_comissao: "Comissão", vendas: "Vendidos" } });
  assert.equal(r.candidatos.length, 2);
  assert.deepEqual(r.rejeitadas.map((x) => x.linha), [3, 4]);
  const [a, b] = r.candidatos;
  assert.equal(a.preco_centavos, 4990);
  assert.equal(a.taxa_comissao_percentual, 12);
  assert.equal(a.vendas_informadas, 1500);
  assert.equal(b.preco_centavos, null);
  assert.equal(b.taxa_comissao_percentual, null);
  assert.throws(() => converterCsv(csv, { mapeamento: { id_externo: "ID", nome: "Inexistente" } }), /não existe/);
  assert.throws(() => converterCsv(csv, { mapeamento: { nome: "Produto" } }), /ID do produto/);
});

test("taxa em fração só quando o usuário declara", () => {
  const csv = "id,nome,taxa\n1,A,\"0,15\"\n2,B,150\n";
  const r = converterCsv(csv, { mapeamento: { id_externo: "id", nome: "nome", taxa_comissao: "taxa" }, taxa_em_fracao: true });
  assert.equal(r.candidatos[0].taxa_comissao_percentual, 15);
  assert.equal(r.candidatos[1].taxa_comissao_percentual, null); // 15000% recusado
  assert.ok(r.candidatos[1].avisos.length > 0);
});
