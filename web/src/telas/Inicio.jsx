import React from "react";
import { supabase } from "../supabase.js";
import { useDados, Estado } from "../ui.jsx";

async function contar(tabela, ws, filtro) {
  let q = supabase.from(tabela).select("id", { count: "exact", head: true }).eq("workspace_id", ws);
  if (filtro) q = filtro(q);
  const { count } = await q;
  return count ?? 0;
}

export default function Inicio({ ws }) {
  const { dados, erro, carregando } = useDados(async () => {
    const [shopee, candidatos, produtos, roteirosRasc, roteirosAprov, faltaMontar, prontos, aguardando, publicados] = await Promise.all([
      supabase.from("integracoes").select("status").eq("workspace_id", ws.id).eq("tipo", "shopee_affiliate_api").maybeSingle(),
      contar("candidatos_produto", ws.id, (q) => q.eq("status", "novo")),
      contar("produtos", ws.id, (q) => q.eq("status", "ativo")),
      contar("roteiros", ws.id, (q) => q.eq("status", "rascunho")),
      contar("roteiros", ws.id, (q) => q.eq("status", "aprovado")),
      contar("videos", ws.id, (q) => q.eq("status", "aguardando_montagem")),
      contar("videos", ws.id, (q) => q.eq("status", "pronto")),
      contar("publicacoes", ws.id, (q) => q.in("status", ["rascunho", "aguardando_aprovacao", "aprovado"])),
      contar("publicacoes", ws.id, (q) => q.eq("status", "publicado")),
    ]);
    return { shopee: shopee.data?.status ?? null, candidatos, produtos, roteirosRasc, roteirosAprov, faltaMontar, prontos, aguardando, publicados };
  }, [ws.id]);

  return (
    <Estado carregando={carregando} erro={erro}>
      {dados && (
        <>
          <h1>{ws.nome}</h1>
          <section className="grade-numeros">
            <Numero valor={dados.candidatos} rotulo="Produtos encontrados para avaliar" link="#/pesquisa" />
            <Numero valor={dados.produtos} rotulo="Produtos ativos" link="#/produtos" />
            <Numero valor={dados.roteirosRasc} rotulo="Roteiros para revisar" link="#/roteiros" />
            <Numero valor={dados.faltaMontar} rotulo="Vídeos para montar" link="#/videos" />
            <Numero valor={dados.prontos} rotulo="Vídeos prontos" link="#/videos" />
            <Numero valor={dados.aguardando} rotulo="Na fila de publicação" link="#/publicacao" />
            <Numero valor={dados.publicados} rotulo="Publicados" link="#/publicacao" />
          </section>
          <section className="cartao">
            <h2>Como funciona</h2>
            <ol className="passos">
              <li className={dados.shopee === "valida" ? "feito" : ""}>
                <a href="#/configuracoes">Ligue a Shopee Afiliados</a> em Ajustes (App ID e Secret).
              </li>
              <li className={dados.produtos > 0 ? "feito" : ""}>
                <a href="#/pesquisa">Pesquise produtos</a> e escolha os melhores.
              </li>
              <li className={dados.roteirosAprov > 0 ? "feito" : ""}>
                Em <a href="#/produtos">Produtos</a>, gere o roteiro com IA e aprove em <a href="#/roteiros">Roteiros</a>.
              </li>
              <li className={dados.prontos > 0 ? "feito" : ""}>
                Gere a narração e <a href="#/videos">monte o vídeo</a> (a montagem roda neste navegador, de graça).
              </li>
              <li className={dados.publicados > 0 ? "feito" : ""}>
                <a href="#/publicacao">Publique</a>: confira o checklist, aprove e poste no TikTok.
              </li>
            </ol>
          </section>
        </>
      )}
    </Estado>
  );
}

function Numero({ valor, rotulo, link }) {
  return (
    <a className="numero" href={link}>
      <strong>{valor}</strong>
      <span>{rotulo}</span>
    </a>
  );
}
