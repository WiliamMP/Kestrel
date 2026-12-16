import { test } from "node:test";
import assert from "node:assert/strict";
import { erroDoAtalho, nomeDoAtalho, pareceEndereco, prepararUrlDoAtalho, resolverEndereco, rotuloDaBusca, termoDaBusca, URL_BUSCA, usarAtalhos } from "./endereco.ts";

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

test("atalho de busca: a palavra e um espaco pesquisam no endereco do atalho", () => {
  usarAtalhos([{ nome: "YouTube", palavra: "yt", url: "https://www.youtube.com/results?search_query=%s" }]);
  try {
    assert.equal(resolverEndereco("yt gatos fofos"), "https://www.youtube.com/results?search_query=gatos%20fofos");
    assert.equal(resolverEndereco("  YT  gatos & cia "), "https://www.youtube.com/results?search_query=gatos%20%26%20cia");
    assert.equal(rotuloDaBusca("yt gatos"), "Pesquisar em YouTube");
    assert.equal(termoDaBusca("yt gatos"), "gatos");
    assert.ok(!pareceEndereco("yt github.com"));
    // So a palavra, ou outra palavra: como antes
    assert.equal(resolverEndereco("yt"), URL_BUSCA + "yt");
    assert.equal(resolverEndereco("ytb gatos"), URL_BUSCA + "ytb%20gatos");
    assert.equal(rotuloDaBusca("gatos"), "Pesquisar no Google");
    assert.equal(termoDaBusca(" gatos "), "gatos");
  } finally {
    usarAtalhos([]);
  }
  // Sem atalhos (o comeco): nada muda
  assert.equal(resolverEndereco("yt gatos"), URL_BUSCA + "yt%20gatos");
});

test("atalho de busca: o que vale e o endereco colado", () => {
  const w = { nome: "", palavra: "w", url: "https://pt.wikipedia.org/w/index.php?search=%s" };
  assert.equal(erroDoAtalho(w), null);
  assert.match(erroDoAtalho({ ...w, palavra: "a b" }) ?? "", /palavra só/);
  assert.match(erroDoAtalho({ ...w, palavra: "" }) ?? "", /palavra só/);
  assert.match(erroDoAtalho(w, [{ ...w, palavra: "W" }]) ?? "", /Já existe/);
  assert.match(erroDoAtalho({ ...w, url: "javascript:alert(%s)" }) ?? "", /https:\/\//);
  assert.match(erroDoAtalho({ ...w, url: "https://x.com/busca" }) ?? "", /kestrel/);
  assert.match(erroDoAtalho({ ...w, url: "%s" }) ?? "", /não é válido/);
  assert.equal(prepararUrlDoAtalho(" youtube.com/results?search_query=kestrel "), "https://youtube.com/results?search_query=%s");
  assert.equal(prepararUrlDoAtalho("https://www.google.com/search?q=Kestrel&oq=kestrel"), "https://www.google.com/search?q=%s&oq=%s");
  assert.equal(prepararUrlDoAtalho("https://x.com/?q=%s&kestrel=1"), "https://x.com/?q=%s&kestrel=1");
  assert.equal(nomeDoAtalho(w), "pt.wikipedia.org");
  assert.equal(nomeDoAtalho({ ...w, nome: " Wiki ", url: "https://www.wikipedia.org/?q=%s" }), "Wiki");
  assert.equal(nomeDoAtalho({ ...w, url: "https://www.youtube.com/r?q=%s" }), "youtube.com");
});
