import { test } from "node:test";
import assert from "node:assert/strict";
import * as I from "./importar.ts";
import * as H from "./historico.ts";

test("pedido e resposta da importacao", () => {
  assert.deepEqual(I.lerPedidoImportar(I.gravarPedidoImportar({ acao: "perfis" })), { acao: "perfis" });
  const p = { acao: "importar", navegador: "edge", pasta: "Profile 1", favoritos: true, historico: false, senhas: true } as const;
  assert.deepEqual(I.lerPedidoImportar(I.gravarPedidoImportar(p)), p);
  assert.equal(I.lerPedidoImportar('{"acao":"importar","navegador":"opera","pasta":"x"}'), null);
  const perfil = { navegador: "chrome", nome_navegador: "Google Chrome", pasta: "Default", nome: "Eu", senhas: false } as const;
  assert.deepEqual(I.lerRespostaImportar(I.gravarRespostaImportar({ perfis: [perfil, { x: 1 } as never] })), { perfis: [perfil] });
  const r = { favoritos: 2, historico: 10, senhas: 0, senhasPresas: 1, erros: ["x"] };
  assert.deepEqual(I.lerRespostaImportar(I.gravarRespostaImportar({ resultado: r })), { resultado: r });
  assert.equal(I.lerRespostaImportar("{x"), null);
});

test("resumo da importacao", () => {
  const r = { favoritos: 1, historico: 300, senhas: 4, senhasPresas: 0, erros: [] };
  assert.equal(I.resumo(r, { favoritos: true, historico: true, senhas: true }), "Importado: 1 favorito novo, 300 endereços novos no histórico e 4 senhas.");
  assert.equal(I.resumo(r, { favoritos: false, historico: true, senhas: false }), "Importado: 300 endereços novos no histórico.");
  assert.match(I.resumo({ ...r, senhasPresas: 2, erros: ["histórico: x"] }, { favoritos: false, historico: false, senhas: true }), /2 senhas não abriram.*Não deu certo: histórico: x/);
});

test("historico importado junta sem dobrar", () => {
  const e = (url: string, visitas: number, ultima: number, titulo = "") => ({ url, titulo, visitas, ultima });
  const lista = [e("https://a.com/", 5, 100, "A"), e("https://b.com/", 1, 50)];
  const novos = [e("https://a.com/", 2, 300, "A novo"), e("https://b.com/", 9, 10, "B"), e("https://c.com/", 0, 200), e("chrome://settings/", 1, 999)];
  const { lista: final, entraram } = H.juntar(lista, novos);
  assert.deepEqual(final, [e("https://a.com/", 5, 300, "A"), e("https://c.com/", 1, 200), e("https://b.com/", 9, 50, "B")]);
  assert.equal(entraram, 1);
  assert.deepEqual(H.juntar(final, novos), { lista: final, entraram: 0 });
});

test("importar do firefox: o pedido passa e a ajuda das senhas e a dele", async () => {
  const { lerPedidoImportar, gravarPedidoImportar, ajudaSenhas } = await import("./importar.ts");
  const p = { acao: "importar", navegador: "firefox", pasta: "Profiles/abc.default-release", favoritos: true, historico: true, senhas: false } as const;
  assert.deepEqual(lerPedidoImportar(gravarPedidoImportar(p)), p);
  assert.equal(lerPedidoImportar(gravarPedidoImportar({ ...p, navegador: "opera" as "firefox" })), null);
  assert.match(ajudaSenhas("firefox"), /about:logins/);
  assert.match(ajudaSenhas("chrome"), /chrome:\/\/password-manager/);
});
