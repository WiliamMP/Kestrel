import { test } from "node:test";
import assert from "node:assert/strict";
import { tomDaBarra } from "./tom.ts";

test("site azul escuro: barra azul com texto claro", () => {
  assert.deepEqual(tomDaBarra("#0b1d3a", false), { fundo: "rgba(11, 29, 58, 0.8)", escuro: true });
});

test("site branco: texto escuro, mesmo com o Windows no tema escuro", () => {
  assert.equal(tomDaBarra("#ffffff", false)?.escuro, false);
  assert.equal(tomDaBarra("#ffffff", true)?.escuro, false);
});

test("cor do meio: o Mica por baixo decide o lado", () => {
  // #5a5a5a sozinho e escuro; sobre o Mica claro clareia e passa do ponto
  assert.equal(tomDaBarra("#5a5a5a", true)?.escuro, true);
  assert.equal(tomDaBarra("#787878", false)?.escuro, false);
  assert.equal(tomDaBarra("#787878", true)?.escuro, true);
});

test("sem cor ou cor fora do formato: barra normal", () => {
  assert.equal(tomDaBarra(undefined, false), null);
  assert.equal(tomDaBarra("red", false), null);
  assert.equal(tomDaBarra("#fff", false), null);
});
