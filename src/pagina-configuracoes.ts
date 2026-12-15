// Pagina de Configuracoes. Abre numa aba, na origem do app: grava no localStorage da barra e
// a barra aplica pelo evento storage (a busca, o bloqueio, o tempo de dormir, a lateral, o tema e a atualizacao).
// As extensoes vao por pedido e resposta, tambem pelo localStorage (extensoes.ts).
import { BUSCAS, type Busca } from "./endereco.ts";
import * as C from "./config.ts";
import * as X from "./extensoes.ts";
import * as P from "./padrao.ts";
import * as L from "./limpeza.ts";
import * as H from "./historico.ts";
import * as LT from "./linha-do-tempo.ts";
import * as Pm from "./permissoes.ts";
import * as E from "./espacos.ts";
import * as Im from "./importar.ts";
import * as S from "./sincronia.ts";
import "./links-do-app.ts";

const CHAVE_VERTICAL = "abas-na-lateral";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const busca = $<HTMLSelectElement>("busca");
const dormir = $<HTMLSelectElement>("dormir");
const lateral = $<HTMLInputElement>("lateral");
const bloquear = $<HTMLInputElement>("bloquear");
const confirmarSenha = $<HTMLInputElement>("confirmar-senha");
const fachadas = $<HTMLInputElement>("fachadas");
const tema = $<HTMLSelectElement>("tema");
const corDoSite = $<HTMLInputElement>("cor-do-site");
const atualizar = $<HTMLInputElement>("atualizar");
const restaurar = [...document.querySelectorAll<HTMLInputElement>("input[name=restaurar]")];

for (const [id, b] of Object.entries(BUSCAS)) busca.add(new Option(b.nome, id));
for (const [id, nome] of Object.entries(C.TEMAS)) tema.add(new Option(nome, id));
for (const m of C.DORMIR) dormir.add(new Option(m === 0 ? "Nunca" : m < 60 ? `${m} minutos` : "1 hora", String(m)));

function mostrar() {
  const c = C.ler(localStorage.getItem(C.CHAVE));
  busca.value = c.busca;
  dormir.value = String(c.dormirMin);
  bloquear.checked = c.bloquear;
  confirmarSenha.checked = c.confirmarSenha;
  fachadas.checked = c.fachadas;
  tema.value = c.tema;
  corDoSite.checked = c.corDoSite;
  atualizar.checked = c.atualizarSozinho;
  for (const r of restaurar) r.checked = r.value === (c.restaurar ? "1" : "0");
  lateral.checked = localStorage.getItem(CHAVE_VERTICAL) === "1";
}

function gravar(mudanca: Partial<C.Config>) {
  const c = { ...C.ler(localStorage.getItem(C.CHAVE)), ...mudanca };
  localStorage.setItem(C.CHAVE, JSON.stringify(c));
}

busca.onchange = () => gravar({ busca: busca.value as Busca });
dormir.onchange = () => gravar({ dormirMin: Number(dormir.value) as C.Config["dormirMin"] });
bloquear.onchange = () => gravar({ bloquear: bloquear.checked });
confirmarSenha.onchange = () => gravar({ confirmarSenha: confirmarSenha.checked });
fachadas.onchange = () => gravar({ fachadas: fachadas.checked });
tema.onchange = () => gravar({ tema: tema.value as C.Tema });
corDoSite.onchange = () => gravar({ corDoSite: corDoSite.checked });
atualizar.onchange = () => gravar({ atualizarSozinho: atualizar.checked });
for (const r of restaurar) r.onchange = () => gravar({ restaurar: r.value === "1" });
lateral.onchange = () => localStorage.setItem(CHAVE_VERTICAL, lateral.checked ? "1" : "0");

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
      : "O Chrome não deixa outros programas lerem as senhas dele. Exporte em chrome://password-manager/settings (Exportar senhas) e importe o arquivo na página de senhas do Kestrel.";
  botaoImportar.disabled = !p || !!escolhaImportar || (!importarFavoritos.checked && !importarHistorico.checked && !importarSenhas.checked);
}

function mostrarPerfis(perfis: Im.PerfilExterno[]) {
  perfisExternos = perfis;
  perfilImportar.replaceChildren(
    ...(perfis.length
      ? perfis.map((p) => new Option(perfis.filter((x) => x.navegador === p.navegador).length > 1 ? `${p.nome_navegador} — ${p.nome}` : p.nome_navegador))
      : [new Option("Nenhum perfil do Chrome ou do Edge encontrado")]),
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
  botaoLimpar.disabled = !limparHistorico.checked && !limparCookies.checked && !limparCache.checked;
}
for (const c of [limparHistorico, limparCookies, limparCache]) c.onchange = atualizarBotao;

botaoLimpar.onclick = () => {
  const inicio = L.desde(periodo.value as L.Periodo, Date.now());
  const historico = H.ler();
  // Os sites saem do historico antes de apagar ele
  const origens = limparCookies.checked ? L.origensDoPeriodo(historico, inicio) : [];
  if (limparHistorico.checked) {
    H.apagarDesde(inicio);
    LT.apagarDesde(inicio).catch((e) => console.warn("linha do tempo:", e));
  }
  if (!limparCookies.checked && !limparCache.checked) return terminouLimpeza([]);
  botaoLimpar.disabled = true;
  estadoLimpeza.textContent = "Limpando…";
  esperaLimpeza = window.setTimeout(() => terminouLimpeza(["a barra não respondeu"]), 90_000);
  localStorage.setItem(
    L.PEDIDO_LIMPEZA,
    L.gravarPedidoLimpeza({ desde: inicio, cookies: limparCookies.checked, cache: limparCache.checked, origens }),
  );
};

// Mudou pela barra (menu de tres pontos) ou noutra aba de Configuracoes
window.addEventListener("storage", (e) => {
  if (e.key === X.LISTA) mostrarExtensoes(e.newValue);
  else if (e.key === P.ESTADO_PADRAO) mostrarPadrao(e.newValue);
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
  else mostrar();
});
mostrar();
mostrarExtensoes(localStorage.getItem(X.LISTA));
pedir({ acao: "listar" });
mostrarPadrao(localStorage.getItem(P.ESTADO_PADRAO));
pedirPadrao({ acao: "ver" });
