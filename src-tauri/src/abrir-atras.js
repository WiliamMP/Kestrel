// Clique do meio ou Ctrl+clique num link: a aba nova abre atras, sem ir para ela, como no Chrome.
// O WebView2 nao conta como o link foi aberto, entao a pagina avisa antes. O aviso so faz uma aba
// que o proprio WebView2 ja ia abrir (janela_nova no main.rs) ficar atras, logo em seguida: uma
// pagina que mande o aviso sozinha nao abre nada. Com Shift a aba vai para a frente (Chrome).
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;
  const webview = window.chrome.webview;
  const enviar = webview.postMessage.bind(webview);
  const ehLink = (el) => el instanceof Element && (el.localName === "a" || el.localName === "area") && el.hasAttribute("href");
  function avisar(e) {
    if (!e.shiftKey && !e.altKey && e.composedPath().some(ehLink)) enviar('{"navegadorAtras":1}');
  }
  addEventListener("auxclick", (e) => e.button === 1 && avisar(e), true);
  addEventListener("click", (e) => e.button === 0 && (e.ctrlKey || e.metaKey) && avisar(e), true);
})();
