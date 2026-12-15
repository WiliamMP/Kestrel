// Icone de cada site (o que a aba mostrou da ultima vez), para a barra de favoritos. Sao os
// mesmos enderecos de icone que as abas ja carregam; abas anonimas nao entram.

export const CHAVE_FAVICONS = "favicons";
export const MAX_FAVICONS = 400;
export type Favicons = Record<string, string>;

function site(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.host : "";
  } catch {
    return "";
  }
}

export function ler(texto: string | null): Favicons {
  try {
    const m = JSON.parse(texto ?? "{}");
    return m && typeof m === "object" && !Array.isArray(m) ? m : {};
  } catch {
    return {};
  }
}

/** Icone do site da pagina `url`; so http(s) e data: de imagem. Devolve o mesmo objeto se nada mudou. */
export function guardar(mapa: Favicons, url: string, icone: string): Favicons {
  const s = site(url);
  if (!s || !/^(https?:|data:image\/)/.test(icone) || mapa[s] === icone) return mapa;
  const { [s]: _, ...resto } = mapa;
  const chaves = Object.keys(resto);
  // O mais antigo sai primeiro (a ordem das chaves e a de entrada)
  for (const k of chaves.slice(0, Math.max(0, chaves.length - MAX_FAVICONS + 1))) delete resto[k];
  return { ...resto, [s]: icone };
}

export const doSite = (mapa: Favicons, url: string): string | undefined => mapa[site(url)];
