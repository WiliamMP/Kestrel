// Pagina de historico (Ctrl+H). Abre numa aba, na origem do app: le o mesmo localStorage da barra.
// Titulo e URL vem de sites quaisquer: so textContent, nunca innerHTML.
import "./links-do-app.ts";
import { ler, limpar, remover, urlCurta, type Entrada } from "./historico.ts";
import "./pagina-historico.css";

const MOSTRAR = 500;
const lista = document.getElementById("lista")!;
const filtro = document.getElementById("filtro") as HTMLInputElement;
const botaoLimpar = document.getElementById("limpar") as HTMLButtonElement;

function dia(ms: number): string {
  const d = new Date(ms);
  const hoje = new Date();
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) return "Hoje";
  if (d.toDateString() === ontem.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe: string, texto = "") {
  const e = document.createElement(tag);
  e.className = classe;
  e.textContent = texto;
  return e;
}

function linha(e: Entrada) {
  const li = el("li", "item");
  li.append(el("span", "hora", new Date(e.ultima).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })));
  const a = el("a", "link");
  a.href = e.url;
  a.title = e.url;
  a.append(el("span", "titulo", e.titulo || urlCurta(e.url)), el("span", "url", urlCurta(e.url)));
  li.append(a);
  if (e.visitas > 1) li.append(el("span", "visitas", `${e.visitas}x`));
  const x = el("button", "remover", "×");
  x.title = "Remover do histórico";
  x.onclick = () => {
    remover(e.url);
    desenhar();
  };
  li.append(x);
  return li;
}

function desenhar() {
  const termos = filtro.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const todas = ler().filter((e) => {
    const alvo = (e.url + " " + e.titulo).toLowerCase();
    return termos.every((t) => alvo.includes(t));
  });
  lista.replaceChildren();
  if (!todas.length) {
    lista.append(el("p", "vazio", termos.length ? "Nada encontrado." : "O histórico está vazio."));
    return;
  }
  let grupo: HTMLUListElement | null = null;
  let diaAtual = "";
  for (const e of todas.slice(0, MOSTRAR)) {
    const d = dia(e.ultima);
    if (d !== diaAtual) {
      diaAtual = d;
      lista.append(el("h2", "dia", d));
      grupo = el("ul", "grupo");
      lista.append(grupo);
    }
    grupo!.append(linha(e));
  }
  if (todas.length > MOSTRAR) lista.append(el("p", "vazio", `Mais ${todas.length - MOSTRAR} entradas: use a pesquisa.`));
}

// Dois cliques para apagar tudo (sem confirm(), que trava a janela)
let confirmando = 0;
botaoLimpar.onclick = () => {
  if (Date.now() - confirmando < 3000) {
    limpar();
    confirmando = 0;
    botaoLimpar.textContent = "Limpar tudo";
    desenhar();
  } else {
    confirmando = Date.now();
    botaoLimpar.textContent = "Clique de novo para apagar";
    setTimeout(() => (botaoLimpar.textContent = "Limpar tudo"), 3000);
  }
};

filtro.oninput = desenhar;
// A barra grava visitas enquanto esta pagina esta aberta
window.addEventListener("storage", (e) => e.key === "historico" && desenhar());
desenhar();
