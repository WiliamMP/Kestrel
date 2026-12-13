import { test } from "node:test";
import assert from "node:assert/strict";
import { pareceEndereco, resolverEndereco, URL_BUSCA } from "./endereco.ts";

test("resolverEndereco", () => {
  assert.equal(resolverEndereco(""), "");
  assert.equal(resolverEndereco("  github.com  "), "https://github.com");
  assert.equal(resolverEndereco("https://x.com/a b"), "https://x.com/a b");
  assert.equal(resolverEndereco("about:blank"), "about:blank");
  assert.equal(resolverEndereco("192.168.0.10:9000"), "http://192.168.0.10:9000");
  assert.equal(resolverEndereco("localhost:3000"), "http://localhost:3000");
  assert.equal(resolverEndereco("delphi"), URL_BUSCA + "delphi");
  assert.equal(resolverEndereco("nota fiscal 2.0"), URL_BUSCA + "nota%20fiscal%202.0");
});

test("pareceEndereco", () => {
  assert.ok(pareceEndereco("github.com"));
  assert.ok(pareceEndereco("localhost:3000"));
  assert.ok(!pareceEndereco("como fazer bolo"));
});
