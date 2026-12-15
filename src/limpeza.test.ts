import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "./limpeza.ts";

const HORA = 60 * 60 * 1000;
const agora = Date.UTC(2026, 11, 14, 12);
const e = (url: string, horasAtras: number) => ({ url, titulo: "", visitas: 1, ultima: agora - horasAtras * HORA });
const lista = [e("https://a.com/x", 0.5), e("https://a.com/y?z", 2), e("http://b.com:8080/", 30), e("lixo", 0), e("https://c.com/", 24 * 40)];

test("inicio do periodo", () => {
  assert.equal(L.desde("hora", agora), agora - HORA);
  assert.equal(L.desde("mes", agora), agora - 28 * 24 * HORA);
  assert.equal(L.desde("tudo", agora), 0);
});

test("sites e historico do periodo", () => {
  assert.deepEqual(L.origensDoPeriodo(lista, L.desde("hora", agora)), ["https://a.com"]);
  assert.deepEqual(L.origensDoPeriodo(lista, L.desde("semana", agora)), ["https://a.com", "http://b.com:8080"]);
  assert.deepEqual(L.origensDoPeriodo(lista, 0), ["https://a.com", "http://b.com:8080", "https://c.com"]);
});

test("pedido e resposta pelo localStorage", () => {
  const p = { desde: 5, cookies: true, cache: false, formularios: true, origens: ["https://a.com"] };
  assert.deepEqual(L.lerPedidoLimpeza(L.gravarPedidoLimpeza(p)), p);
  assert.equal(L.lerPedidoLimpeza('{"desde":-1}'), null);
  assert.equal(L.lerPedidoLimpeza("{x"), null);
  assert.deepEqual(L.lerPedidoLimpeza('{"desde":0,"origens":[1,"x"]}'), { desde: 0, cookies: false, cache: false, formularios: false, origens: ["x"] });
  assert.deepEqual(L.lerRespostaLimpeza(L.gravarRespostaLimpeza({ erros: ["e"] })), { erros: ["e"] });
  assert.equal(L.lerRespostaLimpeza(null), null);
});
