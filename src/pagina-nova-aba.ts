// Pagina de nova aba: favoritos (sem pasta em blocos, o resto por pasta), os mais visitados e as
// abas abertas nos outros computadores (sincronizacao).
// Roda numa aba, na origem do app: le o mesmo localStorage da barra. Titulos vem de sites
// quaisquer: so textContent, nunca innerHTML.
import "./links-do-app.ts";
import * as C from "./config.ts";
import { resolverEndereco, usarAtalhos, usarBusca } from "./endereco.ts";
import * as F from "./favoritos.ts";
import * as H from "./historico.ts";
import { monograma, site } from "./monograma.ts";
import { CHAVE_ABAS, lerAbasDeOutros } from "./sincronia.ts";

const grade = document.getElementById("favoritos")!;
const pastas = document.getElementById("pastas")!;
const visitados = document.getElementById("visitados")!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe: string, texto = "") {
  const e = document.createElement(tag);
  e.className = classe;
  e.textContent = texto;
  return e;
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
  if (!favs.length)
    grade.append(el("p", "vazio", "Nenhum favorito ainda. Clique na estrela da barra de endereço para guardar o site aberto, ou importe em Organizar."));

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

  // Um grupo por computador, aberto, com o nome e as abas
  const computadores = lerAbasDeOutros().filter((o) => o.abas.length);
  document.getElementById("secao-outros")!.hidden = !computadores.length;
  document.getElementById("outros")!.replaceChildren(
    ...computadores.map((o) => {
      const d = el("details", "pasta");
      d.open = true;
      d.append(el("summary", "", `${o.nome} (${o.abas.length})`));
      const ul = el("ul", "");
      for (const a of o.abas) {
        const li = el("li", "");
        const link = el("a", "", a.titulo || site(a.url));
        link.href = a.url;
        link.title = a.url;
        li.append(link, el("span", "site", site(a.url)));
        ul.append(li);
      }
      d.append(ul);
      return d;
    }),
  );
}

// Campo "Para onde vamos?": endereco ou pesquisa (no mecanismo das Configuracoes). Quem abre
// e a barra, como nos links (links-do-app.ts); Ctrl+Enter abre numa aba nova.
const busca = document.getElementById("busca") as HTMLFormElement;
const destino = document.getElementById("destino") as HTMLInputElement;
let novaAba = false;
destino.addEventListener("keydown", (e) => (novaAba = e.key === "Enter" && (e.ctrlKey || e.shiftKey)));
busca.onsubmit = (e) => {
  e.preventDefault();
  const config = C.ler(localStorage.getItem(C.CHAVE));
  usarBusca(config.busca);
  usarAtalhos(config.atalhosBusca);
  const url = resolverEndereco(destino.value);
  const webview = (window as unknown as { chrome?: { webview?: { postMessage(m: string): void } } }).chrome?.webview;
  if (!url || !webview) return;
  webview.postMessage(JSON.stringify({ navegadorAbrir: url, novaAba }));
  if (novaAba) destino.value = "";
};

// A estrela da barra grava enquanto esta pagina esta aberta
window.addEventListener("storage", (e) => (e.key === "favoritos" || e.key === "historico" || e.key === CHAVE_ABAS) && desenhar());
desenhar();
