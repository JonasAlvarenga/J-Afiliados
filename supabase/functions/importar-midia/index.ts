// POST /importar-midia  (dono ou editor)
// { workspace_id, produto_id }
// Copia para o Storage a imagem do produto fornecida pela API OFICIAL de
// afiliados (campo url_imagem da pesquisa). Não aceita URL arbitrária: só a
// imagem que a própria fonte oficial entregou para aquele produto.
// Imagens próprias o usuário envia direto pelo painel (bucket midias-produtos).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { autenticar, clienteServico, ErroHttp, json, lerJson, servir } from "../_shared/servidor.ts";

const UUID = /^[0-9a-f-]{36}$/i;
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 10 * 1024 * 1024;

servir(async (req) => {
  const corpo = await lerJson(req, 5_000);
  const svc = clienteServico();
  await autenticar(req, svc, corpo.workspace_id, ["dono", "editor"]);
  const ws = corpo.workspace_id as string;
  const produtoId = String(corpo.produto_id ?? "");
  if (!UUID.test(produtoId)) throw new ErroHttp(400, "produto_invalido", "produto_id inválido.");

  const { data: p } = await svc.from("produtos").select("id, plataforma, id_externo")
    .eq("id", produtoId).eq("workspace_id", ws).maybeSingle();
  if (!p) throw new ErroHttp(404, "produto_nao_encontrado", "Produto não encontrado.");
  if (!p.id_externo) throw new ErroHttp(409, "sem_fonte_oficial", "Produto cadastrado manualmente: envie suas próprias imagens.");

  const { data: c } = await svc.from("candidatos_produto")
    .select("url_imagem, coletado_em, pesquisas_produtos!inner(fonte_dados)")
    .eq("workspace_id", ws).eq("plataforma", p.plataforma).eq("id_externo", p.id_externo)
    .eq("pesquisas_produtos.fonte_dados", "api_oficial").not("url_imagem", "is", null)
    .order("coletado_em", { ascending: false }).limit(1).maybeSingle();
  if (!c?.url_imagem) {
    throw new ErroHttp(409, "sem_imagem_oficial", "A fonte oficial não forneceu imagem para este produto. Envie uma imagem própria.");
  }

  // Já importada? Não duplica.
  const { data: ja } = await svc.from("produto_midias").select("id")
    .eq("workspace_id", ws).eq("produto_id", produtoId).eq("fonte_direito", "api_oficial")
    .eq("descricao_direito", `Imagem da API oficial: ${c.url_imagem}`).maybeSingle();
  if (ja) return json({ midia_id: ja.id, reaproveitada: true });

  let resp: Response;
  try {
    resp = await fetch(c.url_imagem, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new ErroHttp(502, "download", "Não foi possível baixar a imagem oficial.");
  }
  const tipo = (resp.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!resp.ok || !TIPOS[tipo]) throw new ErroHttp(502, "download", "A imagem oficial não está disponível em formato suportado.");
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new ErroHttp(413, "tamanho", "Imagem vazia ou maior que 10 MB.");

  const caminho = `${ws}/${produtoId}/${crypto.randomUUID()}.${TIPOS[tipo]}`;
  const { error: eUp } = await svc.storage.from("midias-produtos").upload(caminho, bytes, { contentType: tipo });
  if (eUp) throw new ErroHttp(500, "storage", "Falha ao salvar a imagem.");
  const { data: m, error } = await svc.from("produto_midias").insert({
    workspace_id: ws, produto_id: produtoId, tipo: "imagem", storage_path: caminho,
    fonte_direito: "api_oficial", descricao_direito: `Imagem da API oficial: ${c.url_imagem}`,
  }).select("id").single();
  if (error || !m) {
    await svc.storage.from("midias-produtos").remove([caminho]);
    throw new ErroHttp(500, "db", "Falha ao registrar a imagem.");
  }
  return json({ midia_id: m.id, caminho });
});
