// Quando cada coisa mudou e o que foi apagado, para a sincronizacao (sincronia.ts) saber, item a
// item, qual mudanca e a mais nova entre os computadores. Fica no localStorage da origem do app,
// junto dos favoritos e do historico; quem grava os favoritos e o historico marca aqui.

/** Favoritos: url -> quando entrou ou mudou; url -> quando saiu; quando a ordem mudou (ms) */
export type MarcasFavoritos = { mudou: Record<string, number>; apagados: Record<string, number>; ordem: number };
/**
 * Historico: endereco apagado -> quando; periodos apagados [de, ate] (ate = quando apagou); visita
 * apagada ("url quando") -> quando
 */
export type MarcasHistorico = { apagados: Record<string, number>; limpezas: [number, number][]; visitas: Record<string, number> };

const FAVORITOS = "sincronia-favoritos";
const HISTORICO = "sincronia-historico";
const DIA = 864e5;
/** Apagado ha mais tempo que isso sai da lista (um computador parado tanto tempo pode trazer de volta) */
export const APAGADO_VALE = 180 * DIA;
/** Historico e visitas ja somem com 90 dias (linha-do-tempo.ts) */
const HISTORICO_VALE = 90 * DIA;

function ler<T>(chave: string, vazio: T): T {
  try {
    return { ...vazio, ...(JSON.parse(localStorage.getItem(chave) ?? "{}") as Partial<T>) };
  } catch {
    return vazio;
  }
}

export const lerFavoritos = () => ler<MarcasFavoritos>(FAVORITOS, { mudou: {}, apagados: {}, ordem: 0 });
export const lerHistorico = () => ler<MarcasHistorico>(HISTORICO, { apagados: {}, limpezas: [], visitas: {} });

export function gravarFavoritos(m: MarcasFavoritos) {
  localStorage.setItem(FAVORITOS, JSON.stringify(m));
}

export function gravarHistorico(m: MarcasHistorico, agora = Date.now()) {
  localStorage.setItem(HISTORICO, JSON.stringify(podarHistorico(m, agora)));
}

const recentes = (r: Record<string, number>, desde: number) => Object.fromEntries(Object.entries(r).filter(([, t]) => t >= desde));

export function podarHistorico(m: MarcasHistorico, agora: number): MarcasHistorico {
  const desde = agora - HISTORICO_VALE;
  return {
    apagados: recentes(m.apagados, agora - APAGADO_VALE),
    limpezas: m.limpezas.filter(([, ate]) => ate >= desde).slice(-50),
    visitas: recentes(m.visitas, desde),
  };
}

type Fav = { url: string; titulo: string; pasta: string };

/**
 * A lista de favoritos mudou de `antiga` para `nova`: o que entrou ou mudou ganha `agora`, o que
 * saiu vira apagado, e a ordem ganha `agora` se algo entrou ou trocou de lugar. Funcao pura.
 */
export function marcarFavoritos(m: MarcasFavoritos, antiga: Fav[], nova: Fav[], agora: number): MarcasFavoritos {
  const antes = new Map(antiga.map((f) => [f.url, f]));
  const depois = new Set(nova.map((f) => f.url));
  const mudou: Record<string, number> = {};
  const apagados = recentes(m.apagados, agora - APAGADO_VALE);
  for (const f of nova) {
    const a = antes.get(f.url);
    mudou[f.url] = !a || a.titulo !== f.titulo || a.pasta !== f.pasta ? agora : (m.mudou[f.url] ?? 0);
    if (!a) delete apagados[f.url];
  }
  for (const a of antiga) if (!depois.has(a.url)) apagados[a.url] = agora;
  const seq = antiga.map((f) => f.url).filter((u) => depois.has(u));
  const trocou = nova.length !== seq.length || nova.some((f, i) => f.url !== seq[i]);
  return { mudou, apagados, ordem: trocou ? agora : m.ordem };
}

export function apagouEndereco(url: string, agora = Date.now()) {
  const m = lerHistorico();
  m.apagados[url] = agora;
  gravarHistorico(m, agora);
}

/** Apagou o historico de `desde` (0 = tudo) ate agora */
export function limpouHistorico(desde: number, agora = Date.now()) {
  const m = lerHistorico();
  m.limpezas.push([Math.max(0, desde), agora]);
  gravarHistorico(m, agora);
}

// Listas que so entram e saem (lista de leitura por endereco, grupos salvos por id): chave -> quando
// saiu. Quem grava a lista marca aqui o que saiu (marcarSaidas).
export const LER_DEPOIS = "sincronia-ler-depois";
export const GRUPOS_SALVOS = "sincronia-grupos-salvos";

export function lerSaidas(chave: string): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(chave) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === "number")) as Record<string, number> : {};
  } catch {
    return {};
  }
}

export function gravarSaidas(chave: string, apagados: Record<string, number>, agora = Date.now()) {
  localStorage.setItem(chave, JSON.stringify(recentes(apagados, agora - APAGADO_VALE)));
}

/** A lista foi de `antes` para `depois` (as chaves): o que saiu ganha `agora`; o que esta nela
 *  deixa de ser saida. Funcao pura. */
export function marcarSaidas(apagados: Record<string, number>, antes: string[], depois: string[], agora: number): Record<string, number> {
  const ficam = new Set(depois);
  const r = recentes(apagados, agora - APAGADO_VALE);
  for (const k of antes) if (!ficam.has(k)) r[k] = agora;
  for (const k of depois) delete r[k];
  return r;
}

export const chaveVisita = (url: string, quando: number) => `${url} ${quando}`;

export function apagouVisita(url: string, quando: number, agora = Date.now()) {
  const m = lerHistorico();
  m.visitas[chaveVisita(url, quando)] = agora;
  gravarHistorico(m, agora);
}
