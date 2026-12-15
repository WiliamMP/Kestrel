// Linha do tempo do historico: cada visita (endereco, titulo, quando) no IndexedDB da origem do
// app, sem o limite de ~5 MB do localStorage. A barra grava; a pagina Historico mostra por dia e
// apaga; as Configuracoes apagam por periodo. O resumo por endereco (historico.ts: sugestoes,
// mais visitados, importar) continua no localStorage. Guarda 90 dias, como o Chrome.
import { guardavel, type Entrada } from "./historico.ts";
import * as M from "./marcas.ts";

/** `de`: id do computador de onde a visita veio pela sincronizacao (sem = deste computador) */
export type Visita = { id: number; url: string; titulo: string; quando: number; de?: string };
type NovaVisita = Omit<Visita, "id">;

export const DIAS = 90;
const DIA_MS = 864e5;
const BANCO = "historico";
const LOJA = "visitas";
/** A linha do tempo ja recebeu o historico de antes dela (uma visita por endereco) */
const SEMEADA = "historico-linha-semeada";

// --- Funcoes puras (testadas em linha-do-tempo.test.ts) ---

/** A visita tem todos os termos (minusculos) no endereco ou no titulo */
export function combina(v: { url: string; titulo: string }, termos: string[]): boolean {
  const alvo = (v.url + " " + v.titulo).toLowerCase();
  return termos.every((t) => alvo.includes(t));
}

/** "Hoje", "Ontem" ou "segunda-feira, 14 de dezembro de 2026" */
export function dia(ms: number, agora: number): string {
  const d = new Date(ms);
  const hoje = new Date(agora);
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) return "Hoje";
  if (d.toDateString() === ontem.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
}

/** Visitas (da mais nova para a mais velha) agrupadas por dia, na mesma ordem */
export function porDia<T extends { quando: number }>(visitas: T[], agora: number): { dia: string; visitas: T[] }[] {
  const grupos: { dia: string; visitas: T[] }[] = [];
  for (const v of visitas) {
    const d = dia(v.quando, agora);
    if (grupos.at(-1)?.dia === d) grupos.at(-1)!.visitas.push(v);
    else grupos.push({ dia: d, visitas: [v] });
  }
  return grupos;
}

/** Visitas mais velhas que isso saem */
export const corte = (agora: number) => agora - DIAS * DIA_MS;

/**
 * Do resumo por endereco (historico de antes da linha do tempo, ou importado de outro navegador)
 * para visitas: uma por endereco, na ultima vez. So o que ainda esta dentro dos 90 dias e o que
 * ainda nao esta na linha do tempo (`existentes`: "url quando").
 */
export function visitasDoResumo(entradas: Entrada[], agora: number, existentes = new Set<string>()): NovaVisita[] {
  return entradas
    .filter((e) => guardavel(e.url) && e.ultima >= corte(agora) && e.ultima <= agora && !existentes.has(`${e.url} ${e.ultima}`))
    .map((e) => ({ url: e.url, titulo: e.titulo, quando: e.ultima }));
}

// --- IndexedDB ---

let conexao: Promise<IDBDatabase> | null = null;

function abrir(): Promise<IDBDatabase> {
  conexao ??= new Promise((ok, erro) => {
    const r = indexedDB.open(BANCO, 1);
    r.onupgradeneeded = () => {
      const loja = r.result.createObjectStore(LOJA, { keyPath: "id", autoIncrement: true });
      loja.createIndex("quando", "quando");
      loja.createIndex("url", "url");
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => db.close();
      db.onclose = () => (conexao = null);
      ok(db);
    };
    r.onerror = () => {
      conexao = null;
      erro(r.error);
    };
  });
  return conexao;
}

/** Roda `f` numa transacao e espera ela terminar (gravada ou desfeita) */
async function transacao<T>(modo: IDBTransactionMode, f: (loja: IDBObjectStore, resultado: (v: T) => void) => void): Promise<T> {
  const db = await abrir();
  return new Promise<T>((ok, erro) => {
    const t = db.transaction(LOJA, modo);
    let valor: T;
    t.oncomplete = () => ok(valor);
    t.onerror = t.onabort = () => erro(t.error);
    f(t.objectStore(LOJA), (v) => (valor = v));
  });
}

/** Percorre com cursor; `cada` devolve false para parar */
function percorrer(
  fonte: IDBIndex | IDBObjectStore,
  faixa: IDBKeyRange | null,
  direcao: IDBCursorDirection,
  cada: (c: IDBCursorWithValue) => boolean,
) {
  const r = fonte.openCursor(faixa, direcao);
  r.onsuccess = () => {
    const c = r.result;
    if (c && cada(c)) c.continue();
  };
}

export function registrar(url: string, titulo: string, quando = Date.now()): Promise<void> {
  if (!guardavel(url)) return Promise.resolve();
  return transacao<void>("readwrite", (loja) => loja.add({ url, titulo, quando } satisfies NovaVisita));
}

/** O titulo chega depois do endereco: vai para a ultima visita dele */
export function atualizarTitulo(url: string, titulo: string): Promise<void> {
  if (!guardavel(url) || !titulo) return Promise.resolve();
  return transacao<void>("readwrite", (loja) =>
    percorrer(loja.index("url"), IDBKeyRange.only(url), "prev", (c) => {
      const v = c.value as Visita;
      if (v.titulo !== titulo) c.update({ ...v, titulo });
      return false;
    }),
  );
}

/** Ate `limite` visitas de `ate` (incluso) para tras, sem as de `pular` (ja mostradas) */
export function listar(ate = Infinity, limite = 300, pular = new Set<number>()): Promise<Visita[]> {
  return transacao<Visita[]>("readonly", (loja, resultado) => {
    const saida: Visita[] = [];
    resultado(saida);
    const faixa = Number.isFinite(ate) ? IDBKeyRange.upperBound(ate) : null;
    percorrer(loja.index("quando"), faixa, "prev", (c) => {
      const v = c.value as Visita;
      if (!pular.has(v.id)) saida.push(v);
      return saida.length < limite;
    });
  });
}

/** As `limite` visitas mais novas com todos os termos */
export function buscar(termos: string[], limite = 500): Promise<Visita[]> {
  return transacao<Visita[]>("readonly", (loja, resultado) => {
    const saida: Visita[] = [];
    resultado(saida);
    percorrer(loja.index("quando"), null, "prev", (c) => {
      if (combina(c.value as Visita, termos)) saida.push(c.value as Visita);
      return saida.length < limite;
    });
  });
}

/** Apaga a visita; devolve quantas visitas do mesmo endereco sobraram */
export function removerVisita(v: Visita): Promise<number> {
  M.apagouVisita(v.url, v.quando);
  return transacao<number>("readwrite", (loja, resultado) => {
    loja.delete(v.id);
    const r = loja.index("url").count(IDBKeyRange.only(v.url));
    r.onsuccess = () => resultado(r.result);
  });
}

/** Apaga as visitas a partir de `inicio` (ms; 0 = tudo) */
export function apagarDesde(inicio: number): Promise<void> {
  if (inicio <= 0) return limpar();
  return transacao<void>("readwrite", (loja) =>
    percorrer(loja.index("quando"), IDBKeyRange.lowerBound(inicio), "next", (c) => (c.delete(), true)),
  );
}

export function limpar(): Promise<void> {
  return transacao<void>("readwrite", (loja) => loja.clear());
}

/** Tira o que passou dos 90 dias (a barra, ao abrir) */
export function podar(agora = Date.now()): Promise<void> {
  return transacao<void>("readwrite", (loja) =>
    percorrer(loja.index("quando"), IDBKeyRange.upperBound(corte(agora), true), "next", (c) => (c.delete(), true)),
  );
}

async function adicionar(visitas: NovaVisita[]): Promise<number> {
  if (!visitas.length) return 0;
  await transacao<void>("readwrite", (loja) => visitas.forEach((v) => loja.add(v)));
  return visitas.length;
}

/**
 * Primeira vez: o historico de antes (uma visita por endereco) entra na linha do tempo. Contar e
 * gravar na mesma transacao: a barra e a pagina Historico podem semear juntas, e as transacoes de
 * escrita na mesma loja rodam uma depois da outra (a segunda ja acha visitas e nao repete).
 */
export async function semear(entradas: Entrada[], agora = Date.now()): Promise<void> {
  if (localStorage.getItem(SEMEADA)) return;
  const novas = visitasDoResumo(entradas, agora);
  await transacao<void>("readwrite", (loja) => {
    const r = loja.count();
    r.onsuccess = () => {
      if (r.result === 0) novas.forEach((v) => loja.add(v));
    };
  });
  localStorage.setItem(SEMEADA, "1");
}

/** Historico importado de outro navegador: a ultima visita de cada endereco, sem repetir */
export async function importar(entradas: Entrada[], agora = Date.now()): Promise<number> {
  const existentes = await transacao<Set<string>>("readonly", (loja, resultado) => {
    const s = new Set<string>();
    resultado(s);
    percorrer(loja.index("quando"), IDBKeyRange.lowerBound(corte(agora)), "next", (c) => {
      s.add(`${(c.value as Visita).url} ${(c.value as Visita).quando}`);
      return true;
    });
  });
  return adicionar(visitasDoResumo(entradas, agora, existentes));
}

// --- Sincronizacao (sincronia.ts): sem marcar nada, o que chega ja vem marcado ---

/** Visita no arquivo de sincronizacao: [endereco, titulo, quando] */
export type VisitaCurta = [string, string, number];

/** As visitas feitas neste computador (as que vieram dos outros ficam de fora), da mais nova para tras */
export function proprias(agora = Date.now(), limite = 20000): Promise<VisitaCurta[]> {
  return transacao<VisitaCurta[]>("readonly", (loja, resultado) => {
    const saida: VisitaCurta[] = [];
    resultado(saida);
    percorrer(loja.index("quando"), IDBKeyRange.lowerBound(corte(agora)), "prev", (c) => {
      const v = c.value as Visita;
      if (!v.de) saida.push([v.url, v.titulo, v.quando]);
      return saida.length < limite;
    });
  });
}

/**
 * Visitas de outro computador entram marcadas com o id dele, sem repetir (mesmo endereco e hora)
 * e sem as que `apagada` diz que foram apagadas. Devolve quantas entraram.
 */
export async function importarDe(de: string, visitas: VisitaCurta[], apagada: (url: string, quando: number) => boolean, agora = Date.now()): Promise<number> {
  const novas = visitas.filter(([url, , quando]) => guardavel(url) && quando >= corte(agora) && quando <= agora + DIA_MS && !apagada(url, quando));
  if (!novas.length) return 0;
  return transacao<number>("readwrite", (loja, resultado) => {
    const existentes = new Set<string>();
    resultado(0);
    // Ler e gravar na mesma transacao: duas rodadas juntas nao repetem visita. Grava so quando o
    // cursor chega ao fim (antes disso a lista das que ja existem esta incompleta).
    const r = loja.index("quando").openCursor(IDBKeyRange.lowerBound(corte(agora)));
    r.onsuccess = () => {
      const c = r.result;
      if (c) {
        const v = c.value as Visita;
        existentes.add(M.chaveVisita(v.url, v.quando));
        c.continue();
        return;
      }
      let n = 0;
      for (const [url, titulo, quando] of novas)
        if (!existentes.has(M.chaveVisita(url, quando))) {
          existentes.add(M.chaveVisita(url, quando));
          loja.add({ url, titulo, quando, de } satisfies Omit<Visita, "id">);
          n++;
        }
      resultado(n);
    };
  });
}

/** Apaga as visitas apagadas em outro computador ("url quando") */
export function apagarVisitas(chaves: string[]): Promise<void> {
  const porUrl = new Map<string, Set<number>>();
  for (const k of chaves) {
    const i = k.lastIndexOf(" ");
    if (i < 0) continue;
    const url = k.slice(0, i);
    if (!porUrl.has(url)) porUrl.set(url, new Set());
    porUrl.get(url)!.add(Number(k.slice(i + 1)));
  }
  if (!porUrl.size) return Promise.resolve();
  return transacao<void>("readwrite", (loja) => {
    for (const [url, quandos] of porUrl)
      percorrer(loja.index("url"), IDBKeyRange.only(url), "next", (c) => {
        if (quandos.has((c.value as Visita).quando)) c.delete();
        return true;
      });
  });
}

/** Apaga as visitas de um periodo apagado em outro computador */
export function apagarEntre(desde: number, ate: number): Promise<void> {
  if (!(ate >= desde)) return Promise.resolve();
  return transacao<void>("readwrite", (loja) =>
    percorrer(loja.index("quando"), IDBKeyRange.bound(desde, ate), "next", (c) => (c.delete(), true)),
  );
}
