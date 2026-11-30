// Plano de montagem 9:16 (1080×1920). Descreve cenas, movimento e legendas;
// quem executa é o montador (hoje no navegador, no futuro um serviço na nuvem).
// Usa SOMENTE imagens com direito de uso registrado (produto_midias).
import type { Legenda } from "./audio.ts";

export interface ImagemAutorizada {
  caminho: string;          // caminho no bucket midias-produtos
  fonte_direito: string;
}

export type Efeito = "zoom_in" | "zoom_out" | "pan_esquerda" | "pan_direita";

export interface Cena {
  imagem: string;
  inicio: number;
  fim: number;
  efeito: Efeito;
}

export interface PlanoMontagem {
  versao: string;
  largura: number;
  altura: number;
  fps: number;
  duracao: number;
  transicao_segundos: number;
  cenas: Cena[];
  legendas: Legenda[];
  estilo_legenda: {
    fonte: string; tamanho_px: number; cor: string; destaque: string; contorno: string;
    centro_y: number; largura_max: number;
  };
  area_segura: { topo: number; base: number; direita: number };
  audio: string;            // caminho da narração no bucket videos-renderizados
}

export const VERSAO_PLANO = "montagem-1.0";
const EFEITOS: Efeito[] = ["zoom_in", "pan_esquerda", "zoom_out", "pan_direita"];

export function planejarMontagem(entrada: {
  duracao: number; imagens: ImagemAutorizada[]; legendas: Legenda[]; audio: string;
  segundosPorCena?: number;
}): PlanoMontagem {
  if (!(entrada.duracao > 0)) throw new Error("Duração da narração inválida.");
  if (!entrada.imagens.length) {
    throw new Error("Cadastre ao menos uma imagem autorizada do produto antes de montar o vídeo.");
  }
  const alvo = Math.min(Math.max(entrada.segundosPorCena ?? 3.5, 2), 6);
  const nCenas = Math.max(1, Math.round(entrada.duracao / alvo));
  const dur = entrada.duracao / nCenas;
  const cenas: Cena[] = Array.from({ length: nCenas }, (_, i) => ({
    imagem: entrada.imagens[i % entrada.imagens.length].caminho,
    inicio: Math.round(i * dur * 1000) / 1000,
    fim: Math.round((i + 1) * dur * 1000) / 1000,
    efeito: EFEITOS[i % EFEITOS.length],
  }));
  cenas[cenas.length - 1].fim = entrada.duracao;
  return {
    versao: VERSAO_PLANO,
    largura: 1080, altura: 1920, fps: 30,
    duracao: entrada.duracao,
    transicao_segundos: nCenas > 1 ? 0.3 : 0,
    cenas,
    legendas: entrada.legendas,
    estilo_legenda: {
      fonte: "700 64px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      tamanho_px: 64, cor: "#FFFFFF", destaque: "#FFE14D", contorno: "#000000",
      centro_y: 0.62, largura_max: 0.78,
    },
    // Áreas cobertas pela interface do TikTok (proporção da tela).
    area_segura: { topo: 0.1, base: 0.22, direita: 0.16 },
    audio: entrada.audio,
  };
}

/** Impressão digital do conteúdo, para impedir vídeos duplicados. */
export async function hashConteudo(partes: {
  textoFalado: string; voz: string; modeloVoz: string; imagens: string[];
}): Promise<string> {
  const base = JSON.stringify([partes.textoFalado.trim(), partes.voz, partes.modeloVoz, [...partes.imagens].sort()]);
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(base));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
