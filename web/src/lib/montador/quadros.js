// Cálculos puros de cada quadro do vídeo (sem DOM): testáveis em Node.

const suave = (x) => 0.5 - Math.cos(Math.PI * Math.min(Math.max(x, 0), 1)) / 2;

/** Cena ativa no tempo t e opacidade (transição cruzada no início da cena). */
export function cenasNoTempo(plano, t) {
  const ativas = [];
  plano.cenas.forEach((c, i) => {
    if (t >= c.inicio && (t < c.fim || i === plano.cenas.length - 1)) {
      const entrada = plano.transicao_segundos > 0 && i > 0
        ? suave((t - c.inicio) / plano.transicao_segundos) : 1;
      ativas.push({ cena: c, indice: i, opacidade: entrada });
      if (entrada < 1 && i > 0) ativas.unshift({ cena: plano.cenas[i - 1], indice: i - 1, opacidade: 1 });
    }
  });
  return ativas;
}

/**
 * Enquadramento da imagem (efeito "cover" + movimento lento).
 * Retorna escala e deslocamento para desenhar a imagem centralizada no quadro.
 */
export function enquadramento(cena, t, quadroL, quadroA, imgL, imgA) {
  const p = suave((t - cena.inicio) / Math.max(0.001, cena.fim - cena.inicio));
  const cobrir = Math.max(quadroL / imgL, quadroA / imgA);
  let zoom = 1.08, dx = 0;
  switch (cena.efeito) {
    case "zoom_in": zoom = 1.0 + 0.12 * p; break;
    case "zoom_out": zoom = 1.12 - 0.12 * p; break;
    case "pan_esquerda": dx = 0.04 * (0.5 - p); break;
    case "pan_direita": dx = 0.04 * (p - 0.5); break;
  }
  const escala = cobrir * zoom;
  const l = imgL * escala, a = imgA * escala;
  return { escala, x: (quadroL - l) / 2 + dx * quadroL, y: (quadroA - a) / 2, largura: l, altura: a };
}

/** Legenda visível no tempo t e índice da palavra falada naquele instante. */
export function legendaNoTempo(legendas, t) {
  const l = legendas.find((x) => t >= x.inicio && t < x.fim);
  if (!l) return null;
  const ativa = l.palavras.findIndex((p) => t >= p.inicio && t < p.fim);
  return { legenda: l, palavraAtiva: ativa };
}

/** Quebra o texto em linhas que caibam na largura (medir = função de largura em px). */
export function quebrarLinhas(palavras, larguraMax, medir) {
  const linhas = [];
  let atual = [];
  for (const [i, p] of palavras.entries()) {
    const teste = [...atual.map((x) => x.texto), p].join(" ");
    if (atual.length && medir(teste) > larguraMax) {
      linhas.push(atual);
      atual = [];
    }
    atual.push({ texto: p, indice: i });
  }
  if (atual.length) linhas.push(atual);
  return linhas;
}

/** Melhor formato que o navegador sabe gravar (MP4 primeiro, depois WebM). */
export function escolherFormato(suporta) {
  const opcoes = [
    { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4", tipo: "video/mp4" },
    { mime: "video/mp4", ext: "mp4", tipo: "video/mp4" },
    { mime: "video/webm;codecs=vp9,opus", ext: "webm", tipo: "video/webm" },
    { mime: "video/webm;codecs=vp8,opus", ext: "webm", tipo: "video/webm" },
    { mime: "video/webm", ext: "webm", tipo: "video/webm" },
  ];
  return opcoes.find((o) => suporta(o.mime)) ?? null;
}
