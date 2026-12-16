// Enderecos: reconhece os campos de um formulario de endereco (nome, CEP, rua, numero,
// telefone...). Roda de dois jeitos (enderecos.rs):
// - (script)(null) em toda pagina: clicou num campo de endereco, o navegador mostra os enderecos
//   salvos embaixo dele (a lista e desenhada fora da pagina, a pagina so diz onde o campo esta);
//   enviou um formulario com endereco, o navegador pergunta se salva;
// - (script)(endereco) quando a pessoa escolhe um endereco na lista: preenche o formulario.
(dados) => {
  if (window.top !== window && !dados) return;
  const wv = window.chrome && window.chrome.webview;
  if (!wv || location.protocol === "file:") return;

  const sem = (s) =>
    String(s || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();
  const visivel = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) && getComputedStyle(e).visibility !== "hidden";
  const DE_TEXTO = /^(text|tel|email|number|search|)$/;
  const campoDeTexto = (e) =>
    (e instanceof HTMLInputElement && DE_TEXTO.test(e.type)) || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement;

  // autocomplete do HTML: o jeito certo de o site dizer o que e cada campo
  const PADRAO = {
    name: "nome", "given-name": "primeiro", "family-name": "sobrenome", email: "email",
    tel: "telefone", "tel-national": "telefone", "tel-local": "telefone", "tel-area-code": "ddd",
    "postal-code": "cep", "street-address": "rua", "address-line1": "rua", "address-line2": "complemento",
    "address-level3": "bairro", "address-level2": "cidade", "address-level1": "estado",
  };
  // Sem autocomplete: pelo nome e id do campo; nao deu, pelo placeholder e rotulo. A ordem importa.
  const REGRAS = [
    [/(^|[^a-z])cep|postal|zip|post.?code/, "cep"],
    [/cpf|cnpj|cart[ao]o|card|cvv|cvc|senha|password|cupom|coupon|captcha|pesquis|busca|search|documento|document|empresa|company|razao|usuario|user|login|estado civil|nascimento|birth|(^|[^a-z])rg([^a-z]|$)|quantidade|qtd|valor|preco/, ""],
    [/e-?mail/, "email"],
    [/(^|[^a-z])ddd([^a-z]|$)|area.?code/, "ddd"],
    [/tel|fone|phone|celular|whats|mobile/, "telefone"],
    [/sobrenome|last.?name|family.?name|surname|(^|[^a-z])lname/, "sobrenome"],
    [/primeiro.?nome|first.?name|given.?name|(^|[^a-z])fname/, "primeiro"],
    [/complement|address.?(line.?)?2|endereco.?2|(^|[^a-z])apto|apartamento|(^|[^a-z])apt([^a-z]|$)|suite/, "complemento"],
    [/bairro|neighbou?rhood|district|distrito/, "bairro"],
    [/cidade|city|municipio|localidade|town/, "cidade"],
    [/(^|[^a-z])uf([^a-z]|$)|estado|state|province|provincia/, "estado"],
    [/(^|[^a-z])(numero|num|nro|n)([^a-z]|$)|number|numero/, "numero"],
    [/logradouro|endereco|(^|[^a-z])rua([^a-z]|$)|street|address|avenida|morada/, "rua"],
    [/nome|name|destinatario|recipient/, "nome"],
  ];
  const rotulo = (e) => {
    let t = e.labels ? [...e.labels].map((l) => l.textContent).join(" ") : "";
    const por = e.getAttribute("aria-labelledby");
    if (por) for (const id of por.split(/\s+/)) t += " " + ((document.getElementById(id) || {}).textContent || "");
    return t.slice(0, 200);
  };
  // autocomplete que o site pos, guardado antes de o Kestrel trocar por "off" (mais abaixo)
  const ORIGINAL = Symbol.for("kestrel.autocomplete");
  /** O que o campo pede ("" = nada de endereco) */
  const tipo = (e) => {
    if (!campoDeTexto(e) || e.disabled || e.readOnly) return "";
    const ac = String((ORIGINAL in e ? e[ORIGINAL] : e.getAttribute("autocomplete")) || "").toLowerCase().split(/\s+/).filter((t) => t && !/^(section-|shipping|billing|home|work|mobile|fax|pager)/.test(t));
    const pelo = ac.length ? PADRAO[ac[ac.length - 1]] : undefined;
    if (pelo) return pelo;
    if (ac.some((t) => /^(cc-|username|current-password|new-password|one-time-code|organization|bday|sex|url|photo)/.test(t))) return "";
    if (e.type === "email") return "email";
    if (e.type === "tel") return "telefone";
    // "Nome da rua e numero" no placeholder de um campo address_1: o nome do campo vem primeiro
    for (const texto of [sem(e.name + " " + e.id), sem([e.getAttribute("placeholder"), e.getAttribute("aria-label"), rotulo(e)].join(" "))])
      for (const [re, t] of REGRAS) if (re.test(texto)) return t;
    return "";
  };
  const camposDe = (raiz) =>
    [...raiz.querySelectorAll("input, select, textarea")].filter(visivel).map((e) => ({ e, t: tipo(e) })).filter((c) => c.t);
  const raizDe = (e) => e.form || document;
  /** Formulario de endereco: 3 tipos ou mais, e algum que so endereco tem (nao e login) */
  const ehEndereco = (raiz) => {
    if ([...raiz.querySelectorAll("input[type=password]")].some(visivel)) return false;
    const tipos = new Set(camposDe(raiz).map((c) => c.t));
    return tipos.size >= 3 && ["cep", "rua", "cidade"].some((t) => tipos.has(t));
  };

  const UFS = {
    AC: "Acre", AL: "Alagoas", AP: "Amapa", AM: "Amazonas", BA: "Bahia", CE: "Ceara", DF: "Distrito Federal",
    ES: "Espirito Santo", GO: "Goias", MA: "Maranhao", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais",
    PA: "Para", PB: "Paraiba", PR: "Parana", PE: "Pernambuco", PI: "Piaui", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte",
    RS: "Rio Grande do Sul", RO: "Rondonia", RR: "Roraima", SC: "Santa Catarina", SP: "Sao Paulo", SE: "Sergipe", TO: "Tocantins",
  };
  const ufDe = (s) => {
    const n = sem(s).trim();
    for (const [uf, nome] of Object.entries(UFS)) if (n === uf.toLowerCase() || n === sem(nome)) return uf;
    return "";
  };
  const digitos = (s) => String(s || "").replace(/\D/g, "");
  /** Telefone sem o +55: [ddd, numero] */
  const partesDoTelefone = (s) => {
    let d = digitos(s);
    if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
    return d.length >= 10 ? [d.slice(0, 2), d.slice(2)] : ["", d];
  };

  // ---------- preencher ----------
  if (dados) {
    const MARCA = Symbol.for("kestrel.endereco");
    const ativo = document.activeElement;
    const raiz = ativo && tipo(ativo) ? raizDe(ativo) : document;
    const campos = camposDe(raiz);
    const tem = new Set(campos.map((c) => c.t));
    const nomes = String(dados.nome || "").trim().split(/\s+/);
    const [ddd, local] = partesDoTelefone(dados.telefone);
    const valor = {
      nome: dados.nome,
      primeiro: tem.has("sobrenome") ? nomes[0] : dados.nome,
      sobrenome: nomes.slice(1).join(" "),
      email: dados.email,
      ddd,
      telefone: tem.has("ddd") && ddd ? local : dados.telefone,
      cep: dados.cep,
      // Um campo so para o endereco: rua, numero e complemento juntos ("Rua A, 12 - ap 3")
      rua: tem.has("numero")
        ? dados.rua
        : [[dados.rua, dados.numero].filter(Boolean).join(", "), tem.has("complemento") ? "" : dados.complemento].filter(Boolean).join(" - "),
      numero: dados.numero,
      complemento: dados.complemento,
      bairro: dados.bairro,
      cidade: dados.cidade,
      estado: dados.estado,
    };
    const por = (e, v) => {
      const proto = e instanceof HTMLSelectElement ? HTMLSelectElement : e instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(e, v);
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
      e[MARCA] = e.value;
    };
    const opcao = (s, t, v) => {
      const alvo = t === "estado" ? ufDe(v) : "";
      const quer = [sem(v), alvo.toLowerCase(), alvo ? sem(UFS[alvo]) : ""].filter(Boolean);
      const o = [...s.options].find((o) => quer.includes(sem(o.value).trim()) || quer.includes(sem(o.textContent).trim()));
      return o ? o.value : null;
    };
    let n = 0;
    for (const { e, t } of campos) {
      let v = valor[t];
      if (!v) continue;
      // So campo vazio, o clicado ou um que o Kestrel preencheu antes (a pessoa nao mexeu)
      if (e.value && e !== ativo && e[MARCA] !== e.value) continue;
      if (e instanceof HTMLSelectElement) v = opcao(e, t, v);
      else if (t === "estado" && e.maxLength === 2) v = ufDe(v) || v;
      if (v === null) continue;
      if (e.maxLength > 0 && v.length > e.maxLength) v = digitos(v).length <= e.maxLength && /^(cep|telefone|ddd)$/.test(t) ? digitos(v) : v.slice(0, e.maxLength);
      por(e, v);
      n++;
    }
    if (ativo && ativo.focus) ativo.focus();
    return n;
  }

  // ---------- na pagina ----------
  const enviarCampo = (c) => wv.postMessage(JSON.stringify({ navegadorCampoEndereco: c }));
  let aberto = false, tab = 0;
  const mostrar = (e) => {
    const r = e.getBoundingClientRect();
    aberto = true;
    enviarCampo({ x: r.left, y: r.top, w: r.width, h: r.height, dpr: devicePixelRatio });
  };
  const fechar = () => { if (aberto) { aberto = false; enviarCampo(null); } };
  // Formulario de endereco: a lista e a do Kestrel. A sugestao do proprio WebView2 (o que foi
  // digitado antes naquele campo) abriria por cima dela; "off" antes do clique chegar nele a
  // desliga so nesse campo.
  const soAListaDoKestrel = (e) => {
    if (ORIGINAL in e) return;
    e[ORIGINAL] = e.getAttribute("autocomplete");
    e.setAttribute("autocomplete", "off");
  };
  /** Campo de endereco que mostra a lista (e-mail fica com a lista das senhas) */
  const daLista = (e) => e instanceof Element && campoDeTexto(e) && !(e instanceof HTMLSelectElement) && e.type !== "email" && !!tipo(e) && tipo(e) !== "email" && ehEndereco(raizDe(e));
  addEventListener("pointerdown", (e) => { if (daLista(e.target)) { soAListaDoKestrel(e.target); mostrar(e.target); } else fechar(); }, true);
  addEventListener("keydown", (e) => { if (e.key === "Tab") tab = Date.now(); else if (e.key === "Escape" || e.key.length === 1) fechar(); }, true);
  addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && aberto && daLista(e.target)) { e.preventDefault(); wv.postMessage(JSON.stringify({ navegadorTecla: "baixo" })); }
  }, true);
  addEventListener("focusin", (e) => {
    if (!daLista(e.target)) return fechar();
    soAListaDoKestrel(e.target);
    if (Date.now() - tab < 500) mostrar(e.target);
  }, true);
  addEventListener("focusout", () => setTimeout(() => { if (!document.hasFocus() || !daLista(document.activeElement)) fechar(); }, 0), true);
  addEventListener("scroll", fechar, true);
  addEventListener("resize", fechar);
  addEventListener("pagehide", fechar);

  // Enviou um formulario com endereco: o navegador pergunta se salva
  let ultimo = "";
  const capturar = (raiz) => {
    if (!ehEndereco(raiz)) return;
    const d = {};
    for (const { e, t } of camposDe(raiz)) {
      const v = (e instanceof HTMLSelectElement ? (e.selectedOptions[0] || {}).textContent || "" : e.value).trim();
      if (v && !d[t]) d[t] = v.slice(0, 200);
    }
    if (!d.nome && d.primeiro) d.nome = [d.primeiro, d.sobrenome].filter(Boolean).join(" ");
    if (d.ddd && d.telefone && digitos(d.telefone).length <= 9) d.telefone = `(${digitos(d.ddd)}) ${d.telefone}`;
    if (d.estado) d.estado = ufDe(d.estado) || d.estado;
    delete d.primeiro; delete d.sobrenome; delete d.ddd;
    if (!d.rua || !(d.cep || d.cidade) || Object.keys(d).length < 3) return;
    const chave = JSON.stringify(d);
    if (chave === ultimo) return;
    ultimo = chave;
    wv.postMessage(JSON.stringify({ navegadorEndereco: d }));
  };
  const SEGUIR = /continu|salv|confirm|finaliz|proxim|avancar|enviar|cadastr|comprar|pagar|concluir|entregar|save|next|submit|place order|checkout|send|ok/;
  addEventListener("submit", (e) => capturar(e.target instanceof HTMLFormElement ? e.target : document), true);
  addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button, input[type=submit], [role=button]");
    if (!b) return;
    const texto = sem(b.textContent + " " + (b.value || "") + " " + (b.getAttribute("aria-label") || ""));
    if (b.type === "submit" || SEGUIR.test(texto)) capturar(b.form || document);
  }, true);
}
