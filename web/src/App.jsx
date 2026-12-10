import React, { useEffect, useState } from "react";
import { supabase, ok } from "./supabase.js";
import { Acao } from "./ui.jsx";
import Login from "./telas/Login.jsx";
import Inicio from "./telas/Inicio.jsx";
import Pesquisa from "./telas/Pesquisa.jsx";
import Produtos from "./telas/Produtos.jsx";
import Roteiros from "./telas/Roteiros.jsx";
import Videos from "./telas/Videos.jsx";
import Publicacao from "./telas/Publicacao.jsx";
import Configuracoes from "./telas/Configuracoes.jsx";

const TELAS = [
  ["inicio", "Início", Inicio],
  ["pesquisa", "Pesquisar", Pesquisa],
  ["produtos", "Produtos", Produtos],
  ["roteiros", "Roteiros", Roteiros],
  ["videos", "Vídeos", Videos],
  ["publicacao", "Publicar", Publicacao],
  ["configuracoes", "Ajustes", Configuracoes],
];

function telaDoEndereco() {
  const [nome, ...resto] = window.location.hash.replace(/^#\/?/, "").split("/");
  return { nome: TELAS.some((t) => t[0] === nome) ? nome : "inicio", param: resto.join("/") || null };
}


export default function App() {
  const [sessao, setSessao] = useState(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSessao(data.session));
    const { data } = supabase.auth.onAuthStateChange((_ev, s) => setSessao(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (sessao === undefined) return <p className="centro suave">Carregando…</p>;
  if (!sessao) return <Login />;
  return <Painel usuario={sessao.user} />;
}

function Painel({ usuario }) {
  const [workspaces, setWorkspaces] = useState(null);
  const [wsId, setWsId] = useState(() => { try { return localStorage.getItem("ja_ws"); } catch { return null; } });
  const [tela, setTela] = useState(telaDoEndereco);
  const [erro, setErro] = useState(null);

  useEffect(() => {
    const mudar = () => setTela(telaDoEndereco());
    window.addEventListener("hashchange", mudar);
    return () => window.removeEventListener("hashchange", mudar);
  }, []);

  async function carregar() {
    try {
      const lista = ok(await supabase.from("workspace_membros")
        .select("papel, workspaces(id, nome)").eq("usuario_id", usuario.id), "Falha ao carregar suas contas");
      setWorkspaces(lista.map((m) => ({ ...m.workspaces, papel: m.papel })));
    } catch (e) { setErro(e.message); }
  }
  useEffect(() => { carregar(); }, []);

  const ws = workspaces?.find((w) => w.id === wsId) ?? workspaces?.[0];
  useEffect(() => { if (ws) try { localStorage.setItem("ja_ws", ws.id); } catch { /* sem armazenamento */ } }, [ws?.id]);

  if (erro) return <p className="centro erro">{erro}</p>;
  if (!workspaces) return <p className="centro suave">Carregando…</p>;
  if (!ws) return <CriarWorkspace aoCriar={carregar} />;

  const Tela = TELAS.find((t) => t[0] === tela.nome)[2];
  const ctx = { ws, usuario, param: tela.param, podeEditar: ws.papel !== "leitor" };
  return (
    <div className="painel">
      <header className="topo">
        <strong className="marca">J Afiliados</strong>
        {workspaces.length > 1 && (
          <select value={ws.id} onChange={(e) => setWsId(e.target.value)}>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.nome}</option>)}
          </select>
        )}
        <button className="link" onClick={() => supabase.auth.signOut()}>Sair</button>
      </header>
      <nav className="menu">
        {TELAS.map(([id, nome]) => (
          <a key={id} href={`#/${id}`} className={tela.nome === id ? "ativo" : ""}>{nome}</a>
        ))}
      </nav>
      <main className="conteudo">
        <Tela key={`${ws.id}-${tela.nome}-${tela.param}`} {...ctx} />
      </main>
    </div>
  );
}

function CriarWorkspace({ aoCriar }) {
  const [nome, setNome] = useState("Minha operação");
  return (
    <div className="centro cartao estreito">
      <h1>Bem-vindo!</h1>
      <p>Crie sua conta de afiliado para começar. Tudo o que você cadastrar fica separado nela.</p>
      <label>Nome<input value={nome} onChange={(e) => setNome(e.target.value)} /></label>
      <Acao classe="primario" desativado={!nome.trim()} aoTerminar={aoCriar}
        fazer={async () => ok(await supabase.from("workspaces").insert({ nome: nome.trim() }).select().single(),
          "Não foi possível criar")}>
        Criar
      </Acao>
    </div>
  );
}
