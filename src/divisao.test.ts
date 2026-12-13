import { test } from "node:test";
import assert from "node:assert/strict";
import { posicaoDivisoria, proporcaoDoPonteiro, restaurar, salvar, visiveis } from "./divisao.ts";

test("visiveis: a parceira so conta quando a divisao e da aba ativa", () => {
  const d = { esquerda: "aba-1", direita: "aba-2", proporcao: 0.5 };
  assert.deepEqual(visiveis(d, "aba-2"), ["aba-1", "aba-2"]);
  assert.deepEqual(visiveis(d, "aba-3"), ["aba-3"]); // divisao guardada, mas fora da tela
  assert.deepEqual(visiveis(null, "aba-1"), ["aba-1"]);
});

test("divisoria no mesmo lugar que o Rust poe o vao", () => {
  // Mesmos casos do teste metades_da_tela_dividida no main.rs
  assert.equal(posicaoDivisoria(1280, 0, 0.5), 639);
  assert.equal(posicaoDivisoria(1280, 240, 0.5), 240 + 519);
  assert.equal(posicaoDivisoria(1280, 0, 0.3), 383);
  assert.equal(posicaoDivisoria(1280, 0, 0), 191); // limite de 15%
  assert.equal(posicaoDivisoria(1280, 0, NaN), 639);
});

test("arrastar: o ponteiro no vao da a proporcao, presa entre 15% e 85%", () => {
  assert.equal(proporcaoDoPonteiro(640, 1280, 0), 0.5);
  assert.equal(proporcaoDoPonteiro(240 + 520, 1280, 240), 0.5);
  assert.equal(proporcaoDoPonteiro(5, 1280, 0), 0.15);
  assert.equal(proporcaoDoPonteiro(1279, 1280, 0), 0.85);
});

test("sessao: guarda pela posicao das abas e volta com os ids novos", () => {
  const salva = salvar({ esquerda: "aba-7", direita: "aba-3", proporcao: 0.4 }, ["aba-3", "aba-5", "aba-7"]);
  assert.deepEqual(salva, { esquerda: 2, direita: 0, proporcao: 0.4 });
  assert.deepEqual(restaurar(salva, ["aba-a", "aba-b", "aba-c"]), { esquerda: "aba-c", direita: "aba-a", proporcao: 0.4 });
  // Aba que ja fechou nao fica na sessao
  assert.equal(salvar({ esquerda: "aba-9", direita: "aba-3", proporcao: 0.5 }, ["aba-3"]), undefined);
});

test("sessao estragada nao vira divisao", () => {
  const ids = ["aba-a", "aba-b"];
  assert.equal(restaurar({ esquerda: 0, direita: 5, proporcao: 0.5 }, ids), null);
  assert.equal(restaurar({ esquerda: 1, direita: 1, proporcao: 0.5 }, ids), null);
  assert.equal(restaurar({ esquerda: 0.5, direita: 1, proporcao: 0.5 }, ids), null);
  assert.equal(restaurar({ esquerda: 0, direita: 1, proporcao: 99 }, ids)?.proporcao, 0.85);
});
