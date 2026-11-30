// POST /pesquisar-produtos  (dono ou editor)
// { workspace_id, plataforma: "shopee", keyword?, listType?, sortType?, limit?, paginas? }
// Busca SOMENTE pela API oficial de afiliados. TikTok Shop: ver resposta 501.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { autenticar, clienteServico, ErroHttp, json, lerJson, servir } from "../_shared/servidor.ts";
import { executarPesquisaShopee } from "../_shared/pesquisa.ts";

servir(async (req) => {
  const corpo = await lerJson(req, 10_000);
  const svc = clienteServico();
  const { usuarioId } = await autenticar(req, svc, corpo.workspace_id, ["dono", "editor"]);
  const ws = corpo.workspace_id as string;

  if (corpo.plataforma === "tiktok_shop") {
    return json({
      erro: "api_indisponivel",
      mensagem: "A busca automática no TikTok Shop depende da Affiliate Creator API, liberada só para parceiros " +
        "aprovados no TikTok Shop Partner Center. Enquanto isso, exporte a lista da sua central de afiliados " +
        "e use a importação por planilha.",
      alternativa: "importar-candidatos",
    }, 501);
  }
  if (corpo.plataforma !== "shopee") throw new ErroHttp(400, "plataforma_invalida", "Plataforma inválida.");

  const resultado = await executarPesquisaShopee(svc, ws, {
    keyword: typeof corpo.keyword === "string" ? corpo.keyword : undefined,
    listType: corpo.listType as number | undefined,
    sortType: corpo.sortType as number | undefined,
    limit: corpo.limit as number | undefined,
    paginas: corpo.paginas as number | undefined,
  }, { usuarioId, execucaoId: null });
  return json(resultado);
});
