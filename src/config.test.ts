import { test } from "node:test";
import assert from "node:assert/strict";
import { ARQUIVAR, HORARIOS, ler, nomeDoPrazo, PADRAO, temaDaHora } from "./config.ts";
import { busca, resolverEndereco, usarBusca } from "./endereco.ts";

test("ler: vazio, quebrado ou estranho fica no padrao", () => {
  assert.deepEqual(ler(null), PADRAO);
  assert.deepEqual(ler("{x"), PADRAO);
  assert.deepEqual(ler("[1]").busca, "google");
  assert.deepEqual(ler('{"busca":"toString","bloquear":"sim","dormirMin":7,"restaurar":1,"atualizarSozinho":"sim","confirmarSenha":0,"fachadas":"nao","tema":"hasOwnProperty","corDoSite":1}'), PADRAO);
});

test("tema pelo horario: escuro a noite, claro de dia", () => {
  const h = (hora: string, c = { tema: "horario" as const, escuroDesde: "19:00", claroDesde: "07:00" }) => temaDaHora(c, new Date(`2026-12-17T${hora}:00`));
  assert.equal(h("06:59"), "escuro");
  assert.equal(h("07:00"), "claro");
  assert.equal(h("12:00"), "claro");
  assert.equal(h("18:59"), "claro");
  assert.equal(h("19:00"), "escuro");
  assert.equal(h("00:00"), "escuro");
  // Escuro que nao passa da meia-noite (ex.: so de madrugada)
  const madrugada = { tema: "horario" as const, escuroDesde: "01:00", claroDesde: "05:30" };
  assert.equal(h("00:30", madrugada), "claro");
  assert.equal(h("03:00", madrugada), "escuro");
  assert.equal(h("05:30", madrugada), "claro");
  assert.equal(h("10:00", { ...madrugada, claroDesde: "01:00" }), "escuro", "horas iguais: escuro");
  // Os outros temas passam iguais
  assert.equal(temaDaHora({ tema: "sistema", escuroDesde: "19:00", claroDesde: "07:00" }, new Date()), "sistema");
  assert.equal(temaDaHora({ tema: "claro", escuroDesde: "00:00", claroDesde: "00:00" }, new Date()), "claro");
  // Horas fora da lista (ou nao de meia em meia hora) voltam ao padrao
  assert.equal(HORARIOS.length, 48);
  const r = ler('{"tema":"horario","escuroDesde":"19:15","claroDesde":"25:00"}');
  assert.deepEqual([r.tema, r.escuroDesde, r.claroDesde], ["horario", "19:00", "07:00"]);
});

test("ler: valores validos ficam", () => {
  const c = { busca: "duckduckgo", bloquear: false, dormirMin: 0, restaurar: false, atualizarSozinho: false, confirmarSenha: false, fachadas: false, tema: "escuro", escuroDesde: "21:30", claroDesde: "06:00", corDoSite: false, perguntarDownload: true, preencherFormularios: false, atalhosBusca: [{ nome: "", palavra: "w", url: "https://pt.wikipedia.org/w/index.php?search=%s" }], teclas: { paleta: [{ vk: 80, ctrl: true, alt: false, shift: true }] }, semBloqueio: ["exemplo.com.br"], limparLinks: false, avisosCookies: false, zoomPadrao: 1.25, sempreTraduzir: ["en", "es"], nuncaTraduzir: ["exemplo.com"], apagarCookies: true, manterCookies: ["mail.google.com"], escurecerSites: true, rolagemFina: false, painelLateral: true, claude: true, bloquearPopups: false, popupsPermitidos: ["filmes.xyz"], bloquearAutoplay: true, protecaoSites: true, sugestoesBusca: false, arquivarHoras: 72, gestosMouse: true, botoesBarra: ["inicio", "capturar"] };
  assert.deepEqual(ler(JSON.stringify(c)), c);
  // Zoom fora da lista e idioma estranho caem fora
  const r = ler('{"zoomPadrao":1.3,"sempreTraduzir":["en","EN","en-US",3,"en"],"manterCookies":["a b","x.com"]}');
  assert.equal(r.zoomPadrao, 1);
  assert.deepEqual(r.sempreTraduzir, ["en"]);
  assert.deepEqual(r.manterCookies, ["x.com"]);
  assert.equal(ler('{"dormirMin":60}').dormirMin, 60);
  assert.deepEqual(ler('{"popupsPermitidos":["a b","x.com","x.com",4]}').popupsPermitidos, ["x.com"]);
});

test("ler: pop-ups bloqueados e sugestoes do buscador comecam ligados; video com som e SmartScreen, desligados", () => {
  const c = ler(null);
  assert.equal(c.bloquearPopups, true);
  assert.equal(c.sugestoesBusca, true);
  assert.equal(c.bloquearAutoplay, false);
  assert.equal(c.protecaoSites, false);
  assert.deepEqual(c.popupsPermitidos, []);
  assert.equal(c.arquivarHoras, 0, "arquivar abas paradas comeca desligado");
  assert.equal(c.gestosMouse, false, "gestos do mouse comecam desligados");
  assert.deepEqual(c.botoesBarra, [], "a barra comeca sem botoes a mais");
  assert.deepEqual(ler('{"botoesBarra":["capturar","x","inicio"]}').botoesBarra, ["inicio", "capturar"]);
  assert.equal(ler('{"arquivarHoras":5}').arquivarHoras, 0);
  assert.deepEqual(ARQUIVAR.filter((h) => h).map(nomeDoPrazo), ["12 horas", "1 dia", "3 dias", "1 semana", "30 dias"]);
});

test("usarBusca troca o mecanismo do texto que nao e endereco", () => {
  usarBusca("bing");
  assert.equal(resolverEndereco("nota fiscal"), "https://www.bing.com/search?q=nota%20fiscal");
  assert.equal(busca.nome, "Bing");
  usarBusca("google");
  assert.equal(resolverEndereco("delphi"), "https://www.google.com/search?q=delphi");
});

test("ler: atalhos de busca comecam vazios; quebrados e repetidos saem", () => {
  assert.deepEqual(ler(null).atalhosBusca, []);
  assert.deepEqual(ler('{"atalhosBusca":"yt"}').atalhosBusca, []);
  const yt = { nome: "YouTube", palavra: "yt", url: "https://www.youtube.com/results?search_query=%s" };
  const gravado = [yt, { ...yt, nome: "Outro", palavra: "YT" }, { nome: "x", palavra: "a b", url: "https://x.com/?q=%s" }, { palavra: "z" }, 3, null, { nome: "Sem", palavra: "s", url: "https://x.com" }];
  assert.deepEqual(ler(JSON.stringify({ atalhosBusca: gravado })).atalhosBusca, [yt]);
});
