// Zoom por site, como no Chrome: o zoom que a pessoa escolhe vale para todas as paginas do mesmo
// site (host), em todas as abas, e volta na proxima visita. O zoom padrao (Configuracoes, 100%
// se a pessoa nao mudou) vale para os outros sites e nao precisa ser guardado.

export const CHAVE_ZOOM = "zoom-por-site";
export type Zooms = Record<string, number>;

/** Site do endereco para o zoom (host com porta); "" = nao guarda (about:, data:, arquivo) */
export function siteDoZoom(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.host : "";
  } catch {
    return "";
  }
}

export function lerZooms(texto: string | null): Zooms {
  try {
    const m = JSON.parse(texto ?? "{}");
    if (!m || typeof m !== "object" || Array.isArray(m)) return {};
    return Object.fromEntries(Object.entries(m).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > 0));
  } catch {
    return {};
  }
}

/** Zoom do site do endereco (sem guardado: o padrao) */
export const zoomDoSite = (zooms: Zooms, url: string, padrao = 1) => zooms[siteDoZoom(url)] ?? padrao;

export const mesmoZoom = (a: number, b: number) => Math.abs(a - b) < 0.001;

/** Guarda o zoom do site do endereco; o padrao sai da lista */
export function guardarZoom(zooms: Zooms, url: string, zoom: number, padrao = 1): Zooms {
  const site = siteDoZoom(url);
  if (!site) return zooms;
  const { [site]: _, ...resto } = zooms;
  return mesmoZoom(zoom, padrao) ? resto : { ...resto, [site]: zoom };
}
