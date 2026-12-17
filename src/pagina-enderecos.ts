// Janela Enderecos: lista, adiciona, edita e apaga os enderecos que o Kestrel preenche nos
// formularios (enderecos.rs). Os textos vieram de sites: so textContent, nunca innerHTML.
import { invoke } from "@tauri-apps/api/core";
import "./folha.ts"; // abre por cima do site, com X e Esc

type Endereco = {
  id: string;
  nome: string;
  telefone: string;
  email: string;
  cep: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  estado: string;
  alterado: number;
};
type Campo = Exclude<keyof Endereco, "id" | "alterado">;

const lista = document.getElementById("lista")!;
const filtro = document.getElementById("filtro") as HTMLInputElement;
const aviso = document.getElementById("aviso")!;
let enderecos: Endereco[] = [];
let editando: string | null = null; // id em edicao, "" = novo

/** Os campos do formulario: rotulo, colunas na grade (12 por linha) e o autocomplete */
const CAMPOS: [Campo, string, number, string][] = [
  ["nome", "Nome", 5, "name"],
  ["telefone", "Telefone", 3, "tel"],
  ["email", "E-mail", 4, "email"],
  ["cep", "CEP", 3, "postal-code"],
  ["rua", "Rua", 7, "address-line1"],
  ["numero", "Número", 2, "off"],
  ["complemento", "Complemento", 3, "address-line2"],
  ["bairro", "Bairro", 3, "off"],
  ["cidade", "Cidade", 4, "address-level2"],
  ["estado", "Estado (UF)", 2, "address-level1"],
];

function avisar(texto: string, erro = false) {
  aviso.textContent = texto;
  aviso.className = "aviso" + (erro ? " erro" : "");
  aviso.hidden = !texto;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe = "", texto = "") {
  const e = document.createElement(tag);
  e.className = classe;
  e.textContent = texto;
  return e;
}

function botao(texto: string, acao: () => void, classe = "acao") {
  const b = el("button", classe, texto);
  b.type = "button";
  b.onclick = acao;
  return b;
}

async function carregar() {
  try {
    enderecos = await invoke<Endereco[]>("listar_enderecos");
  } catch (e) {
    avisar(`Não consegui abrir os endereços: ${e}`, true);
  }
  desenhar();
}

/** "Rua das Flores, 12 - ap 3" */
function linhaDaRua(e: Pick<Endereco, "rua" | "numero" | "complemento">) {
  return [[e.rua, e.numero].filter(Boolean).join(", "), e.complemento].filter(Boolean).join(" - ");
}

function lugar(e: Endereco) {
  const cidade = [e.cidade, e.estado].filter(Boolean).join(" - ");
  return [[e.bairro, cidade].filter(Boolean).join(", "), e.cep].filter(Boolean).join(" · ");
}

function formulario(e?: Endereco) {
  const f = el("form", "edicao");
  const entradas = new Map<Campo, HTMLInputElement>();
  for (const [campo, rotulo, colunas, auto] of CAMPOS) {
    const l = el("label", "", rotulo);
    l.style.gridColumn = `span ${colunas}`;
    const i = el("input");
    i.value = e?.[campo] ?? "";
    i.spellcheck = false;
    // autocomplete diferente do padrao: o preenchimento do WebView2 nao se mete nesta janela
    i.setAttribute("autocomplete", auto === "off" ? "off" : `section-kestrel ${auto}`);
    if (campo === "estado") i.maxLength = 30;
    if (campo === "telefone") i.type = "tel";
    if (campo === "email") i.type = "email";
    entradas.set(campo, i);
    l.append(i);
    f.append(l);
  }
  const botoes = el("div", "botoes");
  botoes.append(botao("Cancelar", () => ((editando = null), avisar(""), desenhar())), el("button", "acao principal", "Salvar"));
  f.append(botoes);
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const dados = Object.fromEntries([...entradas].map(([k, i]) => [k, i.value])) as Record<Campo, string>;
    try {
      await invoke("salvar_endereco", { endereco: { ...dados, id: e?.id ?? "", alterado: 0 } });
      editando = null;
      avisar("");
      await carregar();
    } catch (err) {
      avisar(String(err).replace(/^./, (c) => c.toUpperCase()) + ".", true);
    }
  };
  requestAnimationFrame(() => entradas.get("nome")!.focus());
  return f;
}

function linha(e: Endereco) {
  const li = el("li", "item");
  if (editando === e.id) {
    li.append(formulario(e));
    return li;
  }
  const texto = el("div", "endereco-texto");
  const rua = linhaDaRua(e);
  texto.append(el("span", "endereco-titulo", e.nome || rua || e.cep));
  const detalhe = [e.nome ? rua : "", lugar(e)].filter(Boolean).join(" · ");
  if (detalhe) texto.append(el("span", "endereco-detalhe", detalhe));
  const contato = [e.telefone, e.email].filter(Boolean).join(" · ");
  if (contato) texto.append(el("span", "endereco-contato", contato));
  li.append(texto, botao("Editar", () => ((editando = e.id), avisar(""), desenhar())));
  let confirmando = 0;
  const excluir = botao("Excluir", async () => {
    if (Date.now() - confirmando > 3000) {
      confirmando = Date.now();
      excluir.textContent = "Confirmar?";
      setTimeout(() => (excluir.textContent = "Excluir"), 3000);
      return;
    }
    await invoke("excluir_endereco", { id: e.id });
    await carregar();
  });
  li.append(excluir);
  return li;
}

function desenhar() {
  const termos = filtro.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visiveis = enderecos.filter((e) => {
    const tudo = CAMPOS.map(([c]) => e[c]).join(" ").toLowerCase();
    return termos.every((t) => tudo.includes(t));
  });
  const ul = el("ul", "grupo");
  if (editando === "") {
    const li = el("li", "item");
    li.append(formulario());
    ul.append(li);
  }
  for (const e of visiveis) ul.append(linha(e));
  lista.replaceChildren();
  if (ul.children.length) lista.append(el("p", "contagem", `${enderecos.length} endereço(s)`), ul);
  else lista.append(el("p", "vazio", termos.length ? "Nada encontrado." : "Nenhum endereço salvo ainda."));
}

document.getElementById("adicionar")!.onclick = () => {
  editando = "";
  avisar("");
  desenhar();
};
filtro.oninput = desenhar;
// Endereco salvo pela barra enquanto esta janela esta aberta
window.addEventListener("focus", () => {
  if (editando === null) carregar();
});
carregar();
