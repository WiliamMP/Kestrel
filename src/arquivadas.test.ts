import { test } from "node:test";
import assert from "node:assert/strict";
import { arquivar, haQuanto, ler, paradas, tirar, type AbaParada, type Arquivada } from "./arquivadas.ts";

const HORA = 3_600_000;
const AGORA = 1_000 * HORA;
const aba = (id: string, horasParada: number | undefined, extra: Partial<AbaParada> = {}): AbaParada => ({
  id,
  url: `https://site${id}.com/`,
  usada: horasParada === undefined ? undefined : AGORA - horasParada * HORA,
  ...extra,
});

test("paradas: so as sem uso pelo prazo ou mais", () => {
  const abas = [aba("1", 13), aba("2", 11), aba("3", 12), aba("4", undefined)];
  assert.deepEqual(paradas(abas, [], 12 * HORA, AGORA), ["1", "3"]);
  assert.deepEqual(paradas(abas, [], 0, AGORA), [], "prazo 0 = nunca");
});

test("paradas: ficam a da tela, fixada, anonima, com som, recarregando, travada e paginas do Kestrel", () => {
  const abas = [
    aba("1", 30, { fixada: true }),
    aba("2", 30, { anonima: true }),
    aba("3", 30, { som: true }),
    aba("4", 30, { recarregarCada: 60 }),
    aba("5", 30, { travou: "saiu" }),
    aba("6", 30, { url: "http://tauri.localhost/novaaba.html" }),
    aba("7", 30, { url: "http://localhost:1430/historico.html" }),
    aba("8", 30, { url: "file:///C:/x.html" }),
    aba("9", 30),
    aba("10", 30),
  ];
  assert.deepEqual(paradas(abas, ["9"], HORA, AGORA), ["10"]);
});

test("arquivar: a mais nova primeiro, sem repetir endereco, so paginas da web", () => {
  const velha: Arquivada = { url: "https://a.com/", titulo: "A velha", quando: 1 };
  let l = arquivar([], [velha, { url: "https://b.com/", titulo: "B", quando: 2 }]);
  assert.deepEqual(l.map((a) => a.url), ["https://b.com/", "https://a.com/"]);
  l = arquivar(l, [{ url: "https://a.com/", titulo: "A nova", quando: 3 }, { url: "http://tauri.localhost/novaaba.html", titulo: "", quando: 3 }]);
  assert.deepEqual(l.map((a) => a.titulo), ["A nova", "B"]);
  assert.deepEqual(tirar(l, "https://b.com/").map((a) => a.url), ["https://a.com/"]);
});

test("arquivar: guarda no maximo 100", () => {
  const muitas = Array.from({ length: 120 }, (_, i) => ({ url: `https://s${i}.com/`, titulo: "", quando: i }));
  const l = arquivar([], muitas);
  assert.equal(l.length, 100);
  assert.equal(l[0].url, "https://s119.com/");
});

test("ler: gravado estragado, repetido ou estranho", () => {
  assert.deepEqual(ler(null), []);
  assert.deepEqual(ler("{"), []);
  assert.deepEqual(ler('{"a":1}'), []);
  const l = ler(
    JSON.stringify([
      { url: "https://a.com/", titulo: "A", quando: 5, espaco: "trabalho", favicon: "https://a.com/f.ico" },
      { url: "https://a.com/", titulo: "repetida", quando: 9 },
      { url: "javascript:alert(1)", titulo: "x", quando: 9 },
      { url: "https://b.com/", titulo: 7, quando: "ontem" },
      null,
    ]),
  );
  assert.deepEqual(l, [
    { url: "https://a.com/", titulo: "A", favicon: "https://a.com/f.ico", espaco: "trabalho", quando: 5 },
    { url: "https://b.com/", titulo: "", quando: 0 },
  ]);
});

test("haQuanto", () => {
  const MIN = 60_000;
  assert.equal(haQuanto(AGORA - 20_000, AGORA), "agora");
  assert.equal(haQuanto(AGORA - MIN, AGORA), "há 1 minuto");
  assert.equal(haQuanto(AGORA - 59 * MIN, AGORA), "há 59 minutos");
  assert.equal(haQuanto(AGORA - HORA, AGORA), "há 1 hora");
  assert.equal(haQuanto(AGORA - 23 * HORA, AGORA), "há 23 horas");
  assert.equal(haQuanto(AGORA - 30 * HORA, AGORA), "ontem");
  assert.equal(haQuanto(AGORA - 24 * 5 * HORA, AGORA), "há 5 dias");
});
