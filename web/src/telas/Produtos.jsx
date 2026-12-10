import React, { useState } from "react";
import { supabase, chamar, ok, reais, urlAssinada } from "../supabase.js";
import { useDados, Acao, Estado, Selo, ir } from "../ui.jsx";

export default function Produtos(props) {
  return props.param ? <DetalheProduto {...props} id={props.param} /> : <ListaProdutos {...props} />;
}

function ListaProdutos({ ws, podeEditar }) {
  const [novo, setNovo] = useState(false);
  const lista = useDados(async () => ok(await supabase.from("produtos")
    .select("id, nome, preco_centavos, plataforma, status, produto_midias(storage_path, tipo)")
    .eq("workspace_id", ws.id).neq("status", "arquivado").order("criado_em", { ascending: false }), "Falha ao carregar produtos"), [ws.id]);

  return (
    <>
      <div className="linha entre">
        <h1>Produtos</h1>
        {podeEditar && <button onClick={() => setNovo(!novo)}>{novo ? "Fechar" : "+ Cadastrar manualmente"}</button>}
      </div>
      {novo && <NovoProduto ws={ws} aoCriar={(id) => ir("produtos", id)} />}
      <Estado carregando={lista.carregando} erro={lista.erro}
        vazio={lista.dados?.length === 0 && "Nenhum produto ainda. Escolha produtos em Pesquisar ou cadastre manualmente."}>
        <div className="lista">
          {lista.dados?.map((p) => (
            <a key={p.id} className="item clicavel" href={`#/produtos/${p.id}`}>
              <div className="item-corpo">
                <h3>{p.nome}</h3>
                <p className="suave pequeno">{reais(p.preco_centavos)} · {p.plataforma} · {p.produto_midias.filter((m) => m.tipo === "imagem").length} imagem(ns)</p>
              </div>
              <Selo valor={p.status} />
            </a>
          ))}
        </div>
      </Estado>
    </>
  );
}

function NovoProduto({ ws, aoCriar }) {
  const [f, setF] = useState({ nome: "", preco: "", url_produto: "", plataforma: "shopee", descricao: "" });
  const campo = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function salvar() {
    const preco = f.preco ? Math.round(Number(String(f.preco).replace(/\./g, "").replace(",", ".")) * 100) : null;
    if (preco != null && !Number.isFinite(preco)) throw new Error("Preço inválido.");
    if (f.url_produto && !/^https:\/\//i.test(f.url_produto)) throw new Error("O link precisa começar com https://");
    const p = ok(await supabase.from("produtos").insert({
      workspace_id: ws.id, nome: f.nome.trim(), preco_centavos: preco, plataforma: f.plataforma,
      url_produto: f.url_produto.trim() || null, descricao: f.descricao.trim() || null, origem: "manual",
    }).select("id").single(), "Não foi possível cadastrar");
    return p.id;
  }
  return (
    <section className="cartao">
      <label>Nome do produto<input value={f.nome} onChange={campo("nome")} /></label>
      <div className="linha">
        <label>Preço (R$)<input inputMode="decimal" value={f.preco} onChange={campo("preco")} placeholder="49,90" /></label>
        <label>Loja<select value={f.plataforma} onChange={campo("plataforma")}>
          <option value="shopee">Shopee</option><option value="tiktok_shop">TikTok Shop</option><option value="outra">Outra</option>
        </select></label>
      </div>
      <label>Link do produto<input value={f.url_produto} onChange={campo("url_produto")} placeholder="https://…" /></label>
      <label>Descrição oficial (a IA só usa o que estiver aqui)<textarea rows={4} value={f.descricao} onChange={campo("descricao")} /></label>
      <Acao classe="primario" desativado={!f.nome.trim()} fazer={salvar} aoTerminar={aoCriar}>Cadastrar</Acao>
    </section>
  );
}

const DIREITOS = [
  ["proprio", "Foto minha"],
  ["fornecido_pela_loja", "Enviada pela loja"],
  ["licenciado", "Licenciada"],
];

function DetalheProduto({ ws, id, podeEditar }) {
  const d = useDados(async () => {
    const p = ok(await supabase.from("produtos").select("*").eq("id", id).eq("workspace_id", ws.id).single(), "Produto não encontrado");
    const [midias, links, comissoes, roteiros] = await Promise.all([
      supabase.from("produto_midias").select("*").eq("produto_id", id).eq("workspace_id", ws.id).order("criado_em"),
      supabase.from("links_afiliado").select("*").eq("produto_id", id).eq("workspace_id", ws.id).order("criado_em", { ascending: false }),
      supabase.from("comissoes").select("*").eq("produto_id", id).eq("workspace_id", ws.id).is("valido_ate", null),
      supabase.from("roteiros").select("id, titulo, gancho, status, criado_em").eq("produto_id", id).eq("workspace_id", ws.id).order("criado_em", { ascending: false }),
    ]);
    const comUrl = await Promise.all((midias.data ?? []).map(async (m) => ({ ...m, url: await urlAssinada("midias-produtos", m.storage_path) })));
    return { p, midias: comUrl, links: links.data ?? [], comissao: comissoes.data?.[0], roteiros: roteiros.data ?? [] };
  }, [id, ws.id]);

  const [direito, setDireito] = useState("proprio");
  const [link, setLink] = useState("");
  const [duracao, setDuracao] = useState(25);

  async function enviarImagem(e) {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    if (!/^image\/(jpeg|png|webp)$/.test(arquivo.type)) return alert("Use JPG, PNG ou WEBP.");
    const ext = arquivo.type.split("/")[1].replace("jpeg", "jpg");
    const caminho = `${ws.id}/${id}/${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from("midias-produtos").upload(caminho, arquivo, { contentType: arquivo.type });
    if (up.error) return alert("Falha ao enviar a imagem: " + up.error.message);
    const r = await supabase.from("produto_midias").insert({
      workspace_id: ws.id, produto_id: id, tipo: "imagem", storage_path: caminho, fonte_direito: direito,
      descricao_direito: DIREITOS.find((x) => x[0] === direito)[1],
    });
    if (r.error) alert("Imagem enviada, mas não registrada: " + r.error.message);
    d.recarregar();
  }

  async function gerarRoteiro() {
    try {
      const r = await chamar("gerar-roteiro", { workspace_id: ws.id, produto_id: id, duracao_alvo: duracao });
      ir("roteiros", r.roteiro.id);
    } catch (e) {
      const problemas = e.dados?.problemas;
      throw new Error(problemas?.length ? `${e.message} ${problemas.map(String).join(" ")}` : e.message);
    }
  }

  return (
    <Estado carregando={d.carregando} erro={d.erro}>
      {d.dados && (() => {
        const { p, midias, links, comissao, roteiros } = d.dados;
        const imagens = midias.filter((m) => m.tipo === "imagem");
        return (
          <>
            <a href="#/produtos" className="voltar">← Produtos</a>
            <h1>{p.nome}</h1>
            <p>
              <strong>{reais(p.preco_centavos)}</strong>
              {p.preco_original_centavos > p.preco_centavos && <span className="riscado"> {reais(p.preco_original_centavos)}</span>}
              {comissao && <> · comissão {Number(comissao.taxa_percentual)}%</>}
              {" · "}{p.plataforma}{p.url_produto && <> · <a href={p.url_produto} target="_blank" rel="noreferrer">ver na loja</a></>}
            </p>
            {p.descricao && <p className="suave">{p.descricao}</p>}

            <section className="cartao">
              <h2>Imagens do vídeo</h2>
              <div className="galeria">
                {imagens.map((m) => (
                  <figure key={m.id}>
                    {m.url ? <img src={m.url} alt="" /> : <div className="miniatura" />}
                    <figcaption className="pequeno suave">{m.descricao_direito?.startsWith("Imagem da API") ? "API oficial" : m.descricao_direito ?? m.fonte_direito}
                      {podeEditar && <button className="link perigo" onClick={async () => {
                        if (!window.confirm("Remover esta imagem?")) return;
                        await supabase.from("produto_midias").delete().eq("id", m.id).eq("workspace_id", ws.id);
                        await supabase.storage.from("midias-produtos").remove([m.storage_path]);
                        d.recarregar();
                      }}> remover</button>}
                    </figcaption>
                  </figure>
                ))}
              </div>
              {imagens.length === 0 && <p className="suave">Sem imagens. O vídeo precisa de pelo menos uma.</p>}
              {podeEditar && (
                <div className="linha">
                  {p.id_externo && <Acao fazer={() => chamar("importar-midia", { workspace_id: ws.id, produto_id: id })} aoTerminar={d.recarregar}>Trazer imagem oficial</Acao>}
                  <select value={direito} onChange={(e) => setDireito(e.target.value)} title="De onde vem a imagem">
                    {DIREITOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                  </select>
                  <label className="botao">Enviar imagem<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={enviarImagem} /></label>
                </div>
              )}
            </section>

            <section className="cartao">
              <h2>Link de afiliado</h2>
              {links.length === 0 && <p className="suave">Nenhum link. Cole o seu link de afiliado para ele ir na legenda.</p>}
              {links.map((l) => (
                <p key={l.id} className="quebra">{l.ativo ? "✅" : "⏸️"} <a href={l.url} target="_blank" rel="noreferrer">{l.url}</a></p>
              ))}
              {podeEditar && (
                <div className="linha">
                  <input placeholder="https://s.shopee.com.br/…" value={link} onChange={(e) => setLink(e.target.value)} />
                  <Acao desativado={!/^https:\/\/\S+$/i.test(link.trim())} aoTerminar={() => { setLink(""); d.recarregar(); }}
                    fazer={async () => ok(await supabase.from("links_afiliado").insert({ workspace_id: ws.id, produto_id: id, url: link.trim(), origem: "manual" }), "Falha ao salvar o link")}>
                    Adicionar
                  </Acao>
                </div>
              )}
            </section>

            <section className="cartao">
              <h2>Roteiros</h2>
              {roteiros.map((r) => (
                <a key={r.id} href={`#/roteiros/${r.id}`} className="item clicavel">
                  <div className="item-corpo"><h3>{r.titulo || r.gancho}</h3></div>
                  <Selo valor={r.status} />
                </a>
              ))}
              {podeEditar && (
                <div className="linha">
                  <label>Duração
                    <select value={duracao} onChange={(e) => setDuracao(Number(e.target.value))}>
                      {[15, 20, 25, 30].map((s) => <option key={s} value={s}>{s} s</option>)}
                    </select>
                  </label>
                  <Acao classe="primario" fazer={gerarRoteiro}>Gerar roteiro com IA</Acao>
                </div>
              )}
            </section>

            {podeEditar && (
              <Acao classe="perigo" confirmar="Arquivar este produto? Ele some da lista, mas o histórico continua."
                fazer={async () => ok(await supabase.from("produtos").update({ status: "arquivado" }).eq("id", id).eq("workspace_id", ws.id))}
                aoTerminar={() => ir("produtos")}>Arquivar produto</Acao>
            )}
          </>
        );
      })()}
    </Estado>
  );
}
