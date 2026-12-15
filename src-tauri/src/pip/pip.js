// Picture-in-picture: o maior video tocando (ou o maior que ja carregou) vai para a janelinha do
// navegador; de novo, volta. Roda pelo DevTools com userGesture (pip.rs): o pedido exige clique.
// Tira o disablePictureInPicture que alguns sites poem, como as extensoes de PiP do Chrome.
(async () => {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return "fechou";
  }
  if (!document.pictureInPictureEnabled) return "sem-suporte";
  const videos = [...document.querySelectorAll("video")].filter((v) => v.readyState > 0);
  if (!videos.length) return "sem-video";
  const tocando = videos.filter((v) => !v.paused && !v.ended);
  const area = (v) => v.clientWidth * v.clientHeight;
  const video = (tocando.length ? tocando : videos).sort((a, b) => area(b) - area(a))[0];
  video.disablePictureInPicture = false;
  try {
    await video.requestPictureInPicture();
    return "abriu";
  } catch (e) {
    return "erro: " + (e && e.message);
  }
})()
