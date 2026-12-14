// Roda no painel da extensao (painel.rs) antes dos scripts dela. No WebView2 cada webview e uma
// aba numa janela so dela: "a aba ativa da janela atual" seria o proprio painel. Aqui essa
// pergunta responde com a aba que esta na frente no Kestrel, como o Chrome faz com o popup.
// __ABA__ = { url, titulo } da aba ativa (painel.rs troca antes de injetar).
(() => {
  const aba = __ABA__;
  const tabs = globalThis.chrome && globalThis.chrome.tabs;
  if (!aba || !tabs || typeof tabs.query !== "function") return;
  const original = tabs.query.bind(tabs);
  const pedeAtual = (q) => !!q && q.active !== false && (q.currentWindow === true || q.lastFocusedWindow === true);

  async function query(q, callback) {
    let resposta;
    if (pedeAtual(q)) {
      const todas = await original({});
      const mesmas = todas.filter((t) => t.url === aba.url);
      const t = mesmas.find((x) => x.title === aba.titulo) || mesmas[0];
      resposta = t ? [Object.assign({}, t, { active: true, highlighted: true })] : await original(q);
    } else {
      resposta = await original(q);
    }
    if (typeof callback === "function") {
      callback(resposta);
      return undefined;
    }
    return resposta;
  }

  try {
    tabs.query = query;
    // O popup do Chrome nao e uma aba
    tabs.getCurrent = (callback) => (typeof callback === "function" ? callback(undefined) : Promise.resolve(undefined));
  } catch (e) {
    // API somente leitura: fica como estava
  }
})();
