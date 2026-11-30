// Rodar: node --experimental-strip-types --test supabase/functions/_shared/tests/video.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarGeminiTexto, criarGeminiVoz, extrairSaida } from "../ia/gemini.ts";
import { ErroProvedorIA } from "../ia/provedores.ts";
import { provedorTexto } from "../ia/fabrica.ts";
import {
  descricaoFinal, type FatosProduto, interpretarResposta, montarPrompt, normalizarHashtags,
  type RoteiroGerado, verificarRoteiro,
} from "../roteiro.ts";
import { alinharLegendas, detectarFala, dividirFrases, gerarVtt, lerWav, quebrarLegendas } from "../audio.ts";
import { hashConteudo, planejarMontagem } from "../montagem.ts";

// ---------- utilitário: WAV sintético (tom com pausas) ----------
function wavSintetico(segmentos: { som: boolean; segundos: number }[], sr = 24000): Uint8Array {
  const total = segmentos.reduce((s, x) => s + Math.round(x.segundos * sr), 0);
  const buf = new ArrayBuffer(44 + total * 2);
  const dv = new DataView(buf);
  const esc = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  esc(0, "RIFF"); dv.setUint32(4, 36 + total * 2, true); esc(8, "WAVE");
  esc(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  esc(36, "data"); dv.setUint32(40, total * 2, true);
  let k = 0;
  for (const s of segmentos) {
    const n = Math.round(s.segundos * sr);
    for (let i = 0; i < n; i++, k++) {
      const v = s.som ? Math.round(8000 * Math.sin(2 * Math.PI * 220 * i / sr)) : Math.round((Math.random() - 0.5) * 40);
      dv.setInt16(44 + k * 2, v, true);
    }
  }
  return new Uint8Array(buf);
}

const fatos: FatosProduto = {
  nome: "Garrafa Térmica Inox 500ml", plataforma: "shopee", preco_centavos: 4990,
  categoria: "Casa", descricao: "Mantém a bebida quente ou fria. Tampa rosqueável.", loja: "Loja X",
  avaliacao: null, vendas_informadas: null,
};

function roteiro(p: Partial<RoteiroGerado> = {}): RoteiroGerado {
  return {
    titulo: "Garrafa térmica inox de 500ml",
    gancho: "Procurando uma garrafa térmica para o dia a dia?",
    corpo: "Esta garrafa térmica de inox tem 500ml e mantém a bebida quente ou fria. " +
      "A tampa é rosqueável, prática para levar na bolsa ou na mochila. " +
      "Ela custa R$ 49,90 na Shopee, segundo a loja.",
    chamada_acao: "Confira todos os detalhes no link e veja se combina com você.",
    descricao: "Garrafa térmica de inox com tampa rosqueável.",
    hashtags: ["#garrafatermica", "#casa", "#achadinhos"],
    ...p,
  };
}

// ---------- Gemini (fetch simulado) ----------
test("Gemini texto: corpo no formato Interactions e leitura da saída", async () => {
  let enviado: { url: string; init: RequestInit } | undefined;
  const fake = (async (url: string, init: RequestInit) => {
    enviado = { url, init };
    return new Response(JSON.stringify({
      steps: [{ type: "user_input" }, { type: "model_output", content: [{ type: "text", text: '{"a":1}' }] }],
      usage: { total_input_tokens: 120, total_output_tokens: 40 },
    }));
  }) as unknown as typeof fetch;
  const r = await criarGeminiTexto("chave-x", "modelo-y", fake).gerarTexto("olá");
  assert.equal(r.texto, '{"a":1}');
  assert.equal(r.tokensEntrada, 120);
  assert.equal(enviado!.url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal((enviado!.init.headers as Record<string, string>)["x-goog-api-key"], "chave-x");
  const corpo = JSON.parse(String(enviado!.init.body));
  assert.deepEqual(corpo, { model: "modelo-y", input: [{ type: "user_input", content: [{ type: "text", text: "olá" }] }] });
});

test("Gemini voz: pede áudio com a voz escolhida e decodifica base64", async () => {
  const wav = wavSintetico([{ som: true, segundos: 0.1 }]);
  const b64 = Buffer.from(wav).toString("base64");
  let corpo: Record<string, unknown> = {};
  const fake = (async (_u: string, init: RequestInit) => {
    corpo = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", data: b64 }] }] }));
  }) as unknown as typeof fetch;
  const r = await criarGeminiVoz("k", "tts-1", fake).sintetizar("Oi.", { voz: "Puck", estilo: "animado" });
  assert.deepEqual(r.wav, wav);
  assert.equal(r.voz, "Puck");
  assert.deepEqual(corpo.response_format, { type: "audio" });
  assert.deepEqual(corpo.generation_config, { speech_config: [{ voice: "Puck" }] });
  const voz2 = await criarGeminiVoz("k", "tts-1", fake).sintetizar("Oi.", { voz: "Inexistente" });
  assert.equal(voz2.voz, "Kore"); // voz desconhecida cai no padrão
});

test("Gemini: 429 é temporário, 403 não; sem chave falha na configuração", async () => {
  const r429 = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(criarGeminiTexto("k", "m", r429).gerarTexto("x"),
    (e: unknown) => e instanceof ErroProvedorIA && e.temporario && e.status === 429);
  const r403 = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(criarGeminiTexto("k", "m", r403).gerarTexto("x"),
    (e: unknown) => e instanceof ErroProvedorIA && !e.temporario);
  assert.throws(() => provedorTexto(() => undefined), /GEMINI_API_KEY/);
  assert.throws(() => provedorTexto((n) => (n === "IA_PROVEDOR_TEXTO" ? "outro" : "k")), /desconhecido/);
  assert.deepEqual(extrairSaida({ steps: "x" }, "text"), []);
});

// ---------- Roteiro ----------
test("prompt traz só fatos reais e as regras", () => {
  const p = montarPrompt(fatos, 25, ["Fala curta demais"]);
  assert.match(p, /Preço informado pela loja: R\$ 49,90/);
  assert.match(p, /Não invente/);
  assert.match(p, /CORRIJA OS PROBLEMAS/);
  assert.doesNotMatch(p, /Nota média/); // sem avaliação nos fatos
});

test("resposta com cercas ```json é interpretada", () => {
  const r = interpretarResposta('```json\n{"titulo":"T","gancho":"G","corpo":"C","chamada_acao":"A","descricao":"D","hashtags":["#a"]}\n```');
  assert.equal(r.titulo, "T");
  assert.throws(() => interpretarResposta("sem json"), /JSON/);
});

test("roteiro honesto passa; duração entre 15 e 30 s", () => {
  const v = verificarRoteiro(roteiro(), fatos);
  assert.deepEqual(v.erros, []);
  assert.ok(v.duracao_estimada_segundos >= 15 && v.duracao_estimada_segundos <= 30, String(v.duracao_estimada_segundos));
});

test("verificador barra invenções", () => {
  const casos: [Partial<RoteiroGerado>, RegExp][] = [
    [{ corpo: roteiro().corpo + " Eu usei por 3 meses e amei." }, /experiência pessoal|Números/],
    [{ corpo: roteiro().corpo + " Mantém o café quente por 24 horas." }, /Números que não estão nos dados do produto: 24/],
    [{ corpo: roteiro().corpo + " Resultado garantido." }, /promessa absoluta/],
    [{ corpo: roteiro().corpo + " Tem nota 4,9 estrelas." }, /avaliações|Números/],
    [{ corpo: roteiro().corpo + " É o mais vendido da loja." }, /vendas sem dado/],
    [{ corpo: roteiro().corpo + " Últimas unidades!" }, /urgência/],
    [{ corpo: "Curto." }, /curta demais/],
  ];
  for (const [p, re] of casos) {
    const v = verificarRoteiro(roteiro(p), fatos);
    assert.ok(v.erros.some((e) => re.test(e)), `esperava ${re} em ${JSON.stringify(v.erros)}`);
  }
});

test("hashtags normalizadas e descrição com aviso de afiliado", () => {
  assert.deepEqual(normalizarHashtags(["#Garrafa Térmica", "casa", "#casa", "#x", "#achadinhos!"]),
    ["#garrafatermica", "#casa", "#achadinhos"]);
  assert.match(descricaoFinal(roteiro()), /Link de afiliado/);
});

// ---------- Áudio e legendas ----------
test("WAV: leitura e detecção dos trechos de fala", () => {
  const w = lerWav(wavSintetico([
    { som: false, segundos: 0.2 }, { som: true, segundos: 1.5 }, { som: false, segundos: 0.5 },
    { som: true, segundos: 2.0 }, { som: false, segundos: 0.4 }, { som: true, segundos: 1.0 },
  ]));
  assert.equal(w.sampleRate, 24000);
  assert.ok(Math.abs(w.duracao - 5.6) < 0.01);
  const t = detectarFala(w);
  assert.equal(t.length, 3);
  assert.ok(Math.abs(t[0].inicio - 0.2) < 0.05 && Math.abs(t[0].fim - 1.7) < 0.05, JSON.stringify(t));
  assert.ok(Math.abs(t[1].inicio - 2.2) < 0.05, JSON.stringify(t));
  assert.throws(() => lerWav(new Uint8Array(50)), /WAV/);
});

test("legendas encaixam frase por frase nas pausas reais", () => {
  const frases = dividirFrases("Procurando uma garrafa? Esta mantém a bebida quente. Confira no link.");
  assert.equal(frases.length, 3);
  const trechos = [{ inicio: 0.2, fim: 1.7 }, { inicio: 2.2, fim: 4.2 }, { inicio: 4.6, fim: 5.6 }];
  const r = alinharLegendas(frases, trechos, 5.6);
  assert.equal(r.metodo, "pausas");
  assert.equal(r.legendas[1].inicio, 2.2);
  assert.equal(r.legendas[1].palavras[0].inicio, 2.2);
  assert.ok(Math.abs(r.legendas[1].palavras.at(-1)!.fim - 4.2) < 0.001);
});

test("pausa interna extra é unida; sem pausas usa proporcional", () => {
  const frases = ["Frase um.", "Frase dois."];
  const tres = [{ inicio: 0, fim: 1 }, { inicio: 1.05, fim: 2 }, { inicio: 2.6, fim: 4 }];
  const r = alinharLegendas(frases, tres, 4);
  assert.equal(r.metodo, "pausas");
  assert.deepEqual([r.legendas[0].inicio, r.legendas[0].fim], [0, 2]);
  const p = alinharLegendas(["A b c.", "D e f g h."], [{ inicio: 0, fim: 4 }], 4);
  assert.equal(p.metodo, "proporcional");
  assert.ok(p.legendas[1].inicio > 0 && p.legendas[1].fim === 4);
});

test("VTT e quebra de legendas longas", () => {
  const r = alinharLegendas(["Um dois três quatro cinco seis sete oito."], [{ inicio: 0, fim: 4 }], 4);
  const q = quebrarLegendas(r.legendas, 4);
  assert.equal(q.length, 2);
  const vtt = gerarVtt(q);
  assert.match(vtt, /^WEBVTT/);
  // corte entre os blocos segue o peso das palavras (≈1,94 s), não a metade exata
  assert.match(vtt, /00:00:00\.000 --> 00:00:01\.9\d{2}\nUm dois três quatro/);
  assert.equal(q[1].fim, 4);
});

// ---------- Montagem ----------
test("plano 9:16 usa só imagens autorizadas e cobre toda a duração", async () => {
  const plano = planejarMontagem({
    duracao: 21, audio: "ws/v/narracao.wav", legendas: [],
    imagens: [{ caminho: "ws/p/1.jpg", fonte_direito: "api_oficial" }, { caminho: "ws/p/2.jpg", fonte_direito: "proprio" }],
  });
  assert.equal(plano.largura, 1080);
  assert.equal(plano.altura, 1920);
  assert.equal(plano.cenas.length, 6);
  assert.equal(plano.cenas[0].inicio, 0);
  assert.equal(plano.cenas.at(-1)!.fim, 21);
  assert.deepEqual(new Set(plano.cenas.map((c) => c.imagem)), new Set(["ws/p/1.jpg", "ws/p/2.jpg"]));
  assert.throws(() => planejarMontagem({ duracao: 10, audio: "a", legendas: [], imagens: [] }), /imagem autorizada/);
  const h1 = await hashConteudo({ textoFalado: "a", voz: "Kore", modeloVoz: "m", imagens: ["2", "1"] });
  const h2 = await hashConteudo({ textoFalado: "a", voz: "Kore", modeloVoz: "m", imagens: ["1", "2"] });
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
});
