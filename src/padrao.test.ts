import { test } from "node:test";
import assert from "node:assert/strict";
import { gravarEstadoPadrao, gravarPedidoPadrao, lerEstadoPadrao, lerPedidoPadrao } from "./padrao.ts";

test("pedido do navegador padrao: so ver e tornar", () => {
  assert.deepEqual(lerPedidoPadrao(gravarPedidoPadrao({ acao: "ver" })), { acao: "ver" });
  assert.deepEqual(lerPedidoPadrao(gravarPedidoPadrao({ acao: "tornar" })), { acao: "tornar" });
  assert.equal(lerPedidoPadrao('{"acao":"apagar"}'), null);
  assert.equal(lerPedidoPadrao("{x"), null);
  assert.equal(lerPedidoPadrao(null), null);
});

test("estado do navegador padrao", () => {
  assert.deepEqual(lerEstadoPadrao(gravarEstadoPadrao({ padrao: true })), { padrao: true });
  assert.deepEqual(lerEstadoPadrao(gravarEstadoPadrao({ padrao: false, erro: "x" })), { padrao: false, erro: "x" });
  assert.equal(lerEstadoPadrao('{"padrao":"sim"}'), null);
  assert.equal(lerEstadoPadrao(null), null);
});
