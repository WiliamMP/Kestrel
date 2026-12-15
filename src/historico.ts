// Historico, resumo por endereco: uma entrada por URL (ultima visita + contagem), no localStorage
// da origem do app. Serve as sugestoes da barra, a paleta, os mais visitados e a importacao.
// Cada visita, para a pagina Historico, fica na linha do tempo (linha-do-tempo.ts, IndexedDB).
// Apagar marca o que saiu (marcas.ts), para a sincronizacao apagar nos outros computadores.
import * as M from "./marcas.ts";

export type Entrada = { url: string; titulo: string; visitas: number; ultima: number };

const CHAVE = "historico";
const LIMITE = 3000;

export function ler(): Entrada[] {
  try {
    return JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as Entrada[];
  } catch {
    return [];
  }
}

function gravar(lista: Entrada[]) {
  localStorage.setItem(CHAVE, JSON.stringify(lista));
}

/** A lista inteira, ja junta com a de outro computador (sincronia.ts): sem marcar nada */
export function substituir(lista: Entrada[]) {
  gravar(lista.slice(0, LIMITE));
}

/** So paginas da web entram (nada de about:, data:, nem as paginas do proprio navegador). */
export function guardavel(url: string): boolean {
  return /^https?:\/\//i.test(url) && !/^https?:\/\/(tauri\.localhost|localhost:1430)\//i.test(url);
}

/** Nova visita: a URL vai para o topo. Funcao pura (a lista entra e sai). */
export function comVisita(lista: Entrada[], url: string, titulo: string, agora: number): Entrada[] {
  const velha = lista.find((e) => e.url === url);
  const nova: Entrada = {
    url,
    titulo: titulo || velha?.titulo || "",
    visitas: (velha?.visitas ?? 0) + 1,
    ultima: agora,
  };
  return [nova, ...lista.filter((e) => e.url !== url)].slice(0, LIMITE);
}

export function registrarVisita(url: string, titulo = "") {
  if (guardavel(url)) gravar(comVisita(ler(), url, titulo, Date.now()));
}

export function atualizarTitulo(url: string, titulo: string) {
  if (!guardavel(url) || !titulo) return;
  const lista = ler();
  const e = lista.find((x) => x.url === url);
  if (e && e.titulo !== titulo) {
    e.titulo = titulo;
    gravar(lista);
  }
}

export function remover(url: string) {
  gravar(ler().filter((e) => e.url !== url));
  M.apagouEndereco(url);
}

/**
 * Junta o historico de outro navegador (importar.rs). URL que ja existe fica com a visita mais
 * recente e a contagem maior (importar de novo nao dobra); a lista segue da mais recente para a
 * mais antiga, ate o limite. Funcao pura.
 */
export function juntar(lista: Entrada[], novos: Entrada[]): { lista: Entrada[]; entraram: number } {
  const porUrl = new Map(lista.map((e) => [e.url, { ...e }]));
  const novas = new Set<string>();
  for (const n of novos) {
    if (!guardavel(n.url)) continue;
    const e = porUrl.get(n.url);
    if (e) {
      e.visitas = Math.max(e.visitas, n.visitas);
      e.ultima = Math.max(e.ultima, n.ultima);
      e.titulo ||= n.titulo;
    } else {
      porUrl.set(n.url, { url: n.url, titulo: n.titulo, visitas: Math.max(1, n.visitas), ultima: n.ultima });
      novas.add(n.url);
    }
  }
  const final = [...porUrl.values()].sort((a, b) => b.ultima - a.ultima).slice(0, LIMITE);
  return { lista: final, entraram: final.filter((e) => novas.has(e.url)).length };
}

export function importar(novos: Entrada[]): number {
  const { lista, entraram } = juntar(ler(), novos);
  gravar(lista);
  return entraram;
}

/** Apaga as visitas a partir de `inicio` (ms; 0 = tudo) */
export function apagarDesde(inicio: number) {
  gravar(ler().filter((e) => e.ultima < inicio));
  M.limpouHistorico(inicio);
}

export function limpar() {
  gravar([]);
  M.limpouHistorico(0);
}

/** "https://www.github.com/x/" -> "github.com/x" */
export const urlCurta = (url: string) =>
  url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");

/** Entradas que contem todos os termos (na URL ou no titulo), das mais provaveis para as menos. */
export function sugerir(texto: string, lista: Entrada[], agora: number, limite = 6): Entrada[] {
  const t = texto.trim().toLowerCase();
  if (!t) return [];
  const termos = t.split(/\s+/);
  const pontuadas: { e: Entrada; p: number }[] = [];
  for (const e of lista) {
    const curta = urlCurta(e.url).toLowerCase();
    const titulo = e.titulo.toLowerCase();
    if (!termos.every((x) => curta.includes(x) || titulo.includes(x))) continue;
    const dias = (agora - e.ultima) / 864e5;
    let p = Math.log2(1 + e.visitas) * 10 + (dias < 1 ? 15 : dias < 7 ? 8 : dias < 30 ? 3 : 0);
    if (curta.startsWith(t)) p += 100;
    else if (curta.split(/[./?#=&-]/).some((pedaco) => pedaco.startsWith(termos[0]))) p += 30;
    if (titulo.startsWith(t)) p += 20;
    pontuadas.push({ e, p });
  }
  return pontuadas
    .sort((a, b) => b.p - a.p)
    .slice(0, limite)
    .map((x) => x.e);
}

/**
 * Completar o que foi digitado como no Chrome: "gi" -> "github.com". Sem "/" no texto completa so
 * o site; com "/" completa a URL. Devolve o texto a exibir e para onde ir, ou null.
 */
export function autocompletar(texto: string, sugestoes: Entrada[]): { exibir: string; url: string } | null {
  const t = texto.toLowerCase();
  if (!t || t.includes(" ")) return null;
  for (const e of sugestoes) {
    const curta = urlCurta(e.url);
    if (!t.includes("/")) {
      const site = curta.split("/")[0];
      if (site.toLowerCase().startsWith(t)) return { exibir: texto + site.slice(t.length), url: new URL(e.url).origin + "/" };
    } else if (curta.toLowerCase().startsWith(t)) {
      return { exibir: texto + curta.slice(t.length), url: e.url };
    }
  }
  return null;
}
