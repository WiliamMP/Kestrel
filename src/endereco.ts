export const BUSCAS = {
  google: { nome: "Google", url: "https://www.google.com/search?q=" },
  duckduckgo: { nome: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  bing: { nome: "Bing", url: "https://www.bing.com/search?q=" },
};
export type Busca = keyof typeof BUSCAS;
/** Google, o padrao (testes contam com ele) */
export const URL_BUSCA = BUSCAS.google.url;
/** Mecanismo em uso: a barra troca pelas Configuracoes */
export const busca = { ...BUSCAS.google };
export const usarBusca = (b: Busca) => Object.assign(busca, BUSCAS[b]);

// Texto da barra de endereco -> URL. Sem esquema:
// dominio vira https, IP/localhost vira http (rede interna sem HTTPS), o resto vira busca.
export function resolverEndereco(texto: string): string {
  const t = texto.trim();
  if (!t) return "";
  if (t.includes("://") || /^(about|edge|data):/i.test(t)) return t;
  if (!t.includes(" ")) {
    if (/^localhost\b/i.test(t) || (/^\d/.test(t) && t.includes("."))) return "http://" + t;
    if (t.includes(".")) return "https://" + t;
  }
  return busca.url + encodeURIComponent(t);
}

/** Parece endereco (vai direto) ou e busca? Para o rotulo da sugestao. */
export function pareceEndereco(texto: string): boolean {
  return !resolverEndereco(texto).startsWith(busca.url);
}
