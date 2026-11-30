// POST /importar-candidatos  (dono ou editor)
// { workspace_id, plataforma: "tiktok_shop"|"shopee"|"outra", csv: string,
//   mapeamento: { id_externo: "<coluna>", nome: "<coluna>", preco?: ..., taxa_comissao?: ... },
//   taxa_em_fracao?: boolean, apenas_validar?: boolean }
// Alternativa permitida quando a plataforma não oferece API: planilha exportada
// da própria central de afiliados do usuário.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { autenticar, clienteServico, ErroHttp, json, lerJson, servir } from "../_shared/servidor.ts";
import { type CampoCsv, converterCsv, lerCsv } from "../_shared/csv.ts";
import { carregarConfigPontuacao, salvarCandidatos } from "../_shared/pesquisa.ts";

servir(async (req) => {
  const corpo = await lerJson(req, 2_500_000);
  const svc = clienteServico();
  const { usuarioId } = await autenticar(req, svc, corpo.workspace_id, ["dono", "editor"]);
  const ws = corpo.workspace_id as string;

  const plataforma = String(corpo.plataforma ?? "");
  if (!["tiktok_shop", "shopee", "outra"].includes(plataforma)) {
    throw new ErroHttp(400, "plataforma_invalida", "Plataforma inválida.");
  }
  if (typeof corpo.csv !== "string" || !corpo.csv.trim()) throw new ErroHttp(400, "csv_vazio", "Envie o conteúdo da planilha.");

  // Sem mapeamento: devolve só as colunas, para o painel montar o "de/para".
  if (!corpo.mapeamento) {
    const linhas = lerCsv(corpo.csv);
    return json({ colunas: linhas[0] ?? [], exemplo: linhas.slice(1, 4) });
  }

  let resultado;
  try {
    resultado = converterCsv(corpo.csv, {
      mapeamento: corpo.mapeamento as Partial<Record<CampoCsv, string>>,
      taxa_em_fracao: corpo.taxa_em_fracao === true,
    });
  } catch (e) {
    throw new ErroHttp(400, "planilha_invalida", e instanceof Error ? e.message : "Planilha inválida.");
  }
  const resumo = {
    validas: resultado.candidatos.length,
    rejeitadas: resultado.rejeitadas.length,
    detalhes_rejeitadas: resultado.rejeitadas.slice(0, 50),
  };
  if (corpo.apenas_validar === true || resultado.candidatos.length === 0) return json({ ...resumo, importado: false });

  const { data: pesq, error } = await svc.from("pesquisas_produtos").insert({
    workspace_id: ws, plataforma, fonte_dados: "csv", criado_por: usuarioId,
    parametros: { mapeamento: corpo.mapeamento, taxa_em_fracao: corpo.taxa_em_fracao === true },
  }).select("id").single();
  if (error || !pesq) throw new ErroHttp(500, "db", "Falha ao registrar a importação.");

  const cfg = await carregarConfigPontuacao(svc, ws);
  const salvo = await salvarCandidatos(svc, ws, pesq.id, plataforma, resultado.candidatos, cfg);
  await svc.from("pesquisas_produtos").update({
    status: "concluida", total_resultados: salvo.inseridos, concluida_em: new Date().toISOString(),
  }).eq("id", pesq.id);
  return json({ ...resumo, importado: true, pesquisa_id: pesq.id, com_avisos: salvo.avisos });
});
