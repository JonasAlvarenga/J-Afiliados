// POST /gerar-roteiro  (dono ou editor)
// { workspace_id, produto_id, duracao_alvo?: 15..30 }
// Gera roteiro, título, descrição e hashtags SOMENTE com os dados reais do
// produto. O verificador recusa números, depoimentos e promessas inventados;
// a IA tem 2 tentativas. O roteiro nasce como "rascunho" para revisão humana.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { autenticar, clienteServico, ErroHttp, json, lerJson, registrarLog, servir } from "../_shared/servidor.ts";
import { provedorTexto } from "../_shared/ia/fabrica.ts";
import { ErroProvedorIA } from "../_shared/ia/provedores.ts";
import {
  descricaoFinal, type FatosProduto, interpretarResposta, montarPrompt, normalizarHashtags,
  type RoteiroGerado, VERSAO_PROMPT, verificarRoteiro, type Verificacao,
} from "../_shared/roteiro.ts";

const UUID = /^[0-9a-f-]{36}$/i;

servir(async (req) => {
  const corpo = await lerJson(req, 10_000);
  const svc = clienteServico();
  await autenticar(req, svc, corpo.workspace_id, ["dono", "editor"]);
  const ws = corpo.workspace_id as string;
  const produtoId = String(corpo.produto_id ?? "");
  if (!UUID.test(produtoId)) throw new ErroHttp(400, "produto_invalido", "produto_id inválido.");
  const duracaoAlvo = Number(corpo.duracao_alvo) || 25;

  const { data: p, error } = await svc.from("produtos")
    .select("id, nome, plataforma, id_externo, preco_centavos, categoria_plataforma, descricao, lojas_origem(nome)")
    .eq("id", produtoId).eq("workspace_id", ws).maybeSingle();
  if (error) throw new ErroHttp(500, "db", "Falha ao ler o produto.");
  if (!p) throw new ErroHttp(404, "produto_nao_encontrado", "Produto não encontrado neste workspace.");

  // Avaliação/vendas só se vieram da fonte oficial na pesquisa mais recente.
  let avaliacao: number | null = null, vendas: number | null = null, loja: string | null = null;
  if (p.id_externo) {
    const { data: c } = await svc.from("candidatos_produto")
      .select("avaliacao, vendas_informadas, loja_nome")
      .eq("workspace_id", ws).eq("plataforma", p.plataforma).eq("id_externo", p.id_externo)
      .order("coletado_em", { ascending: false }).limit(1).maybeSingle();
    avaliacao = c?.avaliacao ?? null; vendas = c?.vendas_informadas ?? null; loja = c?.loja_nome ?? null;
  }
  const lojaRel = (p as unknown as { lojas_origem?: { nome?: string } | null }).lojas_origem;
  const fatos: FatosProduto = {
    nome: p.nome, plataforma: p.plataforma, preco_centavos: p.preco_centavos,
    categoria: p.categoria_plataforma, descricao: p.descricao, loja: lojaRel?.nome ?? loja,
    avaliacao: avaliacao !== null ? Number(avaliacao) : null, vendas_informadas: vendas,
  };

  const ia = provedorTexto((n) => Deno.env.get(n));
  let roteiro: RoteiroGerado | null = null, verif: Verificacao | null = null, modelo = "";
  let feedback: string[] = [], tokensIn = 0, tokensOut = 0;
  try {
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      const r = await ia.gerarTexto(montarPrompt(fatos, duracaoAlvo, feedback));
      modelo = r.modelo; tokensIn += r.tokensEntrada ?? 0; tokensOut += r.tokensSaida ?? 0;
      try {
        roteiro = interpretarResposta(r.texto);
      } catch {
        feedback = ["Responda somente com o JSON pedido."];
        continue;
      }
      verif = verificarRoteiro(roteiro, fatos);
      if (verif.erros.length === 0) break;
      feedback = verif.erros;
    }
  } catch (e) {
    if (e instanceof ErroProvedorIA) {
      await registrarLog(svc, ws, "erro", "edge:gerar-roteiro", e.message, { produto_id: produtoId });
      throw new ErroHttp(e.temporario ? 503 : 502, "ia_indisponivel", e.message);
    }
    throw e;
  } finally {
    await svc.from("uso_ia").insert({
      workspace_id: ws, servico: "llm", provedor: ia.nome, modelo: modelo || null,
      unidades: tokensIn + tokensOut, unidade: "tokens", custo_usd: 0, // plano gratuito
      referencia_tipo: "produto", referencia_id: produtoId,
    });
  }

  if (!roteiro || !verif || verif.erros.length) {
    return json({
      erro: "roteiro_recusado",
      mensagem: "A IA não produziu um roteiro dentro das regras. Nada foi salvo.",
      problemas: verif?.erros ?? feedback,
    }, 422);
  }

  const { data: salvo, error: e2 } = await svc.from("roteiros").insert({
    workspace_id: ws, produto_id: produtoId,
    titulo: roteiro.titulo.slice(0, 100), gancho: roteiro.gancho, corpo: roteiro.corpo,
    chamada_acao: roteiro.chamada_acao, descricao: descricaoFinal(roteiro),
    hashtags: normalizarHashtags(roteiro.hashtags), avisos: verif.avisos,
    duracao_estimada_segundos: verif.duracao_estimada_segundos,
    gerado_por_ia: true, modelo_ia: modelo, versao_prompt: VERSAO_PROMPT, status: "rascunho",
  }).select("id, titulo, gancho, corpo, chamada_acao, descricao, hashtags, avisos, duracao_estimada_segundos, status").single();
  if (e2 || !salvo) throw new ErroHttp(500, "db", "Falha ao salvar o roteiro.");
  return json({ roteiro: salvo });
});
