// Montador 9:16 no navegador: imagens autorizadas + narração + legendas →
// arquivo de vídeo, sem custo e sem servidor. Executa o plano gerado pela
// função gerar-narracao. Usa canvas + Web Audio + MediaRecorder (gravação em
// tempo real: um vídeo de 25 s leva ~25 s para montar). A aba precisa ficar
// visível durante a montagem.
import { cenasNoTempo, enquadramento, escolherFormato, legendaNoTempo, quebrarLinhas } from "./quadros.js";

function carregarImagem(url) {
  return new Promise((ok, erro) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // URLs assinadas do Supabase permitem CORS
    img.onload = () => ok(img);
    img.onerror = () => erro(new Error("Não foi possível carregar uma das imagens do produto."));
    img.src = url;
  });
}

function desenharLegenda(ctx, plano, t) {
  const atual = legendaNoTempo(plano.legendas, t);
  if (!atual) return;
  const e = plano.estilo_legenda;
  ctx.font = e.fonte;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const palavras = atual.legenda.palavras.map((p) => p.texto);
  const linhas = quebrarLinhas(palavras, plano.largura * e.largura_max, (s) => ctx.measureText(s).width);
  const altLinha = e.tamanho_px * 1.25;
  const centroX = plano.largura * (1 - plano.area_segura.direita) / 2 + plano.largura * 0.02;
  let y = plano.altura * e.centro_y - ((linhas.length - 1) * altLinha) / 2;
  for (const linha of linhas) {
    const texto = linha.map((w) => w.texto).join(" ");
    let x = centroX - ctx.measureText(texto).width / 2;
    ctx.textAlign = "left";
    for (const [k, w] of linha.entries()) {
      const s = k < linha.length - 1 ? `${w.texto} ` : w.texto;
      ctx.lineWidth = 10;
      ctx.strokeStyle = e.contorno;
      ctx.strokeText(s, x, y);
      ctx.fillStyle = w.indice === atual.palavraAtiva ? e.destaque : e.cor;
      ctx.fillText(s, x, y);
      x += ctx.measureText(s).width;
    }
    y += altLinha;
  }
}

function desenharQuadro(ctx, plano, imagens, t) {
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, plano.largura, plano.altura);
  for (const { cena, opacidade } of cenasNoTempo(plano, t)) {
    const img = imagens.get(cena.imagem);
    if (!img) continue;
    const q = enquadramento(cena, t, plano.largura, plano.altura, img.naturalWidth, img.naturalHeight);
    ctx.globalAlpha = opacidade;
    ctx.drawImage(img, q.x, q.y, q.largura, q.altura);
  }
  ctx.globalAlpha = 1;
  desenharLegenda(ctx, plano, t);
}

/**
 * @param {object} p
 * @param {object} p.plano        conteúdo de plano.json
 * @param {string} p.urlAudio     URL assinada da narração
 * @param {Record<string,string>} p.urlsImagens  caminho → URL assinada
 * @param {(fracao:number)=>void} [p.aoProgredir]
 * @returns {Promise<{blob: Blob, tipo: string, ext: string}>}
 */
export async function montarVideo({ plano, urlAudio, urlsImagens, aoProgredir = () => {} }) {
  const formato = escolherFormato((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m));
  if (!formato) throw new Error("Este navegador não consegue gravar vídeo. Use Chrome, Edge ou Safari atualizados.");

  const caminhos = [...new Set(plano.cenas.map((c) => c.imagem))];
  const imagens = new Map(await Promise.all(caminhos.map(async (c) => {
    const url = urlsImagens[c];
    if (!url) throw new Error("Imagem do plano sem URL de acesso.");
    return [c, await carregarImagem(url)];
  })));

  const audioCtx = new AudioContext();
  const bytes = await (await fetch(urlAudio)).arrayBuffer();
  const buffer = await audioCtx.decodeAudioData(bytes);
  const destino = audioCtx.createMediaStreamDestination();
  const fonte = audioCtx.createBufferSource();
  fonte.buffer = buffer;
  fonte.connect(destino);

  const canvas = document.createElement("canvas");
  canvas.width = plano.largura;
  canvas.height = plano.altura;
  const ctx = canvas.getContext("2d");
  desenharQuadro(ctx, plano, imagens, 0);

  const stream = new MediaStream([
    ...canvas.captureStream(plano.fps).getVideoTracks(),
    ...destino.stream.getAudioTracks(),
  ]);
  const gravador = new MediaRecorder(stream, { mimeType: formato.mime, videoBitsPerSecond: 6_000_000 });
  const pedacos = [];
  gravador.ondataavailable = (ev) => { if (ev.data.size) pedacos.push(ev.data); };
  const terminou = new Promise((ok, erro) => {
    gravador.onstop = ok;
    gravador.onerror = (ev) => erro(ev.error ?? new Error("Falha na gravação."));
  });

  const duracao = Math.min(plano.duracao, buffer.duration);
  await audioCtx.resume();
  gravador.start(500);
  const inicio = audioCtx.currentTime + 0.05;
  fonte.start(inicio);

  await new Promise((ok) => {
    const passo = () => {
      const t = audioCtx.currentTime - inicio;
      desenharQuadro(ctx, plano, imagens, Math.max(0, t));
      aoProgredir(Math.min(1, Math.max(0, t / duracao)));
      if (t >= duracao + 0.15) return ok();
      requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  });

  gravador.stop();
  await terminou;
  stream.getTracks().forEach((tr) => tr.stop());
  await audioCtx.close();
  return { blob: new Blob(pedacos, { type: formato.tipo }), tipo: formato.tipo, ext: formato.ext };
}

/** Envia o vídeo montado e marca como pronto (RLS: só dono/editor). */
export async function salvarVideoMontado(supabase, { workspaceId, videoId, blob, tipo, ext }) {
  const caminho = `${workspaceId}/${videoId}/video.${ext}`;
  const { error: e1 } = await supabase.storage.from("videos-renderizados")
    .upload(caminho, blob, { contentType: tipo, upsert: true });
  if (e1) throw new Error("Não foi possível enviar o vídeo montado.");
  const { error: e2 } = await supabase.from("videos")
    .update({ storage_path: caminho, status: "pronto", erro: null })
    .eq("id", videoId).eq("workspace_id", workspaceId);
  if (e2) throw new Error("Vídeo enviado, mas não foi possível atualizar o status.");
  return caminho;
}

/** URLs assinadas (1 h) para a montagem e a revisão. */
export async function urlsDoPlano(supabase, plano) {
  const umaHora = 3600;
  const { data: a, error: ea } = await supabase.storage.from("videos-renderizados").createSignedUrl(plano.audio, umaHora);
  if (ea) throw new Error("Sem acesso à narração.");
  const caminhos = [...new Set(plano.cenas.map((c) => c.imagem))];
  const { data: imgs, error: ei } = await supabase.storage.from("midias-produtos").createSignedUrls(caminhos, umaHora);
  if (ei) throw new Error("Sem acesso às imagens.");
  return {
    urlAudio: a.signedUrl,
    urlsImagens: Object.fromEntries(imgs.map((x, i) => [caminhos[i], x.signedUrl])),
  };
}
