import { test } from "node:test";
import assert from "node:assert/strict";
import * as Fi from "./favicons.ts";

test("icone por site, o mais antigo sai", () => {
  let m = Fi.guardar({}, "https://a.com/x", "https://a.com/favicon.ico");
  assert.equal(Fi.doSite(m, "https://a.com/outra"), "https://a.com/favicon.ico");
  assert.equal(Fi.guardar(m, "https://a.com/", "https://a.com/favicon.ico"), m); // nada mudou
  assert.equal(Fi.guardar(m, "about:blank", "https://x/i.png"), m);
  assert.equal(Fi.guardar(m, "https://b.com/", "javascript:alert(1)"), m);
  for (let i = 0; i < Fi.MAX_FAVICONS + 5; i++) m = Fi.guardar(m, `https://s${i}.com/`, `https://s${i}.com/i.png`);
  assert.equal(Object.keys(m).length, Fi.MAX_FAVICONS);
  assert.equal(Fi.doSite(m, "https://a.com/"), undefined);
  assert.equal(Fi.doSite(m, `https://s${Fi.MAX_FAVICONS + 4}.com/`), `https://s${Fi.MAX_FAVICONS + 4}.com/i.png`);
  assert.deepEqual(Fi.ler("{x"), {});
  assert.deepEqual(Fi.ler("[1]"), {});
});
