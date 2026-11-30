// POST /gerar-narracao  (dono ou editor)
// { workspace_id, roteiro_id, voz?: string, estilo?: string }
// Requisitos: roteiro APROVADO e ao menos 1 imagem autorizada do produto.
// Gera a narração (IA), as legendas sincronizadas e o plano de montagem 9:16.
// O vídeo fica "aguardando_montagem" até ser montado no painel.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { autenticar, clienteServico, ErroHttp, json, lerJson, registrarLog, servir } from "../_shared/servidor.ts";
import { provedorVoz } from "../_shared/ia/fabrica.ts";
import { ErroProvedorIA } from "../_shared/ia/provedores.ts";
import { MODELO_VOZ_PADRAO, VOZ_PADRAO } from "../_shared/ia/gemini.ts";
import { DURACAO_MAX, DURACAO_MIN, textoFalado } from "../_shared/roteiro.ts";
import { alinharLegendas, detectarFala, dividirFrases, gerarVtt, lerWav, quebrarLegendas } from "../_shared/audio.ts";
import { hashConteudo, planejarMontagem } from "../_shared/montagem.ts";

const UUID = /^[0-9a-f-]{36}$/i;
const BUCKET = "videos-renderizados";
const ESTILO_PADRAO = "Português do Brasil, tom animado e natural, ritmo claro, pausa breve entre as frases";

servir(async (req) => {
  const corpo = await lerJson(req, 10_000);
  const svc = clienteServico();
  await autenticar(req, svc, corpo.workspace_id, ["dono", "editor"]);
  const ws = corpo.workspace_id as string;
  const roteiroId = String(corpo.roteiro_id ?? "");
  if (!UUID.test(roteiroId)) throw new ErroHttp(400, "roteiro_invalido", "roteiro_id inválido.");

  const { data: r, error } = await svc.from("roteiros")
    .select("id, produto_id, status, gancho, corpo, chamada_acao")
    .eq("id", roteiroId).eq("workspace_id", ws).maybeSingle();
  if (error) throw new ErroHttp(500, "db", "Falha ao ler o roteiro.");
  if (!r) throw new ErroHttp(404, "roteiro_nao_encontrado", "Roteiro não encontrado.");
  if (r.status !== "aprovado") {
    throw new ErroHttp(409, "roteiro_nao_aprovado", "Aprove o roteiro antes de gerar a narração.");
  }

  const { data: midias } = await svc.from("produto_midias")
    .select("storage_path, fonte_direito").eq("workspace_id", ws).eq("produto_id", r.produto_id)
    .eq("tipo", "imagem").order("criado_em");
  if (!midias?.length) {
    throw new ErroHttp(409, "sem_imagem_autorizada",
      "Cadastre ao menos uma imagem do produto com direito de uso antes de gerar o vídeo.");
  }

  const falado = textoFalado(r);
  const frases = dividirFrases(falado);
  const voz = typeof corpo.voz === "string" ? corpo.voz : VOZ_PADRAO;
  const modeloVoz = Deno.env.get("GEMINI_MODELO_VOZ") ?? MODELO_VOZ_PADRAO;
  const hash = await hashConteudo({ textoFalado: falado, voz, modeloVoz, imagens: midias.map((m) => m.storage_path) });

  // Anti-duplicidade: mesmo conteúdo já gerado → devolve o existente sem gastar cota.
  const { data: existente } = await svc.from("videos").select("id, status")
    .eq("workspace_id", ws).eq("hash_conteudo", hash).neq("status", "arquivado").maybeSingle();
  if (existente) return json({ video_id: existente.id, status: existente.status, reaproveitado: true });

  const ia = provedorVoz((n) => Deno.env.get(n));
  let wavBytes: Uint8Array, modeloUsado: string, vozUsada: string;
  try {
    const estilo = typeof corpo.estilo === "string" && corpo.estilo.trim() ? corpo.estilo : ESTILO_PADRAO;
    const res = await ia.sintetizar(frases.join("\n"), { voz, estilo });
    wavBytes = res.wav; modeloUsado = res.modelo; vozUsada = res.voz;
  } catch (e) {
    if (e instanceof ErroProvedorIA) {
      await registrarLog(svc, ws, "erro", "edge:gerar-narracao", e.message, { roteiro_id: roteiroId });
      throw new ErroHttp(e.temporario ? 503 : 502, "ia_indisponivel", e.message);
    }
    throw e;
  }

  const wav = lerWav(wavBytes);
  await svc.from("uso_ia").insert({
    workspace_id: ws, servico: "tts", provedor: ia.nome, modelo: modeloUsado,
    unidades: Math.round(wav.duracao * 100) / 100, unidade: "segundos", custo_usd: 0,
    referencia_tipo: "roteiro", referencia_id: roteiroId,
  });

  const alinhamento = alinharLegendas(frases, detectarFala(wav), wav.duracao);
  const legendas = quebrarLegendas(alinhamento.legendas, 6);
  const avisos: string[] = [];
  if (wav.duracao < DURACAO_MIN || wav.duracao > DURACAO_MAX) {
    avisos.push(`A narração ficou com ${wav.duracao.toFixed(1)}s (alvo: ${DURACAO_MIN}–${DURACAO_MAX}s).`);
  }
  if (alinhamento.metodo === "proporcional") avisos.push("Legendas sincronizadas pelo tamanho do texto (pausas não detectadas).");

  const videoId = crypto.randomUUID();
  const pasta = `${ws}/${videoId}`;
  const caminhos = { narracao: `${pasta}/narracao.wav`, legendas_vtt: `${pasta}/legendas.vtt`, plano: `${pasta}/plano.json` };
  const plano = planejarMontagem({
    duracao: Math.round(wav.duracao * 1000) / 1000, imagens: midias.map((m) => ({ caminho: m.storage_path, fonte_direito: m.fonte_direito })),
    legendas, audio: caminhos.narracao,
  });

  const enviar = (caminho: string, dados: Uint8Array | string, tipo: string) =>
    svc.storage.from(BUCKET).upload(caminho, dados, { contentType: tipo, upsert: false });
  const envios = await Promise.all([
    enviar(caminhos.narracao, wavBytes, "audio/wav"),
    enviar(caminhos.legendas_vtt, gerarVtt(legendas), "text/vtt"),
    enviar(caminhos.plano, JSON.stringify(plano), "application/json"),
  ]);
  if (envios.some((x) => x.error)) {
    await svc.storage.from(BUCKET).remove(Object.values(caminhos));
    throw new ErroHttp(500, "storage", "Falha ao salvar os arquivos da narração.");
  }

  const { error: e3 } = await svc.from("videos").insert({
    id: videoId, workspace_id: ws, roteiro_id: roteiroId,
    template: "imagens_movimento_v1", voz: vozUsada, duracao_segundos: Math.round(wav.duracao * 100) / 100,
    render_provedor: "navegador", status: "aguardando_montagem", conteudo_ia: true, hash_conteudo: hash,
    arquivos: { ...caminhos, metodo_legenda: alinhamento.metodo, modelo_voz: modeloUsado, avisos },
  });
  if (e3) {
    await svc.storage.from(BUCKET).remove(Object.values(caminhos));
    if (e3.code === "23505") throw new ErroHttp(409, "duplicado", "Este vídeo já foi gerado.");
    throw new ErroHttp(500, "db", "Falha ao registrar o vídeo.");
  }
  return json({ video_id: videoId, status: "aguardando_montagem", duracao_segundos: wav.duracao, avisos });
});
