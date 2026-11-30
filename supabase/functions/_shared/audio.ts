// Legendas sincronizadas sem serviço pago: a narração é lida frase a frase,
// as pausas reais do áudio são detectadas e cada frase é encaixada no trecho
// de fala correspondente. Dentro da frase, as palavras são distribuídas pelo
// tamanho. Se as pausas não baterem com as frases, cai para distribuição
// proporcional ao texto (e o método usado fica registrado).

export interface Wav {
  sampleRate: number;
  canais: number;
  bits: number;
  amostras: Int16Array; // mono (se estéreo, só o 1º canal)
  duracao: number;      // segundos
}

export function lerWav(bytes: Uint8Array): Wav {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Áudio não é WAV.");
  let pos = 12, sampleRate = 0, canais = 0, bits = 0, dados: Uint8Array | null = null;
  while (pos + 8 <= bytes.length) {
    const id = tag(pos), tam = dv.getUint32(pos + 4, true), ini = pos + 8;
    if (id === "fmt ") {
      if (dv.getUint16(ini, true) !== 1) throw new Error("WAV não é PCM.");
      canais = dv.getUint16(ini + 2, true);
      sampleRate = dv.getUint32(ini + 4, true);
      bits = dv.getUint16(ini + 14, true);
    } else if (id === "data") {
      // alguns geradores gravam tamanho 0/0xFFFFFFFF em streaming: usa o resto do arquivo
      const fim = tam === 0 || tam === 0xffffffff || ini + tam > bytes.length ? bytes.length : ini + tam;
      dados = bytes.subarray(ini, fim);
      break;
    }
    pos = ini + tam + (tam % 2);
  }
  if (!dados || !sampleRate || bits !== 16 || canais < 1) throw new Error("WAV sem dados PCM 16-bit.");
  const total = Math.floor(dados.length / 2 / canais);
  const amostras = new Int16Array(total);
  const dd = new DataView(dados.buffer, dados.byteOffset, dados.byteLength);
  for (let i = 0; i < total; i++) amostras[i] = dd.getInt16(i * 2 * canais, true);
  return { sampleRate, canais, bits, amostras, duracao: total / sampleRate };
}

export interface Trecho { inicio: number; fim: number }

/** Trechos de fala separados por silêncios de pelo menos `pausaMin` segundos. */
export function detectarFala(w: Wav, pausaMin = 0.22, janela = 0.02): Trecho[] {
  const n = Math.max(1, Math.round(w.sampleRate * janela));
  const energias: number[] = [];
  for (let i = 0; i < w.amostras.length; i += n) {
    let s = 0;
    const fim = Math.min(i + n, w.amostras.length);
    for (let j = i; j < fim; j++) s += w.amostras[j] * w.amostras[j];
    energias.push(Math.sqrt(s / (fim - i)));
  }
  const ordenadas = [...energias].sort((a, b) => a - b);
  const p95 = ordenadas[Math.floor(ordenadas.length * 0.95)] ?? 0;
  const limiar = Math.max(200, p95 * 0.06); // relativo ao volume da fala
  const trechos: Trecho[] = [];
  let ini = -1, silencio = 0;
  const janelasPausa = Math.ceil(pausaMin / janela);
  energias.forEach((e, k) => {
    if (e >= limiar) {
      if (ini < 0) ini = k;
      silencio = 0;
    } else if (ini >= 0) {
      silencio++;
      if (silencio >= janelasPausa) {
        trechos.push({ inicio: ini * janela, fim: (k - silencio + 1) * janela });
        ini = -1; silencio = 0;
      }
    }
  });
  if (ini >= 0) trechos.push({ inicio: ini * janela, fim: (energias.length - silencio) * janela });
  return trechos.filter((t) => t.fim - t.inicio >= 0.08)
    .map((t) => ({ inicio: arred(t.inicio), fim: arred(Math.min(t.fim, w.duracao)) }));
}

const arred = (x: number) => Math.round(x * 1000) / 1000;

export function dividirFrases(texto: string): string[] {
  return texto.replace(/\s+/g, " ").trim()
    .split(/(?<=[.!?…])\s+/)
    .map((f) => f.trim())
    .filter(Boolean);
}

export interface Palavra { texto: string; inicio: number; fim: number }
export interface Legenda { inicio: number; fim: number; texto: string; palavras: Palavra[] }
export interface ResultadoAlinhamento { legendas: Legenda[]; metodo: "pausas" | "proporcional" }

function distribuirPalavras(frase: string, inicio: number, fim: number): Palavra[] {
  const ps = frase.split(" ").filter(Boolean);
  const pesos = ps.map((p) => Math.max(2, p.replace(/[^\p{L}\p{N}]/gu, "").length));
  const total = pesos.reduce((a, b) => a + b, 0);
  let t = inicio;
  return ps.map((p, i) => {
    const d = (fim - inicio) * pesos[i] / total;
    const w = { texto: p, inicio: arred(t), fim: arred(t + d) };
    t += d;
    return w;
  });
}

/**
 * Encaixa as frases nos trechos de fala. Se houver mais trechos que frases
 * (pausas internas), junta os trechos vizinhos de menor intervalo até bater.
 */
export function alinharLegendas(frases: string[], trechos: Trecho[], duracao: number): ResultadoAlinhamento {
  let t = [...trechos];
  while (t.length > frases.length && t.length > 1) {
    let melhor = 0, menor = Infinity;
    for (let i = 0; i < t.length - 1; i++) {
      const gap = t[i + 1].inicio - t[i].fim;
      if (gap < menor) { menor = gap; melhor = i; }
    }
    t.splice(melhor, 2, { inicio: t[melhor].inicio, fim: t[melhor + 1].fim });
  }
  if (frases.length > 0 && t.length === frases.length) {
    return {
      metodo: "pausas",
      legendas: frases.map((f, i) => ({
        inicio: t[i].inicio, fim: t[i].fim, texto: f, palavras: distribuirPalavras(f, t[i].inicio, t[i].fim),
      })),
    };
  }
  // Plano B: proporcional ao tamanho de cada frase dentro da fala detectada.
  const ini = trechos[0]?.inicio ?? 0, fim = trechos.at(-1)?.fim ?? duracao;
  const tam = frases.map((f) => Math.max(1, f.length));
  const soma = tam.reduce((a, b) => a + b, 0);
  let cur = ini;
  return {
    metodo: "proporcional",
    legendas: frases.map((f, i) => {
      const d = (fim - ini) * tam[i] / soma;
      const l = { inicio: arred(cur), fim: arred(cur + d), texto: f, palavras: distribuirPalavras(f, cur, cur + d) };
      cur += d;
      return l;
    }),
  };
}

/** Quebra legendas longas em blocos de até `maxPalavras` para caber na tela. */
export function quebrarLegendas(legendas: Legenda[], maxPalavras = 6): Legenda[] {
  return legendas.flatMap((l) => {
    if (l.palavras.length <= maxPalavras) return [l];
    const blocos: Legenda[] = [];
    for (let i = 0; i < l.palavras.length; i += maxPalavras) {
      const ps = l.palavras.slice(i, i + maxPalavras);
      blocos.push({ inicio: ps[0].inicio, fim: ps.at(-1)!.fim, texto: ps.map((p) => p.texto).join(" "), palavras: ps });
    }
    return blocos;
  });
}

function tempoVtt(s: number): string {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, seg = Math.floor(ms / 1000) % 60;
  const pad = (n: number, k = 2) => String(n).padStart(k, "0");
  return `${pad(h)}:${pad(m)}:${pad(seg)}.${pad(ms % 1000, 3)}`;
}

export function gerarVtt(legendas: Legenda[]): string {
  return "WEBVTT\n\n" + legendas.map((l, i) =>
    `${i + 1}\n${tempoVtt(l.inicio)} --> ${tempoVtt(l.fim)}\n${l.texto}\n`).join("\n");
}
