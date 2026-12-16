import { test } from "node:test";
import assert from "node:assert/strict";
import { abasRepetidas, type AbaRepetida } from "./repetidas.ts";

const aba = (id: string, url: string, extra: Partial<AbaRepetida> = {}): AbaRepetida => ({ id, url, espaco: "padrao", ...extra });

test("abasRepetidas: fica a primeira de cada endereco", () => {
  const abas = [aba("1", "https://a.com/"), aba("2", "https://b.com/"), aba("3", "https://a.com/"), aba("4", "https://a.com/#comentarios"), aba("5", "https://b.com/")];
  assert.deepEqual(abasRepetidas(abas, "padrao", null), ["3", "4", "5"]);
});

test("abasRepetidas: a ativa fica; depois uma fixada; fixada nunca fecha", () => {
  const abas = [aba("1", "https://a.com/"), aba("2", "https://a.com/"), aba("3", "https://a.com/")];
  assert.deepEqual(abasRepetidas(abas, "padrao", "3"), ["1", "2"]);
  const comFixada = [aba("1", "https://a.com/"), aba("2", "https://a.com/", { fixada: true }), aba("3", "https://a.com/", { fixada: true })];
  assert.deepEqual(abasRepetidas(comFixada, "padrao", null), ["1"]);
  assert.deepEqual(abasRepetidas(comFixada, "padrao", "1"), [], "a ativa fica e as fixadas tambem");
});

test("abasRepetidas: outro espaco, anonima e endereco vazio nao contam", () => {
  const abas = [
    aba("1", "https://a.com/"),
    aba("2", "https://a.com/", { espaco: "trabalho" }),
    aba("3", "https://a.com/", { anonima: true }),
    aba("4", ""),
    aba("5", ""),
    aba("6", "https://a.com/?b=1"),
  ];
  assert.deepEqual(abasRepetidas(abas, "padrao", null), []);
  assert.deepEqual(abasRepetidas([...abas, aba("7", "https://a.com/", { espaco: "trabalho" })], "trabalho", null), ["7"]);
});
