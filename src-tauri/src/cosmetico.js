// Bloqueio: esconde os espacos de anuncio da pagina com as regras de esconder das listas
// (bloqueio.rs). Pede ao app os seletores deste site; depois manda as classes e ids que
// aparecem na pagina (agora e conforme ela muda) e recebe os genericos que valem para eles.
// As regras procedurais do site (:has-text, :upward, :xpath, :remove()...) rodam aqui, de novo
// a cada mudanca da pagina.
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

  // ---------- regras procedurais (formato do adblock-rust: {selector: [{type, arg}], action}) ----------

  // "texto" ou /regex/flags
  const padrao = (arg) => {
    const m = /^\/(.+)\/([imsu]*)$/.exec(arg);
    if (m) {
      try {
        return new RegExp(m[1], m[2]);
      } catch {
        return null;
      }
    }
    return { test: (t) => t.includes(arg) };
  };
  const tira = (t) => t.replace(/^(["'])(.*)\1$/, "$2");
  // :matches-attr("nome"="valor"), cada lado pode ser /regex/
  const atributos = (arg) => {
    const i = arg.search(/=(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    const nome = padrao(tira(i < 0 ? arg : arg.slice(0, i)).trim());
    const valor = i < 0 ? null : padrao(tira(arg.slice(i + 1).trim()));
    return (el) => [...el.attributes].some((a) => nome?.test(a.name) && (!valor || valor.test(a.value)));
  };
  // :matches-css(propriedade: valor)
  const estilo = (arg, pseudo) => {
    const i = arg.indexOf(":");
    if (i < 0) return () => false;
    const prop = arg.slice(0, i).trim();
    const valor = padrao(arg.slice(i + 1).trim());
    return (el) => !!valor && valor.test(getComputedStyle(el, pseudo).getPropertyValue(prop));
  };
  const combinador = /^\s*[>+~]|^\s+/;
  const operadores = {
    "css-selector": (els, arg, primeiro) => {
      if (primeiro) return [...document.querySelectorAll(arg)];
      if (!combinador.test(arg)) return els.filter((el) => el.matches(arg));
      const t = arg.trim();
      const out = [];
      for (const el of els) {
        if (t[0] === "+") {
          const v = el.nextElementSibling;
          if (v?.matches(t.slice(1))) out.push(v);
        } else if (t[0] === "~") {
          for (let v = el.nextElementSibling; v; v = v.nextElementSibling) if (v.matches(t.slice(1))) out.push(v);
        } else out.push(...el.querySelectorAll(":scope " + t));
      }
      return out;
    },
    "has-text": (els, arg) => {
      const p = padrao(arg);
      return p ? els.filter((el) => p.test(el.textContent)) : [];
    },
    "min-text-length": (els, arg) => els.filter((el) => el.textContent.length >= Number(arg)),
    "matches-attr": (els, arg) => els.filter(atributos(arg)),
    "matches-css": (els, arg) => els.filter(estilo(arg, null)),
    "matches-css-before": (els, arg) => els.filter(estilo(arg, "::before")),
    "matches-css-after": (els, arg) => els.filter(estilo(arg, "::after")),
    "matches-path": (els, arg) => {
      const p = padrao(arg);
      return p?.test(location.pathname + location.search) ? els : [];
    },
    upward: (els, arg) => {
      const n = Number(arg);
      return els
        .map((el) => {
          if (!Number.isInteger(n)) return el.parentElement?.closest(arg);
          let a = el;
          for (let i = 0; i < n && a; i++) a = a.parentElement;
          return a;
        })
        .filter((a) => a && a !== document.documentElement && a !== document.body);
    },
    xpath: (els, arg, primeiro) => {
      const out = [];
      for (const raiz of primeiro ? [document] : els) {
        const r = document.evaluate(arg, raiz, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
        for (let i = 0; i < r.snapshotLength; i++) if (r.snapshotItem(i).nodeType === 1) out.push(r.snapshotItem(i));
      }
      return out;
    },
  };

  const procurar = (regra) => {
    let els = [];
    regra.selector.forEach((op, i) => {
      const f = operadores[op.type];
      els = f ? [...new Set(f(els, op.arg, i === 0))] : [];
    });
    return els;
  };

  const feitos = new WeakMap(); // elemento -> regras ja aplicadas
  const agir = (el, regra, n) => {
    const ja = feitos.get(el) ?? new Set();
    if (ja.has(n)) return;
    ja.add(n);
    feitos.set(el, ja);
    const a = regra.action;
    if (!a) el.style.setProperty("display", "none", "important");
    else if (a.type === "remove") el.remove();
    else if (a.type === "remove-attr") el.removeAttribute(a.arg);
    else if (a.type === "remove-class") el.classList.remove(a.arg);
    else if (a.type === "style")
      for (const d of a.arg.split(";")) {
        const i = d.indexOf(":");
        if (i > 0) el.style.setProperty(d.slice(0, i).trim(), d.slice(i + 1).replace(/!important/i, "").trim(), "important");
      }
  };

  let regras = [];
  let rodando = false;
  const rodar = () => {
    rodando = false;
    regras.forEach((regra, n) => {
      try {
        for (const el of procurar(regra)) agir(el, regra, n);
      } catch {
        /* regra que o navegador nao entende: fica de fora */
      }
    });
  };
  // A pagina muda o tempo todo: no maximo uma rodada a cada 200 ms
  const agendar = () => {
    if (rodando || !regras.length) return;
    rodando = true;
    setTimeout(() => requestAnimationFrame(rodar), 200);
  };
  const procedurais = (lista) => {
    regras = (lista ?? []).filter((r) => Array.isArray(r?.selector) && r.selector.length);
    if (!regras.length) return;
    const comecar = () => {
      rodar();
      new MutationObserver(agendar).observe(document, { childList: true, subtree: true, characterData: true });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", comecar, { once: true });
    else comecar();
  };

  wv.addEventListener("message", (e) => {
    const r = e.data?.navegadorCosmetico;
    if (!r) return;
    aplicar(r.css);
    if (r.procedurais) procedurais(r.procedurais);
    if (r.generico) observar();
  });
  wv.postMessage(JSON.stringify({ navegadorCosmetico: 1 }));
})();
