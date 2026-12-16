import { test } from "node:test";
import assert from "node:assert/strict";
import * as Z from "./zoom.ts";

test("zoom vale para o site todo", () => {
  assert.equal(Z.siteDoZoom("https://www.exemplo.com/a/b?c"), "www.exemplo.com");
  assert.equal(Z.siteDoZoom("http://localhost:1430/configuracoes.html"), "localhost:1430");
  assert.equal(Z.siteDoZoom("about:blank"), "");
  assert.equal(Z.siteDoZoom("nao e endereco"), "");
  let z = Z.guardarZoom({}, "https://www.exemplo.com/a", 1.25);
  assert.deepEqual(z, { "www.exemplo.com": 1.25 });
  assert.equal(Z.zoomDoSite(z, "https://www.exemplo.com/outra"), 1.25);
  assert.equal(Z.zoomDoSite(z, "https://outro.com/"), 1);
  // 100% sai; endereco sem site nao muda nada
  z = Z.guardarZoom(z, "https://www.exemplo.com/", 1.0000001);
  assert.deepEqual(z, {});
  assert.deepEqual(Z.guardarZoom({ a: 2 }, "about:blank", 3), { a: 2 });
});

test("zoom padrao: vale para os sites sem zoom proprio e nao e guardado", () => {
  assert.equal(Z.zoomDoSite({}, "https://outro.com/", 1.1), 1.1);
  assert.equal(Z.zoomDoSite({ "a.com": 0.9 }, "https://a.com/", 1.1), 0.9);
  assert.deepEqual(Z.guardarZoom({ "a.com": 0.9 }, "https://a.com/", 1.1, 1.1), {});
  assert.deepEqual(Z.guardarZoom({}, "https://a.com/", 1, 1.1), { "a.com": 1 }, "100% com padrao 110% fica guardado");
});

test("lista gravada estragada vira vazia", () => {
  assert.deepEqual(Z.lerZooms(null), {});
  assert.deepEqual(Z.lerZooms("{x"), {});
  assert.deepEqual(Z.lerZooms("[1]"), {});
  assert.deepEqual(Z.lerZooms('{"a.com":1.5,"b.com":"x","c.com":-1}'), { "a.com": 1.5 });
});
