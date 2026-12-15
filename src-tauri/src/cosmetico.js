// Bloqueio: esconde os espacos de anuncio da pagina com as regras de esconder das listas
// (bloqueio.rs). Pede ao app os seletores deste site; depois manda as classes e ids que
// aparecem na pagina (agora e conforme ela muda) e recebe os genericos que valem para eles.
(() => {
  const wv = window.chrome?.webview;
  if (!wv || !/^https?:$/.test(location.protocol)) return;
  const folha = new CSSStyleSheet();
  const vistos = new Set();
  let classes = [], ids = [], agendado = false, observando = false;

  const aplicar = (seletores) => {
    if (!seletores?.length) return;
    // Uma regra por seletor: o que o navegador nao entende cai sozinho
    for (const s of seletores) {
      try {
        folha.insertRule(`${s}{display:none!important}`, folha.cssRules.length);
      } catch {}
    }
    if (!document.adoptedStyleSheets.includes(folha)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, folha];
  };

  const enviar = () => {
    if (agendado || (!classes.length && !ids.length)) return;
    agendado = true;
    setTimeout(() => {
      agendado = false;
      if (!classes.length && !ids.length) return;
      wv.postMessage(JSON.stringify({ navegadorClasses: classes, navegadorIds: ids }));
      classes = [];
      ids = [];
    }, 50);
  };

  const coletar = (el) => {
    const id = el.id;
    if (id && typeof id === "string" && !vistos.has("#" + id)) {
      vistos.add("#" + id);
      ids.push(id);
    }
    const lista = el.classList;
    if (lista)
      for (const c of lista)
        if (!vistos.has("." + c)) {
          vistos.add("." + c);
          classes.push(c);
        }
  };

  const varrer = (raiz) => {
    if (raiz.nodeType !== 1 && raiz.nodeType !== 9) return;
    if (raiz.nodeType === 1) coletar(raiz);
    for (const el of raiz.querySelectorAll("[id],[class]")) coletar(el);
  };

  const observar = () => {
    if (observando) return;
    observando = true;
    varrer(document);
    enviar();
    new MutationObserver((mudancas) => {
      for (const m of mudancas) {
        if (m.type === "attributes") coletar(m.target);
        else for (const n of m.addedNodes) varrer(n);
      }
      enviar();
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "id"] });
  };

  wv.addEventListener("message", (e) => {
    const r = e.data?.navegadorCosmetico;
    if (!r) return;
    aplicar(r.css);
    if (r.generico) observar();
  });
  wv.postMessage(JSON.stringify({ navegadorCosmetico: 1 }));
})();
