// Fachadas (fachada.rs): o video do YouTube embutido na pagina e o chat de atendimento do site
// so carregam ao clicar. No lugar fica uma imagem leve; o clique carrega o de verdade.
// - Video: o iframe continua no lugar (mesmo tamanho e estilo), mas mostra um documento
//   srcdoc com a miniatura; o player do YouTube (outro processo, ~100 MB) so abre no clique.
// - Chat: o app segura o script do chat (fachada.rs) e avisa aqui; fica um botao redondo no
//   canto. O clique libera o chat do site e carrega o script de novo.
(() => {
  const wv = window.chrome?.webview;
  if (!wv || window.top !== window || !/^https?:$/.test(location.protocol)) return;
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) return;

  const VIDEO = /^https?:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]+)/i;
  // Lista ou transmissao de um canal: sem miniatura
  const SEM_MINIATURA = new Set(["videoseries", "live_stream"]);
  const CSS_VIDEO = `
    html,body{margin:0;height:100%;overflow:hidden;background:#0f0f0f;cursor:pointer;
      font:15px/1.35 "Segoe UI",system-ui,sans-serif;color:#fff;user-select:none}
    img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
    .titulo{position:absolute;inset:0 0 auto;padding:12px 16px 28px;white-space:nowrap;overflow:hidden;
      text-overflow:ellipsis;background:linear-gradient(rgba(0,0,0,.6),transparent)}
    .play{position:absolute;left:50%;top:50%;width:68px;height:48px;margin:-24px 0 0 -34px;border-radius:14px;
      background:rgba(15,15,15,.75);display:grid;place-items:center;transition:background .15s,transform .15s}
    .play::after{content:"";margin-left:4px;border-style:solid;border-width:11px 0 11px 18px;
      border-color:transparent transparent transparent #fff}
    body:hover .play{background:rgba(15,15,15,.92);transform:scale(1.06)}
    @media (prefers-reduced-motion:reduce){.play{transition:none}}`;
  const CSS_CHAT = `
    :host{all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483646}
    button{all:unset;box-sizing:border-box;width:56px;height:56px;border-radius:50%;display:grid;place-items:center;
      cursor:pointer;background:#1f2937;color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.28);transition:transform .15s,background .15s}
    button:hover{transform:scale(1.06);background:#111827}
    button:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}
    svg{width:26px;height:26px;fill:currentColor}
    button.carregando svg{animation:pulsar 1s ease-in-out infinite}
    @keyframes pulsar{50%{opacity:.35}}
    @media (prefers-reduced-motion:reduce){button{transition:none}button.carregando svg{animation:none}}`;
  // Chat ja carregado: abre a conversa (o clique na bolha foi para isso). Cada servico tem a sua.
  const ABRIR_CHAT = [
    () => typeof window.Intercom === "function" && (window.Intercom("show"), true),
    () => typeof window.$crisp?.push === "function" && (window.$crisp.push(["do", "chat:open"]), true),
    () => typeof window.zE === "function" && (window.zE("messenger", "open"), window.zE("webWidget", "open"), true),
    () => typeof window.Tawk_API?.maximize === "function" && (window.Tawk_API.maximize(), true),
    () => typeof window.jivo_api?.open === "function" && (window.jivo_api.open(), true),
    () => typeof window.LiveChatWidget?.call === "function" && (window.LiveChatWidget.call("maximize"), true),
    () => typeof window.tidioChatApi?.open === "function" && (window.tidioChatApi.open(), true),
    () => typeof window.HubSpotConversations?.widget?.open === "function" && (window.HubSpotConversations.widget.open(), true),
    () => typeof window.drift?.api?.openChat === "function" && (window.drift.api.openChat(), true),
    () => typeof window.fcWidget?.open === "function" && (window.fcWidget.open(), true),
  ];

  let ligado = true;
  const cobertos = new Set();

  const idDoVideo = (f) => VIDEO.exec(f.src)?.[1];

  // Iframe de video do YouTube: troca o conteudo pela fachada (o src fica, para o clique)
  function cobrir(f) {
    if (!ligado || f.__kestrelVisto || !idDoVideo(f)) return;
    f.__kestrelVisto = true;
    // Sandbox sem a mesma origem: a fachada nao teria como montar
    if (f.hasAttribute("sandbox") && !f.sandbox.contains("allow-same-origin")) return;
    cobertos.add(f);
    // A cada carga do srcdoc (inclusive se o site trocar o video), monta de novo
    f.addEventListener("load", () => cobertos.has(f) && montar(f));
    f.srcdoc = "<!doctype html><title></title>";
  }

  function montar(f) {
    const d = f.contentDocument;
    if (!d?.body) return soltar(f, false);
    const folha = new d.defaultView.CSSStyleSheet();
    folha.replaceSync(CSS_VIDEO);
    d.adoptedStyleSheets = [folha];
    const corpo = d.body;
    corpo.replaceChildren();
    const id = idDoVideo(f);
    if (id && !SEM_MINIATURA.has(id)) {
      const img = d.createElement("img");
      img.alt = "";
      img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
      img.onerror = () => img.remove(); // a pagina nao deixa a imagem: fica o fundo escuro
      corpo.append(img);
    }
    const titulo = (f.title || "").trim();
    if (titulo && !/^youtube( video player)?$/i.test(titulo)) {
      const t = d.createElement("div");
      t.className = "titulo";
      t.textContent = titulo;
      corpo.append(t);
    }
    const play = d.createElement("div");
    play.className = "play";
    corpo.append(play);
    corpo.title = "Vídeo do YouTube: carrega ao clicar (o Kestrel economiza a memória até lá)";
    d.addEventListener("click", () => soltar(f, true), { once: true });
  }

  // Volta o iframe ao video de verdade; `tocar`: veio do clique, o video ja comeca
  function soltar(f, tocar) {
    if (!cobertos.delete(f)) return;
    if (tocar) {
      const permite = f.getAttribute("allow") || "";
      if (!/\bautoplay\b/.test(permite)) f.setAttribute("allow", permite ? `${permite}; autoplay` : "autoplay");
      try {
        const u = new URL(f.src);
        u.searchParams.set("autoplay", "1");
        f.setAttribute("src", u.href);
      } catch {}
    }
    f.removeAttribute("srcdoc"); // sem o srcdoc, o iframe navega para o src
  }

  const ver = (n) => {
    if (n.nodeType !== 1) return;
    if (n.nodeName === "IFRAME") cobrir(n);
    else if (n.firstElementChild) for (const f of n.getElementsByTagName("iframe")) cobrir(f);
  };
  new MutationObserver((mudancas) => {
    if (!ligado) return;
    for (const m of mudancas) {
      if (m.type === "attributes") {
        if (m.target.nodeName === "IFRAME") cobrir(m.target);
      } else for (const n of m.addedNodes) ver(n);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });

  // Chat segurado pelo app
  const chats = new Set();
  let bolha = null;

  function chatSegurado(url) {
    chats.add(url);
    if (bolha) return;
    bolha = document.createElement("kestrel-chat");
    const raiz = bolha.attachShadow({ mode: "closed" });
    const folha = new CSSStyleSheet();
    folha.replaceSync(CSS_CHAT);
    raiz.adoptedStyleSheets = [folha];
    const botao = document.createElement("button");
    botao.title = "Chat de atendimento do site: carrega ao clicar (o Kestrel economiza a memória até lá)";
    botao.setAttribute("aria-label", "Abrir o chat de atendimento");
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z");
    svg.append(p);
    botao.append(svg);
    raiz.append(botao);
    botao.addEventListener("click", () => {
      botao.disabled = true;
      botao.className = "carregando";
      wv.postMessage(JSON.stringify({ navegadorChatLiberar: 1 }));
    });
    (document.body || document.documentElement).append(bolha);
  }

  function tirarBolha() {
    bolha?.remove();
    bolha = null;
  }

  // Chat liberado: o script do site entra de novo (copia do original, com os mesmos atributos)
  function carregarChats() {
    for (const url of chats) {
      const velho = [...document.scripts].find((s) => s.src === url);
      const pai = velho?.parentNode ?? document.head ?? document.documentElement;
      const novo = document.createElement("script");
      if (velho) {
        for (const a of velho.attributes) novo.setAttribute(a.name, a.value);
        novo.nonce = velho.nonce;
        novo.onload = velho.onload;
        velho.remove();
      } else novo.src = url;
      novo.async = true;
      novo.addEventListener("load", abrirChat, { once: true });
      novo.addEventListener("error", tirarBolha, { once: true });
      pai.append(novo);
    }
    chats.clear();
  }

  function abrirChat() {
    let vezes = 0;
    const tentar = () => {
      for (const abrir of ABRIR_CHAT) {
        try {
          if (abrir()) return void setTimeout(tirarBolha, 600);
        } catch {}
      }
      if (++vezes < 25) setTimeout(tentar, 400);
      else tirarBolha(); // fica o botao do proprio chat
    };
    tentar();
  }

  wv.addEventListener("message", (e) => {
    const m = e.data;
    if (!m || typeof m !== "object") return;
    if (m.navegadorFachada) {
      ligado = m.navegadorFachada.ligado === true;
      if (!ligado) for (const f of [...cobertos]) soltar(f, false);
    } else if (typeof m.navegadorChat === "string") chatSegurado(m.navegadorChat);
    else if (m.navegadorChatLiberado) carregarChats();
  });
  wv.postMessage(JSON.stringify({ navegadorFachada: 1 }));
})();
