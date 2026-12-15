// Linha do tempo do historico: cada visita (endereco, titulo, quando) no IndexedDB da origem do
// app, sem o limite de ~5 MB do localStorage. A barra grava; a pagina Historico mostra por dia e
// apaga; as Configuracoes apagam por periodo. O resumo por endereco (historico.ts: sugestoes,
// mais visitados, importar) continua no localStorage. Guarda 90 dias, como o Chrome.
import { guardavel, type Entrada } from "./historico.ts";

export type Visita = { id: number; url: string; titulo: string; quando: number };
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
