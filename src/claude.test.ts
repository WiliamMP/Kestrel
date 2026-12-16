import { test } from "node:test";
import assert from "node:assert/strict";
import * as Cl from "./claude.ts";

test("claude: estado gravado para a pagina de Configuracoes", () => {
  const e: Cl.EstadoClaude = { ligado: true, conectados: 1, janela: "janela-2", compartilhadas: ["aba-3"], comando: "claude mcp add kestrel -- x --mcp", desktop: "{}" };
  assert.deepEqual(Cl.lerEstado(JSON.stringify(e)), e);
  // Campos estranhos saem; sem o essencial, nada
  assert.deepEqual(Cl.lerEstado(JSON.stringify({ ...e, conectados: "x", janela: 3, compartilhadas: ["aba-1", 2] }))?.compartilhadas, ["aba-1"]);
  assert.equal(Cl.lerEstado(JSON.stringify({ ligado: true })), null);
  assert.equal(Cl.lerEstado("nao e json"), null);
  assert.equal(Cl.lerEstado(null), null);
});

test("claude: quais abas podem ser compartilhadas", () => {
  assert.equal(Cl.podeCompartilhar("https://example.com/", false, false), true);
  assert.equal(Cl.podeCompartilhar("https://example.com/", true, false), false, "anonima");
  assert.equal(Cl.podeCompartilhar("https://example.com/", false, true), false, "ja e do Claude");
  assert.equal(Cl.podeCompartilhar("http://tauri.localhost/configuracoes.html", false, false), false, "pagina do Kestrel");
  assert.equal(Cl.podeCompartilhar("file:///C:/a.html", false, false), false);
  assert.equal(Cl.podeCompartilhar("", false, false), false, "nova aba");
});
