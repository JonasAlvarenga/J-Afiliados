import { createClient } from "@supabase/supabase-js";

// Valores públicos: URL do projeto + chave publishable (protegida por RLS).
const URL_PADRAO = "https://guvomusjvqyjrcnezumm.supabase.co";
const CHAVE_PADRAO = "sb_publishable_uxNKoL95BbD96RBBsmanEA_i1jq5hjF";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL || URL_PADRAO,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || CHAVE_PADRAO,
);

/** Chama uma Edge Function e devolve os dados, ou lança erro com a mensagem do servidor. */
export async function chamar(funcao, corpo) {
  const { data, error } = await supabase.functions.invoke(funcao, { body: corpo });
  if (error) {
    let msg = error.message;
    let dados = null;
    try {
      dados = error.context && (await error.context.json());
      if (dados?.mensagem) msg = dados.mensagem;
    } catch { /* corpo não era JSON */ }
    if (/Failed to send|fetch/i.test(msg)) msg = "Sem conexão com o servidor. Tente de novo em instantes.";
    const e = new Error(msg);
    e.dados = dados;
    throw e;
  }
  return data;
}

/** Lança erro amigável quando uma consulta do Supabase falha. */
export function ok({ data, error }, mensagem = "Não foi possível concluir a operação.") {
  if (error) throw new Error(`${mensagem} (${error.message})`);
  return data;
}

export async function urlAssinada(bucket, caminho, segundos = 3600) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(caminho, segundos);
  if (error) return null;
  return data.signedUrl;
}

export const reais = (centavos) =>
  centavos == null ? "—" : (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const dataHora = (iso) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";
