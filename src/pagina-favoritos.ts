// Pagina Favoritos (Ctrl+Shift+O): organizar como no gerenciador do Chrome. Pastas ao lado,
// favoritos da pasta aberta na lista; editar, arrastar para reordenar ou para outra pasta,
// renomear e excluir pasta, importar e exportar. Roda numa aba, na origem do app: le o mesmo
// localStorage da barra. Titulos vem de sites quaisquer: so textContent, nunca innerHTML.
import "./links-do-app.ts";
import * as F from "./favoritos.ts";
import { urlCurta } from "./historico.ts";
import { monograma } from "./monograma.ts";

const navPastas = document.getElementById("pastas")!;
const conteudo = document.getElementById("conteudo")!;
const filtro = document.getElementById("filtro") as HTMLInputElement;
const arquivo = document.getElementById("arquivo") as HTMLInputElement;
const exportar = document.getElementById("exportar") as HTMLButtonElement;
const aviso = document.getElementById("aviso")!;
const listaPastas = document.getElementById("lista-pastas") as HTMLDataListElement;

/** Tipo proprio no arrastar: soltar texto ou link de fora nao conta */
const TIPO_ARRASTO = "application/x-kestrel-favorito";
const SEM_PASTA = "Sem pasta";

/** Pasta aberta ("" = sem pasta) */
let atual = "";
/** Favorito com o formulario de edicao aberto */
let editando: string | null = null;
let renomeando = false;
/** Lista de antes da ultima remocao ou importacao, para o Desfazer */
let desfazer: F.Favorito[] | null = null;
let confirmarExclusao = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe = "", texto = "") {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  e.textContent = texto;
  return e;
}

function botao(classe: string, rotulo: string, texto: string, acao: () => void) {
  const b = el("button", classe, texto);
  b.type = "button";
  b.title = rotulo;
  b.setAttribute("aria-label", rotulo);
  b.onclick = acao;
  return b;
}

const nomeDe = (f: F.Favorito) => f.titulo || urlCurta(f.url);

function avisar(texto: string) {
  aviso.replaceChildren(texto);
  if (desfazer) {
    const antes = desfazer;
    aviso.append(" ", botao("link-botao", "Desfazer", "Desfazer", () => salvar(antes, "Desfeito.")));
  }
}

/** Grava, avisa e redesenha. `antes`: a lista de antes, para o Desfazer */
function salvar(lista: F.Favorito[], mensagem = "", antes: F.Favorito[] | null = null) {
  F.gravar(lista);
  desfazer = antes;
  avisar(mensagem);
  desenhar();
}

/** Alvo de soltar: um favorito (vai para antes dele) ou uma pasta (vai para o fim dela) */
function soltavel(alvo: HTMLElement, destino: () => { antesDe: string } | { pasta: string }) {
  alvo.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes(TIPO_ARRASTO)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    alvo.classList.add("soltar");
  });
  alvo.addEventListener("dragleave", (e) => {
    if (!alvo.contains(e.relatedTarget as Node | null)) alvo.classList.remove("soltar");
  });
  alvo.addEventListener("drop", (e) => {
    alvo.classList.remove("soltar");
    const url = e.dataTransfer?.getData(TIPO_ARRASTO);
    if (!url) return;
    e.preventDefault();
    e.stopPropagation();
    const d = destino();
    const lista = F.ler();
    const nova = F.mover(lista, url, d);
    if (nova === lista) return;
    const mudouPasta = lista.find((f) => f.url === url)?.pasta !== nova.find((f) => f.url === url)?.pasta;
    salvar(nova, mudouPasta ? `Movido para ${nova.find((f) => f.url === url)?.pasta || SEM_PASTA}.` : "");
  });
}

function linha(f: F.Favorito, naBusca: boolean) {
  if (editando === f.url) return formulario(f);
  const li = el("li", "item");
  li.draggable = true;
  li.addEventListener("dragstart", (e) => {
    e.dataTransfer!.setData(TIPO_ARRASTO, f.url);
    e.dataTransfer!.effectAllowed = "move";
    li.classList.add("arrastando");
  });
  li.addEventListener("dragend", () => li.classList.remove("arrastando"));
  // Na busca a lista mistura pastas: reordenar ali confundiria
  if (!naBusca) soltavel(li, () => ({ antesDe: f.url }));
  const a = el("a", "link");
  a.href = f.url;
  a.title = f.url;
  a.draggable = false;
  a.append(el("span", "titulo", nomeDe(f)), el("span", "url", urlCurta(f.url)));
  li.append(monograma(f.url), a);
  if (naBusca) li.append(el("span", "pasta-do-item", f.pasta || SEM_PASTA));
  li.append(
    botao("acao editar", `Editar ${nomeDe(f)}`, "✎", () => {
      editando = f.url;
      renomeando = false;
      desenhar();
    }),
    botao("acao remover", `Tirar ${nomeDe(f)} dos favoritos`, "×", () => {
      const antes = F.ler();
      salvar(
        antes.filter((x) => x.url !== f.url),
        `“${nomeDe(f)}” saiu dos favoritos.`,
        antes,
      );
    }),
  );
  return li;
}

function campo(rotulo: string, valor: string) {
  const l = el("label", "campo");
  const i = el("input");
  i.value = valor;
  i.spellcheck = false;
  l.append(el("span", "rotulo", rotulo), i);
  return [l, i] as const;
}

function formulario(f: F.Favorito) {
  const li = el("li", "item editando");
  const form = el("form", "edicao");
  const [lNome, nome] = campo("Nome", f.titulo);
  const [lEndereco, endereco] = campo("Endereço", f.url);
  const [lPasta, pasta] = campo("Pasta", f.pasta);
  pasta.setAttribute("list", "lista-pastas");
  pasta.placeholder = "Sem pasta (use / para subpasta)";
  const erro = el("p", "erro");
  erro.setAttribute("role", "alert");
  const salvarB = el("button", "primario", "Salvar");
  salvarB.type = "submit";
  const cancelar = botao("", "Cancelar", "Cancelar", () => fecharFormulario());
  const botoes = el("div", "botoes");
  botoes.append(erro, cancelar, salvarB);
  form.append(lNome, lEndereco, lPasta, botoes);
  form.onsubmit = (e) => {
    e.preventDefault();
    const r = F.editar(F.ler(), f.url, { titulo: nome.value, url: endereco.value, pasta: pasta.value });
    if ("erro" in r) {
      erro.textContent = r.erro;
      return;
    }
    editando = null;
    const novaPasta = F.normalizarPasta(pasta.value);
    salvar(r.lista, novaPasta === f.pasta ? "Favorito salvo." : `Favorito salvo em ${novaPasta || SEM_PASTA}.`);
  };
  form.onkeydown = (e) => {
    if (e.key === "Escape") fecharFormulario();
  };
  li.append(form);
  requestAnimationFrame(() => {
    nome.focus();
    nome.select();
  });
  return li;
}

function fecharFormulario() {
  editando = null;
  renomeando = false;
  desenhar();
}

function botaoPasta(lista: F.Favorito[], pasta: string, buscando: boolean) {
  const partes = pasta ? pasta.split(" / ") : [];
  const quantos = pasta ? lista.filter((f) => F.naPasta(f, pasta)).length : lista.filter((f) => !f.pasta).length;
  const b = el("button", "pasta" + (pasta === atual && !buscando ? " atual" : ""));
  b.type = "button";
  b.title = pasta || "Favoritos sem pasta (na nova aba, os blocos de cima)";
  b.style.paddingLeft = `${12 + Math.max(0, partes.length - 1) * 16}px`;
  b.append(el("span", "nome-pasta", partes.at(-1) ?? SEM_PASTA), el("span", "quantos", String(quantos)));
  b.onclick = () => {
    atual = pasta;
    filtro.value = "";
    editando = null;
    renomeando = false;
    desenhar();
  };
  soltavel(b, () => ({ pasta }));
  return b;
}

function cabecalho(quantos: number) {
  const cab = el("div", "cabecalho-pasta");
  if (renomeando && atual) {
    const form = el("form", "renomear");
    const input = el("input");
    input.value = atual;
    input.spellcheck = false;
    input.setAttribute("aria-label", "Novo nome da pasta");
    const ok = el("button", "primario", "Salvar");
    ok.type = "submit";
    form.append(input, botao("", "Cancelar", "Cancelar", () => fecharFormulario()), ok);
    form.onsubmit = (e) => {
      e.preventDefault();
      const novo = F.normalizarPasta(input.value);
      if (!novo) return;
      const de = atual;
      renomeando = false;
      atual = novo;
      salvar(F.renomearPasta(F.ler(), de, novo), novo === de ? "" : `Pasta renomeada para ${novo}.`);
    };
    form.onkeydown = (e) => {
      if (e.key === "Escape") fecharFormulario();
    };
    cab.append(form);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
    return cab;
  }
  cab.append(el("h2", "", atual || SEM_PASTA));
  if (atual) {
    const excluir = botao("botao-texto perigo", "Excluir a pasta com os favoritos dela", "Excluir pasta", () => {
      if (Date.now() - confirmarExclusao < 3000) {
        const antes = F.ler();
        const nome = atual;
        confirmarExclusao = 0;
        atual = "";
        salvar(F.removerPasta(antes, nome), `Pasta ${nome} excluída com ${quantos} favorito(s).`, antes);
      } else {
        // Dois cliques, sem confirm() (trava a janela); so o texto muda, sem redesenhar
        confirmarExclusao = Date.now();
        excluir.textContent = `Clique de novo para excluir ${quantos} favorito(s)`;
        setTimeout(() => (excluir.textContent = "Excluir pasta"), 3000);
      }
    });
    cab.append(
      botao("botao-texto", "Renomear a pasta", "Renomear", () => {
        renomeando = true;
        editando = null;
        desenhar();
      }),
      excluir,
    );
  }
  // Soltar no titulo: vai para o fim da pasta
  soltavel(cab, () => ({ pasta: atual }));
  return cab;
}

function desenhar() {
  const lista = F.ler();
  const todas = F.pastas(lista);
  if (atual && !todas.includes(atual)) atual = ""; // ficou vazia ou foi renomeada fora daqui
  listaPastas.replaceChildren(
    ...todas.map((p) => {
      const o = el("option");
      o.value = p;
      return o;
    }),
  );
  const termos = filtro.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  navPastas.replaceChildren(...["", ...todas].map((p) => botaoPasta(lista, p, termos.length > 0)));

  if (termos.length) {
    const achados = lista.filter((f) => termos.every((t) => (f.url + " " + f.titulo + " " + f.pasta).toLowerCase().includes(t)));
    const cab = el("div", "cabecalho-pasta");
    cab.append(el("h2", "", achados.length ? `${achados.length} encontrado(s)` : "Nada encontrado"));
    const ul = el("ul", "grupo");
    ul.append(...achados.map((f) => linha(f, true)));
    conteudo.replaceChildren(cab, ...(achados.length ? [ul] : []));
    return;
  }
  const daPasta = lista.filter((f) => f.pasta === atual);
  const ul = el("ul", "grupo");
  ul.append(...daPasta.map((f) => linha(f, false)));
  let vazio = "";
  if (!lista.length) vazio = "Nenhum favorito ainda. Clique na estrela da barra de endereço para guardar o site aberto, ou use Importar.";
  else if (!daPasta.length) vazio = atual ? "Nenhum favorito direto nesta pasta: veja as pastas de dentro, ao lado." : "Nenhum favorito sem pasta.";
  const quantos = atual ? lista.filter((f) => F.naPasta(f, atual)).length : daPasta.length;
  conteudo.replaceChildren(cabecalho(quantos), daPasta.length ? ul : el("p", "vazio", vazio));
}

arquivo.onchange = async () => {
  const f = arquivo.files?.[0];
  arquivo.value = "";
  if (!f) return;
  const lidos = F.lerHtmlChrome(await f.text());
  if (!lidos.length) return avisar("Esse arquivo não tem favoritos (use o HTML exportado pelo Chrome, Edge ou Firefox).");
  const antes = F.ler();
  const { lista, entraram } = F.juntar(antes, lidos);
  const repetidos = lidos.length - entraram;
  salvar(lista, `${entraram} favorito(s) importado(s)${repetidos ? `, ${repetidos} já existia(m)` : ""}.`, entraram ? antes : null);
};

exportar.onclick = () => {
  const lista = F.ler();
  if (!lista.length) return avisar("Não há favoritos para exportar.");
  const url = URL.createObjectURL(new Blob([F.exportarHtml(lista)], { type: "text/html" }));
  const a = el("a");
  a.href = url;
  a.download = `favoritos-kestrel-${new Date().toISOString().slice(0, 10)}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  desfazer = null;
  avisar(`${lista.length} favorito(s) exportado(s) para os downloads. O Chrome, o Edge e o Firefox importam esse arquivo.`);
};

filtro.oninput = () => {
  editando = null;
  renomeando = false;
  desenhar();
};

// A estrela da barra grava enquanto esta pagina esta aberta; o Desfazer deixa de valer (perderia o
// que ela gravou). Com um formulario aberto espera: fechar redesenha (senao perderia o digitado).
window.addEventListener("storage", (e) => {
  if (e.key !== "favoritos") return;
  desfazer = null;
  if (!editando && !renomeando) desenhar();
});
desenhar();
