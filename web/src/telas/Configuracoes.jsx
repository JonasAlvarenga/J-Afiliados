import React, { useState } from "react";
import { supabase, chamar, ok, dataHora } from "../supabase.js";
import { useDados, Acao, Estado, Selo } from "../ui.jsx";

export default function Configuracoes({ ws, usuario }) {
  const dono = ws.papel === "dono";
  const integ = useDados(async () => ok(await supabase.from("integracoes").select("*")
    .eq("workspace_id", ws.id).eq("tipo", "shopee_affiliate_api").maybeSingle(), "Falha ao carregar integrações"), [ws.id]);
  const [appId, setAppId] = useState("");
  const [secret, setSecret] = useState("");
  const [resultado, setResultado] = useState(null);
  const [senha, setSenha] = useState("");
  const [nome, setNome] = useState(ws.nome);

  const mostrar = (r) => {
    setResultado(r.valida ? { ok: true, texto: "Conexão com a Shopee funcionando." } : { ok: false, texto: r.erro || "A Shopee recusou as credenciais." });
    integ.recarregar();
  };

  return (
    <>
      <h1>Ajustes</h1>

      <section className="cartao">
        <h2>Shopee Afiliados</h2>
        <Estado carregando={integ.carregando} erro={integ.erro}>
          {integ.dados ? (
            <p>App ID {integ.dados.identificador_mascara} · <Selo valor={integ.dados.status} />
              {integ.dados.ultimo_teste_em && <span className="suave pequeno"> · testado {dataHora(integ.dados.ultimo_teste_em)}</span>}
              {integ.dados.ultimo_erro && <span className="erro"> {integ.dados.ultimo_erro}</span>}</p>
          ) : <p className="suave">Não configurada.</p>}
        </Estado>
        {integ.dados && <Acao fazer={() => chamar("integracoes", { acao: "testar", workspace_id: ws.id, tipo: "shopee_affiliate_api" })} aoTerminar={mostrar}>Testar conexão</Acao>}
        {dono ? (
          <>
            <p className="suave pequeno">Pegue o App ID e o Secret em affiliate.shopee.com.br → Open API. O Secret fica guardado criptografado no servidor e nunca volta para esta tela.</p>
            <label>App ID<input value={appId} onChange={(e) => setAppId(e.target.value)} autoComplete="off" /></label>
            <label>Secret<input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" /></label>
            <Acao classe="primario" desativado={!appId.trim() || !secret.trim()}
              fazer={() => chamar("integracoes", { acao: "salvar", workspace_id: ws.id, tipo: "shopee_affiliate_api", app_id: appId.trim(), secret: secret.trim() })}
              aoTerminar={(r) => { setSecret(""); setAppId(""); mostrar(r); }}>
              Salvar e testar
            </Acao>
          </>
        ) : <p className="suave pequeno">Só o dono da conta pode trocar as credenciais.</p>}
        {resultado && <p className={resultado.ok ? "sucesso" : "erro"}>{resultado.texto}</p>}
      </section>

      <section className="cartao">
        <h2>IA (roteiro e narração)</h2>
        <p className="suave">Usa o Gemini do Google no plano gratuito. A chave fica no servidor, não aqui:</p>
        <ol className="passos">
          <li>Crie uma chave grátis em <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com</a> (não pede cartão).</li>
          <li>No Supabase, abra o projeto J Afiliados → <strong>Edge Functions → Secrets</strong>.</li>
          <li>Adicione o nome <code>GEMINI_API_KEY</code> com a chave.</li>
        </ol>
        <p className="suave pequeno">O plano gratuito tem limite diário (cerca de 10 narrações por dia).</p>
      </section>

      {dono && (
        <section className="cartao">
          <h2>Nome da conta</h2>
          <div className="linha">
            <input value={nome} onChange={(e) => setNome(e.target.value)} />
            <Acao desativado={!nome.trim() || nome === ws.nome} aoTerminar={() => window.location.reload()}
              fazer={async () => ok(await supabase.from("workspaces").update({ nome: nome.trim() }).eq("id", ws.id), "Falha ao salvar")}>Salvar</Acao>
          </div>
        </section>
      )}

      <section className="cartao">
        <h2>Minha senha</h2>
        <p className="suave pequeno">{usuario.email}</p>
        <div className="linha">
          <input type="password" placeholder="Nova senha (mín. 8)" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
          <Acao desativado={senha.length < 8} aoTerminar={() => { setSenha(""); alert("Senha alterada."); }}
            fazer={async () => { const { error } = await supabase.auth.updateUser({ password: senha }); if (error) throw new Error(error.message); }}>
            Trocar senha
          </Acao>
        </div>
      </section>
    </>
  );
}
