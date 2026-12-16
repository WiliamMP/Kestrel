import { test } from "node:test";
import assert from "node:assert/strict";
import { seguranca, hostDoSite, liberado, alternarSite, lerSites, limparLink } from "./site.ts";

test("seguranca da pagina", () => {
  assert.equal(seguranca("https://example.com/"), "segura");
  assert.equal(seguranca("http://example.com/"), "nao-segura");
  assert.equal(seguranca("http://192.168.0.10:8080/x"), "nao-segura");
  assert.equal(seguranca("https://expirado.example.com/a", ["expirado.example.com"]), "certificado");
  assert.equal(seguranca("https://outro.example.com/a", ["expirado.example.com"]), "segura");
  assert.equal(seguranca("http://localhost:3000/"), "local");
  assert.equal(seguranca("http://127.0.0.1/"), "local");
  assert.equal(seguranca("http://[::1]:8000/"), "local");
  assert.equal(seguranca("http://app.localhost/"), "local");
  assert.equal(seguranca("file:///C:/x.html"), "arquivo");
  assert.equal(seguranca("http://localhost:1430/configuracoes.html"), null);
  assert.equal(seguranca("http://tauri.localhost/historico.html"), null);
  assert.equal(seguranca("about:blank"), null);
  assert.equal(seguranca(""), null);
});

test("sites sem bloqueio", () => {
  assert.equal(hostDoSite("https://www.Example.com:8443/x"), "example.com");
  assert.equal(hostDoSite("file:///x"), null);
  assert.equal(hostDoSite("http://localhost:1430/novaaba.html"), null);
  const lista = alternarSite([], "https://www.exemplo.com.br/noticia");
  assert.deepEqual(lista, ["exemplo.com.br"]);
  assert.ok(liberado(lista, "https://exemplo.com.br/"));
  assert.ok(liberado(lista, "https://videos.exemplo.com.br/"));
  assert.ok(!liberado(lista, "https://outroexemplo.com.br/"));
  assert.ok(!liberado(lista, "https://exemplo.com/"));
  // Desligar numa pagina do subdominio religa o site todo
  assert.deepEqual(alternarSite(lista, "https://videos.exemplo.com.br/"), []);
  assert.deepEqual(alternarSite(["b.com"], "https://a.com/"), ["a.com", "b.com"]);
  assert.deepEqual(lerSites(["a.com", "a.com", 3, "Mau Site", "x.com"]), ["a.com", "x.com"]);
  assert.deepEqual(lerSites("a.com"), []);
});

test("links sem rastreio", () => {
  assert.equal(limparLink("https://a.com/p?utm_source=x&utm_medium=y"), "https://a.com/p");
  assert.equal(limparLink("https://a.com/p?id=7&fbclid=abc&b=%20x#topo"), "https://a.com/p?id=7&b=%20x#topo");
  assert.equal(limparLink("https://a.com/?UTM_Campaign=1&q=gato"), "https://a.com/?q=gato");
  assert.equal(limparLink("http://a.com/?gclid=1#x"), "http://a.com/#x");
  assert.equal(limparLink("https://a.com/p?id=7&utm=1"), null);
  assert.equal(limparLink("https://a.com/p"), null);
  assert.equal(limparLink("https://a.com/p#?utm_source=x"), null);
  assert.equal(limparLink("file:///c:/x.html?utm_source=x"), null);
  assert.equal(limparLink("https://a.com/?utm_source"), "https://a.com/");
});
