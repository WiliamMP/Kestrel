// Bloqueio de pop-ups (popups.rs): a pagina avisa o Kestrel quando a pessoa clica ou tecla nela.
// O "veio de um clique" do WebView2 sozinho nao basta: logo depois de a aba carregar uma pagina ou
// ganhar o foco ele diz que sim, e o pop-up que o site abre ao carregar passaria. O aviso leva uma
// senha da sessao (o Kestrel troca __SENHA__ ao por o script): uma pagina que mande o aviso sozinha
// nao sabe a senha, que so existe aqui dentro.
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview) return;
  const webview = window.chrome.webview;
  const enviar = webview.postMessage.bind(webview);
  const aviso = '{"navegadorToque":"__SENHA__"}';
  const agora = performance.now.bind(performance);
  let ultimo = -1e9;
  function tocou() {
    const t = agora();
    if (t - ultimo < 250) return;
    ultimo = t;
    enviar(aviso);
  }
  const confiavel = (e) => e.isTrusted && tocou();
  for (const tipo of ["pointerdown", "mousedown", "pointerup", "touchend", "keydown", "click"]) addEventListener(tipo, confiavel, true);
  // Clique dentro de um iframe (anuncio, video incorporado): a pagina so ve o foco indo para ele; a
  // ativacao do clique sobe do iframe para a pagina (Chromium), entao ela confirma o clique
  addEventListener(
    "blur",
    (e) => {
      const ativo = document.activeElement;
      if (e.isTrusted && e.target === window && ativo && ativo.localName === "iframe" && navigator.userActivation && navigator.userActivation.isActive) tocou();
    },
    true,
  );
})();
