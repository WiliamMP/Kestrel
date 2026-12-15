import { test } from "node:test";
import assert from "node:assert/strict";
import * as D from "./downloads.ts";

const d = (id: string, estado: D.Estado = "baixando", recebidos = 0, total = 100): D.Download => ({
  id, url: "https://x.com/" + id, arquivo: "C:\\Users\\u\\Downloads\\" + id + ".pdf", recebidos, total, estado,
});

test("atualizar: novo vai em cima, existente muda no lugar", () => {
  let l = D.atualizar([], d("a"));
  l = D.atualizar(l, d("b"));
  assert.deepEqual(l.map((x) => x.id), ["b", "a"]);
  l = D.atualizar(l, d("a", "concluido", 100));
  assert.deepEqual(l.map((x) => x.id + x.estado), ["bbaixando", "aconcluido"]);
  const cheia = Array.from({ length: D.LIMITE }, (_, i) => d("x" + i));
  assert.equal(D.atualizar(cheia, d("novo")).length, D.LIMITE);
});

test("ler: baixando da sessao anterior vira falhou; lixo sai", () => {
  const json = JSON.stringify([d("a"), d("b", "concluido"), { id: 1 }, null, { ...d("c"), estado: "outro" }]);
  assert.deepEqual(D.ler(json).map((x) => x.id + x.estado), ["afalhou", "bconcluido"]);
  assert.deepEqual(D.ler("{x"), []);
  assert.deepEqual(D.ler('{"a":1}'), []);
});

test("limpar deixa so o que esta baixando ou pausado", () => {
  assert.deepEqual(D.limpar([d("a"), d("b", "concluido"), d("c", "cancelado"), d("e", "pausado")]).map((x) => x.id), ["a", "e"]);
  // Pausado de outra sessao nao continua mais
  const lido = D.ler(JSON.stringify([{ ...d("p", "pausado"), continua: true }]));
  assert.deepEqual([lido[0].estado, lido[0].continua], ["falhou", false]);
});

test("nome, tamanho e progresso", () => {
  assert.equal(D.nome("C:\\Users\\u\\Downloads\\nota 1.xml"), "nota 1.xml");
  assert.equal(D.tamanho(512), "512 B");
  assert.equal(D.tamanho(1536), "1,5 KB");
  assert.equal(D.tamanho(25 * 1024 * 1024), "25 MB");
  assert.equal(D.progresso(d("a", "baixando", 50, 200)), 0.25);
  assert.equal(D.progresso(d("a", "baixando", 50, -1)), null);
});

test("guardar: download de aba anonima nao vai para o localStorage", () => {
  assert.deepEqual(D.guardar([d("a"), { ...d("b"), anonima: true }, d("c", "concluido")]).map((x) => x.id), ["a", "c"]);
});
