// Video tocando na pagina: a barra mostra o botao de picture-in-picture (pip.rs). Os eventos de
// midia nao sobem, mas passam pelo document na captura. So o frame de cima; manda so quando muda.
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;
  let ultimo = "";
  const ver = () => {
    const pip = !!document.pictureInPictureElement;
    const tocando = [...document.querySelectorAll("video")].some((v) => !v.paused && !v.ended && v.readyState > 2);
    const estado = JSON.stringify({ navegadorVideo: tocando || pip, navegadorPip: pip });
    if (estado === ultimo) return;
    ultimo = estado;
    window.chrome.webview.postMessage(estado);
  };
  for (const e of ["play", "playing", "pause", "ended", "emptied", "enterpictureinpicture", "leavepictureinpicture"])
    document.addEventListener(e, ver, true);
})();
