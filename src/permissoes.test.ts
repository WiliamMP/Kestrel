import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "./permissoes.ts";

const p = (pedido: number, aba: string, origem: string, tipo: P.Tipo): P.PedidoPermissao => ({ pedido, aba, origem, tipo });

test("pedidos da vez: mesma aba e mesmo site", () => {
  const lista = [p(1, "aba-1", "https://a.com", "camera"), p(2, "aba-2", "https://b.com", "localizacao"), p(3, "aba-1", "https://a.com", "microfone"), p(4, "aba-1", "https://c.com", "notificacoes")];
  assert.deepEqual(P.daVez(lista, "aba-1").map((x) => x.pedido), [1, 3]);
  assert.deepEqual(P.daVez(lista, "aba-3"), []);
});

test("frase do pedido", () => {
  assert.equal(P.frase(["camera"]), "usar sua câmera");
  assert.equal(P.frase(["camera", "microfone", "camera"]), "usar sua câmera e usar seu microfone");
  assert.equal(P.frase(["camera", "microfone", "localizacao"]), "usar sua câmera, usar seu microfone e saber sua localização");
});

test("pedido vence quando a aba fecha ou sai do site", () => {
  const lista = [p(1, "aba-1", "https://a.com", "camera"), p(2, "aba-2", "https://b.com", "camera"), p(3, "aba-3", "https://c.com", "camera")];
  const abas = [{ id: "aba-1", url: "https://a.com/sala" }, { id: "aba-2", url: "https://outro.com/" }];
  assert.deepEqual(P.vencidos(lista, abas).map((x) => x.pedido), [2, 3]);
  assert.deepEqual(P.vencidos(lista, [{ id: "aba-1", url: "" }, { id: "aba-2", url: "https://b.com" }, { id: "aba-3", url: "https://c.com/x" }]), []);
});

test("lista das Configuracoes pelo localStorage", () => {
  assert.deepEqual(P.lerPedidoLista(P.gravarPedidoLista({ acao: "listar" })), { acao: "listar" });
  const r = { acao: "redefinir", espaco: "padrao", origem: "https://a.com", tipo: "camera" } as const;
  assert.deepEqual(P.lerPedidoLista(P.gravarPedidoLista(r)), r);
  assert.equal(P.lerPedidoLista('{"acao":"redefinir","espaco":"padrao","origem":"x","tipo":"autoplay"}'), null);
  const g = { espaco: "padrao", origem: "https://a.com", tipo: "camera" as const, permitido: true };
  assert.deepEqual(P.lerRespostaLista(P.gravarRespostaLista({ lista: [g, { x: 1 } as never] })), { lista: [g] });
  assert.equal(P.lerRespostaLista("{x"), null);
});
