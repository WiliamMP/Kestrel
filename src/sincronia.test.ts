import { test } from "node:test";
import assert from "node:assert/strict";
import { abasParaSincronia, apagadaPor, juntarFavoritos, juntarHistorico, maisNovo, type FavoritosSync, type ItemFavorito } from "./sincronia.ts";
import { marcarFavoritos, podarHistorico, APAGADO_VALE } from "./marcas.ts";

const AGORA = new Date(2026, 11, 15, 10, 0).getTime();
const fav = (url: string, mudou: number, pasta = "", titulo = url): ItemFavorito => ({ url, titulo, pasta, mudou });
const lado = (itens: ItemFavorito[], apagados: Record<string, number> = {}, ordem = 0): FavoritosSync => ({ itens, apagados, ordem });
const urls = (f: FavoritosSync) => f.itens.map((x) => x.url);

test("marcar favoritos: entrou, mudou, saiu e ordem", () => {
  const a = [
    { url: "a", titulo: "A", pasta: "" },
    { url: "b", titulo: "B", pasta: "" },
    { url: "c", titulo: "C", pasta: "" },
  ];
  const m0 = { mudou: { a: 1, b: 1, c: 1 }, apagados: {}, ordem: 1 };
  // so tirou "b": a ordem dos que ficaram nao mudou
  let m = marcarFavoritos(m0, a, [a[0], a[2]], 50);
  assert.deepEqual(m, { mudou: { a: 1, c: 1 }, apagados: { b: 50 }, ordem: 1 });
  // renomeou "c" e entrou "d" no comeco (a estrela poe no topo): ordem muda
  m = marcarFavoritos(m, [a[0], a[2]], [{ url: "d", titulo: "D", pasta: "" }, a[0], { ...a[2], titulo: "Novo" }], 60);
  assert.deepEqual(m, { mudou: { d: 60, a: 1, c: 60 }, apagados: { b: 50 }, ordem: 60 });
  // "b" voltou: deixa de ser apagado
  m = marcarFavoritos(m, [], [a[1]], 70);
  assert.equal(m.apagados.b, undefined);
  // apagado velho sai
  m = marcarFavoritos({ mudou: {}, apagados: { x: 1 }, ordem: 0 }, [], [], APAGADO_VALE + 10);
  assert.deepEqual(m.apagados, {});
});

test("juntar favoritos: o mais novo vale, item a item", () => {
  const aqui = lado([fav("a", 10, "", "A daqui"), fav("b", 10), fav("c", 30)], { d: 20 }, 10);
  const la = lado([fav("a", 20, "", "A de la"), fav("c", 5), fav("d", 10), fav("e", 15)], { b: 25 }, 5);
  // Tempos pequenos: "agora" perto deles (apagado com mais de 180 dias sai)
  const j = juntarFavoritos(aqui, la, 1000);
  // a: o de la e mais novo; b: apagado la depois; c: o daqui; d: apagado aqui depois; e: so la
  assert.deepEqual(urls(j), ["a", "c", "e"]);
  assert.equal(j.itens[0].titulo, "A de la");
  assert.deepEqual(j.apagados, { b: 25, d: 20 });
  assert.equal(j.ordem, 10);
  // Juntar de novo nao muda nada (o outro computador para de ver diferenca)
  assert.deepEqual(juntarFavoritos(j, la, 1000), j);
  // Apagado ha mais de 180 dias: sai da lista
  assert.deepEqual(juntarFavoritos(aqui, la, 1000 + APAGADO_VALE).apagados, {});
  // Apagado e depois criado de novo: volta
  const volta = juntarFavoritos(lado([], { x: 5 }), lado([fav("x", 9)]), AGORA);
  assert.deepEqual(urls(volta), ["x"]);
  assert.deepEqual(volta.apagados, {});
});

test("juntar favoritos: a ordem de quem mexeu por ultimo, o resto depois da sua pasta", () => {
  const aqui = lado([fav("a", 1), fav("b", 1), fav("p1", 1, "Pasta"), fav("so-aqui", 2, "Pasta")], {}, 2);
  const la = lado([fav("b", 1), fav("a", 1), fav("p1", 1, "Pasta"), fav("so-la", 3)], {}, 3);
  const j = juntarFavoritos(aqui, la, AGORA);
  assert.deepEqual(urls(j), ["b", "a", "p1", "so-aqui", "so-la"]);
  // Sem marca de ordem dos dois lados: fica a daqui
  assert.deepEqual(urls(juntarFavoritos(lado([fav("a", 0), fav("b", 0)]), lado([fav("b", 0), fav("a", 0)]), AGORA)), ["a", "b"]);
});

test("juntar historico: visita mais recente, contagem maior, menos o apagado", () => {
  const e = (url: string, ultima: number, visitas = 1, titulo = "") => ({ url, titulo, visitas, ultima });
  const aqui = { entradas: [e("https://a.com/", 100, 3, "A"), e("https://b.com/", 50)], apagados: {}, limpezas: [] as [number, number][] };
  const la = {
    entradas: [e("https://a.com/", 200, 1, ""), e("https://c.com/", 80), e("https://d.com/", 300), e("http://localhost:1430/x", 90)],
    apagados: { "https://b.com/": 60 },
    limpezas: [[250, 400]] as [number, number][],
  };
  const j = juntarHistorico(aqui, la);
  assert.deepEqual(
    j.entradas.map((x) => [x.url, x.ultima, x.visitas, x.titulo]),
    [
      ["https://a.com/", 200, 3, "A"],
      ["https://c.com/", 80, 1, ""],
    ],
  );
  assert.deepEqual(j.apagados, { "https://b.com/": 60 });
  assert.deepEqual(j.limpezas, [[250, 400]]);
  assert.deepEqual(juntarHistorico(j, la), j);
});

test("apagada por endereco ou periodo", () => {
  assert.ok(apagadaPor("u", 10, { u: 10 }, []));
  assert.ok(!apagadaPor("u", 11, { u: 10 }, []));
  assert.ok(apagadaPor("u", 5, {}, [[0, 6]]));
  assert.ok(!apagadaPor("u", 7, {}, [[0, 6]]));
  assert.deepEqual(maisNovo({ a: 1, b: 5 }, { a: 3, b: 2, c: 1 }), { a: 3, b: 5, c: 1 });
});

test("podar marcas do historico", () => {
  const dia = 864e5;
  const m = podarHistorico({ apagados: { velho: AGORA - 200 * dia, novo: AGORA }, limpezas: [[0, AGORA - 100 * dia], [0, AGORA]], visitas: { "u 1": AGORA - 91 * dia, "u 2": AGORA } }, AGORA);
  assert.deepEqual(m, { apagados: { novo: AGORA }, limpezas: [[0, AGORA]], visitas: { "u 2": AGORA } });
});

test("abas que vao para o outro computador", () => {
  assert.deepEqual(
    abasParaSincronia([
      { url: "https://a.com/", titulo: "A" },
      { url: "https://segredo.com/", titulo: "S", anonima: true },
      { url: "http://tauri.localhost/novaaba.html", titulo: "Nova aba" },
      { url: "about:blank", titulo: "" },
    ]),
    [{ url: "https://a.com/", titulo: "A" }],
  );
});
