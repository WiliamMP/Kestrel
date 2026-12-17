import { test } from "node:test";
import assert from "node:assert/strict";
import { adicionar, ler, marcarLida, naoLidas, tem, tirar } from "./ler-depois.ts";

test("lista de leitura: adicionar, marcar lida e tirar", () => {
  let l = adicionar([], "https://a.com/1", "Um", 1);
  l = adicionar(l, "https://b.com/2", "Dois", 2);
  assert.deepEqual(l.map((p) => p.titulo), ["Dois", "Um"]); // a mais nova antes
  assert.equal(naoLidas(l), 2);
  l = marcarLida(l, "https://b.com/2");
  assert.deepEqual(l.map((p) => p.titulo), ["Um", "Dois"]); // lida vai para o fim
  assert.equal(naoLidas(l), 1);
  // De novo: volta ao topo como nao lida, sem repetir
  l = adicionar(l, "https://b.com/2", "Dois de novo", 3);
  assert.deepEqual(l.map((p) => [p.titulo, p.lida]), [["Dois de novo", false], ["Um", false]]);
  assert.ok(tem(l, "https://a.com/1"));
  l = tirar(l, "https://a.com/1");
  assert.ok(!tem(l, "https://a.com/1"));
  // Pagina do navegador ou javascript: nao entra
  assert.equal(adicionar(l, "tauri://localhost/novaaba.html", "x", 4), l);
  assert.equal(adicionar(l, "javascript:alert(1)", "x", 4), l);
});

test("lista de leitura: o gravado estragado nao quebra", () => {
  assert.deepEqual(ler(null), []);
  assert.deepEqual(ler("{lixo"), []);
  assert.deepEqual(ler('{"url":"https://a.com"}'), []);
  const l = ler(JSON.stringify([{ url: "https://a.com/", titulo: 5, quando: "ontem", lida: "sim" }, { url: "https://a.com/" }, { url: "file:///c:/x" }, null, 7]));
  assert.deepEqual(l, [{ url: "https://a.com/", titulo: "", quando: 0, lida: false }]);
});

test("lista de leitura: paginas do Kestrel e enderecos que nao sao da web ficam fora", () => {
  assert.deepEqual(adicionar([], "http://tauri.localhost/historico.html", "Histórico", 1), []);
  assert.deepEqual(adicionar([], "http://localhost:1430/configuracoes.html", "Configurações", 1), []);
  assert.deepEqual(adicionar([], "file:///C:/x.html", "x", 1), []);
  assert.equal(adicionar([], "http://localhost:8080/", "Meu site", 1).length, 1, "site do proprio computador entra");
});
