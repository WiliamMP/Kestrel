// Pagina de Configuracoes. Abre numa aba, na origem do app: grava no localStorage da barra e
// a barra aplica pelo evento storage (a busca, o bloqueio, o tempo de dormir, a lateral e a atualizacao).
// As extensoes vao por pedido e resposta, tambem pelo localStorage (extensoes.ts).
import { BUSCAS, type Busca } from "./endereco.ts";
import * as C from "./config.ts";
import * as X from "./extensoes.ts";
import "./pagina-historico.css";
import "./pagina-configuracoes.css";
import "./links-do-app.ts";

const CHAVE_VERTICAL = "abas-na-lateral";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const busca = $<HTMLSelectElement>("busca");
const dormir = $<HTMLSelectElement>("dormir");
const lateral = $<HTMLInputElement>("lateral");
const bloquear = $<HTMLInputElement>("bloquear");
const atualizar = $<HTMLInputElement>("atualizar");
const restaurar = [...document.querySelectorAll<HTMLInputElement>("input[name=restaurar]")];

for (const [id, b] of Object.entries(BUSCAS)) busca.add(new Option(b.nome, id));
for (const m of C.DORMIR) dormir.add(new Option(m === 0 ? "Nunca" : m < 60 ? `${m} minutos` : "1 hora", String(m)));

function mostrar() {
  const c = C.ler(localStorage.getItem(C.CHAVE));
  busca.value = c.busca;
  dormir.value = String(c.dormirMin);
  bloquear.checked = c.bloquear;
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
atualizar.onchange = () => gravar({ atualizarSozinho: atualizar.checked });
for (const r of restaurar) r.onchange = () => gravar({ restaurar: r.value === "1" });
lateral.onchange = () => localStorage.setItem(CHAVE_VERTICAL, lateral.checked ? "1" : "0");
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
  remover.textContent = "Remover";
  remover.setAttribute("aria-label", `Remover ${e.nome}`);
  // Dois cliques: o primeiro so pede confirmacao (some sozinho)
  let espera = 0;
  remover.onclick = () => {
    if (!remover.classList.contains("confirmar")) {
      remover.classList.add("confirmar");
      remover.textContent = "Confirmar remoção";
      espera = window.setTimeout(() => {
        remover.classList.remove("confirmar");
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

// Mudou pela barra (menu de tres pontos) ou noutra aba de Configuracoes
window.addEventListener("storage", (e) => (e.key === X.LISTA ? mostrarExtensoes(e.newValue) : mostrar()));
mostrar();
mostrarExtensoes(localStorage.getItem(X.LISTA));
pedir({ acao: "listar" });
