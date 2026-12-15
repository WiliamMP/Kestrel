// Favoritos: no localStorage da origem do app, como o historico. A barra (estrela), a nova aba
// (lista) e a pagina Favoritos (organizar, importar, exportar) leem e gravam o mesmo lugar.
// Cada gravacao marca o que mudou e o que saiu (marcas.ts), para a sincronizacao.
import * as M from "./marcas.ts";

/** `pasta`: caminho com " / " entre os niveis ("Trabalho / Clientes"); "" = sem pasta */
export type Favorito = { url: string; titulo: string; pasta: string };

const CHAVE = "favoritos";

export function ler(): Favorito[] {
  try {
    return JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as Favorito[];
  } catch {
    return [];
  }
}

/** `marcas`: as da sincronizacao, ja juntas (sem marcar de novo com a hora de agora) */
export function gravar(lista: Favorito[], marcas?: M.MarcasFavoritos) {
  const m = marcas ?? M.marcarFavoritos(M.lerFavoritos(), ler(), lista, Date.now());
  localStorage.setItem(CHAVE, JSON.stringify(lista));
  M.gravarFavoritos(m);
}

/** Estrela: marca ou desmarca a URL. Devolve a lista nova. */
export function alternar(url: string, titulo: string): Favorito[] {
  const lista = ler();
  const nova = lista.some((f) => f.url === url)
    ? lista.filter((f) => f.url !== url)
    : [{ url, titulo, pasta: "" }, ...lista];
  gravar(nova);
  return nova;
}

export function remover(url: string) {
  gravar(ler().filter((f) => f.url !== url));
}

/** Junta os importados sem repetir URL. Funcao pura. */
export function juntar(lista: Favorito[], novos: Favorito[]): { lista: Favorito[]; entraram: number } {
  const vistas = new Set(lista.map((f) => f.url));
  const entram = novos.filter((f) => !vistas.has(f.url) && !!vistas.add(f.url));
  return { lista: [...lista, ...entram], entraram: entram.length };
}

export function importar(novos: Favorito[]): number {
  const { lista, entraram } = juntar(ler(), novos);
  gravar(lista);
  return entraram;
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const texto = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (tudo, e: string) =>
      e[0] === "#"
        ? String.fromCodePoint(parseInt(e.slice(e[1] === "x" || e[1] === "X" ? 2 : 1), e[1] === "x" || e[1] === "X" ? 16 : 10))
        : (ENTIDADES[e.toLowerCase()] ?? tudo),
    )
    .trim();

/**
 * Arquivo "Exportar favoritos" do Chrome (formato Netscape). A pasta vem das <H3> acima;
 * a barra de favoritos conta como sem pasta. So entra http/https: javascript: e afins
 * (bookmarklets) rodariam dentro da pagina aberta.
 */
export function lerHtmlChrome(html: string): Favorito[] {
  const saida: Favorito[] = [];
  const pastas: string[] = [];
  let proxima: string | null = null;
  const marca = /<H3([^>]*)>([\s\S]*?)<\/H3>|<DL\b[^>]*>|<\/DL>|<A\b([^>]*)>([\s\S]*?)<\/A>/gi;
  for (const m of html.matchAll(marca)) {
    const [tudo, atribH3, nomeH3, atribA, tituloA] = m;
    if (nomeH3 !== undefined) {
      proxima = /PERSONAL_TOOLBAR_FOLDER/i.test(atribH3) ? "" : texto(nomeH3);
    } else if (/^<DL/i.test(tudo)) {
      pastas.push(proxima ?? "");
      proxima = null;
    } else if (/^<\/DL/i.test(tudo)) {
      pastas.pop();
    } else {
      const href = texto(/\bHREF="([^"]*)"/i.exec(atribA)?.[1] ?? "");
      if (!/^https?:\/\//i.test(href)) continue;
      saida.push({ url: href, titulo: texto(tituloA) || href, pasta: pastas.filter(Boolean).join(" / ") });
    }
  }
  return saida;
}

/** Favoritos com todos os termos na URL ou no titulo. */
export function sugerir(digitado: string, lista: Favorito[], limite = 3): Favorito[] {
  const termos = digitado.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!termos.length) return [];
  return lista
    .filter((f) => {
      const alvo = (f.url + " " + f.titulo).toLowerCase();
      return termos.every((t) => alvo.includes(t));
    })
    .slice(0, limite);
}

// --- Organizar (pagina Favoritos). Funcoes puras: recebem a lista e devolvem a nova. ---

const NIVEL = " / ";

/** O que a pessoa digitou como pasta: "a/ b //c " -> "a / b / c" */
export function normalizarPasta(p: string): string {
  return p.split("/").map((s) => s.trim()).filter(Boolean).join(NIVEL);
}

/** O favorito esta na pasta ou numa pasta dentro dela */
export const naPasta = (f: Favorito, pasta: string) => f.pasta === pasta || f.pasta.startsWith(pasta + NIVEL);

/** Pai antes dos filhos, cada nivel em ordem alfabetica */
function compararPastas(a: string, b: string): number {
  const pa = a.split(NIVEL);
  const pb = b.split(NIVEL);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const c = pa[i].localeCompare(pb[i], "pt-BR", { sensitivity: "base", numeric: true });
    if (c) return c;
  }
  return pa.length - pb.length;
}

/** Todas as pastas, com as de cima mesmo sem favorito direto, na ordem da arvore */
export function pastas(lista: Favorito[]): string[] {
  const todas = new Set<string>();
  for (const f of lista) {
    const partes = f.pasta ? f.pasta.split(NIVEL) : [];
    for (let i = 1; i <= partes.length; i++) todas.add(partes.slice(0, i).join(NIVEL));
  }
  return [...todas].sort(compararPastas);
}

/** Endereco digitado na edicao: sem esquema ganha https://; so http(s) (javascript: rodaria na pagina) */
export function enderecoValido(digitado: string): string | null {
  const t = digitado.trim();
  const comEsquema = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : "https://" + t;
  try {
    const u = new URL(comEsquema);
    return /^https?:$/.test(u.protocol) && u.hostname ? u.href : null;
  } catch {
    return null;
  }
}

/** Muda nome, endereco e pasta do favorito `url`, no mesmo lugar da lista */
export function editar(lista: Favorito[], url: string, novo: Favorito): { lista: Favorito[] } | { erro: string } {
  const i = lista.findIndex((f) => f.url === url);
  if (i < 0) return { erro: "Esse favorito não existe mais." };
  const endereco = novo.url.trim() === url ? url : enderecoValido(novo.url);
  if (!endereco) return { erro: "Endereço inválido: use um endereço da web (https://...)." };
  if (endereco !== url && lista.some((f) => f.url === endereco)) return { erro: "Esse endereço já está nos favoritos." };
  const nova = [...lista];
  nova[i] = { url: endereco, titulo: novo.titulo.trim(), pasta: normalizarPasta(novo.pasta) };
  return { lista: nova };
}

/**
 * Arrastar: o favorito vai para antes de outro (e para a pasta dele) ou para o fim de uma pasta.
 */
export function mover(lista: Favorito[], url: string, destino: { antesDe: string } | { pasta: string }): Favorito[] {
  const f = lista.find((x) => x.url === url);
  if (!f || ("antesDe" in destino && destino.antesDe === url)) return lista;
  const resto = lista.filter((x) => x.url !== url);
  if ("antesDe" in destino) {
    const i = resto.findIndex((x) => x.url === destino.antesDe);
    if (i < 0) return lista;
    resto.splice(i, 0, { ...f, pasta: resto[i].pasta });
    return resto;
  }
  const pasta = normalizarPasta(destino.pasta);
  const ultimo = resto.map((x) => x.pasta).lastIndexOf(pasta);
  resto.splice(ultimo < 0 ? resto.length : ultimo + 1, 0, { ...f, pasta });
  return resto;
}

/** Renomeia a pasta (e o caminho das de dentro); nome que ja existe junta as duas */
export function renomearPasta(lista: Favorito[], de: string, para: string): Favorito[] {
  const nova = normalizarPasta(para);
  if (!nova || nova === de) return lista;
  return lista.map((f) => (naPasta(f, de) ? { ...f, pasta: nova + f.pasta.slice(de.length) } : f));
}

/** Tira a pasta com tudo que tem dentro (a pagina oferece desfazer) */
export function removerPasta(lista: Favorito[], pasta: string): Favorito[] {
  return lista.filter((f) => !naPasta(f, pasta));
}

const escapar = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type No = { itens: Favorito[]; filhos: Map<string, No> };

/**
 * Arquivo de favoritos no formato que Chrome, Edge e Firefox importam (o mesmo do "Exportar
 * favoritos" do Chrome, que lerHtmlChrome le). Os sem pasta vao para a barra de favoritos.
 */
export function exportarHtml(lista: Favorito[]): string {
  const raiz: No = { itens: [], filhos: new Map() };
  for (const f of lista) {
    let no = raiz;
    for (const p of f.pasta ? f.pasta.split(NIVEL) : []) {
      if (!no.filhos.has(p)) no.filhos.set(p, { itens: [], filhos: new Map() });
      no = no.filhos.get(p)!;
    }
    no.itens.push(f);
  }
  const linhas = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- Favoritos exportados do Kestrel -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>",
  ];
  const itens = (fs: Favorito[], nivel: number) => {
    for (const f of fs) linhas.push(`${"    ".repeat(nivel)}<DT><A HREF="${escapar(f.url)}">${escapar(f.titulo)}</A>`);
  };
  const pastasDe = (no: No, nivel: number) => {
    const r = "    ".repeat(nivel);
    for (const [nome, filho] of no.filhos) {
      linhas.push(`${r}<DT><H3>${escapar(nome)}</H3>`, `${r}<DL><p>`);
      itens(filho.itens, nivel + 1);
      pastasDe(filho, nivel + 1);
      linhas.push(`${r}</DL><p>`);
    }
  };
  linhas.push('    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Barra de favoritos</H3>', "    <DL><p>");
  itens(raiz.itens, 2);
  linhas.push("    </DL><p>");
  pastasDe(raiz, 1);
  linhas.push("</DL><p>", "");
  return linhas.join("\n");
}

/** O que fica direto na pasta (`pasta` "" = sem pasta): as pastas de dentro (caminho inteiro,
 *  em ordem alfabetica) e os favoritos, na ordem da lista. Serve a barra de favoritos. */
export function itensDaPasta(lista: Favorito[], pasta: string): { pastas: string[]; favoritos: Favorito[] } {
  const nivel = pasta ? pasta.split(NIVEL).length : 0;
  const dentro = pastas(lista).filter((p) => p.split(NIVEL).length === nivel + 1 && (!pasta || p.startsWith(pasta + NIVEL)));
  return { pastas: dentro, favoritos: lista.filter((f) => f.pasta === pasta) };
}

/** Ultimo nivel do caminho da pasta ("Trabalho / Clientes" -> "Clientes") */
export const nomeDaPasta = (pasta: string) => pasta.split(NIVEL).pop() ?? pasta;

/** Pasta de cima ("Trabalho / Clientes" -> "Trabalho"; de cima: "") */
export const pastaDeCima = (pasta: string) => pasta.split(NIVEL).slice(0, -1).join(NIVEL);
