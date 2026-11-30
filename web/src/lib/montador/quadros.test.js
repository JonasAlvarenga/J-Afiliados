// Rodar: node --test web/src/lib/montador/quadros.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { cenasNoTempo, enquadramento, escolherFormato, legendaNoTempo, quebrarLinhas } from "./quadros.js";

const plano = {
  transicao_segundos: 0.3,
  cenas: [
    { imagem: "a", inicio: 0, fim: 3, efeito: "zoom_in" },
    { imagem: "b", inicio: 3, fim: 6, efeito: "pan_esquerda" },
  ],
};

test("cena ativa e transição cruzada", () => {
  assert.deepEqual(cenasNoTempo(plano, 1).map((x) => x.cena.imagem), ["a"]);
  const trans = cenasNoTempo(plano, 3.1);
  assert.deepEqual(trans.map((x) => x.cena.imagem), ["a", "b"]);
  assert.ok(trans[1].opacidade > 0 && trans[1].opacidade < 1);
  assert.deepEqual(cenasNoTempo(plano, 6).map((x) => x.cena.imagem), ["b"]); // último quadro
});

test("imagem sempre cobre o quadro 1080×1920", () => {
  for (const efeito of ["zoom_in", "zoom_out", "pan_esquerda", "pan_direita"]) {
    for (const t of [0, 1.5, 3]) {
      const q = enquadramento({ inicio: 0, fim: 3, efeito }, t, 1080, 1920, 1000, 1000);
      assert.ok(q.x <= 0.5 && q.y <= 0.5, `${efeito} ${t}`);
      assert.ok(q.x + q.largura >= 1079.5 && q.y + q.altura >= 1919.5, `${efeito} ${t}`);
    }
  }
});

test("legenda e palavra ativa no tempo", () => {
  const legendas = [{ inicio: 0, fim: 2, texto: "a b", palavras: [{ texto: "a", inicio: 0, fim: 1 }, { texto: "b", inicio: 1, fim: 2 }] }];
  assert.equal(legendaNoTempo(legendas, 1.5).palavraAtiva, 1);
  assert.equal(legendaNoTempo(legendas, 2.5), null);
});

test("quebra de linhas respeita a largura", () => {
  const linhas = quebrarLinhas(["um", "dois", "três", "quatro"], 10, (s) => s.length);
  assert.deepEqual(linhas.map((l) => l.map((w) => w.texto).join(" ")), ["um dois", "três", "quatro"]);
  assert.equal(linhas[2][0].indice, 3);
});

test("formato: prefere MP4, aceita WebM, recusa sem suporte", () => {
  assert.equal(escolherFormato((m) => m.startsWith("video/mp4")).ext, "mp4");
  assert.equal(escolherFormato((m) => m === "video/webm;codecs=vp8,opus").ext, "webm");
  assert.equal(escolherFormato(() => false), null);
});
