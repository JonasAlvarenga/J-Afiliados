import React, { useState } from "react";
import { supabase, chamar, ok, reais } from "../supabase.js";
import { useDados, Acao, Estado, Selo, ir } from "../ui.jsx";

const ORDENS = [
  ["2", "Mais vendidos"],
  ["1", "Relevância"],
  ["5", "Maior comissão"],
  ["4", "Menor preço"],
];

export default function Pesquisa({ ws, podeEditar }) {
  const [termo, setTermo] = useState("");
  const [ordem, setOrdem] = useState("2");
  const [resumo, setResumo] = useState(null);
  const [filtro, setFiltro] = useState("novo");

  const lista = useDados(async () => {
    let q = supabase.from("vw_comparacao_candidatos").select("*").eq("workspace_id", ws.id)
      .order("pontuacao", { ascending: false, nullsFirst: false }).limit(60);
    if (filtro !== "todos") q = q.eq("status", filtro);
    return ok(await q, "Falha ao carregar candidatos");
  }, [ws.id, filtro]);

  async function pesquisar() {
    const r = await chamar("pesquisar-produtos", {
      workspace_id: ws.id, plataforma: "shopee", keyword: termo.trim() || undefined,
      sortType: ordem ? Number(ordem) : undefined, limit: 20,
    });
    setResumo(r);
    setFiltro("novo");
    lista.recarregar();
  }

  return (
    <>
      <h1>Pesquisar produtos</h1>
      {podeEditar && (
        <section className="cartao">
          <p className="suave">Busca na API oficial da Shopee Afiliados. Os produtos ganham uma nota pela comissão, vendas e avaliação.</p>
          <div className="linha">
            <input placeholder="Ex.: fone bluetooth, organizador…" value={termo} onChange={(e) => setTermo(e.target.value)} />
            <select value={ordem} onChange={(e) => setOrdem(e.target.value)}>
              {ORDENS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
            <Acao classe="primario" fazer={pesquisar}>Pesquisar</Acao>
          </div>
          {resumo && <p className="sucesso">{resumo.encontrados ?? 0} produtos novos{resumo.duplicados ? `, ${resumo.duplicados} repetidos` : ""}.</p>}
          <p className="suave pequeno">TikTok Shop ainda não tem pesquisa pela API: exporte a planilha da central de afiliados (importação por planilha chega na próxima etapa).</p>
        </section>
      )}
      <div className="abas">
        {[["novo", "Para avaliar"], ["selecionado", "Escolhidos"], ["descartado", "Descartados"], ["todos", "Todos"]].map(([v, n]) => (
          <button key={v} className={filtro === v ? "ativo" : ""} onClick={() => setFiltro(v)}>{n}</button>
        ))}
      </div>
      <Estado carregando={lista.carregando} erro={lista.erro} vazio={lista.dados?.length === 0 && "Nenhum produto aqui ainda."}>
        <div className="lista">
          {lista.dados?.map((c) => (
            <article key={c.candidato_id_mais_recente} className="item">
              {c.url_imagem ? <img src={c.url_imagem} alt="" className="miniatura" loading="lazy" referrerPolicy="no-referrer" /> : <div className="miniatura" />}
              <div className="item-corpo">
                <h3>{c.nome}</h3>
                <p className="suave pequeno">{c.loja_nome ?? c.plataforma} · nota {c.pontuacao ?? "—"}</p>
                <p>
                  <strong>{reais(c.preco_atual_centavos)}</strong>
                  {c.taxa_atual_percentual != null && <> · comissão {Number(c.taxa_atual_percentual)}% ({reais(c.comissao_estimada_atual_centavos)})</>}
                  {c.vendas_informadas != null && <> · {c.vendas_informadas} vendas</>}
                  {c.avaliacao != null && <> · ★ {Number(c.avaliacao)}</>}
                </p>
                <div className="linha">
                  <Selo valor={c.status} />
                  {c.url && <a href={c.url} target="_blank" rel="noreferrer">Ver na loja</a>}
                  {podeEditar && c.status !== "selecionado" && (
                    <Acao classe="primario" fazer={async () => ok(await supabase.rpc("selecionar_candidato", { p_candidato_id: c.candidato_id_mais_recente }), "Não foi possível escolher")}
                      aoTerminar={(produtoId) => ir("produtos", produtoId)}>Escolher</Acao>
                  )}
                  {podeEditar && c.status === "novo" && (
                    <Acao fazer={async () => ok(await supabase.from("candidatos_produto").update({ status: "descartado" })
                      .eq("workspace_id", ws.id).eq("plataforma", c.plataforma).eq("id_externo", c.id_externo).eq("status", "novo"), "Falha ao descartar")}
                      aoTerminar={lista.recarregar}>Descartar</Acao>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </Estado>
    </>
  );
}
