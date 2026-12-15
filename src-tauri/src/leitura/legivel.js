// Pagina com cara de artigo: a barra mostra o botao do modo leitura (leitura.rs). Roda dentro de
// uma funcao junto com o Readability-readerable.js (isProbablyReaderable, da Mozilla). Manda so
// quando muda; confere de novo depois do load porque muita pagina monta o texto depois.
// minScore 40 (o padrao e 20): pagina de um ou dois paragrafos curtos nao ganha o botao.
if (window.top === window && window.chrome && window.chrome.webview && location.protocol !== "file:") {
  let ultimo = null;
  const ver = () => {
    let sim = false;
    try {
      sim = isProbablyReaderable(document, { minScore: 40 });
    } catch {
      sim = false;
    }
    if (sim === ultimo) return;
    ultimo = sim;
    window.chrome.webview.postMessage(JSON.stringify({ navegadorLegivel: sim }));
  };
  const depois = () => {
    ver();
    setTimeout(ver, 1500);
    setTimeout(ver, 5000);
  };
  if (document.readyState === "complete") depois();
  else addEventListener("load", depois, { once: true });
}
