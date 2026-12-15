import { test } from "node:test";
import assert from "node:assert/strict";
import { DIAS, combina, corte, dia, porDia, visitasDoResumo } from "./linha-do-tempo.ts";

const AGORA = new Date(2026, 11, 15, 10, 0).getTime();
const h = (dias: number, hora = 9) => new Date(2026, 11, 15 - dias, hora, 0).getTime();

test("dia: hoje, ontem e a data por extenso", () => {
  assert.equal(dia(h(0), AGORA), "Hoje");
  assert.equal(dia(h(1, 23), AGORA), "Ontem");
  assert.match(dia(h(3), AGORA), /12 de dezembro de 2026/);
});

test("porDia: agrupa na ordem, sem juntar dias separados", () => {
  const vs = [{ quando: h(0, 9) }, { quando: h(0, 8) }, { quando: h(1) }, { quando: h(3) }];
  assert.deepEqual(
    porDia(vs, AGORA).map((g) => [g.dia.split(",")[0], g.visitas.length]),
    [["Hoje", 2], ["Ontem", 1], ["sábado", 1]],
  );
  assert.deepEqual(porDia([], AGORA), []);
});

test("combina: todos os termos no endereco ou no titulo", () => {
  const v = { url: "https://github.com/WiliamMP/Kestrel", titulo: "Navegador Kestrel" };
  assert.ok(combina(v, ["github", "navegador"]));
  assert.ok(combina(v, ["kestrel"]));
  assert.ok(!combina(v, ["github", "gitlab"]));
  assert.ok(combina(v, []));
});

test("do resumo para visitas: so web, dentro dos 90 dias e sem repetir", () => {
  const e = (url: string, ultima: number) => ({ url, titulo: url, visitas: 3, ultima });
  const entradas = [
    e("https://a.com/", h(1)),
    e("https://velho.com/", h(DIAS + 1)),
    e("http://tauri.localhost/historico.html", h(1)),
    e("https://futuro.com/", AGORA + 1000),
    e("https://b.com/", h(2)),
  ];
  assert.deepEqual(
    visitasDoResumo(entradas, AGORA).map((v) => v.url),
    ["https://a.com/", "https://b.com/"],
  );
  assert.deepEqual(visitasDoResumo(entradas, AGORA, new Set([`https://a.com/ ${h(1)}`])).map((v) => v.url), ["https://b.com/"]);
  assert.equal(corte(AGORA), AGORA - DIAS * 864e5);
});
