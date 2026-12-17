// Gestos do mouse (gestos.rs): segurar o botao direito e arrastar. ← volta, → avanca, ↓ abre uma
// aba nova, ↓→ fecha a aba, ↑↓ recarrega. Com gesto, o menu do botao direito nao abre; sem
// arrastar (ou com os gestos desligados), o botao direito segue como sempre.
// O aviso leva a senha da sessao (o Kestrel troca __SENHA__): uma pagina que mande o aviso sozinha
// nao sabe a senha. Se os gestos estao ligados, o Kestrel responde quando a pagina pergunta.
(function () {
  if (window.top !== window || !window.chrome || !window.chrome.webview) return;
  const webview = window.chrome.webview;
  const enviar = webview.postMessage.bind(webview);
  const SENHA = "__SENHA__";
  const PASSO = 30;
  const NOMES = { L: "Voltar", R: "Avançar", D: "Nova aba", DR: "Fechar a aba", UD: "Recarregar" };
  const SETAS = { L: "←", R: "→", U: "↑", D: "↓" };
  let ligado = false;
  webview.addEventListener("message", (e) => {
    const d = e.data;
    if (d && typeof d === "object" && typeof d.kestrelGestos === "boolean") ligado = d.kestrelGestos;
  });
  enviar(JSON.stringify({ navegadorGestos: SENHA }));

  let rastro = null;
  let semMenu = false;
  let marca = null;

  function mostrar(dirs) {
    if (!marca) {
      const host = document.createElement("kestrel-gesto");
      const raiz = host.attachShadow({ mode: "closed" });
      const caixa = document.createElement("div");
      caixa.style.cssText =
        "position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);z-index:2147483647;pointer-events:none;" +
        "padding:10px 18px;border-radius:12px;background:rgba(30,30,32,.82);color:#fff;" +
        "font:600 15px/1.3 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;letter-spacing:.2px;" +
        "box-shadow:0 6px 24px rgba(0,0,0,.25);white-space:nowrap";
      raiz.appendChild(caixa);
      (document.body || document.documentElement).appendChild(host);
      marca = { host, caixa };
    }
    const setas = [...dirs].map((d) => SETAS[d]).join("");
    marca.caixa.textContent = setas + "  " + (NOMES[dirs] || "—");
  }
  function esconder() {
    if (marca) marca.host.remove();
    marca = null;
  }

  addEventListener(
    "pointerdown",
    (e) => {
      rastro = e.isTrusted && ligado && e.button === 2 && e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY, dirs: "" } : null;
      semMenu = false;
    },
    true,
  );
  addEventListener(
    "pointermove",
    (e) => {
      if (!rastro || !e.isTrusted) return;
      if (!(e.buttons & 2)) {
        rastro = null;
        return esconder();
      }
      const dx = e.clientX - rastro.x;
      const dy = e.clientY - rastro.y;
      if (Math.abs(dx) < PASSO && Math.abs(dy) < PASSO) return;
      const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "R" : "L") : dy > 0 ? "D" : "U";
      if (rastro.dirs.slice(-1) !== d && rastro.dirs.length < 6) rastro.dirs += d;
      rastro.x = e.clientX;
      rastro.y = e.clientY;
      mostrar(rastro.dirs);
    },
    true,
  );
  addEventListener(
    "pointerup",
    (e) => {
      if (!rastro || !e.isTrusted || e.button !== 2) return;
      const dirs = rastro.dirs;
      rastro = null;
      esconder();
      if (!dirs) return;
      semMenu = true; // arrastou: o menu do botao direito que vem em seguida nao abre
      if (NOMES[dirs]) enviar(JSON.stringify({ navegadorGesto: SENHA, g: dirs }));
    },
    true,
  );
  addEventListener(
    "contextmenu",
    (e) => {
      if (!semMenu) return;
      semMenu = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  addEventListener("blur", () => {
    rastro = null;
    esconder();
  });
})();
