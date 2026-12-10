import React, { useState } from "react";
import { supabase, ok, dataHora, urlAssinada } from "../supabase.js";
import { useDados, Acao, Estado, Selo, ir } from "../ui.jsx";

export default function Publicacao(props) {
  return props.param ? <DetalhePublicacao {...props} id={props.param} /> : <Fila {...props} />;
}

function Fila({ ws }) {
  const [filtro, setFiltro] = useState("fila");
  const lista = useDados(async () => {
    let q = supabase.from("publicacoes").select("id, status, criado_em, publicado_em, produtos(nome)")
      .eq("workspace_id", ws.id).order("criado_em", { ascending: false }).limit(100);
    q = filtro === "fila" ? q.in("status", ["rascunho", "aguardando_aprovacao", "aprovado", "agendado", "falhou"]) : q.eq("status", filtro);
    return ok(await q, "Falha ao carregar publicações");
  }, [ws.id, filtro]);
  return (
    <>
      <h1>Publicar</h1>
      <div className="abas">
        {[["fila", "Na fila"], ["publicado", "Publicados"], ["cancelado", "Cancelados"]].map(([v, n]) => (
          <button key={v} className={filtro === v ? "ativo" : ""} onClick={() => setFiltro(v)}>{n}</button>
        ))}
      </div>
      <Estado carregando={lista.carregando} erro={lista.erro}
        vazio={lista.dados?.length === 0 && "Nada aqui. Em Vídeos, toque em \"Enviar para publicação\" num vídeo pronto."}>
        <div className="lista">
          {lista.dados?.map((p) => (
            <a key={p.id} href={`#/publicacao/${p.id}`} className="item clicavel">
              <div className="item-corpo">
                <h3>{p.produtos?.nome ?? "Publicação"}</h3>
                <p className="suave pequeno">{p.publicado_em ? `Publicado ${dataHora(p.publicado_em)}` : `Criado ${dataHora(p.criado_em)}`}</p>
              </div>
              <Selo valor={p.status} />
            </a>
          ))}
        </div>
      </Estado>
    </>
  );
}

const ITENS = [
  ["produto_correto", "O vídeo mostra o produto certo, com preço e informações corretos"],
  ["alegacoes_verificaveis", "Tudo o que é dito é verdade e está na descrição oficial"],
  ["sem_depoimento_falso", "Não há depoimento falso nem \"eu usei\""],
  ["direito_de_imagem", "As imagens são oficiais, minhas ou autorizadas"],
  ["musica_licenciada", "Sem música (ou só música liberada no TikTok)"],
  ["rotulo_ia", "Vou ativar o rótulo \"Conteúdo gerado por IA\" no TikTok"],
  ["divulgacao_comercial", "Vou ativar \"Divulgação de conteúdo\" (conteúdo promocional) no TikTok"],
];

function DetalhePublicacao({ ws, id, usuario, podeEditar }) {
  const d = useDados(async () => {
    const p = ok(await supabase.from("publicacoes")
      .select("*, produtos(id, nome), links_afiliado(url), videos(id, storage_path)")
      .eq("id", id).eq("workspace_id", ws.id).single(), "Publicação não encontrada");
    let check = ok(await supabase.from("checklist_conformidade").select("*").eq("publicacao_id", id).eq("workspace_id", ws.id), "Falha no checklist");
    if (check.length < ITENS.length && podeEditar) {
      const faltam = ITENS.filter(([k]) => !check.some((c) => c.item === k));
      await supabase.from("checklist_conformidade").insert(faltam.map(([item]) => ({ workspace_id: ws.id, publicacao_id: id, item })));
      check = ok(await supabase.from("checklist_conformidade").select("*").eq("publicacao_id", id).eq("workspace_id", ws.id));
    }
    const url = p.videos?.storage_path ? await urlAssinada("videos-renderizados", p.videos.storage_path) : null;
    return { p, check, url };
  }, [id, ws.id]);
  const [postUrl, setPostUrl] = useState("");
  const [copiado, setCopiado] = useState(false);

  async function marcar(c) {
    const novo = !c.ok;
    ok(await supabase.from("checklist_conformidade").update(novo
      ? { ok: true, verificado_por: usuario.id, verificado_em: new Date().toISOString() }
      : { ok: false, verificado_por: null, verificado_em: null }).eq("id", c.id).eq("workspace_id", ws.id), "Falha ao marcar");
    d.recarregar();
  }
  const atualizar = (campos) => async () => ok(await supabase.from("publicacoes").update(campos).eq("id", id).eq("workspace_id", ws.id), "Falha ao atualizar");

  return (
    <Estado carregando={d.carregando && !d.dados} erro={d.erro}>
      {d.dados && (() => {
        const { p, check, url } = d.dados;
        const legenda = [p.legenda, p.links_afiliado?.url && `🛒 ${p.links_afiliado.url}`, (p.hashtags ?? []).join(" ")].filter(Boolean).join("\n\n");
        const tudoOk = ITENS.every(([k]) => check.find((c) => c.item === k)?.ok);
        const aberta = !["publicado", "cancelado"].includes(p.status);
        return (
          <>
            <a href="#/publicacao" className="voltar">← Publicar</a>
            <div className="linha entre"><h1>{p.produtos?.nome}</h1><Selo valor={p.status} /></div>

            <section className="cartao">
              {url && <video className="player" src={url} controls playsInline />}
              <div className="linha">
                {url && <a className="botao" href={url} download={`video-${id.slice(0, 8)}.${p.videos.storage_path.split(".").pop()}`}>Baixar vídeo</a>}
                {p.videos?.id && <a href={`#/videos/${p.videos.id}`}>Abrir vídeo</a>}
              </div>
              <label>Legenda para colar no TikTok<textarea rows={7} readOnly value={legenda} /></label>
              <button onClick={async () => { await navigator.clipboard.writeText(legenda); setCopiado(true); setTimeout(() => setCopiado(false), 2000); }}>
                {copiado ? "Copiado!" : "Copiar legenda"}</button>
              {!p.links_afiliado && <p className="aviso">Sem link de afiliado. Adicione na página do <a href={`#/produtos/${p.produtos?.id}`}>produto</a> antes de enviar para publicação.</p>}
            </section>

            {aberta && (
              <section className="cartao">
                <h2>Checklist antes de publicar</h2>
                {check.length === 0 && <p className="suave">Somente quem edita pode preencher o checklist.</p>}
                {ITENS.map(([k, texto]) => {
                  const c = check.find((x) => x.item === k);
                  if (!c) return null;
                  return (
                    <label key={k} className="marcar">
                      <input type="checkbox" checked={c.ok} disabled={!podeEditar || p.status === "aprovado"} onChange={() => marcar(c)} /> {texto}
                    </label>
                  );
                })}
                {podeEditar && p.status !== "aprovado" && (
                  <Acao classe="primario" desativado={!tudoOk} aoTerminar={d.recarregar}
                    fazer={atualizar({ status: "aprovado", aprovado_por: usuario.id, aprovado_em: new Date().toISOString() })}>
                    Aprovar publicação
                  </Acao>
                )}
                {!tudoOk && p.status !== "aprovado" && <p className="suave pequeno">Marque todos os itens para aprovar.</p>}
              </section>
            )}

            {p.status === "aprovado" && podeEditar && (
              <section className="cartao">
                <h2>Postar no TikTok (manual)</h2>
                <p className="suave pequeno">A postagem automática depende da aprovação da API do TikTok. Até lá:</p>
                <ol className="passos">
                  <li>Baixe o vídeo e copie a legenda (acima).</li>
                  <li>No app do TikTok, toque em <strong>+</strong> e escolha o vídeo da galeria.</li>
                  <li>Cole a legenda. Em <strong>Mais opções</strong>, ative <strong>Conteúdo gerado por IA</strong> e <strong>Divulgação de conteúdo → Sua marca/Conteúdo de marca</strong>.</li>
                  <li>Se tiver TikTok Shop afiliado, adicione o produto pelo botão <strong>Adicionar link</strong>.</li>
                  <li>Publique e cole aqui o link do post.</li>
                </ol>
                <div className="linha">
                  <input placeholder="https://www.tiktok.com/@…/video/…" value={postUrl} onChange={(e) => setPostUrl(e.target.value)} />
                  <Acao classe="primario" aoTerminar={d.recarregar} desativado={postUrl.trim() !== "" && !/^https:\/\//i.test(postUrl.trim())}
                    fazer={atualizar({ status: "publicado", publicado_em: new Date().toISOString(), url_post: postUrl.trim() || null })}>
                    Marcar como publicado
                  </Acao>
                </div>
              </section>
            )}

            {p.status === "publicado" && (
              <p className="sucesso">Publicado em {dataHora(p.publicado_em)}{p.url_post && <> · <a href={p.url_post} target="_blank" rel="noreferrer">ver post</a></>}</p>
            )}
            {aberta && podeEditar && (
              <Acao classe="perigo" confirmar="Cancelar esta publicação?" aoTerminar={() => ir("publicacao")}
                fazer={atualizar({ status: "cancelado" })}>Cancelar publicação</Acao>
            )}
          </>
        );
      })()}
    </Estado>
  );
}
