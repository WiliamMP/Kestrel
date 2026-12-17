import { test } from "node:test";
import assert from "node:assert/strict";
import * as Tf from "./tarefas.ts";

const base: Tf.Tarefa = { pid: 1, tipo: "abas", abas: ["aba-1"], nomes: ["Exemplo"], memoriaMb: 100, cpu: 0, encerravel: true, padrao: true };

test("cada processo com um nome que se entende", () => {
  assert.deepEqual(Tf.descrever(base), { etiqueta: "Aba", nome: "Exemplo", detalhe: "" });
  assert.deepEqual(Tf.descrever({ ...base, abas: ["a", "b", "c"], nomes: ["", "Dois", "Três"] }), { etiqueta: "Abas", nome: "Dois", detalhe: "e mais 2 abas" });
  assert.equal(Tf.descrever({ ...base, nomes: ["  "] }).nome, "Página sem título");
  assert.deepEqual(Tf.descrever({ ...base, tipo: "extensao", abas: [], nomes: ["Bitwarden"] }), { etiqueta: "Extensão", nome: "Bitwarden", detalhe: "" });
  assert.equal(Tf.descrever({ ...base, tipo: "navegador", padrao: false }).detalhe, "outro espaço");
  assert.equal(Tf.descrever({ ...base, tipo: "gpu" }).nome, "Placa de vídeo (GPU)");
  assert.equal(Tf.dica({ ...base, abas: ["a", "b"], nomes: ["Um", ""] }), "Um\nPágina sem título");
  assert.equal(Tf.descrever({ ...base, tipo: "app", abas: [], nomes: ["Barra"] }).nome, "Barra do Kestrel");
  assert.deepEqual(Tf.descrever({ ...base, tipo: "app", abas: [], nomes: ["Gerenciador de tarefas"] }), { etiqueta: "Painel", nome: "Gerenciador de tarefas", detalhe: "" });
  assert.equal(Tf.descrever({ ...base, tipo: "app", abas: [], nomes: ["Barra", "Senhas"] }).detalhe, "e Senhas");
});

test("numeros no jeito brasileiro", () => {
  assert.equal(Tf.mb(12.4), "12 MB");
  assert.equal(Tf.mb(1536), "1,5 GB");
  assert.equal(Tf.porcento(3.14159), "3,1%");
});

test("ordem da tabela", () => {
  const l: Tf.Tarefa[] = [
    { ...base, pid: 3, memoriaMb: 50, cpu: 9, nomes: ["Beta"] },
    { ...base, pid: 2, memoriaMb: 300, cpu: 1, nomes: ["alfa"] },
    { ...base, pid: 4, memoriaMb: 50, cpu: 0, nomes: ["Gama"] },
  ];
  assert.deepEqual(Tf.ordenar(l, { coluna: "memoria", desc: true }).map((t) => t.pid), [2, 3, 4], "empate pelo nome");
  assert.deepEqual(Tf.ordenar(l, { coluna: "cpu", desc: true }).map((t) => t.pid), [3, 2, 4]);
  assert.deepEqual(Tf.ordenar(l, { coluna: "nome", desc: false }).map((t) => t.pid), [2, 3, 4]);
  assert.deepEqual(Tf.ordenar(l, { coluna: "pid", desc: false }).map((t) => t.pid), [2, 3, 4]);
  assert.equal(l[0].pid, 3, "a lista original nao muda");
});
