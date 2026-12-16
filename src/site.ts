// Informacoes do site na barra de endereco: o cadeado (https), o aviso "Nao seguro" (http e
// certificado com problema), os sites sem bloqueio de anuncios (bloqueio.rs faz o mesmo teste) e
// os links sem rastreio (rastreio.rs tem a mesma lista).

/** segura: https; nao-segura: http na internet; certificado: https com certificado ruim;
 *  local: http neste computador (localhost); arquivo: file:. null: pagina do navegador e outras */
export type Seguranca = "segura" | "nao-segura" | "certificado" | "local" | "arquivo" | null;

const DO_APP = /^https?:\/\/(tauri\.localhost|localhost:1430)\//i;
const LOCAL = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/** `ruins`: hosts com certificado ruim (certificado.rs) */
export function seguranca(url: string, ruins: readonly string[] = []): Seguranca {
  if (DO_APP.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol === "https:") return ruins.includes(host) ? "certificado" : "segura";
  if (u.protocol === "http:") return LOCAL.test(host) || host.endsWith(".localhost") ? "local" : "nao-segura";
  if (u.protocol === "file:") return "arquivo";
  return null;
}

/** Host do site para a lista sem bloqueio: minusculo e sem "www."; null se nao for da web */
export function hostDoSite(url: string): string | null {
  if (DO_APP.test(url)) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const h = u.hostname.toLowerCase();
    return h.startsWith("www.") ? h.slice(4) : h;
  } catch {
    return null;
  }
}

/** O bloqueio esta desligado para a pagina? Vale para os subdominios do site da lista. */
export function liberado(lista: readonly string[], url: string): boolean {
  const h = hostDoSite(url);
  return !!h && lista.some((s) => h === s || h.endsWith("." + s));
}

/** Liga ou desliga o bloqueio no site da pagina (desligar tira tambem o site de cima que cobria
 *  a pagina, para o bloqueio voltar nela) */
export function alternarSite(lista: readonly string[], url: string): string[] {
  const h = hostDoSite(url);
  if (!h) return [...lista];
  if (liberado(lista, url)) return lista.filter((s) => !(h === s || h.endsWith("." + s)));
  return [...lista, h].sort();
}

/** Lista gravada que ainda vale: hosts unicos, ate 2000 */
export function lerSites(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const ok = v.filter((s): s is string => typeof s === "string" && /^[a-z0-9.\-:[\]]{1,253}$/.test(s));
  return [...new Set(ok)].slice(0, 2000);
}

// ---------- links sem rastreio ----------

const PARAMETROS = new Set([
  "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "igshid", "twclid", "ttclid",
  "li_fat_id", "mc_eid", "_hsenc", "_hsmi", "__hssc", "__hstc", "__hsfp", "hsctatracking", "mkt_tok", "oly_anon_id",
  "oly_enc_id", "vero_id", "vero_conv", "wickedid", "rb_clickid", "s_cid", "_openstat", "ml_subscriber",
  "ml_subscriber_hash", "epik",
]);

const deRastreio = (nome: string) => {
  const n = nome.toLowerCase();
  return n.startsWith("utm_") || PARAMETROS.has(n);
};

/** Endereco sem utm_, fbclid, gclid e parecidos; null se nao tinha nenhum. O resto fica letra
 *  por letra (alguns sites assinam os parametros). */
export function limparLink(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  const i = url.indexOf("#");
  const [antes, fragmento] = i >= 0 ? [url.slice(0, i), url.slice(i)] : [url, ""];
  const q = antes.indexOf("?");
  if (q < 0) return null;
  const base = antes.slice(0, q);
  const partes = antes.slice(q + 1).split("&").filter(Boolean);
  const ficam = partes.filter((p) => !deRastreio(p.split("=")[0]));
  if (ficam.length === partes.length) return null;
  return ficam.length ? `${base}?${ficam.join("&")}${fragmento}` : base + fragmento;
}
