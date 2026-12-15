import { test } from "node:test";
import assert from "node:assert/strict";
import { juntar, mover, proximaCor, restaurar, salvar, semVazios, type Grupo } from "./grupos.ts";

const ids = (l: { id: string }[]) => l.map((a) => a.id).join(" ");
const g = (id: string, cor: Grupo["cor"] = "azul"): Grupo => ({ id, nome: id, cor, recolhido: false });

test("juntar: abas do grupo ficam juntas no lugar da primeira", () => {
  const abas = [{ id: "a", grupo: "g1" }, { id: "b" }, { id: "c", grupo: "g1" }, { id: "d", grupo: "g2" }, { id: "e" }];
  assert.equal(ids(juntar(abas)), "a c b d e");
  assert.equal(ids(juntar([{ id: "x" }, { id: "y" }])), "x y"); // sem grupo nao mexe
});

test("fixadas: sempre no comeco, na ordem delas", () => {
  const abas = [{ id: "a" }, { id: "b", fixada: true }, { id: "c", grupo: "g" }, { id: "d", fixada: true }, { id: "e", grupo: "g" }];
  assert.equal(ids(juntar(abas)), "b d a c e");
  // Arrastar: a fixada nao sai do comeco, e a solta nao entra no meio das fixadas
  const ordem = juntar(abas);
  assert.equal(ids(mover(ordem, "b", null)), "d b a c e");
  assert.equal(ids(mover(ordem, "a", "b")), "b d a c e");
  assert.equal(ids(mover(ordem, "d", "b")), "d b a c e");
});

test("mover: arrastar dentro e para fora do bloco do grupo", () => {
  const abas = [{ id: "a", grupo: "g" }, { id: "b", grupo: "g" }, { id: "c" }, { id: "d" }];
  assert.equal(ids(mover(abas, "d", "c")), "a b d c");
  assert.equal(ids(mover(abas, "b", "a")), "b a c d");
  // Solta a aba do grupo no meio das outras: continua no grupo, e o grupo continua junto
  assert.equal(ids(mover(abas, "a", "d")), "b a c d");
  assert.equal(ids(mover(abas, "c", null)), "a b d c");
  assert.equal(mover(abas, "zz", "a"), abas);
});

test("grupo sem aba some; cor nova e a primeira livre", () => {
  assert.deepEqual(semVazios([g("g1"), g("g2")], [{ id: "a", grupo: "g2" }]).map((x) => x.id), ["g2"]);
  assert.equal(proximaCor([]), "cinza");
  assert.equal(proximaCor([g("g1", "cinza"), g("g2", "azul")]), "vermelho");
});

test("sessao: grupos pela posicao e de volta com ids novos", () => {
  const grupos = [g("g1", "verde"), g("vazio"), g("g2", "roxo")];
  const abas = [{ id: "a", grupo: "g2" }, { id: "b" }, { id: "c", grupo: "g1" }];
  const s = salvar(grupos, abas);
  assert.deepEqual(s.grupos.map((x) => x.cor), ["verde", "roxo"]); // o vazio nao vai
  assert.deepEqual(s.indices, [1, undefined, 0]);
  let n = 0;
  const volta = restaurar(s.grupos, () => `novo-${++n}`);
  assert.deepEqual(volta.map((x) => `${x.id}:${x.cor}`), ["novo-1:verde", "novo-2:roxo"]);
});

test("sessao estragada nao quebra", () => {
  const novo = () => "x";
  assert.deepEqual(restaurar(undefined, novo), []);
  assert.deepEqual(restaurar("lixo" as never, novo), []);
  const [r] = restaurar([{ nome: 5, cor: "dourado", recolhido: "sim" } as never], novo);
  assert.deepEqual(r, { id: "x", nome: "", cor: "cinza", recolhido: false });
});
