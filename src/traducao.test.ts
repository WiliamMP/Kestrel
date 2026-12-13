import { test } from "node:test";
import assert from "node:assert/strict";
import { fila, idiomaAlvo, lerResposta, nomeDoIdioma, ofereceTraduzir, pedido } from "./traducao.ts";

test("idioma alvo vem da lingua do sistema", () => {
  assert.equal(idiomaAlvo("pt-BR"), "pt");
  assert.equal(idiomaAlvo("en-US"), "en");
  assert.equal(idiomaAlvo(""), "pt");
  assert.equal(idiomaAlvo(undefined), "pt");
});

test("oferece traduzir so quando a pagina declara outro idioma", () => {
  assert.equal(ofereceTraduzir("en", "pt"), true);
  assert.equal(ofereceTraduzir("pt-BR", "pt"), false);
  assert.equal(ofereceTraduzir("PT_pt", "pt"), false);
  assert.equal(ofereceTraduzir("", "pt"), false);
  assert.equal(ofereceTraduzir(undefined, "pt"), false);
});

test("nome do idioma", () => {
  assert.equal(nomeDoIdioma("en", "pt"), "inglês");
  assert.equal(nomeDoIdioma("!!", "pt"), "!!");
});

test("pedido manda um q por texto", () => {
  const { url, corpo } = pedido(["Hello", "a & b"], "pt");
  assert.match(url, /tl=pt/);
  assert.deepEqual(corpo.getAll("q"), ["Hello", "a & b"]);
});

test("le os formatos de resposta do tradutor", () => {
  assert.deepEqual(lerResposta([["Olá", "en"], ["Tchau", "en"]], 2), { textos: ["Olá", "Tchau"], idioma: "en" });
  assert.deepEqual(lerResposta([["Olá", "en"]], 1), { textos: ["Olá"], idioma: "en" });
  assert.deepEqual(lerResposta(["Olá", "en"], 1), { textos: ["Olá"], idioma: "en" });
  assert.deepEqual(lerResposta(["Olá", "Tchau"], 2), { textos: ["Olá", "Tchau"], idioma: undefined });
  assert.deepEqual(lerResposta("Olá", 1), { textos: ["Olá"], idioma: undefined });
  assert.equal(lerResposta([["Olá", "en"]], 2), null);
  assert.equal(lerResposta({ erro: 1 }, 1), null);
  assert.equal(lerResposta([5, 6], 2), null);
});

test("fila limita quantos rodam juntos", async () => {
  const vez = fila(2);
  let agora = 0;
  let maximo = 0;
  const tarefa = () =>
    vez(async () => {
      maximo = Math.max(maximo, ++agora);
      await new Promise((ok) => setTimeout(ok, 5));
      agora--;
    });
  await Promise.all([tarefa(), tarefa(), tarefa(), tarefa(), tarefa()]);
  assert.equal(maximo, 2);
});
