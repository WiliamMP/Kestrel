import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "./aplicativos.ts";

test("aplicativos: pedido da pagina de Configuracoes", () => {
  assert.deepEqual(A.lerPedidoApps(A.gravarPedidoApps({ acao: "listar" })), { acao: "listar" });
  assert.deepEqual(A.lerPedidoApps(A.gravarPedidoApps({ acao: "remover", id: "a1b2c3d4e5f6" })), { acao: "remover", id: "a1b2c3d4e5f6" });
  assert.deepEqual(A.lerPedidoApps(A.gravarPedidoApps({ acao: "abrir", id: "a1b2c3d4e5f6" })), { acao: "abrir", id: "a1b2c3d4e5f6" });
  // id que nao e do Rust (caminho, texto) nao passa
  assert.equal(A.lerPedidoApps(JSON.stringify({ acao: "remover", id: "../../x" })), null);
  assert.equal(A.lerPedidoApps(JSON.stringify({ acao: "apagar", id: "a1" })), null);
  assert.equal(A.lerPedidoApps("nao e json"), null);
});

test("aplicativos: lista de volta", () => {
  const lista = [{ id: "a1b2c3", url: "https://web.whatsapp.com/", titulo: "WhatsApp" }];
  assert.deepEqual(A.lerListaApps(A.gravarListaApps({ lista })), { lista });
  assert.deepEqual(A.lerListaApps(A.gravarListaApps({ lista: [], erro: "falhou" })), { lista: [], erro: "falhou" });
  // Item estranho sai, o resto fica
  assert.deepEqual(A.lerListaApps(JSON.stringify({ lista: [...lista, { id: "zz", url: 1 }, null] })), { lista });
  assert.equal(A.lerListaApps(JSON.stringify({ lista: "x" })), null);
  assert.equal(A.lerListaApps(null), null);
});
