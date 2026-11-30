// Importação de planilhas exportadas pelas centrais de afiliados (ex.: TikTok
// Shop), alternativa permitida enquanto não há acesso à API oficial.
// O usuário informa qual coluna corresponde a cada campo (mapeamento),
// então nenhum formato de exportação é presumido.

import type { CandidatoNormalizado } from "./shopee.ts";

export type CampoCsv =
  | "id_externo" | "nome" | "url" | "url_imagem" | "link_afiliado" | "loja_nome"
  | "categoria_plataforma" | "preco" | "preco_original" | "taxa_comissao"
  | "vendas" | "avaliacao" | "quantidade_avaliacoes";

export const CAMPOS_CSV: CampoCsv[] = [
  "id_externo", "nome", "url", "url_imagem", "link_afiliado", "loja_nome",
  "categoria_plataforma", "preco", "preco_original", "taxa_comissao",
  "vendas", "avaliacao", "quantidade_avaliacoes",
];

export interface OpcoesImportacao {
  mapeamento: Partial<Record<CampoCsv, string>>; // campo → nome exato da coluna
  taxa_em_fracao?: boolean;                       // true se a planilha traz 0,12 para 12%
}

/** Parser RFC 4180 (aspas, quebras de linha em campo) com detecção de ; ou , */
export function lerCsv(texto: string): string[][] {
  const t = texto.replace(/^﻿/, "");
  const primeira = t.split(/\r?\n/, 1)[0] ?? "";
  const sep = (primeira.match(/;/g)?.length ?? 0) > (primeira.match(/,/g)?.length ?? 0) ? ";" : ",";
  const linhas: string[][] = [];
  let linha: string[] = [], campo = "", aspas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (aspas) {
      if (ch === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(campo); campo = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      linha.push(campo); campo = "";
      if (linha.some((c) => c.trim() !== "")) linhas.push(linha);
      linha = [];
    } else campo += ch;
  }
  linha.push(campo);
  if (linha.some((c) => c.trim() !== "")) linhas.push(linha);
  return linhas;
}

/**
 * Número em formato BR ou internacional: "R$ 1.234,56", "1,234.56", "12,5%", "1.234".
 * Retorna null se não for número. "mil"/"k" multiplicam e geram aviso de aproximação.
 */
export function lerNumero(v: string | undefined): { valor: number | null; aproximado: boolean } {
  if (v === undefined) return { valor: null, aproximado: false };
  let s = v.trim().toLowerCase().replace(/r\$|%|\s|\+/g, "");
  if (!s) return { valor: null, aproximado: false };
  let mult = 1, aproximado = false;
  if (s.endsWith("mil")) { mult = 1000; s = s.slice(0, -3); aproximado = true; }
  else if (s.endsWith("k")) { mult = 1000; s = s.slice(0, -1); aproximado = true; }
  const temPonto = s.includes("."), temVirgula = s.includes(",");
  if (temPonto && temVirgula) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (temVirgula) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) && !aproximado ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (temPonto && /^\d{1,3}(\.\d{3})+$/.test(s) && !aproximado) {
    s = s.replace(/\./g, "");
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { valor: null, aproximado: false };
  const n = Number(s) * mult;
  return Number.isFinite(n) ? { valor: n, aproximado } : { valor: null, aproximado: false };
}

function https(v: string | undefined): string | null {
  if (!v?.trim()) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface LinhaRejeitada { linha: number; motivo: string }

export interface ResultadoCsv {
  candidatos: CandidatoNormalizado[];
  rejeitadas: LinhaRejeitada[];
  colunas: string[];
}

export function validarMapeamento(colunas: string[], op: OpcoesImportacao): string[] {
  const erros: string[] = [];
  if (!op.mapeamento.id_externo) erros.push("Informe a coluna do ID do produto.");
  if (!op.mapeamento.nome) erros.push("Informe a coluna do nome do produto.");
  for (const [campo, coluna] of Object.entries(op.mapeamento)) {
    if (!CAMPOS_CSV.includes(campo as CampoCsv)) erros.push(`Campo desconhecido: ${campo}`);
    else if (coluna && !colunas.includes(coluna)) erros.push(`Coluna "${coluna}" não existe na planilha.`);
  }
  return erros;
}

export function converterCsv(texto: string, op: OpcoesImportacao, maxLinhas = 2000): ResultadoCsv {
  const tabela = lerCsv(texto);
  if (tabela.length === 0) return { candidatos: [], rejeitadas: [], colunas: [] };
  const colunas = tabela[0].map((c) => c.trim());
  const erros = validarMapeamento(colunas, op);
  if (erros.length) throw new Error(erros.join(" "));
  if (tabela.length - 1 > maxLinhas) throw new Error(`A planilha tem mais de ${maxLinhas} linhas.`);

  const idx = (campo: CampoCsv) => {
    const col = op.mapeamento[campo];
    return col ? colunas.indexOf(col) : -1;
  };
  const candidatos: CandidatoNormalizado[] = [];
  const rejeitadas: LinhaRejeitada[] = [];
  const vistos = new Set<string>();

  tabela.slice(1).forEach((cel, i) => {
    const n = i + 2; // número da linha na planilha (cabeçalho = 1)
    const val = (campo: CampoCsv) => {
      const j = idx(campo);
      return j >= 0 ? (cel[j] ?? "").trim() : undefined;
    };
    const id = val("id_externo"), nome = val("nome");
    if (!id) return rejeitadas.push({ linha: n, motivo: "sem ID do produto" });
    if (!nome) return rejeitadas.push({ linha: n, motivo: "sem nome do produto" });
    if (vistos.has(id)) return rejeitadas.push({ linha: n, motivo: `ID repetido (${id})` });
    vistos.add(id);

    const avisos: string[] = [];
    const preco = lerNumero(val("preco"));
    const precoOrig = lerNumero(val("preco_original"));
    const taxaBruta = lerNumero(val("taxa_comissao"));
    const vendas = lerNumero(val("vendas"));
    const aval = lerNumero(val("avaliacao"));
    const qtdAval = lerNumero(val("quantidade_avaliacoes"));

    let taxa = taxaBruta.valor;
    if (taxa !== null && op.taxa_em_fracao) taxa = taxa * 100;
    if (taxa !== null && (taxa < 0 || taxa > 100)) {
      avisos.push(`taxa de comissão fora de 0–100%: ${val("taxa_comissao")}`);
      taxa = null;
    }
    if (vendas.aproximado) avisos.push("vendas informadas de forma aproximada pela fonte");
    const notaAval = aval.valor !== null && aval.valor > 0 && aval.valor <= 5 ? aval.valor : null;
    if (aval.valor !== null && notaAval === null && aval.valor !== 0) avisos.push(`avaliação fora de 0–5: ${val("avaliacao")}`);

    const original: Record<string, string> = {};
    colunas.forEach((c, j) => { original[c] = cel[j] ?? ""; });

    candidatos.push({
      id_externo: id.slice(0, 64),
      nome: nome.slice(0, 300),
      url: https(val("url")),
      url_imagem: https(val("url_imagem")),
      link_afiliado: https(val("link_afiliado")),
      loja_nome: val("loja_nome")?.slice(0, 160) || null,
      categoria_plataforma: val("categoria_plataforma")?.slice(0, 160) || null,
      preco_centavos: preco.valor !== null && preco.valor >= 0 ? Math.round(preco.valor * 100) : null,
      preco_original_centavos: precoOrig.valor !== null && precoOrig.valor >= 0 ? Math.round(precoOrig.valor * 100) : null,
      taxa_comissao_percentual: taxa !== null ? Math.round(taxa * 100) / 100 : null,
      vendas_informadas: vendas.valor !== null && vendas.valor >= 0 ? Math.floor(vendas.valor) : null,
      avaliacao: notaAval !== null ? Math.round(notaAval * 100) / 100 : null,
      quantidade_avaliacoes: qtdAval.valor !== null && qtdAval.valor >= 0 ? Math.floor(qtdAval.valor) : null,
      dados_origem: { fonte: "csv", linha: n, colunas: original },
      avisos,
    });
  });
  return { candidatos, rejeitadas, colunas };
}
