// Painel lateral (lateral.rs): os sites fixados na coluna de icones da direita. A lista fica no
// localStorage da barra e vale para todas as janelas; o site aberto e de cada janela.

export const CHAVE = "painel-sites";
export const CHAVE_LARGURA = "painel-largura";
/** Coluna de icones (tem de bater com .faixa-painel no styles.css) */
export const FAIXA = 44;
/** Cabecalho do painel (tem de bater com CABECALHO no lateral.rs) */
export const CABECALHO = 36;
export const LARGURA_PADRAO = 420;
export const LARGURA_MIN = 300;
const MAXIMO = 20;

export type SitePainel = { url: string; titulo: string };

/** O que o "+" oferece de cara */
export const SUGESTOES: SitePainel[] = [
  { url: "https://web.whatsapp.com/", titulo: "WhatsApp" },
  { url: "https://web.telegram.org/", titulo: "Telegram" },
  { url: "https://open.spotify.com/", titulo: "Spotify" },
  { url: "https://music.youtube.com/", titulo: "YouTube Music" },
  { url: "https://www.instagram.com/", titulo: "Instagram" },
  { url: "https://discord.com/app", titulo: "Discord" },
  { url: "https://mail.google.com/", titulo: "Gmail" },
  { url: "https://outlook.live.com/mail/", titulo: "Outlook" },
];

/** "web.whatsapp.com" ou "https://web.whatsapp.com" -> "https://web.whatsapp.com/"; so http(s) */
export function endereco(texto: string): string | null {
  const t = texto.trim();
  if (!t || /\s/.test(t)) return null;
  try {
    // "site.com:8080/x" nao e um esquema: so "algo://" e os esquemas sem barras
    const comEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(javascript|data|about|mailto|file|blob):/i.test(t);
    const u = new URL(comEsquema ? t : `https://${t}`);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Nome curto do site: "web.whatsapp.com" -> "whatsapp.com" */
export function nomeDoSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^(www|web|m)\./, "");
  } catch {
    return url;
  }
}

export function ler(texto: string | null): SitePainel[] {
  let v: unknown;
  try {
    v = JSON.parse(texto ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const lista: SitePainel[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const { url, titulo } = x as Record<string, unknown>;
    const u = typeof url === "string" ? endereco(url) : null;
    if (!u || lista.some((s) => s.url === u) || lista.length >= MAXIMO) continue;
    lista.push({ url: u, titulo: typeof titulo === "string" && titulo.trim() ? titulo.trim().slice(0, 60) : nomeDoSite(u) });
  }
  return lista;
}

/** Poe no fim (ja fixado ou lista cheia: igual) */
export function adicionar(lista: SitePainel[], site: SitePainel): SitePainel[] {
  const url = endereco(site.url);
  if (!url || lista.some((s) => s.url === url) || lista.length >= MAXIMO) return lista;
  return [...lista, { url, titulo: site.titulo.trim().slice(0, 60) || nomeDoSite(url) }];
}

export function tirar(lista: SitePainel[], url: string): SitePainel[] {
  return lista.filter((s) => s.url !== url);
}

/** Largura do painel que cabe na janela: no minimo 300 e no maximo 60% dela */
export function larguraValida(largura: number, janela: number): number {
  const max = Math.max(LARGURA_MIN, Math.floor(janela * 0.6));
  return Math.round(Math.min(max, Math.max(LARGURA_MIN, Number.isFinite(largura) ? largura : LARGURA_PADRAO)));
}
