import { test } from "node:test";
import assert from "node:assert/strict";
import { BOTOES, botao, comBotao, lerBotoes } from "./botoes.ts";

test("lerBotoes: so os que existem, sem repetir, na ordem da lista", () => {
  assert.deepEqual(lerBotoes(null), []);
  assert.deepEqual(lerBotoes("inicio"), []);
  assert.deepEqual(lerBotoes(["dividir", "x", "inicio", "dividir", 3]), ["inicio", "dividir"]);
});

test("comBotao: liga e desliga", () => {
  let l = comBotao([], "historico", true);
  l = comBotao(l, "inicio", true);
  assert.deepEqual(l, ["inicio", "historico"]);
  assert.deepEqual(comBotao(l, "inicio", true), ["inicio", "historico"], "ligar de novo nao repete");
  assert.deepEqual(comBotao(l, "inicio", false), ["historico"]);
});

test("cada botao tem nome, detalhe e acao; ids unicos", () => {
  assert.equal(new Set(BOTOES.map((b) => b.id)).size, BOTOES.length);
  for (const b of BOTOES) assert.ok(b.nome && b.detalhe && b.acao, b.id);
  assert.equal(botao("capturar")?.acao, "capturar");
  assert.equal(botao("nada"), undefined);
});
