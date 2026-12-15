// Modo leitura: o texto principal da pagina (Readability, da Mozilla) por cima da propria pagina,
// numa shadow root fechada (o CSS do site nao entra nela). Roda dentro de uma funcao junto com o
// Readability.js, com PREF ({ tema, tamanho }) vindo da barra (leitura.rs). Chamar de novo, Esc
// ou o X voltam para a pagina. Fica no proprio site: a pagina nao ganha acesso a nada do Kestrel.
const avisar = (msg) => window.chrome?.webview?.postMessage(JSON.stringify(msg));
if (window.__kestrelLeitura) {
  window.__kestrelLeitura.fechar();
  return "fechou";
}

let artigo = null;
try {
  // serializer: devolve o elemento em vez de HTML (nada passa por innerHTML)
  artigo = new Readability(document.cloneNode(true), { serializer: (el) => el }).parse();
} catch {
  artigo = null;
}
if (!artigo || !artigo.content || !artigo.textContent || artigo.textContent.trim().length < 200) {
  avisar({ navegadorLegivel: false }); // a barra tira o botao do livro
  return "sem-artigo";
}

const TEMAS = {
  claro: { fundo: "#ffffff", texto: "#1d1d1f", fraco: "#6e6e73", linha: "rgba(0,0,0,.1)", link: "#0066cc" },
  sepia: { fundo: "#f4ecd8", texto: "#4b3a26", fraco: "#7d6a52", linha: "rgba(75,58,38,.15)", link: "#8a4b0f" },
  escuro: { fundo: "#1c1c1e", texto: "#e5e5ea", fraco: "#98989f", linha: "rgba(255,255,255,.12)", link: "#64a8ff" },
};
const pref = {
  tema: TEMAS[PREF.tema] ? PREF.tema : matchMedia("(prefers-color-scheme: dark)").matches ? "escuro" : "claro",
  tamanho: Math.min(30, Math.max(14, Number(PREF.tamanho) || 19)),
};

const host = document.createElement("kestrel-leitura");
host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; display: block;";
const raiz = host.attachShadow({ mode: "closed" });
const estilo = document.createElement("style");
estilo.textContent = `
  :host { all: initial; }
  .fundo { position: absolute; inset: 0; overflow: auto; background: var(--fundo); color: var(--texto); outline: none;
    font: var(--tamanho)/1.65 Georgia, "Sitka Text", "Times New Roman", serif; }
  .barra { position: sticky; top: 0; display: flex; justify-content: flex-end; gap: 6px; padding: 10px 16px;
    background: var(--fundo); border-bottom: 1px solid var(--linha); font: 13px "Segoe UI", system-ui, sans-serif; z-index: 1; }
  .barra button { all: unset; cursor: pointer; min-width: 30px; height: 30px; padding: 0 8px; border-radius: 8px;
    display: inline-flex; align-items: center; justify-content: center; color: var(--texto); box-sizing: border-box; }
  .barra button:hover { background: var(--linha); }
  .barra button:focus-visible { outline: 2px solid var(--link); }
  .barra .tema { width: 30px; padding: 0; border: 1px solid var(--linha); }
  .barra .tema[aria-pressed="true"] { outline: 2px solid var(--link); outline-offset: 1px; }
  .barra .separador { width: 1px; background: var(--linha); margin: 4px 6px; }
  article { max-width: 680px; margin: 0 auto; padding: 32px 24px 96px; }
  .site { color: var(--fraco); font: 13px "Segoe UI", system-ui, sans-serif; text-transform: uppercase; letter-spacing: .04em; }
  h1 { font-size: 1.9em; line-height: 1.2; margin: 8px 0 12px; }
  .info { color: var(--fraco); font: 14px "Segoe UI", system-ui, sans-serif; margin-bottom: 28px;
    padding-bottom: 20px; border-bottom: 1px solid var(--linha); }
  .texto { overflow-wrap: break-word; }
  .texto img, .texto video, .texto iframe, .texto svg { max-width: 100%; height: auto; }
  .texto figure { margin: 1.5em 0; }
  .texto figcaption { color: var(--fraco); font-size: .8em; }
  .texto a { color: var(--link); }
  .texto pre, .texto code { font-family: "Cascadia Mono", Consolas, monospace; font-size: .85em; }
  .texto pre { overflow: auto; padding: 12px; border-radius: 8px; background: var(--linha); }
  .texto blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid var(--linha); color: var(--fraco); }
  .texto table { border-collapse: collapse; display: block; overflow: auto; }
  .texto td, .texto th { border: 1px solid var(--linha); padding: 4px 8px; }
  .texto h2, .texto h3, .texto h4 { line-height: 1.3; }
`;

const fundo = document.createElement("div");
fundo.className = "fundo";
fundo.tabIndex = -1;
const barra = document.createElement("div");
barra.className = "barra";
const botao = (texto, titulo, acao, classe) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = texto;
  b.title = titulo;
  b.setAttribute("aria-label", titulo);
  if (classe) b.className = classe;
  b.addEventListener("click", acao);
  barra.append(b);
  return b;
};
const temas = {};
function aplicar(guardar) {
  const t = TEMAS[pref.tema];
  for (const [k, v] of Object.entries(t)) fundo.style.setProperty("--" + k, v);
  fundo.style.setProperty("--tamanho", pref.tamanho + "px");
  for (const [nome, b] of Object.entries(temas)) b.setAttribute("aria-pressed", String(nome === pref.tema));
  if (guardar) avisar({ navegadorLeituraPref: pref });
}
botao("A−", "Letra menor", () => ((pref.tamanho = Math.max(14, pref.tamanho - 1)), aplicar(true)));
botao("A+", "Letra maior", () => ((pref.tamanho = Math.min(30, pref.tamanho + 1)), aplicar(true)));
barra.append(Object.assign(document.createElement("span"), { className: "separador" }));
for (const [nome, rotulo] of [["claro", "Claro"], ["sepia", "Sépia"], ["escuro", "Escuro"]]) {
  temas[nome] = botao("", "Tema " + rotulo, () => ((pref.tema = nome), aplicar(true)), "tema");
  temas[nome].style.background = TEMAS[nome].fundo;
}
barra.append(Object.assign(document.createElement("span"), { className: "separador" }));
botao("✕", "Sair do modo leitura (Esc)", () => fechar());

const corpo = document.createElement("article");
if (artigo.siteName) corpo.append(Object.assign(document.createElement("div"), { className: "site", textContent: artigo.siteName }));
corpo.append(Object.assign(document.createElement("h1"), { textContent: artigo.title || document.title }));
const palavras = artigo.textContent.trim().split(/\s+/).length;
const minutos = Math.max(1, Math.round(palavras / 230));
const info = [artigo.byline, `${minutos} min de leitura`].filter(Boolean).join(" · ");
corpo.append(Object.assign(document.createElement("div"), { className: "info", textContent: info }));
const texto = document.createElement("div");
texto.className = "texto";
texto.append(document.importNode(artigo.content, true));
corpo.append(texto);
fundo.append(barra, corpo);
raiz.append(estilo, fundo);
aplicar(false);

// A pagina por baixo para de rolar enquanto o modo leitura esta aberto
const rolagem = document.documentElement.style.overflow;
document.documentElement.style.overflow = "hidden";
const tecla = (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    fechar();
  }
};
function fechar() {
  removeEventListener("keydown", tecla, true);
  host.remove();
  document.documentElement.style.overflow = rolagem;
  delete window.__kestrelLeitura;
  avisar({ navegadorLendo: false });
}
addEventListener("keydown", tecla, true);
window.__kestrelLeitura = { fechar };
document.documentElement.append(host);
fundo.focus();
avisar({ navegadorLendo: true });
return "abriu";
