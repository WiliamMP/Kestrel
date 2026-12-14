import { test } from "node:test";
import assert from "node:assert/strict";
import { gravarPedido, gravarResposta, idDaLoja, lerPedido, lerResposta } from "./extensoes.ts";

const ID = "mimajllkabjcophlbbbmhjailbbaepgb";

test("pedido: ida e volta", () => {
  assert.deepEqual(lerPedido(gravarPedido({ acao: "listar" })), { acao: "listar" });
  assert.deepEqual(lerPedido(gravarPedido({ acao: "pasta" })), { acao: "pasta" });
  assert.deepEqual(lerPedido(gravarPedido({ acao: "remover", id: ID })), { acao: "remover", id: ID });
});

test("pedido: estranho nao passa", () => {
  assert.equal(lerPedido(null), null);
  assert.equal(lerPedido("{x"), null);
  assert.equal(lerPedido('{"acao":"apagar-tudo"}'), null);
  assert.equal(lerPedido('{"acao":"remover"}'), null);
  assert.equal(lerPedido('{"acao":"remover","id":"../../Windows"}'), null);
  assert.equal(lerPedido('{"acao":"remover","id":"MIMAJLLKABJCOPHLBBBMHJAILBBAEPGB"}'), null);
});

test("resposta: so extensoes com nome e id", () => {
  const r = lerResposta(gravarResposta({ lista: [{ nome: "Bitwarden", id: ID }], erro: "x" }));
  assert.deepEqual(r, { lista: [{ nome: "Bitwarden", id: ID }], erro: "x" });
  assert.deepEqual(lerResposta('{"lista":[{"nome":"a"},{"nome":1,"id":"' + ID + '"},null]}'), { lista: [] });
  assert.equal(lerResposta('{"lista":1}'), null);
  assert.equal(lerResposta(null), null);
});

test("idDaLoja: so a pagina da extensao na loja", () => {
  assert.equal(idDaLoja(`https://chromewebstore.google.com/detail/bitwarden-password-manager/${ID}`), ID);
  assert.equal(idDaLoja(`https://chromewebstore.google.com/detail/bitwarden/${ID}?hl=pt-BR`), ID);
  assert.equal(idDaLoja(`https://chromewebstore.google.com/detail/${ID}`), ID);
  assert.equal(idDaLoja(`https://chrome.google.com/webstore/detail/bitwarden/${ID}`), ID);
  assert.equal(idDaLoja("https://chromewebstore.google.com/"), null);
  assert.equal(idDaLoja(`https://chromewebstore.google.com/category/${ID}`), null);
  assert.equal(idDaLoja(`http://chromewebstore.google.com/detail/x/${ID}`), null);
  assert.equal(idDaLoja(`https://exemplo.com/detail/x/${ID}`), null);
  assert.equal(idDaLoja("lixo"), null);
});
