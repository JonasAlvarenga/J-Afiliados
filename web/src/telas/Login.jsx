import React, { useState } from "react";
import { supabase } from "../supabase.js";

export default function Login() {
  const [modo, setModo] = useState("entrar");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [msg, setMsg] = useState(null);
  const [rodando, setRodando] = useState(false);

  async function enviar(e) {
    e.preventDefault();
    setRodando(true);
    setMsg(null);
    const base = window.location.href.split("#")[0];
    let r;
    if (modo === "entrar") r = await supabase.auth.signInWithPassword({ email, password: senha });
    else if (modo === "criar") r = await supabase.auth.signUp({ email, password: senha, options: { emailRedirectTo: base } });
    else r = await supabase.auth.resetPasswordForEmail(email, { redirectTo: base });
    setRodando(false);
    if (r.error) {
      const t = r.error.message;
      setMsg({ erro: true, texto: /invalid login/i.test(t) ? "E-mail ou senha incorretos." :
        /not confirmed/i.test(t) ? "Confirme seu e-mail pelo link que enviamos antes de entrar." : t });
    } else if (modo === "criar" && !r.data.session) {
      setMsg({ texto: "Conta criada! Abra o e-mail que enviamos e clique no link para confirmar." });
    } else if (modo === "recuperar") {
      setMsg({ texto: "Se o e-mail existir, enviamos um link para criar uma nova senha." });
    }
  }

  return (
    <form className="centro cartao estreito" onSubmit={enviar}>
      <h1>J Afiliados</h1>
      <p className="suave">{modo === "criar" ? "Criar conta" : modo === "recuperar" ? "Recuperar senha" : "Entrar"}</p>
      <label>E-mail<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
      {modo !== "recuperar" && (
        <label>Senha<input type="password" required minLength={8} value={senha}
          onChange={(e) => setSenha(e.target.value)} autoComplete={modo === "criar" ? "new-password" : "current-password"} /></label>
      )}
      <button className="primario" disabled={rodando}>{rodando ? "Aguarde…" : modo === "criar" ? "Criar conta" : modo === "recuperar" ? "Enviar link" : "Entrar"}</button>
      {msg && <p className={msg.erro ? "erro" : "sucesso"}>{msg.texto}</p>}
      <div className="linha-links">
        {modo !== "entrar" && <button type="button" className="link" onClick={() => setModo("entrar")}>Já tenho conta</button>}
        {modo !== "criar" && <button type="button" className="link" onClick={() => setModo("criar")}>Criar conta</button>}
        {modo !== "recuperar" && <button type="button" className="link" onClick={() => setModo("recuperar")}>Esqueci a senha</button>}
      </div>
    </form>
  );
}
