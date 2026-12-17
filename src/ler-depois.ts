// Lista de leitura ("Ler depois"): paginas guardadas para ler mais tarde. Fica no localStorage
// da barra, como os favoritos. Abrir pela lista marca como lida e abre no modo leitura quando a
// pagina tem artigo (App.tsx). As nao lidas vem primeiro, a mais nova antes.

import { guardavel } from "./historico.ts";

export const CHAVE = "ler-depois";
const MAX = 300;

/** quando: entrou na lista; mudou: entrou ou mudou (lida), para a sincronizacao */
export type ParaLer = { url: string; titulo: string; quando: number; lida: boolean; mudou?: number };

/** So paginas da web (o resto, como as paginas do Kestrel, nao abre de outro lugar nem tem artigo) */
const daWeb = guardavel;

export function ler(gravado: string | null): ParaLer[] {
  let v: unknown;
  try {
    v = JSON.parse(gravado ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const vistas = new Set<string>();
  return v
    .flatMap((x): ParaLer[] => {
      const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
      const url = typeof o.url === "string" ? o.url.slice(0, 4000) : "";
      if (!daWeb(url) || vistas.has(url)) return [];
      vistas.add(url);
      return [{
        url,
        titulo: typeof o.titulo === "string" ? o.titulo.slice(0, 300) : "",
        quando: typeof o.quando === "number" && Number.isFinite(o.quando) ? o.quando : 0,
        lida: o.lida === true,
        ...(typeof o.mudou === "number" && Number.isFinite(o.mudou) ? { mudou: o.mudou } : {}),
      }];
    })
    .slice(0, MAX);
}

/** Na ordem de mostrar: as nao lidas primeiro, a mais nova antes */
export const ordenar = (l: ParaLer[]) => [...l].sort((a, b) => Number(a.lida) - Number(b.lida) || b.quando - a.quando);

export const tem = (l: ParaLer[], url: string) => l.some((p) => p.url === url);

/** Poe na lista (de novo: volta para o topo, nao lida). Endereco que nao e da web nao entra. */
export function adicionar(l: ParaLer[], url: string, titulo: string, agora: number): ParaLer[] {
  if (!daWeb(url)) return l;
  return ordenar([{ url, titulo: titulo.slice(0, 300), quando: agora, lida: false }, ...l.filter((p) => p.url !== url)]).slice(0, MAX);
}

export const tirar = (l: ParaLer[], url: string) => l.filter((p) => p.url !== url);

export const marcarLida = (l: ParaLer[], url: string, lida = true) => ordenar(l.map((p) => (p.url === url ? { ...p, lida } : p)));

export const naoLidas = (l: ParaLer[]) => l.filter((p) => !p.lida).length;

/** Quando o item mudou pela ultima vez (o gravado antes da sincronizacao nao tem: vale a entrada) */
export const mudouEm = (p: ParaLer) => p.mudou ?? p.quando;

/** A lista foi de `antiga` para `nova`: o que entrou ou mudou (lida, titulo) ganha `agora` */
export function carimbar(antiga: ParaLer[], nova: ParaLer[], agora: number): ParaLer[] {
  const antes = new Map(antiga.map((p) => [p.url, p]));
  return nova.map((p) => {
    const a = antes.get(p.url);
    return a && a.lida === p.lida && a.titulo === p.titulo && a.quando === p.quando ? a : { ...p, mudou: agora };
  });
}
