// Sincronizacao do lado da barra: favoritos, historico (resumo e linha do tempo) e abas abertas.
// O Rust (sincronia.rs) cuida da pasta, da cifra e das senhas. Aqui se monta o pacote deste
// computador e se junta o de cada outro, item a item: vale a mudanca mais nova (a do item ou a
// exclusao dele, marcas.ts).
import { invoke } from "@tauri-apps/api/core";
import * as F from "./favoritos.ts";
import * as H from "./historico.ts";
import * as LT from "./linha-do-tempo.ts";
import * as M from "./marcas.ts";
import * as Ld from "./ler-depois.ts";
import * as G from "./grupos.ts";

export type ItemFavorito = F.Favorito & { mudou: number };
export type FavoritosSync = { itens: ItemFavorito[]; apagados: Record<string, number>; ordem: number };
export type HistoricoSync = { entradas: H.Entrada[]; apagados: Record<string, number>; limpezas: [number, number][] };
export type VisitasSync = { lista: LT.VisitaCurta[]; apagadas: Record<string, number> };
export type AbaSync = { url: string; titulo: string };
/** Lista que so entra e sai, por chave: os itens e quando cada chave saiu */
export type ListaSync<T> = { itens: T[]; apagados: Record<string, number> };
export type Pacote = {
  favoritos?: FavoritosSync;
  historico?: HistoricoSync;
  visitas?: VisitasSync;
  abas?: AbaSync[];
  /** Lista de leitura e grupos salvos: vao com os favoritos (sincronia.rs) */
  paraLer?: ListaSync<Ld.ParaLer>;
  salvos?: ListaSync<G.GrupoGuardado>;
};
export type Tipos = { favoritos: boolean; historico: boolean; senhas: boolean; abas: boolean };
export type Outro = { id: string; nome: string; quando: number };
export type Estado = {
  ligada: boolean;
  pasta: string;
  nome: string;
  tipos: Tipos | null;
  ultima: number | null;
  erro: string | null;
  outros: Outro[];
};
type Remoto = Outro & { dados: Pacote };
type Resposta = { ligada: boolean; tipos: Tipos | null; remotos: Remoto[]; presentes: string[] };
export type AbasDeOutro = Outro & { abas: AbaSync[] };

/** No localStorage: as abas abertas nos outros computadores (a nova aba mostra) */
export const CHAVE_ABAS = "sincronia-abas";
/** Espelho do estado, para a pagina Configuracoes mostrar */
export const CHAVE_ESTADO = "sincronia-estado";
/** Pedido da pagina Configuracoes: a barra abre a janela Sincronizacao */
export const PEDIDO_ABRIR = "sincronia-abrir";
/** Abas de um computador que vao no arquivo */
const MAX_ABAS = 100;

// --- Funcoes puras (testadas em sincronia.test.ts) ---

/** Junta dois registros "chave -> quando", ficando o mais novo de cada chave */
export function maisNovo(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const r = { ...a };
  for (const [k, t] of Object.entries(b)) if (!(r[k] >= t)) r[k] = t;
  return r;
}

/**
 * Favoritos dos dois computadores: em cada endereco vale o mais novo entre o favorito (dos dois
 * lados) e a exclusao dele. A ordem e a do lado que mexeu nela por ultimo; o que so o outro lado
 * tem entra depois do ultimo da mesma pasta.
 */
export function juntarFavoritos(l: FavoritosSync, r: FavoritosSync, agora: number): FavoritosSync {
  const daqui = new Map(l.itens.map((f) => [f.url, f]));
  const dela = new Map(r.itens.map((f) => [f.url, f]));
  const urls = new Set([...daqui.keys(), ...dela.keys(), ...Object.keys(l.apagados), ...Object.keys(r.apagados)]);
  const vivos = new Map<string, ItemFavorito>();
  const apagados: Record<string, number> = {};
  for (const url of urls) {
    const a = daqui.get(url);
    const b = dela.get(url);
    const item = a && b ? (b.mudou > a.mudou ? b : a) : (a ?? b);
    const apagado = Math.max(l.apagados[url] ?? -1, r.apagados[url] ?? -1);
    if (item && item.mudou >= apagado) vivos.set(url, item);
    else if (apagado >= agora - M.APAGADO_VALE) apagados[url] = apagado;
  }
  const [base, outra] = r.ordem > l.ordem ? [r, l] : [l, r];
  const ordem = base.itens.map((f) => f.url).filter((u) => vivos.has(u));
  const ja = new Set(ordem);
  for (const f of outra.itens) {
    if (!vivos.has(f.url) || ja.has(f.url)) continue;
    const pasta = vivos.get(f.url)!.pasta;
    let i = -1;
    ordem.forEach((u, j) => vivos.get(u)!.pasta === pasta && (i = j));
    ordem.splice(i < 0 ? ordem.length : i + 1, 0, f.url);
    ja.add(f.url);
  }
  return { itens: ordem.map((u) => vivos.get(u)!), apagados, ordem: Math.max(l.ordem, r.ordem) };
}

/** A visita (ou a ultima visita do endereco) em `quando` foi apagada? */
export function apagadaPor(url: string, quando: number, apagados: Record<string, number>, limpezas: [number, number][]): boolean {
  return (apagados[url] ?? -1) >= quando || limpezas.some(([de, ate]) => quando >= de && quando <= ate);
}

function unirLimpezas(a: [number, number][], b: [number, number][]): [number, number][] {
  const vistas = new Set<string>();
  return [...a, ...b]
    .filter(([de, ate]) => !vistas.has(`${de} ${ate}`) && !!vistas.add(`${de} ${ate}`))
    .sort((x, y) => x[1] - y[1])
    .slice(-50);
}

/**
 * Resumo do historico dos dois: um por endereco, com a visita mais recente e a contagem maior,
 * menos o que um dos dois apagou depois da visita.
 */
export function juntarHistorico(l: HistoricoSync, r: HistoricoSync): HistoricoSync {
  const apagados = maisNovo(l.apagados, r.apagados);
  const limpezas = unirLimpezas(l.limpezas, r.limpezas);
  const porUrl = new Map<string, H.Entrada>();
  for (const e of [...l.entradas, ...r.entradas]) {
    const x = porUrl.get(e.url);
    porUrl.set(
      e.url,
      x
        ? {
            url: e.url,
            titulo: e.ultima > x.ultima ? e.titulo || x.titulo : x.titulo || e.titulo,
            visitas: Math.max(x.visitas, e.visitas),
            ultima: Math.max(x.ultima, e.ultima),
          }
        : { ...e },
    );
  }
  const entradas = [...porUrl.values()]
    .filter((e) => H.guardavel(e.url) && !apagadaPor(e.url, e.ultima, apagados, limpezas))
    .sort((a, b) => b.ultima - a.ultima)
    .slice(0, 3000);
  return { entradas, apagados, limpezas };
}

/** As abas que vao para o arquivo: so paginas da web, nada anonimo */
/**
 * Lista dos dois computadores, item a item: em cada chave vale o mais novo entre o item (dos dois
 * lados) e a saida dele. Empate: fica o daqui (um grupo salvo com aba de arquivo chega ao outro
 * sem ela e nao pode voltar tirando a aba daqui).
 */
export function juntarLista<T>(l: ListaSync<T>, r: ListaSync<T>, chave: (t: T) => string, mudou: (t: T) => number, agora: number): ListaSync<T> {
  const apagados = maisNovo(l.apagados, r.apagados);
  const vivos = new Map<string, T>();
  for (const t of [...l.itens, ...r.itens]) {
    const k = chave(t);
    const atual = vivos.get(k);
    if (!atual || mudou(t) > mudou(atual)) vivos.set(k, t);
  }
  const itens: T[] = [];
  for (const [k, t] of vivos) {
    if (apagados[k] >= mudou(t)) continue;
    delete apagados[k];
    itens.push(t);
  }
  return { itens, apagados: Object.fromEntries(Object.entries(apagados).filter(([, t]) => t >= agora - M.APAGADO_VALE)) };
}

export const juntarParaLer = (l: ListaSync<Ld.ParaLer>, r: ListaSync<Ld.ParaLer>, agora: number): ListaSync<Ld.ParaLer> => {
  const j = juntarLista(l, r, (p) => p.url, Ld.mudouEm, agora);
  return { ...j, itens: Ld.ordenar(j.itens) };
};

export const juntarSalvos = (l: ListaSync<G.GrupoGuardado>, r: ListaSync<G.GrupoGuardado>, agora: number): ListaSync<G.GrupoGuardado> => {
  const j = juntarLista(l, r, (g) => g.id, (g) => g.quando, agora);
  return { ...j, itens: j.itens.sort((a, b) => b.quando - a.quando) };
};

export function abasParaSincronia(abas: { url: string; titulo: string; anonima?: boolean }[]): AbaSync[] {
  return abas
    .filter((a) => !a.anonima && H.guardavel(a.url))
    .slice(0, MAX_ABAS)
    .map((a) => ({ url: a.url, titulo: a.titulo }));
}

// --- localStorage e IndexedDB ---

function favoritosLocais(): FavoritosSync {
  const m = M.lerFavoritos();
  return { itens: F.ler().map((f) => ({ ...f, mudou: m.mudou[f.url] ?? 0 })), apagados: m.apagados, ordem: m.ordem };
}

const paraLerLocal = (): ListaSync<Ld.ParaLer> => ({ itens: Ld.ler(localStorage.getItem(Ld.CHAVE)), apagados: M.lerSaidas(M.LER_DEPOIS) });
const salvosLocais = (): ListaSync<G.GrupoGuardado> => ({ itens: G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS)), apagados: M.lerSaidas(M.GRUPOS_SALVOS) });

function historicoLocal(): HistoricoSync {
  const m = M.lerHistorico();
  return { entradas: H.ler(), apagados: m.apagados, limpezas: m.limpezas };
}

export function lerAbasDeOutros(): AbasDeOutro[] {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_ABAS) ?? "[]") as AbasDeOutro[];
  } catch {
    return [];
  }
}

const outros = new Map<string, AbasDeOutro>();

async function montar(abas: AbaSync[]): Promise<Pacote> {
  return {
    favoritos: favoritosLocais(),
    historico: historicoLocal(),
    visitas: { lista: await LT.proprias(), apagadas: M.lerHistorico().visitas },
    abas,
    paraLer: paraLerLocal(),
    salvos: salvosParaEnviar(salvosLocais()),
  };
}

/** So enderecos da web: um javascript: num favorito rodaria na pagina do app ao clicar */
const daWeb = (url: unknown) => typeof url === "string" && /^https?:\/\//i.test(url);

/** Grupos que vao para os outros: so as abas da web (as do Kestrel e arquivos sao deste computador) */
const salvosParaEnviar = (l: ListaSync<G.GrupoGuardado>): ListaSync<G.GrupoGuardado> => ({
  ...l,
  itens: l.itens.flatMap((g) => {
    const abas = g.abas.filter((a) => daWeb(a.url));
    return abas.length ? [{ ...g, abas }] : [];
  }),
});

/** Lista recebida: os itens passam pela mesma leitura do gravado (o que estiver estranho sai) */
function listaRecebida<T>(v: unknown, ler: (json: string) => T[]): ListaSync<T> | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const apagados = o.apagados && typeof o.apagados === "object" && !Array.isArray(o.apagados) ? o.apagados as Record<string, unknown> : {};
  return {
    itens: ler(JSON.stringify(Array.isArray(o.itens) ? o.itens : [])),
    apagados: Object.fromEntries(Object.entries(apagados).filter((x): x is [string, number] => typeof x[1] === "number" && Number.isFinite(x[1]))),
  };
}

/** Junta a lista de leitura e os grupos salvos de outro computador. true: mudou algo aqui. */
function aplicarListas(d: Pacote, agora: number): boolean {
  let algo = false;
  const paraLer = listaRecebida(d.paraLer, Ld.ler);
  if (paraLer) {
    paraLer.itens = paraLer.itens.filter((p) => H.guardavel(p.url));
    const local = paraLerLocal();
    const junto = juntarParaLer(local, paraLer, agora);
    if (JSON.stringify(junto.itens) !== JSON.stringify(local.itens)) {
      localStorage.setItem(Ld.CHAVE, JSON.stringify(junto.itens));
      algo = true;
    }
    M.gravarSaidas(M.LER_DEPOIS, junto.apagados, agora);
  }
  const salvos = listaRecebida(d.salvos, G.lerSalvos);
  if (salvos) {
    const local = salvosLocais();
    const junto = juntarSalvos(local, salvosParaEnviar(salvos), agora); // de fora, so paginas da web
    if (JSON.stringify(junto.itens) !== JSON.stringify(local.itens)) {
      localStorage.setItem(G.CHAVE_SALVOS, JSON.stringify(junto.itens));
      algo = true;
    }
    M.gravarSaidas(M.GRUPOS_SALVOS, junto.apagados, agora);
  }
  return algo;
}

/** Junta o pacote de outro computador aqui. `algo`: mudou alguma coisa deste lado. */
async function aplicar(r: Remoto, agora: number): Promise<{ favoritos: boolean; listas: boolean; algo: boolean }> {
  const d = r.dados;
  const listas = aplicarListas(d, agora);
  if (d.favoritos) d.favoritos = { ...d.favoritos, itens: d.favoritos.itens.filter((f) => daWeb(f.url)) };
  if (d.abas) d.abas = d.abas.filter((a) => daWeb(a.url));
  let favoritos = false;
  let algo = listas;
  if (d.favoritos) {
    const local = favoritosLocais();
    const junto = juntarFavoritos(local, d.favoritos, agora);
    if (JSON.stringify(junto) !== JSON.stringify(local)) {
      F.gravar(
        junto.itens.map((f) => ({ url: f.url, titulo: f.titulo, pasta: f.pasta })),
        { mudou: Object.fromEntries(junto.itens.map((f) => [f.url, f.mudou])), apagados: junto.apagados, ordem: junto.ordem },
      );
      favoritos = algo = true;
    }
  }
  if (d.historico) {
    const local = historicoLocal();
    const junto = juntarHistorico(local, d.historico);
    if (JSON.stringify(junto.entradas) !== JSON.stringify(local.entradas)) {
      H.substituir(junto.entradas);
      algo = true;
    }
    M.gravarHistorico({ ...M.lerHistorico(), apagados: junto.apagados, limpezas: junto.limpezas });
    for (const [de, ate] of d.historico.limpezas) await LT.apagarEntre(de, ate);
  }
  if (d.visitas) {
    const m = M.lerHistorico();
    const apagadas = maisNovo(m.visitas, d.visitas.apagadas);
    M.gravarHistorico({ ...m, visitas: apagadas });
    await LT.apagarVisitas(Object.keys(d.visitas.apagadas));
    const n = await LT.importarDe(
      r.id,
      d.visitas.lista,
      (url, quando) => apagadas[M.chaveVisita(url, quando)] !== undefined || apagadaPor(url, quando, {}, m.limpezas),
      agora,
    );
    if (n) algo = true;
  }
  if (d.abas) outros.set(r.id, { id: r.id, nome: r.nome, quando: r.quando, abas: d.abas });
  else outros.delete(r.id);
  return { favoritos, listas, algo };
}

/** `listas`: a lista de leitura ou os grupos salvos mudaram aqui (a barra rele) */
export type Resultado = { ligada: boolean; favoritos: boolean; listas: boolean; abas: AbasDeOutro[] };

let enviado = "";
let rodando: Promise<Resultado> | null = null;

/** Uma rodada (uma por vez): manda o que mudou aqui e junta o que mudou nos outros */
export function rodar(abas: AbaSync[]): Promise<Resultado> {
  rodando ??= rodada(abas).finally(() => (rodando = null));
  return rodando;
}

async function rodada(abas: AbaSync[]): Promise<Resultado> {
  if (!outros.size) for (const o of lerAbasDeOutros()) outros.set(o.id, o);
  const agora = Date.now();
  let favoritos = false;
  let listas = false;
  let algo = false;
  const enviar = async (): Promise<Resposta> => {
    const pacote = await montar(abas);
    const texto = JSON.stringify(pacote);
    const r = await invoke<Resposta>("sincronizar", { dados: texto === enviado ? null : pacote });
    enviado = r.ligada ? texto : "";
    for (const remoto of r.remotos) {
      const x = await aplicar(remoto, agora);
      favoritos ||= x.favoritos;
      listas ||= x.listas;
      algo ||= x.algo;
    }
    return r;
  };
  let r = await enviar();
  if (!r.ligada) return { ligada: false, favoritos: false, listas: false, abas: [] };
  // Juntou algo dos outros: manda de novo ja junto (os outros param de ver diferenca)
  if (algo) r = await enviar();
  for (const id of [...outros.keys()]) if (!r.presentes.includes(id) || !r.tipos?.abas) outros.delete(id);
  const lista = [...outros.values()].sort((a, b) => b.quando - a.quando);
  localStorage.setItem(CHAVE_ABAS, JSON.stringify(lista));
  return { ligada: true, favoritos, listas, abas: lista };
}

/** Sincronizacao desligada: as abas dos outros somem */
export function esquecer() {
  enviado = "";
  outros.clear();
  localStorage.removeItem(CHAVE_ABAS);
}
