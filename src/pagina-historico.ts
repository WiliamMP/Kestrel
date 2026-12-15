// Pagina de historico (Ctrl+H): a linha do tempo, cada visita por dia e hora (linha-do-tempo.ts,
// IndexedDB da origem do app). Abre numa aba, na origem do app: le o mesmo lugar que a barra grava.
// Titulo e URL vem de sites quaisquer: so textContent, nunca innerHTML.
import "./links-do-app.ts";
import * as H from "./historico.ts";
import * as LT from "./linha-do-tempo.ts";

/** Visitas por vez (mais no botao "Mostrar mais") */
const PAGINA = 300;
/** Pesquisa: as visitas mais novas que combinam, ate esse tanto */
const MAX_BUSCA = 500;
const lista = document.getElementById("lista")!;
const filtro = document.getElementById("filtro") as HTMLInputElement;
const botaoLimpar = document.getElementById("limpar") as HTMLButtonElement;

let visitas: LT.Visita[] = [];
/** Nao ha mais visitas para tras (ou a pesquisa ja trouxe tudo que cabe) */
let acabou = false;
/** Cada carregamento tem um numero: resposta de um pedido velho (digitou de novo) e ignorada */
let pedido = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe: string, texto = "") {
  const e = document.createElement(tag);
  e.className = classe;
  e.textContent = texto;
  return e;
}

const termos = () => filtro.value.trim().toLowerCase().split(/\s+/).filter(Boolean);

function linha(v: LT.Visita) {
  const li = el("li", "item");
  li.append(el("span", "hora", new Date(v.quando).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })));
  const a = el("a", "link");
  a.href = v.url;
  a.title = v.url;
  a.append(el("span", "titulo", v.titulo || H.urlCurta(v.url)), el("span", "url", H.urlCurta(v.url)));
  li.append(a);
  const x = el("button", "remover", "×");
  x.title = "Remover esta visita do histórico";
  x.setAttribute("aria-label", `Remover a visita a ${v.titulo || H.urlCurta(v.url)}`);
  x.onclick = async () => {
    // Era a ultima visita do endereco: ele sai tambem das sugestoes da barra
    if ((await LT.removerVisita(v)) === 0) H.remover(v.url);
    visitas = visitas.filter((o) => o.id !== v.id);
    desenhar();
  };
  li.append(x);
  return li;
}

function desenhar() {
  lista.replaceChildren();
  const buscando = termos().length > 0;
  if (!visitas.length) {
    lista.append(el("p", "vazio", buscando ? "Nada encontrado." : "O histórico está vazio."));
    return;
  }
  for (const g of LT.porDia(visitas, Date.now())) {
    lista.append(el("h2", "dia", g.dia));
    const ul = el("ul", "grupo");
    ul.append(...g.visitas.map(linha));
    lista.append(ul);
  }
  if (buscando && visitas.length >= MAX_BUSCA) {
    lista.append(el("p", "vazio", `Mostrando as ${MAX_BUSCA} visitas mais recentes: use mais palavras para achar as antigas.`));
  } else if (!acabou) {
    const mais = el("button", "mais", "Mostrar mais");
    mais.type = "button";
    mais.onclick = () => carregar(false);
    lista.append(mais);
  }
  lista.append(el("p", "rodape", `O histórico guarda cada visita dos últimos ${LT.DIAS} dias.`));
}

/** `recomecar`: do comeco (pesquisa nova, a barra gravou); senao, a proxima leva para tras */
async function carregar(recomecar: boolean) {
  const meu = ++pedido;
  const t = termos();
  let novas: LT.Visita[];
  if (t.length) {
    novas = await LT.buscar(t, MAX_BUSCA);
    acabou = true;
  } else if (recomecar) {
    // A barra gravou: recarrega o mesmo tanto que ja estava na tela
    novas = await LT.listar(Infinity, Math.max(PAGINA, visitas.length));
    acabou = novas.length < Math.max(PAGINA, visitas.length);
  } else {
    const ultima = visitas.at(-1)?.quando ?? Infinity;
    const mais = await LT.listar(ultima, PAGINA, new Set(visitas.map((v) => v.id)));
    novas = [...visitas, ...mais];
    acabou = mais.length < PAGINA;
  }
  if (meu !== pedido) return;
  visitas = novas;
  desenhar();
}

// Dois cliques para apagar tudo (sem confirm(), que trava a janela)
let confirmando = 0;
botaoLimpar.onclick = async () => {
  if (Date.now() - confirmando < 3000) {
    confirmando = 0;
    botaoLimpar.textContent = "Limpar tudo";
    await LT.limpar();
    H.limpar();
    carregar(true);
  } else {
    confirmando = Date.now();
    botaoLimpar.textContent = "Clique de novo para apagar";
    setTimeout(() => (botaoLimpar.textContent = "Limpar tudo"), 3000);
  }
};

filtro.oninput = () => carregar(true);
// A barra grava a visita no resumo (localStorage) junto com a linha do tempo: o evento storage avisa
window.addEventListener("storage", (e) => e.key === "historico" && setTimeout(() => carregar(true), 300));
// A barra semeia ao abrir; se esta pagina abrir antes (sessao restaurada), semeia daqui
LT.semear(H.ler())
  .catch(() => {})
  .then(() => carregar(true));
