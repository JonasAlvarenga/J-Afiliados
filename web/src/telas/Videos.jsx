import React, { useEffect, useState } from "react";
import { supabase, ok, dataHora, urlAssinada } from "../supabase.js";
import { useDados, Acao, Estado, Selo, ir } from "../ui.jsx";
import { montarVideo, salvarVideoMontado, urlsDoPlano } from "../lib/montador/montarVideo.js";

export default function Videos(props) {
  return props.param ? <DetalheVideo {...props} id={props.param} /> : <ListaVideos {...props} />;
}

function ListaVideos({ ws }) {
  const lista = useDados(async () => ok(await supabase.from("videos")
    .select("id, status, duracao_segundos, criado_em, roteiros(titulo, gancho, produtos(nome))")
    .eq("workspace_id", ws.id).neq("status", "arquivado").order("criado_em", { ascending: false }).limit(100),
  "Falha ao carregar vídeos"), [ws.id]);
  return (
    <>
      <h1>Vídeos</h1>
      <Estado carregando={lista.carregando} erro={lista.erro}
        vazio={lista.dados?.length === 0 && "Nenhum vídeo ainda. Aprove um roteiro e toque em \"Gerar narração e vídeo\"."}>
        <div className="lista">
          {lista.dados?.map((v) => (
            <a key={v.id} href={`#/videos/${v.id}`} className="item clicavel">
              <div className="item-corpo">
                <h3>{v.roteiros?.produtos?.nome ?? "Vídeo"}</h3>
                <p className="suave pequeno">{v.roteiros?.titulo || v.roteiros?.gancho} · {v.duracao_segundos ? `${Math.round(v.duracao_segundos)} s · ` : ""}{dataHora(v.criado_em)}</p>
              </div>
              <Selo valor={v.status} />
            </a>
          ))}
        </div>
      </Estado>
    </>
  );
}

function DetalheVideo({ ws, id, podeEditar }) {
  const d = useDados(async () => {
    const v = ok(await supabase.from("videos")
      .select("*, roteiros(id, titulo, gancho, descricao, hashtags, produto_id, produtos(id, nome))")
      .eq("id", id).eq("workspace_id", ws.id).single(), "Vídeo não encontrado");
    const url = v.storage_path ? await urlAssinada("videos-renderizados", v.storage_path) : null;
    const pub = await supabase.from("publicacoes").select("id, status").eq("video_id", id).eq("workspace_id", ws.id).neq("status", "cancelado");
    return { v, url, publicacoes: pub.data ?? [] };
  }, [id, ws.id]);

  const [progresso, setProgresso] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState(null);
  useEffect(() => () => previa && URL.revokeObjectURL(previa.url), [previa]);

  async function montar() {
    setErro(null);
    setProgresso(0);
    try {
      const v = d.dados.v;
      const { data: arq, error } = await supabase.storage.from("videos-renderizados").download(v.arquivos.plano);
      if (error) throw new Error("Não encontrei o plano do vídeo.");
      const plano = JSON.parse(await arq.text());
      const urls = await urlsDoPlano(supabase, plano);
      const r = await montarVideo({ plano, ...urls, aoProgredir: setProgresso });
      setPrevia({ ...r, url: URL.createObjectURL(r.blob) });
    } catch (e) {
      setErro(e.message);
    } finally {
      setProgresso(null);
    }
  }

  async function salvar() {
    await salvarVideoMontado(supabase, { workspaceId: ws.id, videoId: id, blob: previa.blob, tipo: previa.tipo, ext: previa.ext });
    setPrevia(null);
  }

  async function enviarParaPublicar() {
    const { v } = d.dados;
    const r = v.roteiros;
    const link = await supabase.from("links_afiliado").select("id, url").eq("produto_id", r.produto_id)
      .eq("workspace_id", ws.id).eq("ativo", true).order("criado_em", { ascending: false }).limit(1).maybeSingle();
    const pub = ok(await supabase.from("publicacoes").insert({
      workspace_id: ws.id, video_id: id, produto_id: r.produto_id, link_id: link.data?.id ?? null,
      fluxo: "manual", legenda: r.descricao, hashtags: r.hashtags ?? [], rotulo_ia: v.conteudo_ia,
      divulgacao_comercial: "promocional", status: "aguardando_aprovacao",
    }).select("id").single(), "Não foi possível criar a publicação");
    return pub.id;
  }

  return (
    <Estado carregando={d.carregando && !d.dados} erro={d.erro}>
      {d.dados && (() => {
        const { v, url, publicacoes } = d.dados;
        const montando = progresso !== null;
        return (
          <>
            <a href="#/videos" className="voltar">← Vídeos</a>
            <div className="linha entre"><h1>{v.roteiros?.produtos?.nome}</h1><Selo valor={v.status} /></div>
            <p className="suave">Roteiro: <a href={`#/roteiros/${v.roteiros?.id}`}>{v.roteiros?.titulo || v.roteiros?.gancho}</a>
              {v.duracao_segundos && <> · {Math.round(v.duracao_segundos)} s</>}</p>
            {v.arquivos?.avisos?.length > 0 && <div className="aviso">{v.arquivos.avisos.map((a, i) => <p key={i}>⚠️ {a}</p>)}</div>}

            {previa ? (
              <section className="cartao">
                <h2>Prévia</h2>
                <video className="player" src={previa.url} controls playsInline />
                <div className="linha">
                  <Acao classe="primario" fazer={salvar} aoTerminar={d.recarregar}>Ficou bom, salvar</Acao>
                  <button onClick={() => setPrevia(null)}>Descartar</button>
                </div>
              </section>
            ) : url ? (
              <section className="cartao">
                <video className="player" src={url} controls playsInline />
                <div className="linha">
                  <a className="botao" href={url} download={`video-${id.slice(0, 8)}.${v.storage_path.split(".").pop()}`}>Baixar vídeo</a>
                  {podeEditar && publicacoes.length === 0 && (
                    <Acao classe="primario" fazer={enviarParaPublicar} aoTerminar={(pid) => ir("publicacao", pid)}>Enviar para publicação</Acao>
                  )}
                  {publicacoes.map((p) => <a key={p.id} href={`#/publicacao/${p.id}`}>Ver publicação <Selo valor={p.status} /></a>)}
                </div>
              </section>
            ) : null}

            {podeEditar && v.arquivos?.plano && !previa && (
              <section className="cartao">
                <h2>{v.status === "pronto" ? "Montar de novo" : "Montar o vídeo"}</h2>
                <p className="suave">A montagem roda neste aparelho e leva o tempo do vídeo (~{Math.round(v.duracao_segundos ?? 25)} s).
                  Deixe esta tela aberta e não troque de aba até terminar.</p>
                {montando ? (
                  <div className="barra"><div style={{ width: `${Math.round(progresso * 100)}%` }} /><span>Montando… {Math.round(progresso * 100)}%</span></div>
                ) : (
                  <button className={v.status === "pronto" ? "" : "primario"} onClick={montar}>Montar agora</button>
                )}
                {erro && <p className="erro">{erro}</p>}
              </section>
            )}
            {podeEditar && publicacoes.length === 0 && (
              <Acao classe="perigo" confirmar="Arquivar este vídeo?"
                fazer={async () => ok(await supabase.from("videos").update({ status: "arquivado" }).eq("id", id).eq("workspace_id", ws.id))}
                aoTerminar={() => ir("videos")}>Arquivar vídeo</Acao>
            )}
          </>
        );
      })()}
    </Estado>
  );
}
