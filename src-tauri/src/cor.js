// Cor da pagina para a barra do navegador se adaptar a ela: a theme-color que o site declara
// ou, sem ela, o fundo do que esta no topo da pagina. Manda so quando muda.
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

  /** Primeiro fundo nao transparente subindo do elemento ate o html */
  function fundo(el) {
    for (; el; el = el.parentElement) {
      const c = hex(getComputedStyle(el).backgroundColor);
      if (c) return c;
    }
    return null;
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
    const cor = temaDoSite() || fundo(topo) || fundo(document.body) || "#ffffff";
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
