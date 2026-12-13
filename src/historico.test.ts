import { test } from "node:test";
import assert from "node:assert/strict";
import { autocompletar, comVisita, guardavel, sugerir, urlCurta, type Entrada } from "./historico.ts";

const DIA = 864e5;
const agora = 100 * DIA;
const e = (url: string, titulo: string, visitas: number, diasAtras: number): Entrada => ({
  url,
  titulo,
  visitas,
  ultima: agora - diasAtras * DIA,
});

test("comVisita soma, sobe para o topo e guarda o titulo", () => {
  let l: Entrada[] = [];
  l = comVisita(l, "https://a.com/", "A", 1);
  l = comVisita(l, "https://b.com/", "B", 2);
  l = comVisita(l, "https://a.com/", "", 3);
  assert.deepEqual(
    l.map((x) => [x.url, x.titulo, x.visitas, x.ultima]),
    [
      ["https://a.com/", "A", 2, 3],
      ["https://b.com/", "B", 1, 2],
    ],
  );
});

test("guardavel", () => {
  assert.ok(guardavel("https://github.com/"));
  assert.ok(guardavel("http://intranet.exemplo:8090/versoes"));
  assert.ok(!guardavel("about:blank"));
  assert.ok(!guardavel("http://tauri.localhost/historico.html"));
});

test("sugerir: prefixo do site ganha de visitas, todos os termos precisam bater", () => {
  const lista = [
    e("https://news.ycombinator.com/item?id=1", "Git tricks", 30, 0),
    e("https://github.com/exemplo/meu-app", "meu-app", 3, 2),
    e("https://www.google.com/search?q=delphi", "delphi - Pesquisa Google", 1, 40),
  ];
  assert.deepEqual(
    sugerir("git", lista, agora).map((x) => x.url),
    ["https://github.com/exemplo/meu-app", "https://news.ycombinator.com/item?id=1"],
  );
  assert.deepEqual(sugerir("delphi google", lista, agora).map((x) => x.titulo), ["delphi - Pesquisa Google"]);
  assert.deepEqual(sugerir("   ", lista, agora), []);
});

test("autocompletar completa o site, ou a URL quando tem barra", () => {
  const lista = [e("https://www.github.com/exemplo/meu-app", "", 1, 0)];
  assert.deepEqual(autocompletar("Gi", lista), { exibir: "Github.com", url: "https://www.github.com/" });
  assert.deepEqual(autocompletar("github.com/ex", lista), {
    exibir: "github.com/exemplo/meu-app",
    url: "https://www.github.com/exemplo/meu-app",
  });
  assert.equal(autocompletar("gx", lista), null);
  assert.equal(autocompletar("git hub", lista), null);
});

test("urlCurta", () => {
  assert.equal(urlCurta("https://www.github.com/x/"), "github.com/x");
});
