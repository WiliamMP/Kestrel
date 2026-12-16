import { test } from "node:test";
import assert from "node:assert/strict";
import { acaoDaTecla, lerTrocadas, nomeDaTecla, problemaDaTecla, quemUsa, restaurar, t, tabela, teclasDe, textoDaTecla, trocar } from "./teclas.ts";

test("tabela padrao: os atalhos de sempre", () => {
  const lista = tabela({});
  assert.equal(acaoDaTecla(t("Ctrl+T"), lista), "nova-aba");
  assert.equal(acaoDaTecla(t("Ctrl+Shift+T"), lista), "reabrir-aba");
  assert.equal(acaoDaTecla(t("Ctrl+Num 3"), lista), "ir-aba-3");
  assert.equal(acaoDaTecla(t("Ctrl+9"), lista), "ir-ultima-aba");
  assert.equal(acaoDaTecla(t("F12"), lista), "devtools");
  assert.equal(acaoDaTecla(t("Ctrl+Shift+I"), lista), "devtools");
  assert.equal(acaoDaTecla(t("Ctrl+Shift+Delete"), lista), "limpar-dados");
  assert.equal(acaoDaTecla(t("Ctrl+A"), lista), undefined);
  assert.equal(acaoDaTecla(t("Shift+Esc"), lista), "tarefas");
  assert.equal(lista.length, 39);
});

test("nomes das teclas", () => {
  assert.equal(textoDaTecla(t("Ctrl+Shift+Tab")), "Ctrl+Shift+Tab");
  assert.equal(textoDaTecla(t("Ctrl+Num +")), "Ctrl+Num +");
  assert.equal(nomeDaTecla(120), "F9");
  assert.equal(nomeDaTecla(65), "A");
  assert.equal(nomeDaTecla(186), "Ç");
  assert.equal(nomeDaTecla(250), "Tecla 250");
});

test("o que nao pode ser atalho", () => {
  assert.match(problemaDaTecla(t("T")) ?? "", /Ctrl ou o Alt/);
  assert.match(problemaDaTecla(t("Shift+T")) ?? "", /Ctrl ou o Alt/);
  assert.match(problemaDaTecla(t("Esc")) ?? "", /Ctrl ou o Alt/, "Esc sozinho fica com a pagina");
  assert.equal(problemaDaTecla(t("Shift+Esc")), null);
  assert.match(problemaDaTecla({ vk: 17, ctrl: true, alt: false, shift: false }) ?? "", /Falta a tecla/);
  assert.match(problemaDaTecla(t("Ctrl+Alt+Q")) ?? "", /AltGr/);
  assert.match(problemaDaTecla(t("F5")) ?? "", /Recarregar/);
  assert.match(problemaDaTecla(t("Alt+←")) ?? "", /Voltar/);
  assert.match(problemaDaTecla(t("Ctrl+C")) ?? "", /copiar/);
  assert.match(problemaDaTecla(t("Alt+F4")) ?? "", /fecha a janela/);
  assert.equal(problemaDaTecla(t("F2")), null);
  assert.equal(problemaDaTecla(t("Shift+F3")), null);
  assert.equal(problemaDaTecla(t("Alt+Q")), null);
  assert.equal(problemaDaTecla(t("Ctrl+Shift+X")), null);
});

test("trocar: a tecla sai da acao que tinha ela; restaurar volta", () => {
  let tr = trocar({}, "paleta", [t("Ctrl+T")]);
  assert.deepEqual(tr, { paleta: [t("Ctrl+T")], "nova-aba": [] });
  assert.equal(quemUsa(t("Ctrl+T"), {}, "paleta")?.acao, "nova-aba");
  assert.equal(quemUsa(t("Ctrl+T"), tr, "nova-aba")?.acao, "paleta");
  const lista = tabela(tr);
  assert.equal(acaoDaTecla(t("Ctrl+T"), lista), "paleta");
  assert.equal(acaoDaTecla(t("Ctrl+K"), lista), undefined);
  tr = restaurar(tr, "paleta");
  assert.deepEqual(tr, { "nova-aba": [] });
  tr = restaurar(tr, "nova-aba");
  assert.deepEqual(tr, {});
  // Uma das duas teclas padrao para outra acao: a primeira fica so com a outra
  tr = trocar({}, "capturar-area", [t("F12")]);
  assert.deepEqual(teclasDe("devtools", tr), [t("Ctrl+Shift+I")]);
  assert.deepEqual(teclasDe("capturar-area", tr), [t("F12")]);
  // Sem atalho
  assert.deepEqual(trocar({}, "buscar", []), { buscar: [] });
});

test("lerTrocadas: so acoes conhecidas e teclas que podem ser atalho", () => {
  assert.deepEqual(lerTrocadas(null), {});
  assert.deepEqual(lerTrocadas([1]), {});
  const gravado = {
    paleta: [{ vk: 84, ctrl: true, alt: false, shift: false, extra: 1 }, { vk: 67, ctrl: true, alt: false, shift: false }, { vk: "T" }],
    inventada: [{ vk: 84, ctrl: true, alt: false, shift: false }],
    buscar: [],
    leitura: "F9",
  };
  assert.deepEqual(lerTrocadas(gravado), { paleta: [t("Ctrl+T")], buscar: [] });
});
