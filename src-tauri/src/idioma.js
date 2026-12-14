// Idioma da pagina (lang do <html>): a barra oferece a traducao e a aba que esta traduzindo
// traduz a pagina nova sozinha (traducao.rs). Manda so quando muda.
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;
  let ultimo = null;
  function enviar() {
    const lang = (document.documentElement.lang || "").trim();
    if (lang === ultimo) return;
    ultimo = lang;
    window.chrome.webview.postMessage(JSON.stringify({ navegadorIdioma: lang }));
  }
  document.addEventListener("DOMContentLoaded", () => {
    enviar();
    // SPA troca o lang sem recarregar
    new MutationObserver(enviar).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  });
})();
