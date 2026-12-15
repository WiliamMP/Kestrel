// Cor da pagina para a barra do navegador se adaptar a ela: a theme-color que o site declara
// ou, sem ela, o fundo do que esta no topo da pagina (a cor ou a primeira de um degrade). Sem
// fundo nenhum, o que o navegador pinta: escuro se a pagina pede color-scheme dark. Pagina
// escurecida por filtro (invert no html ou no body) vai invertida. Manda so quando muda.
// Pagina file: nao manda nada (nem os outros scripts do navegador): o wry converte o endereco
// de quem mandou num URI http e derruba o navegador quando nao consegue.
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;
  const ctx = document.createElement("canvas").getContext("2d");

  /** Qualquer cor CSS -> #rrggbb; transparente, com alfa ou invalida -> null */
  function hex(cor) {
    if (!cor) return null;
    ctx.fillStyle = "transparent";
    ctx.fillStyle = cor; // cor invalida nao muda o fillStyle
    return /^#[0-9a-f]{6}$/.test(ctx.fillStyle) ? ctx.fillStyle : null;
  }

  /** Fundo do elemento: a cor ou, num degrade, a primeira cor dele */
  function corDe(estilo) {
    const c = hex(estilo.backgroundColor);
    if (c || !estilo.backgroundImage.includes("gradient")) return c;
    const primeira = estilo.backgroundImage.match(/rgba?\([^)]*\)/);
    return primeira ? hex(primeira[0]) : null;
  }

  /** Primeiro fundo nao transparente subindo do elemento ate o html */
  function fundo(el) {
    for (; el; el = el.parentElement) {
      const c = corDe(getComputedStyle(el));
      if (c) return c;
    }
    return null;
  }

  /** O que o navegador pinta quando o site nao pinta fundo: escuro com color-scheme dark */
  function tela() {
    let esquema = getComputedStyle(document.documentElement).colorScheme;
    if (!esquema || esquema === "normal") esquema = document.querySelector('meta[name="color-scheme"]')?.content || "";
    const escuro = /\bdark\b/.test(esquema) && (!/\blight\b/.test(esquema) || matchMedia("(prefers-color-scheme: dark)").matches);
    return escuro ? "#121212" : "#ffffff";
  }

  /** A cor como aparece, com o invert(...) do html e do body */
  function filtrada(cor) {
    for (const el of [document.documentElement, document.body]) {
      const m = /invert\(([\d.]+)(%?)\)/.exec(getComputedStyle(el).filter);
      if (!m) continue;
      const a = Math.min(1, parseFloat(m[1]) / (m[2] ? 100 : 1));
      cor = "#" + [1, 3, 5].map((i) => {
        const c = parseInt(cor.slice(i, i + 2), 16);
        return Math.round(c * (1 - a) + (255 - c) * a).toString(16).padStart(2, "0");
      }).join("");
    }
    return cor;
  }

  function temaDoSite() {
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
      if (!m.media || matchMedia(m.media).matches) return hex(m.content);
    }
    return null;
  }

  let ultima = null;
  function enviar() {
    if (document.hidden || !document.body) return;
    const topo = document.elementFromPoint(innerWidth / 2, 2);
    const cor = temaDoSite() || filtrada(fundo(topo) || fundo(document.body) || tela());
    if (cor === ultima) return;
    ultima = cor;
    window.chrome.webview.postMessage(JSON.stringify({ navegadorCor: cor }));
  }

  document.addEventListener("DOMContentLoaded", enviar);
  window.addEventListener("load", enviar);
  document.addEventListener("visibilitychange", enviar);
  // ponytail: confere a cada 1,5 s (troca de pagina sem recarregar, tema claro/escuro do site);
  // um MutationObserver so no head perderia o fundo mudando por classe no body
  setInterval(enviar, 1500);
})();
