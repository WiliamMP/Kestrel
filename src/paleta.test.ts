import { test } from "node:test";
import assert from "node:assert/strict";
import { ACOES, filtrarAbas, montarPaleta } from "./paleta.ts";
import { usarAtalhos } from "./endereco.ts";

const abas = [
  { id: "aba-1", titulo: "Wikipedia", url: "https://pt.wikipedia.org/" },
  { id: "aba-2", titulo: "meu-app · Pull requests", url: "https://github.com/exemplo/meu-app/pulls" },
];
const favs = [{ url: "https://github.com/exemplo/meu-app", titulo: "meu-app", pasta: "" }];
const hist = [{ url: "https://github.com/exemplo/meu-app", titulo: "meu-app", visitas: 3, ultima: 0 }];

test("vazio: abas abertas e acoes, sem linha de busca", () => {
  const r = montarPaleta("", abas, favs, hist, 0, 100);
  assert.deepEqual(r.map((i) => i.tipo), ["aba", "aba", ...ACOES.map(() => "acao")]);
});

test("acha aba e acao sem acento; busca por ultimo", () => {
  const r = montarPaleta("histo", abas, favs, hist, 0);
  assert.deepEqual(r.map((i) => `${i.tipo}:${i.alvo}`), ["acao:historico", "busca:https://www.google.com/search?q=histo"]);
});

test("aba aberta antes; favorito e historico com a mesma URL aparecem uma vez", () => {
  const r = montarPaleta("meu-app", abas, favs, hist, 0);
  assert.deepEqual(
    r.map((i) => `${i.tipo}:${i.alvo}`),
    ["aba:aba-2", "favorito:https://github.com/exemplo/meu-app", "busca:https://www.google.com/search?q=meu-app"],
  );
});

test("a linha final nunca some", () => {
  const r = montarPaleta("meu-app", abas, favs, hist, 0, 2);
  assert.equal(r.length, 2);
  assert.equal(r[1].tipo, "busca");
});

test("aba de outra janela vem marcada com a janela", () => {
  const r = montarPaleta("cozinha", [{ id: "aba-j2-1", titulo: "Receitas da cozinha", url: "https://receitas.exemplo/", janela: "janela-2" }], [], [], 0);
  assert.equal(r[0].tipo, "aba");
  assert.equal(r[0].alvo, "aba-j2-1");
  assert.equal(r[0].janela, "janela-2");
  const daqui = montarPaleta("", [{ id: "aba-1", titulo: "A", url: "https://a.exemplo/" }], [], [], 0);
  assert.equal("janela" in daqui[0], false);
});

test("pesquisar abas: titulo ou endereco, sem acento, palavras em qualquer ordem", () => {
  const lista = [
    { id: "a", titulo: "Previsão do tempo", url: "https://clima.exemplo/sp" },
    { id: "b", titulo: "Pull requests", url: "https://github.com/exemplo/meu-app/pulls" },
  ];
  assert.deepEqual(filtrarAbas("previsao", lista).map((a) => a.id), ["a"]);
  assert.deepEqual(filtrarAbas("PULLS github", lista).map((a) => a.id), ["b"]);
  assert.deepEqual(filtrarAbas("clima sp", lista).map((a) => a.id), ["a"]);
  assert.deepEqual(filtrarAbas("  ", lista).map((a) => a.id), ["a", "b"]);
  assert.deepEqual(filtrarAbas("xyzzy", lista), []);
});

test("paleta so com abas: sem acoes, sem busca no fim", () => {
  assert.deepEqual(montarPaleta("", abas, favs, hist, 0, 50, [], true).map((i) => i.alvo), ["aba-1", "aba-2"]);
  assert.deepEqual(montarPaleta("meu-app", abas, favs, hist, 0, 50, [], true).map((i) => `${i.tipo}:${i.alvo}`), ["aba:aba-2"]);
  assert.deepEqual(montarPaleta("histo", abas, favs, hist, 0, 50, [], true), []);
});

test("atalho de busca na paleta: a linha final pesquisa no site do atalho", () => {
  usarAtalhos([{ nome: "YouTube", palavra: "yt", url: "https://www.youtube.com/results?search_query=%s" }]);
  try {
    const itens = montarPaleta("yt gatos", [], [], [], 0);
    assert.deepEqual(itens.at(-1), { tipo: "busca", titulo: "gatos", detalhe: "Pesquisar em YouTube", alvo: "https://www.youtube.com/results?search_query=gatos" });
  } finally {
    usarAtalhos([]);
  }
});

test("pesquisar abas: o https:// e o www. do endereco nao contam", () => {
  const lista = [{ id: "1", titulo: "Gatos", url: "https://www.exemplo.com/gatos" }, { id: "2", titulo: "Notas", url: "http://192.168.0.1/tt" }];
  assert.deepEqual(filtrarAbas("tt", lista).map((a) => a.id), ["2"]);
  assert.deepEqual(filtrarAbas("www", lista), []);
  assert.deepEqual(filtrarAbas("exemplo.com", lista).map((a) => a.id), ["1"]);
});
