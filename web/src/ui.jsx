import React, { useCallback, useEffect, useState } from "react";

/** Carrega dados assíncronos com estado de carregando/erro e função para recarregar. */
export function useDados(carregar, deps = []) {
  const [estado, setEstado] = useState({ dados: null, erro: null, carregando: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const recarregar = useCallback(async () => {
    setEstado((s) => ({ ...s, carregando: true }));
    try {
      setEstado({ dados: await carregar(), erro: null, carregando: false });
    } catch (e) {
      setEstado({ dados: null, erro: e.message, carregando: false });
    }
  }, deps);
  useEffect(() => { recarregar(); }, [recarregar]);
  return { ...estado, recarregar };
}

/** Botão que mostra "aguarde" enquanto a ação roda e exibe o erro, se houver. */
export function Acao({ children, fazer, classe = "", desativado, aoTerminar, confirmar }) {
  const [rodando, setRodando] = useState(false);
  const [erro, setErro] = useState(null);
  async function clicar() {
    if (confirmar && !window.confirm(confirmar)) return;
    setRodando(true);
    setErro(null);
    try {
      const r = await fazer();
      aoTerminar?.(r);
    } catch (e) {
      setErro(e.message);
    } finally {
      setRodando(false);
    }
  }
  return (
    <span className="acao">
      <button className={classe} onClick={clicar} disabled={rodando || desativado}>
        {rodando ? "Aguarde…" : children}
      </button>
      {erro && <span className="erro">{erro}</span>}
    </span>
  );
}

export function Estado({ carregando, erro, vazio, children }) {
  if (carregando) return <p className="suave">Carregando…</p>;
  if (erro) return <p className="erro">{erro}</p>;
  if (vazio) return <p className="suave">{vazio}</p>;
  return children;
}

export function Selo({ valor }) {
  const nomes = {
    rascunho: "Rascunho", aprovado: "Aprovado", rejeitado: "Rejeitado", arquivado: "Arquivado",
    pendente: "Pendente", aguardando_montagem: "Falta montar", renderizando: "Montando", pronto: "Pronto",
    falhou: "Falhou", aguardando_aprovacao: "Aguardando aprovação", agendado: "Agendado",
    publicando: "Publicando", publicado: "Publicado", cancelado: "Cancelado",
    novo: "Novo", selecionado: "Selecionado", descartado: "Descartado", ativo: "Ativo", pausado: "Pausado",
    configurada: "Configurada", valida: "Funcionando", invalida: "Com erro",
  };
  return <span className={`selo selo-${valor}`}>{nomes[valor] ?? valor}</span>;
}

/** Navega para uma tela do painel (endereço com #, funciona em qualquer host). */
export function ir(nome, param) {
  window.location.hash = param ? `/${nome}/${param}` : `/${nome}`;
}
