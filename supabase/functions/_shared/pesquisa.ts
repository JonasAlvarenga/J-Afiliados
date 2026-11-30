// Orquestração da pesquisa de produtos (usada pelas funções e pelo agendador).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { buscarProdutosShopee, type CandidatoNormalizado, type CredencialShopee, ErroShopee,
  type ParametrosBuscaShopee } from "./shopee.ts";
import { type ConfigPontuacao, mesclarConfig, pontuar } from "./pontuacao.ts";
import { ErroHttp, registrarLog } from "./servidor.ts";

export async function carregarConfigPontuacao(svc: SupabaseClient, workspaceId: string): Promise<ConfigPontuacao> {
  const { data } = await svc.from("automacoes").select("parametros")
    .eq("workspace_id", workspaceId).eq("tipo", "pesquisar_produtos").maybeSingle();
  return mesclarConfig((data?.parametros as Record<string, unknown> | undefined)?.pontuacao);
}

export async function salvarCandidatos(
  svc: SupabaseClient, workspaceId: string, pesquisaId: string, plataforma: string,
  candidatos: CandidatoNormalizado[], cfg: ConfigPontuacao,
): Promise<{ inseridos: number; duplicados: number; avisos: number }> {
  const vistos = new Set<string>();
  const linhas: Record<string, unknown>[] = [];
  let duplicados = 0, avisos = 0;
  for (const c of candidatos) {
    if (vistos.has(c.id_externo)) { duplicados++; continue; }
    vistos.add(c.id_externo);
    if (c.avisos.length) avisos++;
    const p = pontuar(c, cfg);
    linhas.push({
      workspace_id: workspaceId, pesquisa_id: pesquisaId, plataforma,
      id_externo: c.id_externo, nome: c.nome, url: c.url, url_imagem: c.url_imagem,
      link_afiliado: c.link_afiliado, loja_nome: c.loja_nome, categoria_plataforma: c.categoria_plataforma,
      preco_centavos: c.preco_centavos, preco_original_centavos: c.preco_original_centavos,
      taxa_comissao_percentual: c.taxa_comissao_percentual, vendas_informadas: c.vendas_informadas,
      avaliacao: c.avaliacao, quantidade_avaliacoes: c.quantidade_avaliacoes,
      dados_origem: c.avisos.length ? { ...c.dados_origem, avisos: c.avisos } : c.dados_origem,
      pontuacao: p.pontuacao, criterios_pontuacao: p.criterios,
    });
  }
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await svc.from("candidatos_produto").insert(linhas.slice(i, i + 500));
    if (error) throw new ErroHttp(500, "db", "Falha ao salvar os produtos encontrados.");
  }
  return { inseridos: linhas.length, duplicados, avisos };
}

export interface OpcoesPesquisaShopee extends ParametrosBuscaShopee {
  paginas?: number;
}

export async function executarPesquisaShopee(
  svc: SupabaseClient, workspaceId: string, opcoes: OpcoesPesquisaShopee,
  quem: { usuarioId: string | null; execucaoId: number | null },
) {
  const { data: cred, error: eCred } = await svc.rpc("backend_obter_credencial_integracao",
    { p_workspace: workspaceId, p_tipo: "shopee_affiliate_api" });
  if (eCred) throw new ErroHttp(500, "db", "Falha ao ler a integração.");
  const credencial = cred as CredencialShopee | null;
  if (!credencial?.app_id || !credencial?.secret) {
    throw new ErroHttp(409, "integracao_ausente",
      "Configure o App ID e o Secret da Shopee Afiliados antes de pesquisar.");
  }

  const paginas = Math.min(Math.max(Number(opcoes.paginas) || 1, 1), 5);
  const parametros = { keyword: opcoes.keyword ?? null, listType: opcoes.listType ?? null,
    sortType: opcoes.sortType ?? null, limit: opcoes.limit ?? null, paginas };

  const { data: pesq, error: ePesq } = await svc.from("pesquisas_produtos").insert({
    workspace_id: workspaceId, plataforma: "shopee", fonte_dados: "api_oficial",
    parametros, criado_por: quem.usuarioId, execucao_id: quem.execucaoId,
  }).select("id").single();
  if (ePesq || !pesq) throw new ErroHttp(500, "db", "Falha ao registrar a pesquisa.");

  try {
    const cfg = await carregarConfigPontuacao(svc, workspaceId);
    const todos: CandidatoNormalizado[] = [];
    let descartados = 0;
    for (let pagina = 1; pagina <= paginas; pagina++) {
      const r = await buscarProdutosShopee(credencial, { ...opcoes, page: pagina });
      todos.push(...r.candidatos);
      descartados += r.descartados;
      if (!r.temProximaPagina) break;
    }
    const salvo = await salvarCandidatos(svc, workspaceId, pesq.id, "shopee", todos, cfg);
    await svc.from("pesquisas_produtos").update({
      status: "concluida", total_resultados: salvo.inseridos, concluida_em: new Date().toISOString(),
    }).eq("id", pesq.id);
    await svc.from("integracoes").update({ status: "valida", ultimo_teste_em: new Date().toISOString(), ultimo_erro: null })
      .eq("workspace_id", workspaceId).eq("tipo", "shopee_affiliate_api");
    return { pesquisa_id: pesq.id, encontrados: salvo.inseridos, duplicados: salvo.duplicados,
      descartados, com_avisos: salvo.avisos };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "erro desconhecido";
    await svc.from("pesquisas_produtos").update({
      status: "falhou", erro: msg.slice(0, 1000), concluida_em: new Date().toISOString(),
    }).eq("id", pesq.id);
    if (e instanceof ErroShopee) {
      if (!e.temporario) {
        await svc.from("integracoes").update({ status: "invalida", ultimo_teste_em: new Date().toISOString(), ultimo_erro: msg })
          .eq("workspace_id", workspaceId).eq("tipo", "shopee_affiliate_api");
      }
      await registrarLog(svc, workspaceId, "erro", "edge:pesquisar-produtos", msg, { codigo: e.codigo, pesquisa_id: pesq.id });
      throw new ErroHttp(e.temporario ? 503 : 502, `shopee_${e.codigo}`, msg);
    }
    throw e;
  }
}
