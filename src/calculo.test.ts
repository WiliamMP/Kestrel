import { test } from "node:test";
import assert from "node:assert/strict";
import { calcular } from "./calculo.ts";

const r = (t: string, idioma = "pt-BR") => calcular(t, idioma)?.texto ?? null;

test("calcular: contas do dia a dia no jeito brasileiro", () => {
  assert.equal(r("230*0,15"), "34,5");
  assert.equal(r("230 x 0,15"), "34,5");
  assert.equal(r("10/4"), "2,5");
  assert.equal(r("10 ÷ 4"), "2,5");
  assert.equal(r("2+3*4"), "14");
  assert.equal(r("(2+3)*4"), "20");
  assert.equal(r("2^10"), "1.024");
  assert.equal(r("2^3^2"), "512");
  assert.equal(r("-5+2"), "-3");
  assert.equal(r("1.250,50 + 100"), "1.350,5");
  assert.equal(r("1.000*2"), "2.000", "ponto antes de 3 digitos e milhar");
  assert.equal(r("3.5*2"), "7", "ponto antes de outro numero de digitos e decimal");
  assert.equal(r("0.125*8"), "1");
  assert.equal(r("200*15%"), "30");
  assert.equal(r("50%"), "0,5");
  assert.equal(r("0,1+0,2"), "0,3", "sem a sobra do ponto flutuante");
  assert.equal(r("= 7*6"), "42");
  assert.equal(r("1/3"), "0,3333333333");
  assert.equal(r("10^20"), "1E20");
});

test("calcular: no ingles a virgula e o milhar", () => {
  assert.equal(r("1,000*2", "en-US"), "2,000");
  assert.equal(r("1.5*2", "en-US"), "3");
});

test("calcular: o que nao e conta fica de fora", () => {
  for (const t of ["", "42", "-5", "gatos", "2+gatos", "16/12/2026", "2026-12-16", "01310-100", "99999-9999", "1.2.3", "192.168.0.1", "1/0", "2(3)", "(2+3", "3,", "1,2,3+1", "10:30", "2++", "abc 2+2"])
    assert.equal(calcular(t), null, t);
  assert.equal(r("10-4"), "6", "conta curta com menos continua");
  assert.equal(r("150-30"), "120");
  assert.equal(calcular("2024-12"), null, "ano e mes");
  assert.equal(calcular("230*0,15")?.expressao, "230*0,15");
  assert.equal(calcular("1-1")?.resultado, 0);
});
