import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "./painel-lateral.ts";

test("painel lateral: endereco e nome do site", () => {
  assert.equal(P.endereco("web.whatsapp.com"), "https://web.whatsapp.com/");
  assert.equal(P.endereco(" https://open.spotify.com "), "https://open.spotify.com/");
  assert.equal(P.endereco("http://localhost:8080/x"), "http://localhost:8080/x");
  assert.equal(P.endereco("javascript:alert(1)"), null);
  assert.equal(P.endereco("site.teste:8765/a.html"), "https://site.teste:8765/a.html");
  assert.equal(P.endereco("localhost:3000"), "https://localhost:3000/");
  assert.equal(P.endereco("data:text/html,oi"), null);
  assert.equal(P.endereco("file:///C:/a.html"), null);
  assert.equal(P.endereco("duas palavras"), null);
  assert.equal(P.endereco("semponto"), null);
  assert.equal(P.nomeDoSite("https://web.whatsapp.com/"), "whatsapp.com");
  assert.equal(P.nomeDoSite("https://www.instagram.com/"), "instagram.com");
});

test("painel lateral: lista gravada, adicionar e tirar", () => {
  assert.deepEqual(P.ler("lixo"), []);
  assert.deepEqual(P.ler('{"a":1}'), []);
  const lida = P.ler(JSON.stringify([{ url: "https://web.whatsapp.com/", titulo: "WhatsApp" }, { url: "https://web.whatsapp.com/" }, { url: "javascript:x" }, { url: "music.youtube.com" }]));
  assert.deepEqual(lida, [
    { url: "https://web.whatsapp.com/", titulo: "WhatsApp" },
    { url: "https://music.youtube.com/", titulo: "music.youtube.com" },
  ]);
  const mais = P.adicionar(lida, { url: "open.spotify.com", titulo: "" });
  assert.equal(mais.length, 3);
  assert.equal(mais[2].titulo, "open.spotify.com");
  assert.equal(P.adicionar(mais, { url: "https://open.spotify.com/", titulo: "de novo" }), mais, "ja fixado: igual");
  assert.deepEqual(P.tirar(mais, "https://web.whatsapp.com/").map((s) => s.url), ["https://music.youtube.com/", "https://open.spotify.com/"]);
});

test("painel lateral: largura cabe na janela", () => {
  assert.equal(P.larguraValida(420, 1280), 420);
  assert.equal(P.larguraValida(100, 1280), 300);
  assert.equal(P.larguraValida(2000, 1280), 768);
  assert.equal(P.larguraValida(NaN, 1280), 420);
  assert.equal(P.larguraValida(500, 400), 300, "janela pequena: o minimo");
});
