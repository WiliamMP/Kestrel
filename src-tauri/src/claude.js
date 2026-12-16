// Claude no Kestrel (claude.rs): o que roda dentro da pagina para o Claude ler e mexer nela.
// E uma expressao com as funcoes; o Rust chama `(este arquivo).funcao(argumento)` pelo DevTools.
// Os elementos ganham um numero (data-kestrel-ref) que o Claude usa para clicar e digitar; o
// numero fica enquanto a pagina estiver aberta. Entra nas shadow roots abertas e nos iframes do
// mesmo site; iframe de outro site so aparece como aviso (o Claude clica nele pela imagem).
({
  REF: "data-kestrel-ref",
  PAPEIS: new Set(["button", "link", "checkbox", "radio", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "switch", "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem"]),

  limpo(s, n = 80) {
    s = String(s ?? "").replace(/\s+/g, " ").trim();
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  },

  /** Documentos da pagina: o principal e os iframes do mesmo site, com onde cada um comeca */
  documentos() {
    const lista = [];
    const visitar = (doc, dx, dy, nivel) => {
      lista.push({ doc, dx, dy });
      if (nivel > 3) return;
      for (const f of doc.querySelectorAll("iframe, frame")) {
        let d = null;
        try {
          d = f.contentDocument;
        } catch {}
        if (!d || !d.documentElement) continue;
        const r = f.getBoundingClientRect();
        visitar(d, dx + r.left + f.clientLeft, dy + r.top + f.clientTop, nivel + 1);
      }
    };
    visitar(document, 0, 0, 0);
    return lista;
  },

  /** Todos os elementos, entrando nas shadow roots abertas */
  *todos(raiz) {
    const w = document.createTreeWalker(raiz, NodeFilter.SHOW_ELEMENT);
    let n;
    while ((n = w.nextNode())) {
      yield n;
      if (n.shadowRoot) yield* this.todos(n.shadowRoot);
    }
  },

  visivel(e) {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    return r;
  },

  interativo(e) {
    const t = e.tagName;
    if (t === "A") return e.hasAttribute("href");
    if (t === "BUTTON" || t === "SELECT" || t === "TEXTAREA" || t === "SUMMARY") return true;
    if (t === "INPUT") return e.type !== "hidden";
    const p = e.getAttribute("role");
    if (p && this.PAPEIS.has(p)) return true;
    if (e.isContentEditable && !(e.parentElement && e.parentElement.isContentEditable)) return true;
    if (e.hasAttribute("onclick")) return true;
    // tabindex: so o que tem nome curto (area de rolagem com tabindex nao e botao)
    const ti = e.getAttribute("tabindex");
    if (ti === null || ti === "-1") return false;
    const texto = (e.innerText || "").trim();
    return !!(e.getAttribute("aria-label") || texto) && texto.length < 200;
  },

  /** Div com cara de botao (cursor de mao), fora de outro elemento clicavel */
  clicavel(e) {
    if (e.closest("a, button, label, summary, [role=button], [role=link], [role=menuitem], [role=option], [role=tab]")) return false;
    const c = getComputedStyle(e).cursor;
    if (c !== "pointer") return false;
    const pai = e.parentElement;
    return !pai || getComputedStyle(pai).cursor !== "pointer";
  },

  tipo(e) {
    const p = e.getAttribute("role");
    if (p && this.PAPEIS.has(p)) return p;
    switch (e.tagName) {
      case "A": return "link";
      case "BUTTON": return "button";
      case "SELECT": return "select";
      case "TEXTAREA": return "textarea";
      case "SUMMARY": return "summary";
      case "INPUT": {
        const t = e.type;
        if (t === "checkbox" || t === "radio") return t;
        if (["button", "submit", "reset", "image"].includes(t)) return "button";
        return "input " + t;
      }
    }
    return e.isContentEditable ? "editable" : "clickable";
  },

  nome(e) {
    const a = e.getAttribute("aria-label");
    if (a && a.trim()) return this.limpo(a);
    const ids = e.getAttribute("aria-labelledby");
    if (ids) {
      const raiz = e.getRootNode();
      const t = ids.split(/\s+/).map((id) => (raiz.getElementById ? raiz.getElementById(id) : null)?.textContent || "").join(" ");
      if (t.trim()) return this.limpo(t);
    }
    if (e.labels && e.labels.length) {
      const t = [...e.labels].map((l) => l.innerText).join(" ");
      if (t.trim()) return this.limpo(t);
    }
    if (e.tagName === "INPUT" && ["button", "submit", "reset"].includes(e.type)) return this.limpo(e.value);
    const t = this.limpo(e.innerText);
    if (t) return t;
    const outro = e.getAttribute("placeholder") || e.getAttribute("title") || e.getAttribute("alt");
    if (outro) return this.limpo(outro);
    const img = e.querySelector && e.querySelector("img[alt], [aria-label], [title]");
    if (img) return this.limpo(img.getAttribute("alt") || img.getAttribute("aria-label") || img.getAttribute("title"));
    return this.limpo(e.getAttribute("name") || "");
  },

  /** O resto que ajuda: valor, marcado, desativado, endereco do link, opcoes */
  detalhes(e) {
    const d = [];
    const t = e.tagName;
    if (t === "INPUT" || t === "TEXTAREA") {
      if (e.type === "checkbox" || e.type === "radio") {
        if (e.checked) d.push("checked");
      } else if (e.type === "password") {
        if (e.value) d.push('value="••••"');
      } else if (e.type !== "file" && e.value) d.push(`value="${this.limpo(e.value, 60)}"`);
      if (e.type === "file") d.push("(file input: use upload_file)");
      const ph = e.getAttribute("placeholder");
      if (ph && !e.value) d.push(`placeholder="${this.limpo(ph, 40)}"`);
      if (e.required) d.push("required");
    } else if (t === "SELECT") {
      const o = e.selectedOptions && e.selectedOptions[0];
      if (o) d.push(`selected="${this.limpo(o.text, 40)}"`);
      const ops = [...e.options].map((x) => this.limpo(x.text, 30));
      d.push("options: " + ops.slice(0, 8).join(" | ") + (ops.length > 8 ? ` (+${ops.length - 8})` : ""));
    } else if (t === "A") {
      const h = e.getAttribute("href") || "";
      if (h && !h.startsWith("javascript:")) {
        try {
          const u = new URL(h, location.href);
          d.push("→ " + this.limpo(u.origin === location.origin ? u.pathname + u.search : u.href, 70));
        } catch {}
      }
    } else if (e.isContentEditable) {
      const v = this.limpo(e.innerText, 60);
      if (v) d.push(`text="${v}"`);
    }
    for (const [attr, nome] of [["aria-checked", "checked"], ["aria-selected", "selected"], ["aria-expanded", "expanded"], ["aria-pressed", "pressed"]]) {
      const v = e.getAttribute(attr);
      if (v === "true") d.push(nome);
      else if (v === "false" && attr === "aria-expanded") d.push("collapsed");
    }
    if (e.disabled || e.getAttribute("aria-disabled") === "true") d.push("disabled");
    return d.join(" ");
  },

  /** Lista dos elementos com numero, na ordem da pagina, com os titulos (h1-h3) de contexto */
  elementos({ filtro, max }) {
    max = max || 250;
    const f = filtro ? String(filtro).toLowerCase() : "";
    let n = window.__kestrelRefs || 0;
    const linhas = [];
    let total = 0;
    let fora = 0;
    const avisos = [];
    for (const { doc, dx, dy } of this.documentos()) {
      for (const e of this.todos(doc)) {
        const t = e.tagName;
        if (t === "IFRAME" || t === "FRAME") {
          let mesmo = false;
          try {
            mesmo = !!e.contentDocument;
          } catch {}
          const r = this.visivel(e);
          if (!mesmo && r && r.width > 40 && r.height > 20) {
            let site = "";
            try {
              site = new URL(e.src, location.href).hostname;
            } catch {}
            avisos.push(`iframe from ${site || "another site"} at x=${Math.round(dx + r.left)} y=${Math.round(dy + r.top)} ${Math.round(r.width)}x${Math.round(r.height)} (its contents aren't listed: use a screenshot and click by coordinates)`);
          }
          continue;
        }
        const titulo = /^H[1-3]$/.test(t);
        if (!titulo && !this.interativo(e) && !this.clicavel(e)) continue;
        const r = this.visivel(e);
        if (!r) continue;
        const nome = titulo ? this.limpo(e.innerText, 100) : this.nome(e);
        if (titulo && !nome) continue;
        const det = titulo ? "" : this.detalhes(e);
        if (f && !(nome + " " + det).toLowerCase().includes(f)) continue;
        if (titulo) {
          if (!f) linhas.push("#".repeat(+t[1]) + " " + nome);
          continue;
        }
        total++;
        if (total > max) continue;
        let ref = e.getAttribute(this.REF);
        if (!ref) {
          ref = String(++n);
          e.setAttribute(this.REF, ref);
        }
        const x = dx + r.left, y = dy + r.top;
        const naTela = y + r.height > 0 && y < innerHeight && x + r.width > 0 && x < innerWidth;
        if (!naTela) fora++;
        linhas.push(`[${ref}] ${this.tipo(e)}${nome ? ` "${nome}"` : ""}${det ? " " + det : ""}${naTela ? "" : " (off-screen)"}`);
      }
    }
    window.__kestrelRefs = n;
    return {
      titulo: document.title,
      url: location.href,
      linhas,
      total,
      mostrados: Math.min(total, max),
      fora,
      avisos,
      rolagem: { y: Math.round(scrollY), max: Math.max(0, Math.round(document.documentElement.scrollHeight - innerHeight)) },
    };
  },

  /** O elemento do numero, procurando em todos os documentos */
  achar(ref) {
    for (const { doc, dx, dy } of this.documentos()) {
      const e = doc.querySelector(`[${this.REF}="${ref}"]`);
      if (e) return { e, dx, dy };
      for (const x of this.todos(doc)) {
        if (x.shadowRoot) {
          const s = x.shadowRoot.querySelector(`[${this.REF}="${ref}"]`);
          if (s) return { e: s, dx, dy };
        }
      }
    }
    return null;
  },

  elemento(ref) {
    const a = this.achar(ref);
    return a ? a.e : null;
  },

  /** Rola ate o elemento e devolve o centro dele na tela (e se outra coisa esta por cima) */
  posicao(ref) {
    const a = this.achar(ref);
    if (!a) return { erro: "ref" };
    const { e } = a;
    e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    // Depois de rolar, o iframe pode ter mudado de lugar: calcula de novo
    const doc = this.documentos().find((d) => d.doc === e.ownerDocument) || a;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return { erro: "invisivel", tipo: this.tipo(e), nome: this.nome(e) };
    // Ponto dentro do elemento que nao esteja na borda (botao com cantos arredondados)
    const x = doc.dx + r.left + Math.min(r.width / 2, r.width - 2);
    const y = doc.dy + r.top + Math.min(r.height / 2, r.height - 2);
    let coberto = "";
    if (e.ownerDocument === document) {
      let h = document.elementFromPoint(x, y);
      while (h && h.shadowRoot) {
        const d = h.shadowRoot.elementFromPoint(x, y);
        if (!d || d === h) break;
        h = d;
      }
      let dentro = false;
      for (let n = h; n; n = n.parentNode || n.host) if (n === e) dentro = true;
      for (let n = e; n && !dentro; n = n.parentNode || n.host) if (n === h) dentro = true;
      if (h && !dentro) coberto = `${h.tagName.toLowerCase()}${h.id ? "#" + h.id : ""}${typeof h.className === "string" && h.className.trim() ? "." + h.className.trim().split(/\s+/).slice(0, 2).join(".") : ""} "${this.limpo(h.innerText, 40)}"`;
    }
    return { x, y, tipo: this.tipo(e), nome: this.nome(e), coberto };
  },

  /** Foco no campo (e seleciona o que tem, para o texto novo entrar no lugar) */
  focar(ref, limpar) {
    const e = this.elemento(ref);
    if (!e) return { erro: "ref" };
    e.scrollIntoView({ block: "center", behavior: "instant" });
    e.focus({ preventScroll: true });
    const raiz = e.getRootNode();
    const ativo = raiz.activeElement || document.activeElement;
    const focou = ativo === e || e.contains(ativo);
    // Limpar: seleciona tudo (o texto novo substitui). Senao: cursor no fim (o texto vai depois)
    if (focou) {
      if (typeof e.select === "function" && (e.tagName === "TEXTAREA" || e.tagName === "INPUT")) {
        if (limpar) e.select();
        else {
          try {
            e.setSelectionRange(e.value.length, e.value.length);
          } catch {} // email e number nao tem selecao: o cursor ja fica no fim ao focar
        }
      } else if (e.isContentEditable) {
        const s = e.ownerDocument.getSelection();
        const r = e.ownerDocument.createRange();
        r.selectNodeContents(e);
        if (!limpar) r.collapse(false);
        s.removeAllRanges();
        s.addRange(r);
      }
    }
    return { focou, tipo: this.tipo(e), nome: this.nome(e), tinha: !!(e.value || (e.isContentEditable && e.innerText.trim())) };
  },

  /** Valor do campo depois de digitar (senha escondida) */
  valor(ref) {
    const e = ref ? this.elemento(ref) : document.activeElement;
    if (!e) return null;
    if (e.type === "password") return e.value ? "••••" : "";
    if ("value" in e && typeof e.value === "string") return this.limpo(e.value, 200);
    if (e.isContentEditable) return this.limpo(e.innerText, 200);
    return null;
  },

  /** Opcao de um <select> pelo valor ou pelo texto */
  escolher(ref, valor) {
    const e = this.elemento(ref);
    if (!e) return { erro: "ref" };
    if (e.tagName !== "SELECT") return { erro: "nao-select", tipo: this.tipo(e) };
    const v = String(valor).trim().toLowerCase();
    const ops = [...e.options];
    const o =
      ops.find((x) => x.value === valor) ||
      ops.find((x) => x.text.trim().toLowerCase() === v) ||
      ops.find((x) => x.text.trim().toLowerCase().includes(v) || x.value.toLowerCase() === v);
    if (!o) return { erro: "opcao", opcoes: ops.map((x) => this.limpo(x.text, 30)).slice(0, 30) };
    e.value = o.value;
    o.selected = true;
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
    return { escolhida: this.limpo(o.text, 60) };
  },

  /** Arquivo so entra em <input type=file> */
  ehArquivo(ref) {
    const e = this.elemento(ref);
    return e ? e.tagName === "INPUT" && e.type === "file" : null;
  },

  /** Texto visivel da pagina, em pedacos */
  texto({ inicio, max }) {
    const tudo = ((document.body || document.documentElement)?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
    inicio = Math.max(0, inicio || 0);
    return { titulo: document.title, url: location.href, total: tudo.length, inicio, pedaco: tudo.slice(inicio, inicio + (max || 12000)) };
  },

  tem(texto) {
    return ((document.body || document.documentElement)?.innerText || "").toLowerCase().includes(String(texto).toLowerCase());
  },

  medidas() {
    return {
      largura: innerWidth,
      altura: innerHeight,
      dpr: devicePixelRatio || 1,
      x: scrollX,
      y: scrollY,
      alturaTotal: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
      larguraTotal: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    };
  },

  rolagem() {
    return { y: Math.round(scrollY), max: Math.max(0, Math.round(document.documentElement.scrollHeight - innerHeight)), altura: innerHeight };
  },

  /** Onde o Claude vai clicar: um circulo que some (quem assiste ve o clique) */
  onda(x, y) {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;border-radius:50%;box-sizing:border-box;border:2px solid #d97757;background:rgba(217,119,87,.28);pointer-events:none;z-index:2147483647;transition:transform .45s ease-out,opacity .45s ease-out`;
    document.documentElement.appendChild(d);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      d.style.transform = "scale(1.9)";
      d.style.opacity = "0";
    }));
    setTimeout(() => d.remove(), 600);
    return true;
  },
})
