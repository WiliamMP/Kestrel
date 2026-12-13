// Pagina de nova aba: favoritos (sem pasta em blocos, o resto por pasta) e os mais visitados.
// Roda numa aba, na origem do app: le o mesmo localStorage da barra. Titulos vem de sites
// quaisquer: so textContent, nunca innerHTML.
import "./links-do-app.ts";
import * as C from "./config.ts";
import { resolverEndereco, usarBusca } from "./endereco.ts";
import * as F from "./favoritos.ts";
import * as H from "./historico.ts";
import "./pagina-nova-aba.css";

const grade = document.getElementById("favoritos")!;
const pastas = document.getElementById("pastas")!;
const visitados = document.getElementById("visitados")!;
const arquivo = document.getElementById("arquivo") as HTMLInputElement;
const aviso = document.getElementById("aviso")!;

const CORES = ["#007aff", "#5856d6", "#af52de", "#ff2d55", "#ff9500", "#34c759", "#30b0c7", "#8e8e93"];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe: string, texto = "") {
  const e = document.createElement(tag);
  e.className = classe;
  e.textContent = texto;
  return e;
}

function site(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Quadrado com a inicial do site, cor fixa por site (sem buscar favicon fora). */
function monograma(url: string) {
  const s = site(url);
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const m = el("span", "monograma", (s.match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase());
  m.style.background = CORES[h % CORES.length];
  return m;
}

function tirar(f: F.Favorito) {
  const b = el("button", "tirar", "×");
  b.type = "button";
  b.title = "Tirar dos favoritos";
  b.setAttribute("aria-label", `Tirar ${f.titulo} dos favoritos`);
  b.onclick = () => {
    F.remover(f.url);
    desenhar();
  };
  return b;
}

function bloco(url: string, titulo: string, f?: F.Favorito) {
  const d = el("div", "bloco");
  const a = el("a", "link-bloco");
  a.href = url;
  a.title = url;
  a.append(monograma(url), el("span", "nome", titulo || site(url)));
  d.append(a);
  if (f) d.append(tirar(f));
  return d;
}

function desenhar() {
  const favs = F.ler();
  const soltos = favs.filter((f) => !f.pasta);
  grade.replaceChildren(...soltos.map((f) => bloco(f.url, f.titulo, f)));
  if (!favs.length) grade.append(el("p", "vazio", "Nenhum favorito ainda. Clique na estrela da barra de endereço para guardar o site aberto."));

  const porPasta = new Map<string, F.Favorito[]>();
  for (const f of favs) if (f.pasta) porPasta.set(f.pasta, [...(porPasta.get(f.pasta) ?? []), f]);
  pastas.replaceChildren(
    ...[...porPasta].map(([nome, lista]) => {
      const d = el("details", "pasta");
      d.append(el("summary", "", `${nome} (${lista.length})`));
      const ul = el("ul", "");
      for (const f of lista) {
        const li = el("li", "");
        const a = el("a", "", f.titulo);
        a.href = f.url;
        a.title = f.url;
        li.append(a, el("span", "site", site(f.url)), tirar(f));
        ul.append(li);
      }
      d.append(ul);
      return d;
    }),
  );

  const top = H.ler()
    .filter((e) => H.guardavel(e.url))
    .sort((a, b) => b.visitas - a.visitas)
    .slice(0, 8);
  visitados.replaceChildren(...top.map((e) => bloco(e.url, e.titulo)));
  document.getElementById("secao-visitados")!.hidden = !top.length;
}

arquivo.onchange = async () => {
  const f = arquivo.files?.[0];
  if (!f) return;
  const lidos = F.lerHtmlChrome(await f.text());
  const entraram = F.importar(lidos);
  aviso.textContent = lidos.length
    ? `${entraram} favorito(s) importado(s)${lidos.length > entraram ? `, ${lidos.length - entraram} já existia(m)` : ""}.`
    : "Esse arquivo não tem favoritos do Chrome.";
  arquivo.value = "";
  desenhar();
};

// Campo "Para onde vamos?": endereco ou pesquisa (no mecanismo das Configuracoes). Quem abre
// e a barra, como nos links (links-do-app.ts); Ctrl+Enter abre numa aba nova.
const busca = document.getElementById("busca") as HTMLFormElement;
const destino = document.getElementById("destino") as HTMLInputElement;
let novaAba = false;
destino.addEventListener("keydown", (e) => (novaAba = e.key === "Enter" && (e.ctrlKey || e.shiftKey)));
busca.onsubmit = (e) => {
  e.preventDefault();
  usarBusca(C.ler(localStorage.getItem(C.CHAVE)).busca);
  const url = resolverEndereco(destino.value);
  const webview = (window as unknown as { chrome?: { webview?: { postMessage(m: string): void } } }).chrome?.webview;
  if (!url || !webview) return;
  webview.postMessage(JSON.stringify({ navegadorAbrir: url, novaAba }));
  if (novaAba) destino.value = "";
};

// A estrela da barra grava enquanto esta pagina esta aberta
window.addEventListener("storage", (e) => (e.key === "favoritos" || e.key === "historico") && desenhar());
desenhar();
