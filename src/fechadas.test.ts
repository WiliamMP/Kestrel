import { test } from "node:test";
import assert from "node:assert/strict";
import { guardar, lugar, MAX_FECHADAS } from "./fechadas.ts";

const aba = (id: string, extra = {}) => ({ id, url: `https://${id}.exemplo/`, titulo: id, espaco: "padrao", ...extra });

test("guardar: a ultima fechada fica no topo, com o lugar dela", () => {
  const abas = [aba("a"), aba("b", { grupo: "g1" }), aba("c")];
  let lista = guardar([], abas, "b");
  lista = guardar(lista, abas, "a");
  assert.deepEqual(lista[0], { url: "https://a.exemplo/", titulo: "a", espaco: "padrao", indice: 0 });
  assert.deepEqual(lista[1], { url: "https://b.exemplo/", titulo: "b", espaco: "padrao", indice: 1, grupo: "g1", antes: "a" });
});

test("guardar: anonima marcada; vazia, about:blank e id que nao existe ficam de fora", () => {
  assert.equal(guardar([], [aba("x", { anonima: true })], "x")[0].anonima, true);
  assert.deepEqual(guardar([], [aba("x", { url: "about:blank" })], "x"), []);
  assert.deepEqual(guardar([], [aba("x", { url: "" })], "x"), []);
  assert.deepEqual(guardar([], [aba("x")], "y"), []);
});

test("guardar: no maximo MAX_FECHADAS", () => {
  let lista: ReturnType<typeof guardar> = [];
  for (let i = 0; i < MAX_FECHADAS + 5; i++) lista = guardar(lista, [aba(`a${i}`)], `a${i}`);
  assert.equal(lista.length, MAX_FECHADAS);
  assert.equal(lista[0].titulo, `a${MAX_FECHADAS + 4}`);
});

test("lugar: volta depois da aba de antes, ou na mesma posicao", () => {
  const f = { url: "u", titulo: "t", espaco: "padrao", antes: "a", indice: 1 };
  assert.deepEqual(lugar([aba("z"), aba("a"), aba("c")], f), { indice: 2 });
  // A de antes tambem fechou: mesma posicao, sem passar do fim
  assert.deepEqual(lugar([aba("c"), aba("d"), aba("e")], f), { indice: 1 });
  assert.deepEqual(lugar([], f), { indice: 0 });
});

test("lugar: o grupo so volta se ainda tem aba nele", () => {
  const f = { url: "u", titulo: "t", espaco: "padrao", grupo: "g1", indice: 0 };
  assert.deepEqual(lugar([aba("a", { grupo: "g1" })], f), { indice: 0, grupo: "g1" });
  assert.deepEqual(lugar([aba("a")], f), { indice: 0 });
});
