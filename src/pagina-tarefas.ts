// Janela Gerenciador de tarefas (Shift+Esc): a lista vem do Rust (tarefas.rs) a cada 1,5 s.
// Titulos de aba e nomes de extensao vem das paginas: so textContent.
import { invoke } from "@tauri-apps/api/core";
import "./folha.ts"; // abre por cima do site, com X e Esc
import * as Tf from "./tarefas.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const linhas = $<HTMLDivElement>("linhas");
const total = $<HTMLSpanElement>("total");
const encerrar = $<HTMLButtonElement>("encerrar");
const aviso = $<HTMLParagraphElement>("aviso");
const cabecas = [...document.querySelectorAll<HTMLButtonElement>(".cabeca .coluna")];

let lista: Tf.Tarefa[] = [];
let ordem: Tf.Ordem = { coluna: "memoria", desc: true };
let escolhido: number | null = null;

function avisar(texto: string) {
  aviso.textContent = texto;
  aviso.hidden = !texto;
}

function celula(classe: string, texto: string) {
  const c = document.createElement("div");
  c.className = "celula " + classe;
  c.setAttribute("role", "gridcell");
  c.textContent = texto;
  return c;
}

function linhaDe(t: Tf.Tarefa) {
  const l = document.createElement("div");
  l.className = "linha";
  l.setAttribute("role", "row");
  l.tabIndex = -1;
  l.dataset.pid = String(t.pid);
  l.setAttribute("aria-selected", String(t.pid === escolhido));
  const { etiqueta, nome, detalhe } = Tf.descrever(t);
  const n = celula("nome", "");
  if (etiqueta) n.append(Object.assign(document.createElement("span"), { className: "etiqueta", textContent: etiqueta }));
  const texto = Object.assign(document.createElement("span"), { className: "texto", textContent: nome });
  if (detalhe) texto.append(" ", Object.assign(document.createElement("small"), { textContent: detalhe }));
  n.append(texto);
  n.title = Tf.dica(t);
  const cpu = celula("numero", Tf.porcento(t.cpu));
  if (t.cpu >= 25) cpu.classList.add("cpu-alto");
  l.append(n, celula("numero", Tf.mb(t.memoriaMb)), cpu, celula("numero pid", String(t.pid)));
  l.onclick = () => escolher(t.pid);
  // Clique duplo numa aba: vai para ela
  l.ondblclick = () => {
    if (t.abas.length) invoke("ir_para_tarefa", { aba: t.abas[0] }).catch((e) => avisar(String(e)));
  };
  return l;
}

function escolher(pid: number | null) {
  escolhido = pid;
  for (const l of linhas.children) (l as HTMLElement).setAttribute("aria-selected", String(Number((l as HTMLElement).dataset.pid) === pid));
  const t = lista.find((x) => x.pid === pid);
  encerrar.disabled = !t?.encerravel;
  encerrar.title = t && !t.encerravel ? "Só dá para encerrar o processo de uma página ou extensão" : "";
}

function mostrar() {
  const ordenada = Tf.ordenar(lista, ordem);
  // A linha com o foco continua com ele depois de redesenhar
  const comFoco = (document.activeElement as HTMLElement | null)?.dataset?.pid;
  linhas.replaceChildren(...ordenada.map(linhaDe));
  // Tab entra na lista pela linha escolhida (ou pela primeira)
  const entrada = linhas.querySelector<HTMLElement>('[aria-selected="true"]') ?? (linhas.firstElementChild as HTMLElement | null);
  if (entrada) entrada.tabIndex = 0;
  if (comFoco) linhas.querySelector<HTMLElement>(`[data-pid="${CSS.escape(comFoco)}"]`)?.focus();
  for (const c of cabecas) {
    if (c.dataset.ordem === ordem.coluna) c.setAttribute("aria-sort", ordem.desc ? "descending" : "ascending");
    else c.removeAttribute("aria-sort");
  }
  const soma = lista.reduce((s, t) => s + t.memoriaMb, 0);
  const cpu = lista.reduce((s, t) => s + t.cpu, 0);
  total.textContent = `Total: ${Tf.mb(soma)} de memória · ${Tf.porcento(cpu)} do processador`;
  if (escolhido !== null && !lista.some((t) => t.pid === escolhido)) escolher(null);
  else escolher(escolhido);
}

async function atualizar() {
  if (document.hidden) return;
  try {
    lista = await invoke<Tf.Tarefa[]>("tarefas");
    avisar("");
    mostrar();
  } catch (e) {
    avisar(`Não deu para ler os processos: ${e}`);
  }
}

for (const c of cabecas)
  c.onclick = () => {
    const coluna = c.dataset.ordem as Tf.Ordem["coluna"];
    // Numeros comecam do maior; o nome, de A a Z
    ordem = ordem.coluna === coluna ? { coluna, desc: !ordem.desc } : { coluna, desc: coluna !== "nome" };
    mostrar();
  };

encerrar.onclick = async () => {
  const t = lista.find((x) => x.pid === escolhido);
  if (!t?.encerravel) return;
  try {
    await invoke("encerrar_tarefa", { pid: t.pid });
    escolher(null);
    setTimeout(atualizar, 300);
  } catch (e) {
    avisar(`Não deu para encerrar: ${e}`);
  }
};

// Setas mudam a linha escolhida; Delete encerra
linhas.addEventListener("keydown", (e) => {
  const todas = [...linhas.children] as HTMLElement[];
  const i = todas.findIndex((l) => Number(l.dataset.pid) === escolhido);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const alvo = todas[Math.max(0, Math.min(todas.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (alvo) {
      escolher(Number(alvo.dataset.pid));
      alvo.focus();
    }
  } else if (e.key === "Delete" && !encerrar.disabled) encerrar.click();
  else if (e.key === "Enter" && i >= 0) todas[i].dispatchEvent(new MouseEvent("dblclick"));
});
linhas.addEventListener("focusin", (e) => {
  const pid = (e.target as HTMLElement).dataset?.pid;
  if (pid) escolher(Number(pid));
});
document.addEventListener("visibilitychange", () => void atualizar());

void atualizar();
// A primeira medida do processador precisa de duas amostras
setTimeout(atualizar, 500);
setInterval(atualizar, 1500);
