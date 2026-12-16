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

test("grupos salvos: guardar, ler e tirar", async () => {
  const { lerSalvos, guardar, tirarSalvo, nomeDoSalvo } = await import("./grupos.ts");
  const g1 = { id: "s1", nome: "Viagem", cor: "verde" as const, espaco: "padrao", quando: 1, abas: [{ url: "https://a.com/", titulo: "A" }, { url: "https://b.com/", titulo: "B" }] };
  const g2 = { id: "s2", nome: "", cor: "azul" as const, espaco: "padrao", quando: 2, abas: [{ url: "https://c.com/", titulo: "Site C" }, { url: "https://d.com/", titulo: "D" }, { url: "https://e.com/", titulo: "E" }] };
  let l = guardar(guardar([], g1), g2);
  assert.deepEqual(l.map((g) => g.id), ["s2", "s1"]); // o mais novo primeiro
  assert.deepEqual(lerSalvos(JSON.stringify(l)), l); // volta igual do localStorage
  assert.equal(nomeDoSalvo(l[1]), "Viagem");
  assert.equal(nomeDoSalvo(l[0]), "Site C e mais 2"); // sem nome: a primeira aba
  l = guardar(l, { ...g1, nome: "Viagem 2" });
  assert.deepEqual(l.map((g) => g.nome), ["Viagem 2", ""]); // o mesmo id nao repete
  assert.deepEqual(tirarSalvo(l, "s1").map((g) => g.id), ["s2"]);
  // Endereco que nao abre (javascript:, vazio) fica de fora; grupo sem nenhuma aba nao entra
  const ruim = { ...g1, id: "s3", abas: [{ url: "javascript:alert(1)", titulo: "x" }, { url: "", titulo: "" }] };
  assert.equal(guardar(l, ruim), l);
  const misto = lerSalvos(JSON.stringify([{ ...g1, cor: "dourado", abas: [...g1.abas, { url: "javascript:1" }] }, "lixo", null, { id: "s1" }]));
  assert.equal(misto.length, 1);
  assert.equal(misto[0].cor, "cinza");
  assert.equal(misto[0].abas.length, 2);
  assert.deepEqual(lerSalvos("{quebrado"), []);
  assert.deepEqual(lerSalvos(null), []);
});
