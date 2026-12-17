// Pagina de Configuracoes. Abre numa aba, na origem do app: grava no localStorage da barra e
// a barra aplica pelo evento storage (a busca, o bloqueio, o tempo de dormir, a lateral, o tema e a atualizacao).
// As extensoes vao por pedido e resposta, tambem pelo localStorage (extensoes.ts).
// Como os Ajustes do Mac: secoes na lateral (uma por vez) e uma busca que procura em todas.
import { BUSCAS, erroDoAtalho, nomeDoAtalho, prepararUrlDoAtalho, type AtalhoBusca, type Busca } from "./endereco.ts";
import * as C from "./config.ts";
import * as Bt from "./botoes.ts";
import * as X from "./extensoes.ts";
import * as P from "./padrao.ts";
import * as Ap from "./aplicativos.ts";
import * as Cl from "./claude.ts";
import * as L from "./limpeza.ts";
import * as H from "./historico.ts";
import * as LT from "./linha-do-tempo.ts";
import * as Pm from "./permissoes.ts";
import * as E from "./espacos.ts";
import * as Im from "./importar.ts";
import * as S from "./sincronia.ts";
import * as Z from "./zoom.ts";
import { combina, normalizar } from "./procurar-config.ts";
import * as K from "./teclas.ts";
import * as Si from "./site.ts";
import * as T from "./traducao.ts";
import "./links-do-app.ts";

const CHAVE_VERTICAL = "abas-na-lateral";
const CHAVE_RECOLHIDA = "lateral-recolhida";
const CHAVE_BARRA_FAVORITOS = "barra-favoritos";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- Secoes e busca ----------
const secoes = [...document.querySelectorAll<HTMLElement>("section.secao")];
const procurar = $<HTMLInputElement>("procurar");
const nada = $<HTMLParagraphElement>("nada");
const naLateral = new Map<HTMLElement, HTMLButtonElement>();
let atual = secoes[0];

for (const s of secoes) {
  const svg = s.querySelector(":scope > svg.icone-secao")!;
  const icone = () => {
    const i = document.createElement("span");
    i.className = "icone";
    i.style.background = s.dataset.cor ?? "#8e8e93";
    i.append(svg.cloneNode(true));
    return i;
  };
  // Cabecalho: icone colorido e titulo
  const h1 = s.querySelector("h1")!;
  const cabecalho = document.createElement("div");
  cabecalho.className = "cabecalho-secao";
  h1.before(cabecalho);
  cabecalho.append(icone(), h1);
  const b = document.createElement("button");
  b.type = "button";
  b.className = "item-secao";
  b.append(icone(), s.dataset.nome ?? h1.textContent ?? "");
  b.onclick = () => {
    abrirSecao(s);
    history.replaceState(null, "", `#${s.id}`);
  };
  const li = document.createElement("li");
  li.append(b);
  $<HTMLUListElement>("secoes").append(li);
  naLateral.set(s, b);
  svg.remove();
}

/** Mostra so esta secao (sai da busca) e, se pedido, rola ate um bloco dela */
function abrirSecao(s: HTMLElement, alvo?: Element) {
  atual = s;
  if (procurar.value) procurar.value = "";
  filtrar();
  for (const [x, b] of naLateral) {
    if (x === s) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  if (alvo && alvo !== s) alvo.scrollIntoView({ block: "start" });
  else window.scrollTo(0, 0);
}

/** Endereco com #secao ou #algo-dentro-dela (o menu da barra abre #secao-limpar, #secao-extensoes) */
function irParaEndereco() {
  const id = decodeURIComponent(location.hash.slice(1));
  const alvo = id ? document.getElementById(id) : null;
  const s = alvo?.closest<HTMLElement>("section.secao");
  abrirSecao(s ?? atual, s ? alvo! : undefined);
}

/** Busca: cada item com o nome da secao e o titulo do bloco junto ("limpar cookies").
 *  Blocos data-por-item (listas de sites e extensoes) mostram so os itens que combinam. A busca
 *  esconde pela classe, nao pelo hidden: item que o codigo esconde ("Falta reabrir o Kestrel",
 *  situacao do Claude) continua escondido. */
function filtrar() {
  const q = procurar.value;
  const buscando = normalizar(q) !== "";
  document.body.classList.toggle("procurando", buscando);
  let achou = false;
  for (const s of secoes) {
    let naSecao = false;
    for (const bloco of s.querySelectorAll<HTMLElement>(".bloco")) {
      const contexto = `${s.dataset.nome} ${bloco.querySelector("h2")?.textContent ?? ""} ${bloco.dataset.busca ?? ""}`;
      const itens = [...bloco.querySelectorAll<HTMLElement>(".grupo > .item")].filter((li) => !li.hidden);
      const doItem = (li: HTMLElement) => combina(`${contexto} ${li.textContent} ${li.dataset.busca ?? ""}`, q);
      const todos = !buscando || combina(contexto, q);
      let mostrar = todos || itens.some(doItem);
      const porItem = bloco.hasAttribute("data-por-item");
      for (const li of itens) li.classList.toggle("fora-da-busca", !todos && porItem && !doItem(li));
      if (buscando && porItem && !todos) mostrar = itens.some((li) => !li.classList.contains("fora-da-busca"));
      bloco.hidden = !mostrar;
      naSecao ||= mostrar;
    }
    s.hidden = buscando ? !naSecao : s !== atual;
    naLateral.get(s)!.classList.toggle("sem-resultado", buscando && !naSecao);
    achou ||= naSecao;
  }
  nada.hidden = !buscando || achou;
  // So muda o texto quando muda: o observador das listas olha o <main>
  const aviso = `Nenhuma configuração com “${q.trim()}”`;
  if (nada.textContent !== aviso) nada.textContent = aviso;
}

procurar.oninput = () => {
  filtrar();
  window.scrollTo(0, 0);
};
procurar.onkeydown = (e) => {
  if (e.key === "Escape" && procurar.value) {
    e.preventDefault();
    abrirSecao(atual);
  }
};
window.addEventListener("hashchange", irParaEndereco);
// Listas que chegam depois (permissoes, extensoes, zoom) tambem passam pela busca
new MutationObserver(() => normalizar(procurar.value) && filtrar()).observe(document.querySelector("main")!, { childList: true, subtree: true });
const busca = $<HTMLSelectElement>("busca");
const dormir = $<HTMLSelectElement>("dormir");
const arquivar = $<HTMLSelectElement>("arquivar");
const lateral = $<HTMLInputElement>("lateral");
const bloquear = $<HTMLInputElement>("bloquear");
const confirmarSenha = $<HTMLInputElement>("confirmar-senha");
const fachadas = $<HTMLInputElement>("fachadas");
const tema = $<HTMLSelectElement>("tema");
const escuroDesde = $<HTMLSelectElement>("escuro-desde");
const claroDesde = $<HTMLSelectElement>("claro-desde");
/** As duas horas do tema "Pelo horario" so aparecem com ele escolhido */
const itensHorario = [...document.querySelectorAll<HTMLLIElement>("li.tema-horario")];
const corDoSite = $<HTMLInputElement>("cor-do-site");
const atualizar = $<HTMLInputElement>("atualizar");
const restaurar = [...document.querySelectorAll<HTMLInputElement>("input[name=restaurar]")];
const recolhida = $<HTMLInputElement>("recolhida");
const barraFavoritos = $<HTMLInputElement>("barra-favoritos");
const preencher = $<HTMLInputElement>("preencher");
const perguntarDownload = $<HTMLInputElement>("perguntar-download");
const limparLinks = $<HTMLInputElement>("limpar-links");
const avisosCookies = $<HTMLInputElement>("avisos-cookies");
const apagarCookies = $<HTMLInputElement>("apagar-cookies");
const escurecerSites = $<HTMLInputElement>("escurecer-sites");
const rolagemFina = $<HTMLInputElement>("rolagem-fina");
const painelLateral = $<HTMLInputElement>("painel-lateral");
const sugestoesBusca = $<HTMLInputElement>("sugestoes-busca");
const gestosMouse = $<HTMLInputElement>("gestos-mouse");
const bloquearPopups = $<HTMLInputElement>("bloquear-popups");
const bloquearAutoplay = $<HTMLInputElement>("bloquear-autoplay");
const protecaoSites = $<HTMLInputElement>("protecao-sites");
/** "Falta reabrir o Kestrel": em Aparencia (escurecer) e em Privacidade (video, sites perigosos) */
const reabrirItens = [...document.querySelectorAll<HTMLLIElement>("li.reabrir-kestrel")];
const zoomPadrao = $<HTMLSelectElement>("zoom-padrao");
/** Idioma das traducoes (o do Windows, igual a barra) */
const IDIOMA = T.idiomaAlvo(navigator.language);

for (const [id, b] of Object.entries(BUSCAS)) busca.add(new Option(b.nome, id));
for (const [id, nome] of Object.entries(C.TEMAS)) tema.add(new Option(nome, id));
for (const h of C.HORARIOS) {
  escuroDesde.add(new Option(h, h));
  claroDesde.add(new Option(h, h));
}
for (const m of C.DORMIR) dormir.add(new Option(m === 0 ? "Nunca" : m < 60 ? `${m} minutos` : "1 hora", String(m)));
for (const h of C.ARQUIVAR) arquivar.add(new Option(h === 0 ? "Nunca" : C.nomeDoPrazo(h), String(h)));
for (const z of C.ZOOMS_PADRAO) zoomPadrao.add(new Option(`${Math.round(z * 100)}%`, String(z)));

function mostrar() {
  const c = C.ler(localStorage.getItem(C.CHAVE));
  busca.value = c.busca;
  dormir.value = String(c.dormirMin);
  arquivar.value = String(c.arquivarHoras);
  bloquear.checked = c.bloquear;
  confirmarSenha.checked = c.confirmarSenha;
  fachadas.checked = c.fachadas;
  tema.value = c.tema;
  escuroDesde.value = c.escuroDesde;
  claroDesde.value = c.claroDesde;
  for (const li of itensHorario) li.hidden = c.tema !== "horario";
  corDoSite.checked = c.corDoSite;
  atualizar.checked = c.atualizarSozinho;
  for (const r of restaurar) r.checked = r.value === (c.restaurar ? "1" : "0");
  lateral.checked = localStorage.getItem(CHAVE_VERTICAL) === "1";
  // Recolher so vale com as abas na lateral
  recolhida.checked = lateral.checked && localStorage.getItem(CHAVE_RECOLHIDA) === "1";
  recolhida.disabled = !lateral.checked;
  barraFavoritos.checked = localStorage.getItem(CHAVE_BARRA_FAVORITOS) === "1";
  preencher.checked = c.preencherFormularios;
  perguntarDownload.checked = c.perguntarDownload;
  limparLinks.checked = c.limparLinks;
  avisosCookies.checked = c.avisosCookies;
  apagarCookies.checked = c.apagarCookies;
  escurecerSites.checked = c.escurecerSites;
  rolagemFina.checked = c.rolagemFina;
  sugestoesBusca.checked = c.sugestoesBusca;
  gestosMouse.checked = c.gestosMouse;
  bloquearPopups.checked = c.bloquearPopups;
  bloquearAutoplay.checked = c.bloquearAutoplay;
  protecaoSites.checked = c.protecaoSites;
  mostrarPopupsPermitidos(c.popupsPermitidos);
  painelLateral.checked = c.painelLateral;
  zoomPadrao.value = String(c.zoomPadrao);
  mostrarSemBloqueio(c.semBloqueio);
  mostrarTraducao(c);
  // Outra gravacao (a barra grava sempre) nao apaga o site que a pessoa esta digitando
  const digitando = document.querySelector<HTMLInputElement>("#manter-cookies .novo-site input");
  if (!digitando?.value) mostrarManterCookies(c.manterCookies);
}

function gravar(mudanca: Partial<C.Config>) {
  const c = { ...C.ler(localStorage.getItem(C.CHAVE)), ...mudanca };
  localStorage.setItem(C.CHAVE, JSON.stringify(c));
}

// Botoes da barra (botoes.ts): uma chave por botao; a barra tambem tira pelo botao direito
const chavesBotoes = new Map<Bt.IdBotao, HTMLInputElement>();
for (const b of Bt.BOTOES) {
  const li = document.createElement("li");
  li.className = "item";
  const label = document.createElement("label");
  label.htmlFor = "botao-" + b.id;
  label.append(b.nome, Object.assign(document.createElement("small"), { textContent: b.detalhe }));
  const chave = Object.assign(document.createElement("input"), { type: "checkbox", id: "botao-" + b.id });
  chave.setAttribute("role", "switch");
  chave.onchange = () => gravar({ botoesBarra: Bt.comBotao(C.ler(localStorage.getItem(C.CHAVE)).botoesBarra, b.id, chave.checked) });
  li.append(label, chave);
  $<HTMLUListElement>("botoes-barra").append(li);
  chavesBotoes.set(b.id, chave);
}
function mostrarBotoes() {
  const ligados = C.ler(localStorage.getItem(C.CHAVE)).botoesBarra;
  for (const [id, chave] of chavesBotoes) chave.checked = ligados.includes(id);
}
mostrarBotoes();
// A barra tira um botao pelo botao direito ("Tirar da barra"): a chave acompanha
window.addEventListener("storage", (e) => e.key === C.CHAVE && mostrarBotoes());

busca.onchange = () => gravar({ busca: busca.value as Busca });
dormir.onchange = () => gravar({ dormirMin: Number(dormir.value) as C.Config["dormirMin"] });
arquivar.onchange = () => gravar({ arquivarHoras: Number(arquivar.value) as C.Config["arquivarHoras"] });
bloquear.onchange = () => gravar({ bloquear: bloquear.checked });
confirmarSenha.onchange = () => gravar({ confirmarSenha: confirmarSenha.checked });
fachadas.onchange = () => gravar({ fachadas: fachadas.checked });
tema.onchange = () => gravarEMostrar({ tema: tema.value as C.Tema });
escuroDesde.onchange = () => gravar({ escuroDesde: escuroDesde.value });
claroDesde.onchange = () => gravar({ claroDesde: claroDesde.value });
corDoSite.onchange = () => gravar({ corDoSite: corDoSite.checked });
atualizar.onchange = () => gravar({ atualizarSozinho: atualizar.checked });
for (const r of restaurar) r.onchange = () => gravar({ restaurar: r.value === "1" });
lateral.onchange = () => {
  localStorage.setItem(CHAVE_VERTICAL, lateral.checked ? "1" : "0");
  mostrar();
};
recolhida.onchange = () => localStorage.setItem(CHAVE_RECOLHIDA, recolhida.checked ? "1" : "0");
barraFavoritos.onchange = () => localStorage.setItem(CHAVE_BARRA_FAVORITOS, barraFavoritos.checked ? "1" : "0");
preencher.onchange = () => gravar({ preencherFormularios: preencher.checked });
perguntarDownload.onchange = () => gravar({ perguntarDownload: perguntarDownload.checked });
limparLinks.onchange = () => gravar({ limparLinks: limparLinks.checked });
avisosCookies.onchange = () => gravar({ avisosCookies: avisosCookies.checked });
apagarCookies.onchange = () => gravar({ apagarCookies: apagarCookies.checked });
escurecerSites.onchange = () => gravar({ escurecerSites: escurecerSites.checked });
rolagemFina.onchange = () => gravar({ rolagemFina: rolagemFina.checked });
sugestoesBusca.onchange = () => gravar({ sugestoesBusca: sugestoesBusca.checked });
gestosMouse.onchange = () => gravar({ gestosMouse: gestosMouse.checked });
bloquearPopups.onchange = () => gravar({ bloquearPopups: bloquearPopups.checked });
bloquearAutoplay.onchange = () => gravar({ bloquearAutoplay: bloquearAutoplay.checked });
protecaoSites.onchange = () => gravar({ protecaoSites: protecaoSites.checked });
painelLateral.onchange = () => gravar({ painelLateral: painelLateral.checked });
// A barra conta se a escolha ja vale; reabrir e com ela (a pagina nao fala com o Rust)
const mostrarReabrir = () => {
  for (const li of reabrirItens) li.hidden = localStorage.getItem(C.CHAVE_REABRIR) !== "1";
};
mostrarReabrir();
window.addEventListener("storage", (e) => {
  if (e.key === C.CHAVE_REABRIR) mostrarReabrir();
});
for (const li of reabrirItens) {
  const botao = li.querySelector("button")!;
  botao.onclick = () => {
    for (const b of reabrirItens) b.querySelector("button")!.disabled = true;
    localStorage.setItem(C.PEDIDO_REABRIR, String(Date.now()));
  };
}
zoomPadrao.onchange = () => gravar({ zoomPadrao: Number(zoomPadrao.value) });

/** Item de lista com um texto pequeno embaixo e, se tiver, um botao */
function itemDaLista(titulo: string, detalhe: string, acao?: { texto: string; dica?: string; fazer: () => void }) {
  const li = document.createElement("li");
  li.className = "item";
  const texto = document.createElement("span");
  texto.className = "texto";
  texto.append(titulo, Object.assign(document.createElement("small"), { textContent: detalhe }));
  li.append(texto);
  if (acao) {
    const botao = document.createElement("button");
    botao.type = "button";
    botao.className = "botao";
    botao.textContent = acao.texto;
    if (acao.dica) botao.title = acao.dica;
    botao.onclick = acao.fazer;
    li.append(botao);
  }
  return li;
}

// Traducao: idiomas que abrem traduzidos e sites que nunca traduzem (painel da traducao na barra)
function mostrarTraducao(c: C.Config) {
  const para = T.nomeDoIdioma(IDIOMA, IDIOMA);
  const idiomas = c.sempreTraduzir.map((i) => {
    const nome = T.nomeDoIdioma(i, IDIOMA);
    return itemDaLista(`Sempre traduzir ${nome}`, `As páginas em ${nome} abrem traduzidas para o ${para}`, {
      texto: "Tirar",
      fazer: () => gravarEMostrar({ sempreTraduzir: C.ler(localStorage.getItem(C.CHAVE)).sempreTraduzir.filter((x) => x !== i) }),
    });
  });
  if (!idiomas.length)
    idiomas.push(
      itemDaLista(
        "Nenhum idioma traduzido sozinho",
        "As páginas em outro idioma mostram o botão de tradução na barra de endereço. Clique nele e ligue “Sempre traduzir” para as páginas nesse idioma já abrirem traduzidas.",
      ),
    );
  $<HTMLUListElement>("sempre-traduzir").replaceChildren(...idiomas);
  const sites = c.nuncaTraduzir.map((site) =>
    itemDaLista(site, "Sem tradução, nem o botão (também nos subdomínios)", {
      texto: "Tirar",
      fazer: () => gravarEMostrar({ nuncaTraduzir: C.ler(localStorage.getItem(C.CHAVE)).nuncaTraduzir.filter((x) => x !== site) }),
    }),
  );
  if (!sites.length) sites.push(itemDaLista("Nenhum site", "No botão de tradução da barra, “Nunca traduzir este site” põe o site aqui."));
  $<HTMLUListElement>("nunca-traduzir").replaceChildren(...sites);
}

// Sites que continuam conectados quando os cookies saem ao fechar (tambem pelo painel do site)
function mostrarManterCookies(sites: string[]) {
  const itens = sites.map((site) =>
    itemDaLista(site, "Os cookies ficam ao fechar o Kestrel (também nos subdomínios)", {
      texto: "Tirar",
      fazer: () => gravarEMostrar({ manterCookies: C.ler(localStorage.getItem(C.CHAVE)).manterCookies.filter((x) => x !== site) }),
    }),
  );
  // Campo para pôr um site na lista
  const li = document.createElement("li");
  li.className = "item novo-site";
  const campo = Object.assign(document.createElement("input"), {
    type: "text",
    placeholder: "Site, por exemplo: mail.google.com",
    spellcheck: false,
    autocomplete: "off",
  });
  campo.setAttribute("aria-label", "Site que continua conectado");
  const erro = Object.assign(document.createElement("small"), { className: "erro" });
  erro.setAttribute("role", "alert");
  const adicionar = () => {
    const host = Si.hostDoSite(/^[a-z][a-z0-9+.-]*:\/\//i.test(campo.value.trim()) ? campo.value.trim() : `https://${campo.value.trim()}`);
    if (!host || !host.includes(".") && host !== "localhost") return void (erro.textContent = "Digite o endereço de um site, como exemplo.com.br");
    const atual = C.ler(localStorage.getItem(C.CHAVE)).manterCookies;
    if (!atual.includes(host)) gravar({ manterCookies: [...atual, host].sort() });
    mostrarManterCookies(C.ler(localStorage.getItem(C.CHAVE)).manterCookies);
    $<HTMLUListElement>("manter-cookies").querySelector<HTMLInputElement>(".novo-site input")?.focus();
  };
  campo.onkeydown = (e) => {
    if (e.key === "Enter") adicionar();
  };
  campo.oninput = () => (erro.textContent = "");
  const botao = Object.assign(document.createElement("button"), { type: "button", className: "botao", textContent: "Adicionar" });
  botao.onclick = adicionar;
  const coluna = document.createElement("span");
  coluna.className = "texto";
  coluna.append(campo, erro);
  li.append(coluna, botao);
  $<HTMLUListElement>("manter-cookies").replaceChildren(...itens, li);
}

function gravarEMostrar(mudanca: Partial<C.Config>) {
  gravar(mudanca);
  mostrar();
}

// Sites em que a pessoa desligou o bloqueio pelo painel do site (cadeado ou escudo da barra)
/** Sites com pop-ups permitidos (selo dos pop-ups na barra) */
function mostrarPopupsPermitidos(sites: string[]) {
  const itens = sites.map((site) =>
    itemDaLista(site, "Os pop-ups abrem, mesmo sem clique (também nos subdomínios)", {
      texto: "Bloquear de novo",
      fazer: () => gravarEMostrar({ popupsPermitidos: C.ler(localStorage.getItem(C.CHAVE)).popupsPermitidos.filter((x) => x !== site) }),
    }),
  );
  if (!itens.length)
    itens.push(
      itemDaLista(
        "Nenhum site",
        "Quando um pop-up é bloqueado, aparece um selo na barra de endereço. Nele dá para abrir o pop-up e permitir os do site, que aparecem aqui.",
      ),
    );
  $<HTMLUListElement>("popups-permitidos").replaceChildren(...itens);
}

function mostrarSemBloqueio(sites: string[]) {
  const lista = $<HTMLUListElement>("sem-bloqueio");
  const itens = sites.map((site) => {
    const li = document.createElement("li");
    li.className = "item";
    const texto = document.createElement("span");
    texto.className = "texto";
    texto.append(site, Object.assign(document.createElement("small"), { textContent: "Anúncios e rastreadores liberados (também nos subdomínios)" }));
    const botao = document.createElement("button");
    botao.type = "button";
    botao.className = "botao";
    botao.textContent = "Bloquear de novo";
    botao.title = "Vale a partir da próxima página carregada";
    botao.onclick = () => {
      const resto = C.ler(localStorage.getItem(C.CHAVE)).semBloqueio.filter((s) => s !== site);
      gravar({ semBloqueio: resto });
      mostrarSemBloqueio(resto);
    };
    li.append(texto, botao);
    return li;
  });
  if (!itens.length) {
    const li = document.createElement("li");
    li.className = "item";
    const texto = document.createElement("span");
    texto.className = "texto";
    texto.append(
      "Nenhum site",
      Object.assign(document.createElement("small"), {
        textContent: "Se um site não funciona com o bloqueio, clique no cadeado ou no escudo da barra de endereço e desligue o bloqueio só nele. Os sites liberados aparecem aqui.",
      }),
    );
    li.append(texto);
    itens.push(li);
  }
  lista.replaceChildren(...itens);
}
// A janela de senhas e da barra (como a de sincronizacao)
$<HTMLButtonElement>("abrir-senhas").onclick = () => localStorage.setItem(C.PEDIDO_SENHAS, String(Date.now()));
$<HTMLButtonElement>("abrir-enderecos").onclick = () => localStorage.setItem(C.PEDIDO_ENDERECOS, String(Date.now()));

// Zoom por site (zoom.ts): Redefinir volta o site para o zoom padrao; a barra aplica nas abas abertas
const listaZooms = $<HTMLUListElement>("zooms");
function mostrarZooms() {
  const zooms = Z.lerZooms(localStorage.getItem(Z.CHAVE_ZOOM));
  const itens = Object.keys(zooms)
    .sort()
    .map((site) => {
      const li = document.createElement("li");
      li.className = "item";
      const texto = document.createElement("span");
      texto.className = "texto";
      texto.append(site, Object.assign(document.createElement("small"), { textContent: `${Math.round(zooms[site] * 100)}%` }));
      const botao = document.createElement("button");
      botao.type = "button";
      botao.className = "botao";
      botao.textContent = "Redefinir";
      botao.title = "Volta para o zoom padrão";
      botao.onclick = () => {
        const { [site]: _, ...resto } = Z.lerZooms(localStorage.getItem(Z.CHAVE_ZOOM));
        localStorage.setItem(Z.CHAVE_ZOOM, JSON.stringify(resto));
        mostrarZooms();
      };
      li.append(texto, botao);
      return li;
    });
  if (!itens.length) {
    const li = document.createElement("li");
    li.className = "item";
    const texto = document.createElement("span");
    texto.className = "texto";
    texto.append(
      "Nenhum site com zoom próprio",
      Object.assign(document.createElement("small"), {
        textContent: "O zoom que você escolhe num site (Ctrl + roda do mouse, Ctrl + ou Ctrl −) vale para todas as páginas dele e volta nas próximas visitas. Os sites com zoom aparecem aqui.",
      }),
    );
    li.append(texto);
    itens.push(li);
  }
  listaZooms.replaceChildren(...itens);
}

// Atalhos de busca (endereco.ts): na barra, "yt gatos" pesquisa gatos no endereco do atalho yt.
// Comeca sem nenhum: a pessoa cria os dela. Editar troca o item por um formulario.
const listaAtalhos = $<HTMLUListElement>("atalhos");
/** Atalho no formulario: a posicao na lista, -1 = um novo, null = nenhum */
let editandoAtalho: number | null = null;

function criar<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...filhos: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos);
  return e;
}
const botao = (texto: string, acao: () => void, classe = "botao") => criar("button", { type: "button", className: classe, textContent: texto, onclick: acao });
const lerAtalhos = () => C.ler(localStorage.getItem(C.CHAVE)).atalhosBusca;

function editarAtalho(i: number | null) {
  editandoAtalho = i;
  mostrarAtalhos();
}

function itemAtalho(a: AtalhoBusca, i: number): HTMLLIElement {
  const detalhe = criar("small", { className: "detalhe-atalho", textContent: `${a.palavra} · ${a.url}`, title: a.url });
  return criar(
    "li",
    { className: "item" },
    criar("span", { className: "texto" }, nomeDoAtalho(a), detalhe),
    criar(
      "span",
      { className: "acoes-atalho" },
      botao("Editar", () => editarAtalho(i)),
      botao("Remover", () => {
        gravar({ atalhosBusca: lerAtalhos().filter((_, j) => j !== i) });
        editarAtalho(null);
      }),
    ),
  );
}

function formularioAtalho(a: AtalhoBusca, i: number): HTMLLIElement {
  const campo = (rotulo: string, props: Record<string, unknown>, classe = "campo") => {
    const input = criar("input", { spellcheck: false, autocomplete: "off", ...props });
    return [input, criar("label", { className: classe }, criar("span", { className: "rotulo", textContent: rotulo }), input)] as const;
  };
  const [nome, campoNome] = campo("Nome", { value: a.nome, placeholder: "Ex.: YouTube", maxLength: 40 });
  const [palavra, campoPalavra] = campo("Atalho", { value: a.palavra, placeholder: "Ex.: yt", maxLength: 20 });
  const [url, campoUrl] = campo("Endereço da busca", { value: a.url, placeholder: "Ex.: https://www.youtube.com/results?search_query=%s" }, "campo largo");
  const erro = criar("p", { className: "erro" });
  erro.setAttribute("role", "alert");
  const salvar = () => {
    const novo = { nome: nome.value.trim(), palavra: palavra.value.trim(), url: prepararUrlDoAtalho(url.value) };
    const lista = lerAtalhos();
    const problema = erroDoAtalho(novo, lista.filter((_, j) => j !== i));
    if (problema) return void (erro.textContent = problema);
    if (i < 0 || i >= lista.length) lista.push(novo);
    else lista[i] = novo;
    gravar({ atalhosBusca: lista });
    editarAtalho(null);
  };
  for (const c of [nome, palavra, url])
    c.onkeydown = (e) => {
      if (e.key === "Enter") salvar();
      else if (e.key === "Escape") {
        e.preventDefault();
        editarAtalho(null);
      }
    };
  requestAnimationFrame(() => nome.focus());
  return criar(
    "li",
    { className: "item editando" },
    criar(
      "div",
      { className: "edicao-atalho" },
      campoNome,
      campoPalavra,
      campoUrl,
      criar("small", {
        className: "ajuda-atalho",
        textContent: "Pesquise kestrel no site, copie o endereço da página de resultados e cole aqui: o Kestrel põe o que você pesquisar no lugar do kestrel (ou escreva %s nesse lugar).",
      }),
      criar("div", { className: "botoes" }, erro, botao("Cancelar", () => editarAtalho(null)), botao("Salvar", salvar, "botao principal")),
    ),
  );
}

function mostrarAtalhos() {
  const atalhos = lerAtalhos();
  if (editandoAtalho !== null && editandoAtalho >= atalhos.length) editandoAtalho = -1;
  const itens = atalhos.map((a, i) => (i === editandoAtalho ? formularioAtalho(a, i) : itemAtalho(a, i)));
  if (editandoAtalho === -1) itens.push(formularioAtalho({ nome: "", palavra: "", url: "" }, -1));
  else
    itens.push(
      criar(
        "li",
        { className: "item" },
        criar(
          "span",
          { className: "texto" },
          atalhos.length ? "Adicionar outro atalho" : "Nenhum atalho de busca",
          criar("small", {
            textContent: "Na barra de endereço, a palavra do atalho e um espaço pesquisam direto num site: com o atalho yt para o YouTube, “yt gatos” pesquisa gatos no YouTube.",
          }),
        ),
        botao("Adicionar", () => editarAtalho(-1)),
      ),
    );
  listaAtalhos.replaceChildren(...itens);
}

// Atalhos de teclado (teclas.ts): Alterar grava a proxima tecla. As com Ctrl, Alt ou F o Rust
// pega antes da pagina (viram acao do navegador); gravando, ele manda para ca (nativo.rs:
// navegadorGravarTecla / navegadorTecla). As outras chegam aqui pelo keydown.
const blocosTeclas = $<HTMLDivElement>("blocos-teclas");
const webview = (window as unknown as { chrome?: { webview?: { postMessage(m: string): void; addEventListener(t: "message", f: (e: { data: unknown }) => void): void } } }).chrome?.webview;
/** Acao gravando agora; `conflito`: a tecla apertada ja e de outra acao (pergunta se troca) */
let gravandoTecla: { acao: string; aviso?: string; conflito?: { tecla: K.Tecla; dono: K.AcaoTeclado } } | null = null;
let rearmar = 0;
const lerTeclas = () => C.ler(localStorage.getItem(C.CHAVE)).teclas;
const pedirTecla = (ligar: boolean) => webview?.postMessage(JSON.stringify({ navegadorGravarTecla: ligar }));

function gravarTecla(acao: string | null) {
  clearInterval(rearmar);
  gravandoTecla = acao ? { acao } : null;
  pedirTecla(!!acao);
  // O Rust para de gravar sozinho em 30 s: enquanto a pessoa pensa, pede de novo
  if (acao) rearmar = window.setInterval(() => pedirTecla(true), 20_000);
  mostrarTeclas();
}

function salvarTeclas(acao: string, teclas: K.Tecla[]) {
  gravar({ teclas: K.trocar(lerTeclas(), acao, teclas) });
  gravarTecla(null);
}

function receberTecla(k: K.Tecla) {
  if (!gravandoTecla) return;
  const sem = !k.ctrl && !k.alt && !k.shift;
  if (sem && k.vk === 27) return gravarTecla(null); // Esc
  if (sem && (k.vk === 8 || k.vk === 46)) return salvarTeclas(gravandoTecla.acao, []); // Backspace, Delete
  const problema = K.problemaDaTecla(k);
  const dono = problema ? undefined : K.quemUsa(k, lerTeclas(), gravandoTecla.acao);
  if (!problema && !dono) return salvarTeclas(gravandoTecla.acao, [k]);
  gravandoTecla = { acao: gravandoTecla.acao, aviso: problema ?? undefined, conflito: dono && { tecla: k, dono } };
  if (problema) pedirTecla(true); // tenta de novo
  mostrarTeclas();
}

webview?.addEventListener("message", (e) => {
  const k = (e.data as { navegadorTecla?: unknown } | null)?.navegadorTecla;
  if (K.teclaValida(k)) receberTecla(k);
});
// Teclas que o Rust nao pega (sem Ctrl e sem Alt)
document.addEventListener(
  "keydown",
  (e) => {
    if (!gravandoTecla || gravandoTecla.conflito || ["Shift", "Control", "Alt", "Meta", "AltGraph"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    receberTecla(K.teclaDoEvento(e));
  },
  true,
);
addEventListener("pagehide", () => gravandoTecla && pedirTecla(false));

const chips = (teclas: K.Tecla[]) =>
  teclas.length
    ? teclas.map((k) => criar("span", { className: "tecla" }, ...K.textoDaTecla(k).split(/\+(?=.)/).map((p) => criar("kbd", { textContent: p }))))
    : [criar("span", { className: "sem-tecla", textContent: "Sem atalho" })];

function itemTecla(a: K.AcaoTeclado, trocadas: K.TeclasTrocadas): HTMLLIElement {
  const teclas = K.teclasDe(a.acao, trocadas);
  const li = criar("li", { className: "item item-tecla" });
  li.dataset.busca = teclas.map(K.textoDaTecla).join(" ");
  const g = gravandoTecla?.acao === a.acao ? gravandoTecla : null;
  const texto = criar("span", { className: "texto" }, a.titulo);
  if (g?.conflito) texto.append(criar("small", { className: "aviso-tecla", textContent: `${K.textoDaTecla(g.conflito.tecla)} já é de “${g.conflito.dono.titulo}”. Trocar?` }));
  else if (g?.aviso) texto.append(criar("small", { className: "aviso-tecla", textContent: g.aviso }));
  else if (g) texto.append(criar("small", { textContent: "Backspace tira o atalho · Esc cancela" }));
  const lado = criar("span", { className: "teclas-acao" });
  if (g?.conflito) {
    const { tecla } = g.conflito;
    lado.append(...chips([tecla]), botao("Trocar", () => salvarTeclas(a.acao, [tecla]), "botao principal"), botao("Cancelar", () => gravarTecla(null)));
  } else if (g) {
    lado.append(criar("span", { className: "gravando-tecla", textContent: "Aperte as teclas…" }), botao("Cancelar", () => gravarTecla(null)));
  } else {
    lado.append(...chips(teclas), botao("Alterar", () => gravarTecla(a.acao)));
    if (trocadas[a.acao]) {
      const b = botao("Padrão", () => {
        gravar({ teclas: K.restaurar(lerTeclas(), a.acao) });
        mostrarTeclas();
      });
      b.title = `Volta para ${a.padrao.map(K.textoDaTecla).join(" ou ") || "sem atalho"}`;
      lado.append(b);
    }
  }
  li.append(texto, lado);
  return li;
}

function mostrarTeclas() {
  const trocadas = lerTeclas();
  const grupos = [...new Set(K.ACOES_TECLADO.map((a) => a.grupo))];
  const blocos = grupos.map((g) =>
    criar("div", { className: "bloco" }, criar("h2", { textContent: g }), criar("ul", { className: "grupo" }, ...K.ACOES_TECLADO.filter((a) => a.grupo === g).map((a) => itemTecla(a, trocadas)))),
  );
  for (const b of blocos) b.setAttribute("data-por-item", "");
  const fixos = criar(
    "div",
    { className: "bloco" },
    criar("h2", { textContent: "Do próprio navegador (não mudam)" }),
    criar("ul", { className: "grupo" }, ...K.FIXOS.map((f) => criar("li", { className: "item item-tecla" }, criar("span", { className: "texto" }, f.titulo), criar("span", { className: "teclas-acao" }, ...chips(f.teclas))))),
  );
  fixos.setAttribute("data-por-item", "");
  const mudou = Object.keys(trocadas).length;
  const todos = criar(
    "div",
    { className: "bloco" },
    criar("h2", { textContent: "Todos" }),
    criar(
      "ul",
      { className: "grupo" },
      criar(
        "li",
        { className: "item" },
        criar("span", { className: "texto" }, "Voltar todos os atalhos ao padrão", criar("small", { textContent: mudou ? `${mudou} ${mudou === 1 ? "ação trocada" : "ações trocadas"}` : "Nenhum atalho trocado" })),
        Object.assign(botao("Restaurar", () => (gravar({ teclas: {} }), gravarTecla(null))), { disabled: !mudou }),
      ),
    ),
  );
  blocosTeclas.replaceChildren(...blocos, fixos, todos);
}

// Sincronizacao: a janela propria cuida de tudo (a senha nao passa pelo localStorage); aqui so o
// estado, que a barra espelha
const textoSincroniaDesligada = [...$<HTMLSpanElement>("sincronia-texto").childNodes];
function mostrarSincronia() {
  let e: S.Estado | null = null;
  try {
    e = JSON.parse(localStorage.getItem(S.CHAVE_ESTADO) ?? "null") as S.Estado | null;
  } catch {
    /* sem estado ainda */
  }
  const texto = $<HTMLSpanElement>("sincronia-texto");
  if (!e?.ligada) {
    texto.replaceChildren(...textoSincroniaDesligada);
    $<HTMLButtonElement>("sincronia-abrir").textContent = "Configurar";
    return;
  }
  const outros = e.outros.map((o) => o.nome).join(", ");
  texto.replaceChildren(
    "Sincronização ligada",
    Object.assign(document.createElement("small"), {
      textContent: (outros ? `Com ${outros}. ` : "Nenhum outro computador ainda. ") + `Pasta: ${e.pasta}`,
    }),
  );
  $<HTMLButtonElement>("sincronia-abrir").textContent = "Abrir";
}
$<HTMLButtonElement>("sincronia-abrir").onclick = () => localStorage.setItem(S.PEDIDO_ABRIR, String(Date.now()));
window.addEventListener("storage", (e) => e.key === S.CHAVE_ESTADO && mostrarSincronia());
mostrarSincronia();
// Extensoes: a lista vem da barra; "Adicionar extensao" fica sempre por ultimo
const listaExtensoes = $<HTMLUListElement>("extensoes");
const adicionar = listaExtensoes.lastElementChild!;
const erroExtensoes = $<HTMLParagraphElement>("erro-extensoes");
const pedir = (p: X.Pedido) => localStorage.setItem(X.PEDIDO, X.gravarPedido(p));

function itemExtensao(e: X.Extensao): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "item extensao";
  // Sem icone: a inicial do nome no lugar
  let icone: HTMLElement;
  if (e.icone?.startsWith("data:image/")) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = e.icone;
    icone = img;
  } else {
    icone = document.createElement("span");
    icone.className = "sem-icone";
    icone.setAttribute("aria-hidden", "true");
    icone.textContent = e.nome.trim().charAt(0).toUpperCase();
  }
  const texto = document.createElement("span");
  texto.className = "texto";
  const id = document.createElement("small");
  id.textContent = e.id;
  texto.append(e.nome, id);
  const remover = document.createElement("button");
  remover.type = "button";
  remover.className = "botao";
  remover.textContent = "Remover";
  remover.setAttribute("aria-label", `Remover ${e.nome}`);
  // Dois cliques: o primeiro so pede confirmacao (some sozinho)
  let espera = 0;
  remover.onclick = () => {
    if (!remover.classList.contains("perigo")) {
      remover.classList.add("perigo");
      remover.textContent = "Confirmar remoção";
      espera = window.setTimeout(() => {
        remover.classList.remove("perigo");
        remover.textContent = "Remover";
      }, 4000);
      return;
    }
    clearTimeout(espera);
    remover.disabled = true;
    remover.textContent = "Removendo…";
    pedir({ acao: "remover", id: e.id });
  };
  li.append(icone, texto, remover);
  return li;
}

function mostrarExtensoes(texto: string | null) {
  const r = X.lerResposta(texto);
  if (!r) return;
  for (const li of [...listaExtensoes.children]) if (li !== adicionar) li.remove();
  adicionar.before(...r.lista.map(itemExtensao));
  erroExtensoes.hidden = !r.erro;
  erroExtensoes.textContent = r.erro ? `Não deu certo: ${r.erro}` : "";
}

$<HTMLButtonElement>("pasta").onclick = () => pedir({ acao: "pasta" });

// Navegador padrao: a barra confere no Windows; ao voltar das Configuracoes do Windows confere de novo
const textoPadrao = $<HTMLSpanElement>("padrao-texto");
const botaoPadrao = $<HTMLButtonElement>("tornar-padrao");
const erroPadrao = $<HTMLParagraphElement>("erro-padrao");
const pedirPadrao = (p: P.PedidoPadrao) => localStorage.setItem(P.PEDIDO_PADRAO, P.gravarPedidoPadrao(p));

function mostrarPadrao(texto: string | null) {
  const e = P.lerEstadoPadrao(texto);
  if (!e) return;
  const detalhe = document.createElement("small");
  detalhe.textContent = e.padrao
    ? "Os links de outros programas abrem no Kestrel"
    : "Os links de outros programas abrem em outro navegador. O Windows pede para você escolher o Kestrel nas Configurações dele.";
  textoPadrao.replaceChildren(e.padrao ? "O Kestrel é o seu navegador padrão" : "O Kestrel não é o navegador padrão", detalhe);
  botaoPadrao.hidden = e.padrao;
  botaoPadrao.disabled = false;
  erroPadrao.hidden = !e.erro;
  erroPadrao.textContent = e.erro ? `Não deu certo: ${e.erro}` : "";
}

// Aplicativos instalados (sites com janela propria): a barra abre e remove (aplicativos.ts)
const listaApps = $<HTMLUListElement>("aplicativos");
const erroApps = $<HTMLParagraphElement>("erro-aplicativos");
const pedirApps = (p: Ap.PedidoApps) => localStorage.setItem(Ap.PEDIDO_APPS, Ap.gravarPedidoApps(p));

function mostrarApps(texto: string | null) {
  const l = Ap.lerListaApps(texto);
  if (!l) return;
  const itens = l.lista.map((a) => {
    const li = itemDaLista(a.titulo, a.url.replace(/^https?:\/\//, "").replace(/\/$/, ""), { texto: "Abrir", fazer: () => pedirApps({ acao: "abrir", id: a.id }) });
    const remover = Object.assign(document.createElement("button"), { type: "button", className: "botao", textContent: "Remover" });
    remover.title = "Tira o atalho da área de trabalho e do menu Iniciar";
    remover.onclick = () => {
      remover.disabled = true;
      pedirApps({ acao: "remover", id: a.id });
    };
    li.append(remover);
    return li;
  });
  if (!itens.length)
    itens.push(itemDaLista("Nenhum site instalado", "No menu ⋮, \"Instalar como aplicativo…\" dá ao site uma janela própria e um atalho na área de trabalho e no menu Iniciar"));
  listaApps.replaceChildren(...itens);
  erroApps.hidden = !l.erro;
  erroApps.textContent = l.erro ? `Não deu certo: ${l.erro}` : "";
}

// Claude no Kestrel: ligar, e o comando para conectar o Claude Code e o Claude Desktop (claude.ts)
const claudeLigado = $<HTMLInputElement>("claude-ligado");
const claudeSituacao = $<HTMLLIElement>("claude-situacao");
const claudeConectar = $<HTMLDivElement>("claude-conectar");

function mostrarClaude() {
  const ligado = C.ler(localStorage.getItem(C.CHAVE)).claude;
  claudeLigado.checked = ligado;
  const e = Cl.lerEstado(localStorage.getItem(Cl.CHAVE_ESTADO));
  claudeConectar.hidden = !ligado || !e;
  claudeSituacao.hidden = !ligado || !e;
  if (!e) return;
  $<HTMLElement>("claude-comando").textContent = e.comando;
  $<HTMLElement>("claude-desktop").textContent = e.desktop;
  const n = e.conectados;
  $<HTMLElement>("claude-situacao-texto").replaceChildren(
    !e.ligado ? "Ligando…" : n ? (n === 1 ? "Um Claude conectado" : `${n} Claudes conectados`) : "Esperando o Claude se conectar",
    Object.assign(document.createElement("small"), {
      textContent: e.compartilhadas.length
        ? `${e.compartilhadas.length === 1 ? "Uma aba sua compartilhada" : `${e.compartilhadas.length} abas suas compartilhadas`} com ele`
        : "Nenhuma aba sua compartilhada",
    }),
  );
}

claudeLigado.onchange = () => {
  gravar({ claude: claudeLigado.checked });
  mostrarClaude();
};
for (const [botao, fonte] of [["copiar-claude-comando", "claude-comando"], ["copiar-claude-desktop", "claude-desktop"]] as const) {
  const b = $<HTMLButtonElement>(botao);
  b.onclick = async () => {
    await navigator.clipboard.writeText($<HTMLElement>(fonte).textContent ?? "").catch(() => {});
    b.textContent = "Copiado";
    setTimeout(() => (b.textContent = "Copiar"), 1500);
  };
}

botaoPadrao.onclick = () => {
  botaoPadrao.disabled = true;
  pedirPadrao({ acao: "tornar" });
};
window.addEventListener("focus", () => pedirPadrao({ acao: "ver" }));

// Importar do Chrome ou do Edge: a barra acha os perfis e importa (importar.ts)
const perfilImportar = $<HTMLSelectElement>("importar-perfil");
const importarFavoritos = $<HTMLInputElement>("importar-favoritos");
const importarHistorico = $<HTMLInputElement>("importar-historico");
const importarSenhas = $<HTMLInputElement>("importar-senhas");
const ajudaSenhas = $<HTMLElement>("ajuda-importar-senhas");
const botaoImportar = $<HTMLButtonElement>("importar");
const estadoImportar = $<HTMLSpanElement>("importar-estado");
const pedirImportar = (p: Im.PedidoImportar) => localStorage.setItem(Im.PEDIDO_IMPORTAR, Im.gravarPedidoImportar(p));
let perfisExternos: Im.PerfilExterno[] = [];
let escolhaImportar: Im.Escolha | null = null;
let esperaImportar = 0;

function atualizarImportar() {
  const p = perfisExternos[perfilImportar.selectedIndex];
  const senhas = !!p?.senhas;
  importarSenhas.disabled = !senhas;
  if (!senhas) importarSenhas.checked = false;
  ajudaSenhas.textContent = !p
    ? ""
    : senhas
      ? "Vão para o cofre do Kestrel, protegido pela sua conta do Windows"
      : Im.ajudaSenhas(p.navegador);
  botaoImportar.disabled = !p || !!escolhaImportar || (!importarFavoritos.checked && !importarHistorico.checked && !importarSenhas.checked);
}

function mostrarPerfis(perfis: Im.PerfilExterno[]) {
  perfisExternos = perfis;
  perfilImportar.replaceChildren(
    ...(perfis.length
      ? perfis.map((p) => new Option(perfis.filter((x) => x.navegador === p.navegador).length > 1 ? `${p.nome_navegador} — ${p.nome}` : p.nome_navegador))
      : [new Option("Nenhum perfil do Chrome, do Edge ou do Firefox encontrado")]),
  );
  perfilImportar.disabled = !perfis.length;
  atualizarImportar();
}

perfilImportar.onchange = () => {
  importarSenhas.checked = true;
  atualizarImportar();
};
for (const c of [importarFavoritos, importarHistorico, importarSenhas]) c.onchange = atualizarImportar;

botaoImportar.onclick = () => {
  const p = perfisExternos[perfilImportar.selectedIndex];
  if (!p) return;
  escolhaImportar = { navegador: p.navegador, pasta: p.pasta, favoritos: importarFavoritos.checked, historico: importarHistorico.checked, senhas: importarSenhas.checked };
  estadoImportar.textContent = "Importando…";
  atualizarImportar();
  esperaImportar = window.setTimeout(() => terminouImportar({ favoritos: 0, historico: 0, senhas: 0, senhasPresas: 0, erros: ["a barra não respondeu"] }), 120_000);
  pedirImportar({ acao: "importar", ...escolhaImportar });
};

function terminouImportar(r: Im.Resultado) {
  clearTimeout(esperaImportar);
  if (!escolhaImportar) return;
  estadoImportar.textContent = Im.resumo(r, escolhaImportar);
  escolhaImportar = null;
  atualizarImportar();
}

pedirImportar({ acao: "perfis" });

// Permissoes dos sites: o que cada espaco guardou (a barra le do WebView2); Redefinir volta a perguntar
const listaPermissoes = $<HTMLUListElement>("permissoes");
const erroPermissoes = $<HTMLParagraphElement>("erro-permissoes");
const pedirPermissoes = (p: Pm.PedidoLista) => localStorage.setItem(Pm.PEDIDO_PERMISSOES, Pm.gravarPedidoLista(p));

function mostrarPermissoes(texto: string | null) {
  const r = Pm.lerRespostaLista(texto);
  if (!r) return;
  erroPermissoes.hidden = !r.erro;
  erroPermissoes.textContent = r.erro ? `Não deu certo: ${r.erro}` : "";
  const espacos = E.ler(localStorage.getItem("espacos"));
  const varios = new Set(r.lista.map((g) => g.espaco)).size > 1 || espacos.length > 1;
  const itens = r.lista.map((g) => {
    const li = document.createElement("li");
    li.className = "item";
    const texto = document.createElement("span");
    texto.className = "texto";
    const detalhe = document.createElement("small");
    const espaco = espacos.find((e) => e.id === g.espaco)?.nome ?? "espaço apagado";
    detalhe.textContent = `${Pm.TIPOS[g.tipo].nome}: ${g.permitido ? "permitido" : "bloqueado"}${varios ? ` · ${espaco}` : ""}`;
    texto.append(H.urlCurta(g.origem), detalhe);
    const botao = document.createElement("button");
    botao.type = "button";
    botao.className = "botao";
    botao.textContent = "Redefinir";
    botao.title = "Volta a perguntar na próxima vez";
    botao.onclick = () => {
      botao.disabled = true;
      pedirPermissoes({ acao: "redefinir", espaco: g.espaco, origem: g.origem, tipo: g.tipo });
    };
    li.append(texto, botao);
    return li;
  });
  if (!itens.length) {
    const li = document.createElement("li");
    li.className = "item";
    const texto = document.createElement("span");
    texto.className = "texto";
    const detalhe = document.createElement("small");
    detalhe.textContent = "Quando um site pedir câmera, microfone, localização ou notificações, o Kestrel pergunta embaixo da barra de endereço. O que você permitir ou bloquear aparece aqui.";
    texto.append("Nenhum site com permissão guardada", detalhe);
    li.append(texto);
    itens.push(li);
  }
  listaPermissoes.replaceChildren(...itens);
}
pedirPermissoes({ acao: "listar" });
window.addEventListener("focus", () => pedirPermissoes({ acao: "listar" }));

// Limpar dados: o historico sai aqui mesmo (mesmo localStorage da barra); o resto a barra faz
const periodo = $<HTMLSelectElement>("periodo");
const limparHistorico = $<HTMLInputElement>("limpar-historico");
const limparCookies = $<HTMLInputElement>("limpar-cookies");
const limparCache = $<HTMLInputElement>("limpar-cache");
const limparFormularios = $<HTMLInputElement>("limpar-formularios");
const botaoLimpar = $<HTMLButtonElement>("limpar");
const estadoLimpeza = $<HTMLSpanElement>("limpar-estado");
for (const p of L.PERIODOS) periodo.add(new Option(p.nome, p.id));
periodo.value = "dia";
let esperaLimpeza = 0;

function terminouLimpeza(erros: string[]) {
  clearTimeout(esperaLimpeza);
  botaoLimpar.disabled = false;
  estadoLimpeza.textContent = erros.length ? `Não deu para limpar tudo: ${erros.slice(0, 3).join("; ")}` : "Dados limpos.";
}

function atualizarBotao() {
  botaoLimpar.disabled = !limparHistorico.checked && !limparCookies.checked && !limparCache.checked && !limparFormularios.checked;
}
for (const c of [limparHistorico, limparCookies, limparCache, limparFormularios]) c.onchange = atualizarBotao;

botaoLimpar.onclick = () => {
  const inicio = L.desde(periodo.value as L.Periodo, Date.now());
  const historico = H.ler();
  // Os sites saem do historico antes de apagar ele
  const origens = limparCookies.checked ? L.origensDoPeriodo(historico, inicio) : [];
  if (limparHistorico.checked) {
    H.apagarDesde(inicio);
    LT.apagarDesde(inicio).catch((e) => console.warn("linha do tempo:", e));
  }
  if (!limparCookies.checked && !limparCache.checked && !limparFormularios.checked) return terminouLimpeza([]);
  botaoLimpar.disabled = true;
  estadoLimpeza.textContent = "Limpando…";
  esperaLimpeza = window.setTimeout(() => terminouLimpeza(["a barra não respondeu"]), 90_000);
  localStorage.setItem(
    L.PEDIDO_LIMPEZA,
    L.gravarPedidoLimpeza({
      desde: inicio,
      cookies: limparCookies.checked,
      cache: limparCache.checked,
      formularios: limparFormularios.checked,
      origens,
    }),
  );
};

// Mudou pela barra (menu de tres pontos) ou noutra aba de Configuracoes
window.addEventListener("storage", (e) => {
  if (e.key === X.LISTA) mostrarExtensoes(e.newValue);
  else if (e.key === P.ESTADO_PADRAO) mostrarPadrao(e.newValue);
  else if (e.key === Ap.LISTA_APPS) mostrarApps(e.newValue);
  else if (e.key === Cl.CHAVE_ESTADO) mostrarClaude();
  else if (e.key === Pm.LISTA_PERMISSOES) mostrarPermissoes(e.newValue);
  else if (e.key === Im.RESPOSTA_IMPORTAR) {
    const r = Im.lerRespostaImportar(e.newValue);
    if (r && "perfis" in r) mostrarPerfis(r.perfis);
    else if (r) terminouImportar(r.resultado);
  }
  else if (e.key === L.RESPOSTA_LIMPEZA) {
    const r = L.lerRespostaLimpeza(e.newValue);
    if (r) terminouLimpeza(r.erros);
  }
  else if (e.key === Z.CHAVE_ZOOM) mostrarZooms();
  else {
    mostrar();
    // Mudou em outra aba de Configuracoes: a lista acompanha (o formulario aberto fica)
    if (e.key === C.CHAVE) mostrarClaude();
    if (e.key === C.CHAVE && editandoAtalho === null) mostrarAtalhos();
    if (e.key === C.CHAVE && !gravandoTecla) mostrarTeclas();
  }
});
mostrar();
mostrarZooms();
mostrarAtalhos();
mostrarTeclas();
irParaEndereco();
mostrarExtensoes(localStorage.getItem(X.LISTA));
pedir({ acao: "listar" });
mostrarPadrao(localStorage.getItem(P.ESTADO_PADRAO));
mostrarApps(localStorage.getItem(Ap.LISTA_APPS));
mostrarClaude();
pedirApps({ acao: "listar" });
pedirPadrao({ acao: "ver" });
