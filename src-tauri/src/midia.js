// Controle de midia da barra (midia.rs): a pagina conta o que esta tocando (titulo, artista, se o
// site tem proxima e anterior) e recebe tocar/pausar, proxima e anterior. Usa a Media Session do
// site (a mesma das teclas de midia do teclado); sem ela, os <video> e <audio> da pagina.
// So conta midia com som e mais de 5 s: o video mudo de fundo e o "plim" de aviso ficam de fora.
// E so depois de tocar uma vez: a pagina que so preenche a Media Session nao ganha o botao.
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;
  const webview = window.chrome.webview;
  const enviar = webview.postMessage.bind(webview);
  const sessao = navigator.mediaSession;
  /** Botoes que o site registrou na Media Session (play, pause, nexttrack...) */
  const acoes = new Map();
  /** Ultimo <video>/<audio> com som que tocou */
  let ultimo = null;
  let tocou = false;
  let enviado = "null";
  let espera = 0;

  function agendar() {
    clearTimeout(espera);
    espera = setTimeout(contar, 150);
  }

  if (sessao && window.MediaSession) {
    const proto = MediaSession.prototype;
    const registrar = proto.setActionHandler;
    proto.setActionHandler = function setActionHandler(acao, funcao) {
      if (this === sessao) {
        if (typeof funcao === "function") acoes.set(acao, funcao);
        else acoes.delete(acao);
        agendar();
      }
      return registrar.apply(this, arguments);
    };
    for (const campo of ["metadata", "playbackState"]) {
      const d = Object.getOwnPropertyDescriptor(proto, campo);
      if (d && d.set)
        Object.defineProperty(proto, campo, {
          ...d,
          set(v) {
            d.set.call(this, v);
            if (campo === "playbackState" && v === "playing" && this === sessao) tocou = true;
            agendar();
          },
        });
    }
  }

  const conta = (m) => !m.muted && m.volume > 0 && (m.duration > 5 || m.duration === Infinity);
  const midias = () => [...document.querySelectorAll("video, audio")].filter(conta);
  for (const tipo of ["play", "playing", "pause", "ended", "emptied", "volumechange", "durationchange"])
    addEventListener(
      tipo,
      (e) => {
        const m = e.target;
        if (!(m instanceof HTMLMediaElement)) return;
        // Tocando com som (tambem o video mudo em que a pessoa ligou o som)
        if (conta(m) && !m.paused && !m.ended) {
          ultimo = m;
          tocou = true;
        }
        agendar();
      },
      true,
    );

  function contar() {
    const meta = sessao && sessao.metadata;
    const lista = midias();
    const temMidia = !!ultimo && ultimo.isConnected && conta(ultimo);
    let estado = null;
    if (tocou && (meta || temMidia)) {
      // O site diz que toca (playbackState) mesmo sem <video>/<audio>: leitura em voz alta
      const tocando = lista.some((m) => !m.paused && !m.ended) || (!!sessao && sessao.playbackState === "playing");
      estado = {
        titulo: String((meta && meta.title) || document.title || "").slice(0, 200),
        artista: String((meta && meta.artist) || "").slice(0, 200),
        tocando,
        proxima: acoes.has("nexttrack"),
        anterior: acoes.has("previoustrack"),
      };
    }
    const json = JSON.stringify(estado);
    if (json === enviado) return;
    enviado = json;
    enviar(`{"navegadorMidia":${json}}`);
  }

  const chamar = (acao) => {
    try {
      acoes.get(acao).call(sessao, { action: acao });
    } catch (_) {
      /* o site quebrou no proprio botao */
    }
  };
  function fazer(acao) {
    if (acao === "proxima" || acao === "anterior") {
      const nome = acao === "proxima" ? "nexttrack" : "previoustrack";
      if (acoes.has(nome)) chamar(nome);
      return;
    }
    const lista = midias();
    const tocando = lista.filter((m) => !m.paused && !m.ended);
    const pausar = tocando.length > 0 || (!!sessao && sessao.playbackState === "playing");
    const nome = pausar ? "pause" : "play";
    if (acoes.has(nome)) return chamar(nome);
    if (pausar) for (const m of tocando) m.pause();
    else {
      const m = ultimo && ultimo.isConnected ? ultimo : lista[0];
      if (m) m.play().catch(() => {});
    }
  }

  webview.addEventListener("message", (e) => {
    const acao = e.data && e.data.navegadorMidiaAcao;
    if (acao === "alternar" || acao === "proxima" || acao === "anterior") fazer(acao);
  });
  addEventListener("pagehide", () => {
    if (enviado !== "null") enviar('{"navegadorMidia":null}');
    enviado = "null";
    tocou = false;
  });
  // Voltou do cache do voltar/avancar: conta de novo
  addEventListener("pageshow", (e) => e.persisted && agendar());
})();
