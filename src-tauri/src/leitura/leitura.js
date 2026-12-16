// Modo leitura: o texto principal da pagina (Readability, da Mozilla) por cima da propria pagina,
// numa shadow root fechada (o CSS do site nao entra nela). Roda dentro de uma funcao junto com o
// Readability.js, com PREF ({ tema, tamanho, velocidade, voz }) vindo da barra (leitura.rs).
// Chamar de novo, Esc ou o X voltam para a pagina. Fica no proprio site: a pagina nao ganha
// acesso a nada do Kestrel. "Ouvir" le o texto em voz alta com as vozes do Windows.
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
  claro: { fundo: "#ffffff", texto: "#1d1d1f", fraco: "#6e6e73", linha: "rgba(0,0,0,.1)", link: "#0066cc", lendo: "rgba(0,102,204,.12)" },
  sepia: { fundo: "#f4ecd8", texto: "#4b3a26", fraco: "#7d6a52", linha: "rgba(75,58,38,.15)", link: "#8a4b0f", lendo: "rgba(138,75,15,.14)" },
  escuro: { fundo: "#1c1c1e", texto: "#e5e5ea", fraco: "#98989f", linha: "rgba(255,255,255,.12)", link: "#64a8ff", lendo: "rgba(100,168,255,.18)" },
};
const VELOCIDADES = [0.75, 1, 1.25, 1.5, 1.75, 2];
const pref = {
  tema: TEMAS[PREF.tema] ? PREF.tema : matchMedia("(prefers-color-scheme: dark)").matches ? "escuro" : "claro",
  tamanho: Math.min(30, Math.max(14, Number(PREF.tamanho) || 19)),
  velocidade: Math.min(3, Math.max(0.5, Number(PREF.velocidade) || 1)),
  voz: typeof PREF.voz === "string" ? PREF.voz : "",
};

const host = document.createElement("kestrel-leitura");
host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; display: block;";
const raiz = host.attachShadow({ mode: "closed" });
const estilo = document.createElement("style");
estilo.textContent = `
  :host { all: initial; }
  .fundo { position: absolute; inset: 0; overflow: auto; background: var(--fundo); color: var(--texto); outline: none;
    font: var(--tamanho)/1.65 Georgia, "Sitka Text", "Times New Roman", serif; }
  .barra { position: sticky; top: 0; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; padding: 10px 16px;
    background: var(--fundo); border-bottom: 1px solid var(--linha); font: 13px "Segoe UI", system-ui, sans-serif; z-index: 1; }
  .barra button { all: unset; cursor: pointer; min-width: 30px; height: 30px; padding: 0 8px; border-radius: 8px;
    display: inline-flex; align-items: center; justify-content: center; color: var(--texto); box-sizing: border-box; }
  .barra button:hover { background: var(--linha); }
  .barra button:focus-visible { outline: 2px solid var(--link); }
  .barra .tema { width: 30px; padding: 0; border: 1px solid var(--linha); }
  .barra .tema[aria-pressed="true"] { outline: 2px solid var(--link); outline-offset: 1px; }
  .barra .separador { width: 1px; background: var(--linha); margin: 4px 6px; }
  .barra .ouvir { display: flex; align-items: center; gap: 6px; margin-right: auto; }
  .barra .ouvir .principal { gap: 6px; padding: 0 12px; border: 1px solid var(--linha); font-weight: 600; }
  .barra .ouvir [hidden] { display: none; }
  .barra select { height: 30px; max-width: 200px; padding: 0 6px; border: 1px solid var(--linha); border-radius: 8px;
    background: var(--fundo); color: var(--texto); font: inherit; cursor: pointer; }
  .barra select:focus-visible { outline: 2px solid var(--link); }
  .texto .lendo, h1.lendo { background: var(--lendo); box-shadow: 0 0 0 6px var(--lendo); border-radius: 2px; }
  .lendo-aqui .texto :is(p, li, h2, h3, h4, h5, h6, blockquote, dd, dt, figcaption) { cursor: pointer; }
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
  // O escurecer dos sites (escuro.rs) pintaria o leitor tambem: o tema dele vale sozinho
  host.style.setProperty("color-scheme", pref.tema === "escuro" ? "dark" : "only light");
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

// ---------- Ouvir: o texto em voz alta, paragrafo por paragrafo, com as vozes do Windows ----------
// Cada paragrafo e uma fala (fala longa demais o Chromium corta). Pausar guarda a palavra em que
// parou (onboundary) e continuar fala dali. Aparece no controle de midia da barra (midia.js), que
// pausa, continua e pula de paragrafo.
const fala = window.speechSynthesis;
const lingua = String(artigo.lang || document.documentElement.lang || navigator.language || "pt-BR").toLowerCase();
const BLOCOS = "h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, figcaption, dt, dd, td, th";
const ouvir = { estado: "parado", blocos: [], indice: 0, letra: 0, atual: null, marcado: null };
const grupo = document.createElement("span");
grupo.className = "ouvir";
const botaoOuvir = botao("", "", () => (ouvir.estado === "falando" ? pausar() : ouvir.estado === "pausado" ? continuar() : comecar()), "principal");
const botaoParar = botao("■", "Parar de ouvir", () => parar());
const botaoVelocidade = botao("", "Velocidade da voz", () => {
  const i = VELOCIDADES.indexOf(pref.velocidade);
  pref.velocidade = VELOCIDADES[(i + 1) % VELOCIDADES.length];
  aplicar(true);
  if (ouvir.estado === "falando") falar();
  atualizarOuvir();
});
const escolhaVoz = document.createElement("select");
escolhaVoz.title = "Voz";
escolhaVoz.setAttribute("aria-label", "Voz");
escolhaVoz.addEventListener("change", () => {
  pref.voz = escolhaVoz.value;
  aplicar(true);
  if (ouvir.estado === "falando") falar();
});
grupo.append(botaoOuvir, botaoParar, botaoVelocidade, escolhaVoz);
barra.prepend(grupo);

/** Vozes do idioma do texto (pt-BR e pt-PT para "pt"); nenhuma, todas */
function vozes() {
  const todas = fala ? fala.getVoices() : [];
  const base = lingua.split("-")[0];
  const doIdioma = todas.filter((v) => v.lang.toLowerCase().split("-")[0] === base);
  return doIdioma.length ? doIdioma : todas;
}
function vozEscolhida() {
  const lista = vozes();
  return lista.find((v) => v.name === pref.voz) || lista.find((v) => v.lang.toLowerCase() === lingua) || lista.find((v) => v.default) || lista[0] || null;
}
/** "Microsoft Daniel - Portuguese (Brazil)" -> "Daniel · português (Brasil)" */
function nomeDaVoz(v) {
  const nome = v.name.replace(/^Microsoft /, "").replace(/ Online \(Natural\)/, " (natural)").split(" - ")[0];
  let idioma = v.lang;
  try {
    idioma = new Intl.DisplayNames([navigator.language || "pt-BR"], { type: "language" }).of(v.lang) || v.lang;
  } catch {
    /* idioma que o Intl nao conhece */
  }
  return `${nome} · ${idioma}`;
}
function mostrarVozes() {
  const lista = vozes();
  const atual = vozEscolhida();
  escolhaVoz.replaceChildren(
    ...lista.map((v) => Object.assign(document.createElement("option"), { value: v.name, textContent: nomeDaVoz(v), selected: v === atual })),
  );
  escolhaVoz.hidden = lista.length < 2;
}
fala?.addEventListener("voiceschanged", mostrarVozes);

function atualizarOuvir() {
  const parado = ouvir.estado === "parado";
  const [icone, rotulo] = ouvir.estado === "falando" ? ["❚❚", "Pausar"] : ouvir.estado === "pausado" ? ["\u25B6\uFE0E", "Continuar"] : ["\u25B6\uFE0E", "Ouvir"];
  botaoOuvir.textContent = `${icone} ${rotulo}`;
  botaoOuvir.title = parado ? "Ouvir o texto em voz alta (a partir do que está na tela)" : rotulo;
  botaoOuvir.setAttribute("aria-label", botaoOuvir.title);
  botaoParar.hidden = parado;
  botaoVelocidade.textContent = String(pref.velocidade).replace(".", ",") + "×";
  fundo.classList.toggle("lendo-aqui", !parado);
  const sessao = navigator.mediaSession;
  if (sessao) sessao.playbackState = parado ? "none" : ouvir.estado === "falando" ? "playing" : "paused";
}

/** Paragrafos (os de dentro de outro ficam: "li" com "p" dentro le o "p") */
function blocos() {
  return [corpo.querySelector("h1"), ...texto.querySelectorAll(BLOCOS)].filter((el) => el && !el.querySelector(BLOCOS) && el.textContent.trim());
}
function marcar(el) {
  ouvir.marcado?.classList.remove("lendo");
  ouvir.marcado = el;
  if (!el) return;
  el.classList.add("lendo");
  const r = el.getBoundingClientRect();
  if (r.top < barra.getBoundingClientRect().bottom || r.bottom > innerHeight) el.scrollIntoView({ block: "center", behavior: "smooth" });
}
function falar() {
  const el = ouvir.blocos[ouvir.indice];
  if (!el) return parar();
  const frase = el.textContent.replace(/\s+/g, " ").trim();
  const base = ouvir.letra < frase.length ? ouvir.letra : 0;
  const u = new SpeechSynthesisUtterance(frase.slice(base));
  const voz = vozEscolhida();
  if (voz) u.voice = voz;
  u.lang = voz ? voz.lang : lingua;
  u.rate = pref.velocidade;
  u.onboundary = (e) => ouvir.atual === u && (ouvir.letra = base + e.charIndex);
  u.onend = () => {
    if (ouvir.atual !== u || ouvir.estado !== "falando") return;
    ouvir.indice++;
    ouvir.letra = 0;
    falar();
  };
  u.onerror = (e) => ouvir.atual === u && e.error !== "interrupted" && e.error !== "canceled" && parar();
  ouvir.atual = u;
  marcar(el);
  fala.cancel();
  fala.speak(u);
}
function comecar(daqui) {
  if (!fala) return;
  ouvir.blocos = blocos();
  // A partir do primeiro paragrafo que aparece na tela (ou do clicado)
  const topo = barra.getBoundingClientRect().bottom;
  const i = daqui ? ouvir.blocos.indexOf(daqui) : ouvir.blocos.findIndex((el) => el.getBoundingClientRect().bottom > topo + 4);
  ouvir.indice = Math.max(0, i);
  ouvir.letra = 0;
  ouvir.estado = "falando";
  sessaoMidia(true);
  falar();
  atualizarOuvir();
}
function pausar() {
  if (ouvir.estado !== "falando") return;
  ouvir.estado = "pausado";
  ouvir.atual = null;
  fala.cancel();
  atualizarOuvir();
}
function continuar() {
  if (ouvir.estado === "parado") return comecar();
  ouvir.estado = "falando";
  falar();
  atualizarOuvir();
}
function pular(n) {
  if (ouvir.estado === "parado") return;
  ouvir.indice = Math.min(ouvir.blocos.length - 1, Math.max(0, ouvir.indice + n));
  ouvir.letra = 0;
  if (ouvir.estado === "falando") falar();
  else marcar(ouvir.blocos[ouvir.indice]);
}
function parar() {
  const estava = ouvir.estado !== "parado";
  ouvir.estado = "parado";
  ouvir.atual = null;
  fala?.cancel();
  marcar(null);
  if (estava) sessaoMidia(false);
  atualizarOuvir();
}
/** Controle de midia da barra e teclas de midia do teclado */
function sessaoMidia(ligar) {
  const sessao = navigator.mediaSession;
  if (!sessao) return;
  const acoes = { play: continuar, pause: pausar, stop: parar, nexttrack: () => pular(1), previoustrack: () => pular(-1) };
  try {
    for (const [acao, f] of Object.entries(acoes)) sessao.setActionHandler(acao, ligar ? f : null);
    sessao.metadata = ligar ? new MediaMetadata({ title: artigo.title || document.title, artist: `Lendo em voz alta · ${artigo.siteName || location.hostname}` }) : null;
  } catch {
    /* acao que este WebView2 nao conhece */
  }
}
// Lendo: clicar num paragrafo continua dali (link continua sendo link)
fundo.addEventListener("click", (e) => {
  if (ouvir.estado === "parado" || e.target.closest("a, button, select")) return;
  const el = ouvir.blocos.find((b) => b.contains(e.target));
  if (el) comecar(el);
});
if (!fala) grupo.hidden = true;
mostrarVozes();
atualizarOuvir();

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
  parar();
  fala?.removeEventListener("voiceschanged", mostrarVozes);
  removeEventListener("pagehide", parar);
  removeEventListener("keydown", tecla, true);
  host.remove();
  document.documentElement.style.overflow = rolagem;
  delete window.__kestrelLeitura;
  avisar({ navegadorLendo: false });
}
addEventListener("keydown", tecla, true);
addEventListener("pagehide", parar);
window.__kestrelLeitura = { fechar };
document.documentElement.append(host);
fundo.focus();
avisar({ navegadorLendo: true });
return "abriu";
