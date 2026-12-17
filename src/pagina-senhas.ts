// Janela Senhas: lista sem as senhas; mostrar, copiar e exportar pedem o Windows Hello (no Rust).
// A verificacao (fracas, repetidas, vazadas) tambem e feita no Rust: aqui so chegam as marcas.
// Site e usuario vem de paginas quaisquer: so textContent, nunca innerHTML.
import { invoke } from "@tauri-apps/api/core";
import "./folha.ts"; // abre por cima do site, com X e Esc
import { urlCurta } from "./historico.ts";

type Resumo = { id: string; origem: string; usuario: string; alterada: number };
/** `vazada`: vezes em vazamentos (null = ainda nao procurada); `repetida`: em quantos outros sites */
type Saude = { id: string; fraca: boolean; repetida: number; vazada: number | null };
type Filtro = "todas" | "vazadas" | "repetidas" | "fracas";

const lista = document.getElementById("lista")!;
const filtro = document.getElementById("filtro") as HTMLInputElement;
const aviso = document.getElementById("aviso")!;
const arquivo = document.getElementById("arquivo") as HTMLInputElement;
const secaoSaude = document.getElementById("saude")!;
const textoSaude = document.getElementById("saude-texto")!;
const filtros = document.getElementById("filtros")!;
const verificar = document.getElementById("verificar") as HTMLButtonElement;
let contas: Resumo[] = [];
let saude = new Map<string, Saude>();
let mostrar: Filtro = "todas";
let editando: string | null = null; // id em edicao, "" = nova

function avisar(texto: string, erro = false, ...extra: HTMLElement[]) {
  aviso.textContent = texto;
  aviso.append(...extra);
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
    guardarSaude(await invoke<Saude[]>("saude_das_senhas"));
  } catch (e) {
    avisar(`Não consegui abrir o cofre: ${e}`, true);
  }
  desenhar();
}

function guardarSaude(lista: Saude[]) {
  saude = new Map(lista.map((s) => [s.id, s]));
}

const problemas: Record<Exclude<Filtro, "todas">, (s: Saude) => boolean> = {
  vazadas: (s) => !!s.vazada,
  repetidas: (s) => s.repetida > 0,
  fracas: (s) => s.fraca,
};

function passa(c: Resumo) {
  if (mostrar === "todas") return true;
  const s = saude.get(c.id);
  return !!s && problemas[mostrar](s);
}

/** Resumo da verificacao e os filtros (Todas, Vazadas, Repetidas, Fracas) */
function desenharSaude() {
  secaoSaude.hidden = !contas.length;
  const lista = contas.map((c) => saude.get(c.id)).filter((s): s is Saude => !!s);
  const n = { vazadas: 0, repetidas: 0, fracas: 0 };
  for (const s of lista) for (const k of Object.keys(n) as (keyof typeof n)[]) if (problemas[k](s)) n[k]++;
  const procurou = lista.length > 0 && lista.every((s) => s.vazada !== null);
  const partes = [
    n.vazadas ? `${n.vazadas} apareceu(ram) em vazamentos` : procurou ? "nenhuma apareceu em vazamentos" : "",
    n.repetidas ? `${n.repetidas} repetida(s) em outros sites` : "",
    n.fracas ? `${n.fracas} fraca(s)` : "",
  ].filter(Boolean);
  textoSaude.textContent = partes.length
    ? partes.join(" · ").replace(/^./, (c) => c.toUpperCase()) + "."
    : "Nenhuma senha fraca ou repetida.";
  textoSaude.className = "saude-texto" + (n.vazadas || n.repetidas || n.fracas ? " alerta" : " ok");
  if (mostrar !== "todas" && !n[mostrar]) mostrar = "todas";
  const chips: [Filtro, string][] = [["todas", `Todas (${contas.length})`]];
  if (n.vazadas) chips.push(["vazadas", `Vazadas (${n.vazadas})`]);
  if (n.repetidas) chips.push(["repetidas", `Repetidas (${n.repetidas})`]);
  if (n.fracas) chips.push(["fracas", `Fracas (${n.fracas})`]);
  filtros.hidden = chips.length < 2;
  filtros.replaceChildren(
    ...chips.map(([f, texto]) => {
      const b = el("button", "chip" + (f === mostrar ? " ativo" : ""), texto);
      b.type = "button";
      b.setAttribute("aria-pressed", String(f === mostrar));
      b.onclick = () => ((mostrar = f), desenhar());
      return b;
    }),
  );
}

/** Marcas da linha: vazada, repetida, fraca */
function marcas(c: Resumo): HTMLElement[] {
  const s = saude.get(c.id);
  if (!s) return [];
  const m: HTMLElement[] = [];
  if (s.vazada) {
    const e = el("span", "marca vazada", "Vazada");
    e.title = `Apareceu ${s.vazada.toLocaleString("pt-BR")} vez(es) em vazamentos de dados. Troque no site.`;
    m.push(e);
  }
  if (s.repetida) {
    const e = el("span", "marca repetida", "Repetida");
    e.title = `A mesma senha está em mais ${s.repetida} site(s): se um vazar, os outros ficam expostos.`;
    m.push(e);
  }
  if (s.fraca) {
    const e = el("span", "marca fraca", "Fraca");
    e.title = "Curta, comum ou fácil de adivinhar.";
    m.push(e);
  }
  return m;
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
  // A coluna das marcas existe em toda linha (vazia ou nao): as colunas ficam alinhadas
  const caixa = el("span", "marcas");
  caixa.append(...marcas(c));
  li.append(caixa);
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
  desenharSaude();
  const visiveis = contas.filter((c) => passa(c) && termos.every((t) => (c.origem + " " + c.usuario).toLowerCase().includes(t)));
  const ul = el("ul", "grupo");
  if (editando === "") {
    const li = el("li", "item");
    li.append(formulario());
    ul.append(li);
  }
  for (const c of visiveis) ul.append(linha(c));
  lista.replaceChildren();
  lista.classList.toggle("sem-marcas", ![...saude.values()].some((s) => s.fraca || s.repetida || s.vazada));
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

verificar.onclick = async () => {
  verificar.disabled = true;
  verificar.textContent = "Procurando…";
  try {
    guardarSaude(await invoke<Saude[]>("verificar_vazamentos"));
    const vazadas = [...saude.values()].filter((s) => s.vazada).length;
    if (vazadas) mostrar = "vazadas";
    avisar(
      vazadas
        ? `${vazadas} senha(s) apareceram em vazamentos de dados. Troque essas senhas nos sites (e em todo site onde você usa a mesma).`
        : "Nenhuma das suas senhas apareceu nos vazamentos conhecidos.",
      vazadas > 0,
    );
  } catch (e) {
    avisar(String(e), true);
  }
  verificar.disabled = false;
  verificar.textContent = "Procurar em vazamentos";
  desenhar();
};

/** "2026-12-15" no relogio da pessoa (o nome do arquivo) */
const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

document.getElementById("exportar")!.onclick = async () => {
  try {
    const [n, caminho] = await invoke<[number, string]>("exportar_senhas", { dia: hoje() });
    const mostrarNaPasta = botao("Mostrar na pasta", () => invoke("mostrar_download", { caminho }));
    avisar(
      `Exportei ${n} senha(s) para ${caminho.split(/[\\/]/).pop()}, nos Downloads. Chrome, Edge, Firefox e Bitwarden importam esse arquivo. ` +
        "Ele guarda as senhas sem proteção: apague depois de importar. ",
      false,
      mostrarNaPasta,
    );
  } catch (e) {
    avisar(String(e), true);
  }
};

filtro.oninput = desenhar;
// Senha salva pela barra enquanto esta janela esta aberta
window.addEventListener("focus", carregar);
carregar();
