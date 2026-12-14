// Traducao da pagina. Nao e script de inicio: o Rust roda este arquivo quando a aba passa a
// traduzir (traducao.rs). Troca o texto de cada no de texto pela traducao e guarda o original
// para "Mostrar original". Quem fala com o tradutor e a barra: a pagina so manda os textos
// (postMessage) e recebe a traducao de volta (aplicar).
(function () {
  if (window.__navegadorTraducao || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;

  // Codigo, campos e o que o site marca como "nao traduzir" ficam como estao
  const PULAR = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "CODE", "PRE", "KBD", "SAMP", "VAR",
    "TEXTAREA", "INPUT", "SELECT", "OPTION", "SVG", "MATH", "IFRAME", "CANVAS",
  ]);
  /** Um pedido ao tradutor: poucos textos e pouco texto (o Rust recusa lote maior) */
  const MAX_TEXTOS = 50;
  const MAX_LETRAS = 4000;
  const LETRA = /\p{L}/u;

  /** No de texto ja traduzido -> { original, traduzido } */
  const nos = new Map();
  /** Lote enviado -> [{ no, original }] */
  const pendentes = new Map();
  const fila = new Set();
  let ativa = false;
  let proximoLote = 1;
  let timer = 0;
  let observador = null;

  function pularProprio(el) {
    if (PULAR.has(el.tagName.toUpperCase())) return true;
    if (el.getAttribute("translate") === "no" || el.classList.contains("notranslate")) return true;
    const editavel = el.getAttribute("contenteditable");
    return editavel === "" || editavel === "true" || editavel === "plaintext-only";
  }

  function pular(el) {
    for (; el; el = el.parentElement) if (pularProprio(el)) return true;
    return false;
  }

  function considerar(no) {
    const ja = nos.get(no);
    if (ja && ja.traduzido === no.data) return; // fomos nos que escrevemos
    if (LETRA.test(no.data)) fila.add(no);
  }

  function coletar(raiz) {
    if (raiz.nodeType === Node.TEXT_NODE) {
      if (raiz.parentElement && !pular(raiz.parentElement)) considerar(raiz);
      return;
    }
    if (raiz.nodeType !== Node.ELEMENT_NODE || pular(raiz)) return;
    const andar = document.createTreeWalker(raiz, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.nodeType === Node.TEXT_NODE
          ? NodeFilter.FILTER_ACCEPT
          : pularProprio(n)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP,
    });
    for (let n = andar.nextNode(); n; n = andar.nextNode()) considerar(n);
  }

  function enviar() {
    timer = 0;
    let lote = [];
    let letras = 0;
    const mandar = () => {
      if (!lote.length) return;
      const id = proximoLote++;
      pendentes.set(id, lote);
      window.chrome.webview.postMessage(
        JSON.stringify({ navegadorTraduzir: { lote: id, textos: lote.map((i) => i.original.trim()) } }),
      );
      lote = [];
      letras = 0;
    };
    for (const no of fila) {
      // Texto enorme num no so: fica sem traduzir (passaria do limite do pedido)
      const texto = no.data;
      if (texto.length > MAX_LETRAS) continue;
      if (lote.length >= MAX_TEXTOS || letras + texto.length > MAX_LETRAS) mandar();
      lote.push({ no, original: texto });
      letras += texto.length;
    }
    fila.clear();
    mandar();
  }

  function agendar() {
    if (fila.size && !timer) timer = setTimeout(enviar, 400);
  }

  window.__navegadorTraducao = {
    iniciar() {
      if (ativa || !document.body) return;
      ativa = true;
      coletar(document.body);
      enviar();
      // Conteudo que chega depois (rolagem infinita, SPA) tambem e traduzido
      observador = new MutationObserver((registros) => {
        for (const r of registros) {
          if (r.type === "characterData") coletar(r.target);
          else r.addedNodes.forEach(coletar);
        }
        agendar();
      });
      observador.observe(document.body, { childList: true, subtree: true, characterData: true });
    },

    aplicar(lote, textos) {
      const itens = pendentes.get(lote);
      pendentes.delete(lote);
      if (!ativa || !itens || !Array.isArray(textos)) return;
      itens.forEach(({ no, original }, i) => {
        const traducao = textos[i];
        // Mudou enquanto traduzia: o observador ja pos de novo na fila
        if (typeof traducao !== "string" || no.data !== original) return;
        const [, antes, , depois] = original.match(/^(\s*)([\s\S]*?)(\s*)$/);
        const traduzido = antes + traducao + depois;
        nos.set(no, { original, traduzido });
        no.data = traduzido;
      });
      // Site que fica aberto muito tempo (feed): solta o que ja saiu da pagina
      if (nos.size > 5000) for (const no of nos.keys()) if (!no.isConnected) nos.delete(no);
    },

    restaurar() {
      ativa = false;
      if (observador) observador.disconnect();
      observador = null;
      clearTimeout(timer);
      timer = 0;
      fila.clear();
      pendentes.clear();
      for (const [no, { original, traduzido }] of nos) if (no.data === traduzido) no.data = original;
      nos.clear();
    },
  };
})();
