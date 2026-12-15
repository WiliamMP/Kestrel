// Zoom por site, como no Chrome: o zoom que a pessoa escolhe vale para todas as paginas do mesmo
// site (host), em todas as abas, e volta na proxima visita. 100% nao precisa ser guardado.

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

/** Zoom do site do endereco (sem guardado: 100%) */
export const zoomDoSite = (zooms: Zooms, url: string) => zooms[siteDoZoom(url)] ?? 1;

export const mesmoZoom = (a: number, b: number) => Math.abs(a - b) < 0.001;

/** Guarda o zoom do site do endereco; 100% sai da lista */
export function guardarZoom(zooms: Zooms, url: string, zoom: number): Zooms {
  const site = siteDoZoom(url);
  if (!site) return zooms;
  const { [site]: _, ...resto } = zooms;
  return mesmoZoom(zoom, 1) ? resto : { ...resto, [site]: zoom };
}
