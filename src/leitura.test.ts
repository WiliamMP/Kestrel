import { test } from "node:test";
import assert from "node:assert/strict";
import { lerPrefLeitura } from "./leitura.ts";

test("preferencia do modo leitura", () => {
  assert.deepEqual(lerPrefLeitura('{"tema":"sepia","tamanho":22}'), { tema: "sepia", tamanho: 22 });
  assert.deepEqual(lerPrefLeitura(null), { tema: "auto", tamanho: 19 });
  assert.deepEqual(lerPrefLeitura('{"tema":"rosa","tamanho":99}'), { tema: "auto", tamanho: 19 });
  assert.deepEqual(lerPrefLeitura("{x"), { tema: "auto", tamanho: 19 });
});
