import { test } from "node:test";
import assert from "node:assert/strict";
import { lerPrefLeitura } from "./leitura.ts";

test("preferencia do modo leitura", () => {
  assert.deepEqual(lerPrefLeitura('{"tema":"sepia","tamanho":22}'), { tema: "sepia", tamanho: 22, velocidade: 1, voz: "" });
  assert.deepEqual(lerPrefLeitura(null), { tema: "auto", tamanho: 19, velocidade: 1, voz: "" });
  assert.deepEqual(lerPrefLeitura('{"tema":"rosa","tamanho":99}'), { tema: "auto", tamanho: 19, velocidade: 1, voz: "" });
  assert.deepEqual(lerPrefLeitura("{x"), { tema: "auto", tamanho: 19, velocidade: 1, voz: "" });
  assert.deepEqual(lerPrefLeitura('{"tema":"claro","tamanho":19,"velocidade":1.5,"voz":"Microsoft Maria"}'), { tema: "claro", tamanho: 19, velocidade: 1.5, voz: "Microsoft Maria" });
  assert.deepEqual(lerPrefLeitura('{"tema":"claro","tamanho":19,"velocidade":9,"voz":7}'), { tema: "claro", tamanho: 19, velocidade: 1, voz: "" });
});
