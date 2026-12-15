import { test } from "node:test";
import assert from "node:assert/strict";
import { combina, normalizar } from "./procurar-config.ts";

test("normalizar tira acento, caixa e espaco sobrando", () => {
  assert.equal(normalizar("  Aparência   e  Ações "), "aparencia e acoes");
});

test("combina: todas as palavras, em qualquer ordem, sem acento", () => {
  assert.ok(combina("Limpar dados de navegação Cookies e dados de sites", "cookies limpar"));
  assert.ok(combina("Aparência Tema", "aparencia"));
  assert.ok(combina("Senhas e formulários", "FORMULARIO"));
  assert.ok(!combina("Abas na lateral", "abas favoritos"));
  assert.ok(combina("qualquer coisa", "   "));
});
