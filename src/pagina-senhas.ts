// Janela Senhas: lista sem as senhas; mostrar e copiar pedem o Windows Hello (no Rust).
// Site e usuario vem de paginas quaisquer: so textContent, nunca innerHTML.
import { invoke } from "@tauri-apps/api/core";
import { urlCurta } from "./historico.ts";
import "./pagina-historico.css";
import "./pagina-senhas.css";

type Resumo = { id: string; origem: string; usuario: string; alterada: number };

const lista = document.getElementById("lista")!;
const filtro = document.getElementById("filtro") as HTMLInputElement;
const aviso = document.getElementById("aviso")!;
const arquivo = document.getElementById("arquivo") as HTMLInputElement;
let contas: Resumo[] = [];
let editando: string | null = null; // id em edicao, "" = nova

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

function botao(texto: string, acao: () => void, titulo = "") {
  const b = el("button", "acao", texto);
  b.type = "button";
  b.title = titulo;
  b.onclick = acao;
  return b;
}

async function carregar() {
  try {
    contas = await invoke<Resumo[]>("listar_senhas");
  } catch (e) {
    avisar(`Não consegui abrir o cofre: ${e}`, true);
  }
  desenhar();
}

async function revelar(id: string) {
  try {
    return await invoke<string>("revelar_senha", { id });
  } catch (e) {
    avisar(String(e), true);
    return null;
  }
}

function formulario(c?: Resumo) {
  const f = el("form", "edicao");
  const site = el("input");
  site.placeholder = "Site (ex.: github.com)";
  site.value = c ? c.origem : "";
  site.required = true;
  const usuario = el("input");
  usuario.placeholder = "Usuário";
  usuario.value = c?.usuario ?? "";
  const senha = el("input");
  senha.type = "password";
  senha.placeholder = c ? "Nova senha (em branco mantém a atual)" : "Senha";
  senha.required = !c;
  for (const i of [site, usuario, senha]) {
    i.spellcheck = false;
    i.autocomplete = "off";
  }
  const salvar = el("button", "acao principal", "Salvar");
  f.append(site, usuario, senha, salvar, botao("Cancelar", () => ((editando = null), desenhar())));
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await invoke("salvar_conta", { id: c?.id ?? null, site: site.value, usuario: usuario.value, senha: senha.value });
      editando = null;
      avisar("");
      await carregar();
    } catch (err) {
      avisar(String(err), true);
    }
  };
  requestAnimationFrame(() => (c ? senha : site).focus());
  return f;
}

function linha(c: Resumo) {
  const li = el("li", "item");
  if (editando === c.id) {
    li.append(formulario(c));
    return li;
  }
  li.append(el("span", "site", urlCurta(c.origem)), el("span", "usuario", c.usuario || "(sem usuário)"));
  const senha = el("span", "senha", "••••••••");
  li.append(senha);

  let escondendo = 0;
  li.append(
    botao("Mostrar", async () => {
      const s = await revelar(c.id);
      if (s === null) return;
      senha.textContent = s;
      clearTimeout(escondendo);
      escondendo = window.setTimeout(() => (senha.textContent = "••••••••"), 20000);
    }, "Mostrar por 20 segundos"),
    botao("Copiar", async () => {
      const s = await revelar(c.id);
      if (s === null) return;
      await navigator.clipboard.writeText(s);
      avisar(`Senha de ${urlCurta(c.origem)} copiada.`);
    }),
    botao("Editar", () => ((editando = c.id), desenhar())),
  );
  let confirmando = 0;
  const excluir = botao("Excluir", async () => {
    if (Date.now() - confirmando > 3000) {
      confirmando = Date.now();
      excluir.textContent = "Confirmar?";
      setTimeout(() => (excluir.textContent = "Excluir"), 3000);
      return;
    }
    await invoke("excluir_conta", { id: c.id });
    await carregar();
  });
  li.append(excluir);
  return li;
}

function desenhar() {
  const termos = filtro.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visiveis = contas.filter((c) => termos.every((t) => (c.origem + " " + c.usuario).toLowerCase().includes(t)));
  const ul = el("ul", "grupo");
  if (editando === "") {
    const li = el("li", "item");
    li.append(formulario());
    ul.append(li);
  }
  for (const c of visiveis) ul.append(linha(c));
  lista.replaceChildren();
  if (ul.children.length) lista.append(el("p", "contagem", `${contas.length} senha(s)`), ul);
  else lista.append(el("p", "vazio", termos.length ? "Nada encontrado." : "Nenhuma senha salva ainda."));
}

document.getElementById("adicionar")!.onclick = () => {
  editando = "";
  desenhar();
};

arquivo.onchange = async () => {
  const f = arquivo.files?.[0];
  arquivo.value = "";
  if (!f) return;
  try {
    const [ok, ignoradas] = await invoke<[number, number]>("importar_csv", { texto: await f.text() });
    avisar(
      `Importei ${ok} senha(s)` +
        (ignoradas ? ` (${ignoradas} ignorada(s): apps de celular ou sem senha)` : "") +
        `. Agora apague o arquivo ${f.name}: ele guarda as senhas sem proteção.`,
    );
    await carregar();
  } catch (e) {
    avisar(String(e), true);
  }
};

filtro.oninput = desenhar;
// Senha salva pela barra enquanto esta janela esta aberta
window.addEventListener("focus", carregar);
carregar();
