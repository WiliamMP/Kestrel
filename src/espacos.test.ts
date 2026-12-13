import { test } from "node:test";
import assert from "node:assert/strict";
import { andar, doEspaco, ler, novoId, PADRAO, vizinha } from "./espacos.ts";

test("ler: padrao sempre primeiro, id que nao serve de pasta fica de fora", () => {
  assert.deepEqual(ler(null), [PADRAO]);
  assert.deepEqual(ler("lixo"), [PADRAO]);
  const l = ler(
    JSON.stringify([
      { id: "e-1", nome: "Trabalho", cor: "verde" },
      { id: "padrao", nome: "Casa", cor: "rosa" }, // renomeado pelo usuario
      { id: "../fora", nome: "x", cor: "azul" },
      { id: "E-MAIUSCULO", nome: "x", cor: "azul" },
      { id: "e-1", nome: "repetido", cor: "azul" },
      { id: "e-2", nome: "  ", cor: "dourado" },
    ]),
  );
  assert.deepEqual(
    l.map((e) => `${e.id}:${e.nome}:${e.cor}`),
    ["padrao:Casa:rosa", "e-1:Trabalho:verde", "e-2:Espaço:cinza"],
  );
});

test("novoId serve de nome de pasta e muda com o tempo", () => {
  const a = novoId(1_700_000_000_000, 0.5);
  assert.match(a, /^[a-z0-9-]{1,40}$/);
  assert.notEqual(a, novoId(1_700_000_000_001, 0.5));
});

test("aba de espaco que sumiu volta para o padrao", () => {
  const espacos = ler(JSON.stringify([{ id: "e-1", nome: "T", cor: "azul" }]));
  assert.equal(doEspaco(espacos, "e-1"), "e-1");
  assert.equal(doEspaco(espacos, "e-9"), "padrao");
  assert.equal(doEspaco(espacos, undefined), "padrao");
});

const abas = [
  { id: "a", espaco: "padrao" },
  { id: "t1", espaco: "e-1" },
  { id: "b", espaco: "padrao" },
  { id: "t2", espaco: "e-1" },
  { id: "c", espaco: "padrao" },
];

test("fechar: a vizinha e do mesmo espaco; sem ela, vai para outro", () => {
  assert.equal(vizinha(abas, "b"), "c");
  assert.equal(vizinha(abas, "c"), "b"); // a ultima: fica a de antes
  assert.equal(vizinha(abas, "t1"), "t2");
  assert.equal(vizinha([{ id: "t1", espaco: "e-1" }, { id: "a", espaco: "padrao" }], "t1"), "a");
  assert.equal(vizinha([{ id: "a", espaco: "padrao" }], "a"), undefined);
});

test("Ctrl+Tab anda so dentro do espaco", () => {
  assert.equal(andar(abas, "a", 1), "b");
  assert.equal(andar(abas, "c", 1), "a");
  assert.equal(andar(abas, "a", -1), "c");
  assert.equal(andar(abas, "t2", 1), "t1");
  assert.equal(andar([{ id: "t", espaco: "e-1" }, ...abas.slice(0, 1)], "t", 1), undefined);
});
