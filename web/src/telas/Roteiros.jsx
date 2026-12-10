import React, { useState } from "react";
import { supabase, chamar, ok, dataHora } from "../supabase.js";
import { useDados, Acao, Estado, Selo, ir } from "../ui.jsx";

export default function Roteiros(props) {
  return props.param ? <DetalheRoteiro {...props} id={props.param} /> : <ListaRoteiros {...props} />;
}

function ListaRoteiros({ ws }) {
  const [filtro, setFiltro] = useState("rascunho");
  const lista = useDados(async () => ok(await supabase.from("roteiros")
    .select("id, titulo, gancho, status, criado_em, produtos(nome)")
    .eq("workspace_id", ws.id).eq("status", filtro).order("criado_em", { ascending: false }).limit(100),
  "Falha ao carregar roteiros"), [ws.id, filtro]);
  return (
    <>
      <h1>Roteiros</h1>
      <div className="abas">
        {[["rascunho", "Para revisar"], ["aprovado", "Aprovados"], ["rejeitado", "Rejeitados"]].map(([v, n]) => (
          <button key={v} className={filtro === v ? "ativo" : ""} onClick={() => setFiltro(v)}>{n}</button>
        ))}
      </div>
      <Estado carregando={lista.carregando} erro={lista.erro}
        vazio={lista.dados?.length === 0 && "Nada aqui. Gere roteiros na página de cada produto."}>
        <div className="lista">
          {lista.dados?.map((r) => (
            <a key={r.id} href={`#/roteiros/${r.id}`} className="item clicavel">
              <div className="item-corpo">
                <h3>{r.titulo || r.gancho}</h3>
                <p className="suave pequeno">{r.produtos?.nome} · {dataHora(r.criado_em)}</p>
              </div>
              <Selo valor={r.status} />
            </a>
          ))}
        </div>
      </Estado>
    </>
  );
}

const CAMPOS = [
  ["titulo", "Título", 1],
  ["gancho", "Gancho (primeira frase)", 2],
  ["corpo", "Corpo", 5],
  ["chamada_acao", "Chamada para ação", 2],
  ["descricao", "Legenda do post", 4],
];

function DetalheRoteiro({ ws, id, usuario, podeEditar }) {
  const [form, setForm] = useState(null);
  const d = useDados(async () => {
    const r = ok(await supabase.from("roteiros").select("*, produtos(id, nome)").eq("id", id).eq("workspace_id", ws.id).single(), "Roteiro não encontrado");
    const v = await supabase.from("videos").select("id, status").eq("roteiro_id", id).eq("workspace_id", ws.id).neq("status", "arquivado");
    setForm({ ...r, hashtags: (r.hashtags ?? []).join(" ") });
    return { r, videos: v.data ?? [] };
  }, [id, ws.id]);

  const alterado = form && d.dados && CAMPOS.some(([k]) => (form[k] ?? "") !== (d.dados.r[k] ?? ""))
    || (form && d.dados && form.hashtags !== (d.dados.r.hashtags ?? []).join(" "));

  async function salvar() {
    const hashtags = form.hashtags.split(/[\s,]+/).filter(Boolean).map((h) => (h.startsWith("#") ? h : `#${h}`));
    const mudancas = Object.fromEntries(CAMPOS.map(([k]) => [k, form[k]?.trim() || null]));
    if (!mudancas.gancho || !mudancas.corpo) throw new Error("Gancho e corpo são obrigatórios.");
    // Texto mudou: precisa de nova aprovação.
    ok(await supabase.from("roteiros").update({ ...mudancas, hashtags, status: "rascunho", aprovado_por: null, aprovado_em: null })
      .eq("id", id).eq("workspace_id", ws.id), "Falha ao salvar");
  }
  const mudarStatus = (status) => async () => ok(await supabase.from("roteiros").update(status === "aprovado"
    ? { status, aprovado_por: usuario.id, aprovado_em: new Date().toISOString() }
    : { status, aprovado_por: null, aprovado_em: null }).eq("id", id).eq("workspace_id", ws.id), "Falha ao atualizar");

  return (
    <Estado carregando={d.carregando && !d.dados} erro={d.erro}>
      {d.dados && form && (() => {
        const { r, videos } = d.dados;
        return (
          <>
            <a href="#/roteiros" className="voltar">← Roteiros</a>
            <div className="linha entre"><h1>Roteiro</h1><Selo valor={r.status} /></div>
            <p className="suave">Produto: <a href={`#/produtos/${r.produtos?.id}`}>{r.produtos?.nome}</a>
              {r.duracao_estimada_segundos && <> · fala de ~{Number(r.duracao_estimada_segundos)} s</>}</p>
            {r.avisos?.length > 0 && (
              <div className="aviso">{r.avisos.map((a, i) => <p key={i}>⚠️ {typeof a === "string" ? a : a.mensagem ?? JSON.stringify(a)}</p>)}</div>
            )}
            <section className="cartao">
              {CAMPOS.map(([k, nome, linhas]) => (
                <label key={k}>{nome}
                  {linhas === 1
                    ? <input value={form[k] ?? ""} disabled={!podeEditar} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                    : <textarea rows={linhas} value={form[k] ?? ""} disabled={!podeEditar} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />}
                </label>
              ))}
              <label>Hashtags<input value={form.hashtags} disabled={!podeEditar} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} /></label>
              <p className="suave pequeno">Revise: o texto só pode falar o que é verdade sobre o produto. Nada de "eu usei", depoimentos ou promessas.</p>
            </section>
            {podeEditar && (
              <div className="linha">
                {alterado && <Acao classe="primario" fazer={salvar} aoTerminar={d.recarregar}>Salvar alterações</Acao>}
                {!alterado && r.status !== "aprovado" && <Acao classe="primario" fazer={mudarStatus("aprovado")} aoTerminar={d.recarregar}>Aprovar</Acao>}
                {!alterado && r.status === "rascunho" && <Acao fazer={mudarStatus("rejeitado")} aoTerminar={d.recarregar}>Rejeitar</Acao>}
                {!alterado && r.status === "aprovado" && videos.length === 0 && (
                  <Acao classe="primario" fazer={() => chamar("gerar-narracao", { workspace_id: ws.id, roteiro_id: id })}
                    aoTerminar={(x) => ir("videos", x.video_id)}>Gerar narração e vídeo</Acao>
                )}
              </div>
            )}
            {videos.map((v) => (
              <p key={v.id}>🎬 <a href={`#/videos/${v.id}`}>Ver vídeo deste roteiro</a> <Selo valor={v.status} /></p>
            ))}
          </>
        );
      })()}
    </Estado>
  );
}
