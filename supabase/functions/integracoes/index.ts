// POST /integracoes
//   { acao: "salvar", workspace_id, tipo: "shopee_affiliate_api", app_id, secret }  (somente dono)
//   { acao: "testar", workspace_id, tipo: "shopee_affiliate_api" }                  (dono ou editor)
// O Secret vai direto para o Vault; a resposta nunca o devolve.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { autenticar, clienteServico, ErroHttp, json, lerJson, servir } from "../_shared/servidor.ts";
import { buscarProdutosShopee, type CredencialShopee, ErroShopee, mascarar } from "../_shared/shopee.ts";

async function testarShopee(cred: CredencialShopee): Promise<{ ok: boolean; erro: string | null }> {
  try {
    await buscarProdutosShopee(cred, { limit: 1, page: 1 });
    return { ok: true, erro: null };
  } catch (e) {
    if (e instanceof ErroShopee) return { ok: false, erro: e.message };
    return { ok: false, erro: "Não foi possível contatar a Shopee." };
  }
}

servir(async (req) => {
  const corpo = await lerJson(req, 10_000);
  const svc = clienteServico();
  const ws = corpo.workspace_id as string;
  if (corpo.tipo !== "shopee_affiliate_api") {
    throw new ErroHttp(400, "tipo_nao_suportado",
      "Por enquanto só a Shopee Afiliados tem API oficial disponível para esta conta. TikTok Shop exige aprovação no Partner Center.");
  }

  if (corpo.acao === "salvar") {
    const { usuarioId } = await autenticar(req, svc, ws, ["dono"]);
    const appId = String(corpo.app_id ?? "").trim();
    const secret = String(corpo.secret ?? "").trim();
    if (!/^\d{3,20}$/.test(appId)) throw new ErroHttp(400, "app_id_invalido", "O App ID da Shopee deve conter apenas números.");
    if (secret.length < 8 || secret.length > 256 || /\s/.test(secret)) {
      throw new ErroHttp(400, "secret_invalido", "Secret em formato inválido.");
    }
    const cred = { app_id: appId, secret };
    const { error } = await svc.rpc("backend_salvar_credencial_integracao", {
      p_workspace: ws, p_tipo: "shopee_affiliate_api", p_segredo: cred,
      p_mascara: mascarar(appId), p_usuario: usuarioId,
    });
    if (error) throw new ErroHttp(500, "db", "Falha ao guardar a credencial.");
    const teste = await testarShopee(cred);
    await svc.from("integracoes").update({
      status: teste.ok ? "valida" : "invalida", ultimo_teste_em: new Date().toISOString(), ultimo_erro: teste.erro,
    }).eq("workspace_id", ws).eq("tipo", "shopee_affiliate_api");
    return json({ salvo: true, valida: teste.ok, erro: teste.erro });
  }

  if (corpo.acao === "testar") {
    await autenticar(req, svc, ws, ["dono", "editor"]);
    const { data: cred, error } = await svc.rpc("backend_obter_credencial_integracao",
      { p_workspace: ws, p_tipo: "shopee_affiliate_api" });
    if (error) throw new ErroHttp(500, "db", "Falha ao ler a integração.");
    if (!cred) throw new ErroHttp(409, "integracao_ausente", "Nenhuma credencial da Shopee configurada.");
    const teste = await testarShopee(cred as CredencialShopee);
    await svc.from("integracoes").update({
      status: teste.ok ? "valida" : "invalida", ultimo_teste_em: new Date().toISOString(), ultimo_erro: teste.erro,
    }).eq("workspace_id", ws).eq("tipo", "shopee_affiliate_api");
    return json({ valida: teste.ok, erro: teste.erro });
  }

  throw new ErroHttp(400, "acao_invalida", "Ação inválida. Use salvar ou testar.");
});
