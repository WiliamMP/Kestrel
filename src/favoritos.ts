// Favoritos: no localStorage da origem do app, como o historico. A barra (estrela) e a pagina
// de nova aba (lista, remover, importar do Chrome) leem e gravam o mesmo lugar.

export type Favorito = { url: string; titulo: string; pasta: string };

const CHAVE = "favoritos";

export function ler(): Favorito[] {
  try {
    return JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as Favorito[];
  } catch {
    return [];
  }
}

function gravar(lista: Favorito[]) {
  localStorage.setItem(CHAVE, JSON.stringify(lista));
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
