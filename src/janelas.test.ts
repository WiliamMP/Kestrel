import { test } from "node:test";
import assert from "node:assert/strict";
import * as J from "./janelas.ts";

test("cada janela grava a sessao numa chave", () => {
  assert.equal(J.chaveDaSessao("main"), "sessao");
  assert.equal(J.chaveDaSessao("janela-3"), "sessao:janela-3");
  // Na ordem das janelas; outras chaves ficam de fora
  assert.deepEqual(
    J.chavesDeSessao(["sessao:janela-10", "favoritos", "sessao:janela-2", "sessao", "sessao:x", "sessao:janela-"]),
    ["sessao", "sessao:janela-2", "sessao:janela-10"],
  );
  assert.deepEqual(J.chavesDeSessao(["sessao:janela-4"]), ["sessao:janela-4"]);
});

test("ids de aba nao repetem entre janelas", () => {
  assert.equal(J.prefixoDosIds("main"), "aba-");
  assert.equal(J.prefixoDosIds("janela-7"), "aba-j7-");
  assert.notEqual(`${J.prefixoDosIds("janela-1")}2`, `${J.prefixoDosIds("janela-12")}`);
});

test("aba sai da janela longe da faixa", () => {
  // Abas em cima: descer ate a pagina tira; nas ferramentas ainda nao
  assert.equal(J.foraDaFaixa(false, 300, 60, 0, 1280, 800), false);
  assert.equal(J.foraDaFaixa(false, 300, 120, 0, 1280, 800), true);
  assert.equal(J.foraDaFaixa(false, -100, 10, 0, 1280, 800), true);
  assert.equal(J.foraDaFaixa(false, 1300, 10, 0, 1280, 800), false);
  // Coluna de abas (240): sair pelo lado tira; descer na coluna, nao
  assert.equal(J.foraDaFaixa(true, 200, 700, 240, 1280, 800), false);
  assert.equal(J.foraDaFaixa(true, 300, 300, 240, 1280, 800), true);
  assert.equal(J.foraDaFaixa(true, 100, 900, 240, 1280, 800), true);
});

test("aba solta entra no lugar do ponteiro", () => {
  const meios = [
    { id: "a", meio: 100 },
    { id: "b", meio: 300 },
    { id: "c", meio: 500 },
  ];
  assert.equal(J.abaDepois(meios, 50), "a");
  assert.equal(J.abaDepois(meios, 320), "c");
  assert.equal(J.abaDepois(meios, 900), null);
  assert.equal(J.abaDepois([], 10), null);
});

test("outras janelas pelas sessoes gravadas", () => {
  assert.equal(J.janelaDaChave("sessao"), "main");
  assert.equal(J.janelaDaChave("sessao:janela-4"), "janela-4");
  assert.equal(J.janelaDaChave("favoritos"), null);
  const gravado: Record<string, string> = {
    sessao: JSON.stringify({ abas: [{ id: "aba-1", url: "https://a.com/", titulo: "A" }], ativa: 0 }),
    "sessao:janela-2": JSON.stringify({
      abas: [
        { id: "aba-j2-1", url: "https://b.com/", titulo: "B" },
        { url: "https://velha.com/", titulo: "Sem id" },
        { id: "aba-j2-2", url: "https://c.com/", titulo: "" },
      ],
      ativa: 2,
    }),
    "sessao:janela-3": "{estragada",
    "sessao:janela-5": JSON.stringify({ abas: [], ativa: 0 }),
  };
  const ler = (c: string) => gravado[c] ?? null;
  const outras = J.outrasJanelas(Object.keys(gravado), ler, "main");
  assert.deepEqual(
    outras.map((o) => [o.janela, o.titulo, o.abas.map((a) => a.id)]),
    [["janela-2", "https://c.com/", ["aba-j2-1", "aba-j2-2"]]],
  );
  assert.deepEqual(J.outrasJanelas(Object.keys(gravado), ler, "janela-2").map((o) => o.janela), ["main"]);
});

test("ctrl+shift+t volta o que fechou por ultimo", () => {
  let l = J.lerFechadas(null);
  assert.deepEqual(l, []);
  assert.deepEqual(J.lerFechadas("{x"), []);
  for (let i = 0; i < 12; i++) l = J.guardarFechada(l, { abas: [i] }, 100 + i);
  assert.equal(l.length, J.MAX_JANELAS_FECHADAS);
  assert.equal(l[0].quando, 111);
  assert.deepEqual(J.lerFechadas(JSON.stringify(l)), l);
  assert.equal(J.reabreJanela(l, undefined), true); // so janela fechada
  assert.equal(J.reabreJanela(l, 200), false); // a aba fechou depois
  assert.equal(J.reabreJanela(l, 50), true);
  assert.equal(J.reabreJanela([], 50), false);
});
