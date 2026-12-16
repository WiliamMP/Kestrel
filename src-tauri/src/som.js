// "Video com som so depois de um clique" (Configuracoes > Privacidade; escuro.rs): video ou musica
// com som so toca depois de a pessoa clicar ou teclar neste documento, como no Chrome. Sem som
// toca. A regra do Chromium (--autoplay-policy) sozinha nao segura: no WebView2 a pagina nova ja
// nasce com a "ativacao do usuario" ligada. Roda em todos os frames: o video de um iframe precisa
// de clique nele.
(function () {
  if (window.__kestrelSom) return;
  window.__kestrelSom = true;
  let tocou = false;
  const comSom = (m) => !m.muted && m.volume > 0;
  const proto = HTMLMediaElement.prototype;
  const tocar = proto.play;
  const pausar = proto.pause;
  const observador = new MutationObserver((lista) => {
    for (const r of lista)
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n instanceof HTMLMediaElement) segurar(n);
        else if (n.firstElementChild) n.querySelectorAll("video[autoplay],audio[autoplay]").forEach(segurar);
      }
  });
  // Autoplay do HTML: tira antes de carregar (sem chiado de inicio); o resto o "play" pega
  function segurar(m) {
    if (!tocou && m.autoplay && comSom(m)) m.autoplay = false;
  }
  function marcar(e) {
    if (!e.isTrusted || tocou) return;
    tocou = true;
    observador.disconnect();
  }
  for (const t of ["pointerdown", "mousedown", "keydown", "touchend"]) addEventListener(t, marcar, true);
  proto.play = function () {
    if (!tocou && comSom(this))
      return Promise.reject(new DOMException("play() failed because the user didn't interact with the document first.", "NotAllowedError"));
    return tocar.apply(this, arguments);
  };
  // Qualquer outro caminho (autoplay, video mudo que liga o som sozinho): pausa
  const barrar = (e) => {
    const m = e.target;
    if (!tocou && m instanceof HTMLMediaElement && !m.paused && comSom(m)) pausar.call(m);
  };
  for (const t of ["play", "playing", "volumechange"]) addEventListener(t, barrar, true);
  observador.observe(document, { childList: true, subtree: true });
})();
