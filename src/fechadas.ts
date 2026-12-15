// Abas fechadas, para reabrir (Ctrl+Shift+T), como no Chrome: a ultima fechada volta primeiro,
// no mesmo lugar, espaco e grupo. So na memoria: fechar o navegador esquece (a sessao ja guarda
// as abas abertas).

export type Fechada = {
  url: string;
  titulo: string;
  espaco: string;
  grupo?: string;
  anonima?: boolean;
  fixada?: boolean;
  /** Aba que vinha antes dela (para voltar ao mesmo lugar) */
  antes?: string;
  /** Posicao quando fechou (se a de antes tambem sumiu) */
  indice: number;
  /** Quando fechou (ms): o Ctrl+Shift+T compara com as janelas fechadas (janelas.ts) */
  quando?: number;
};

export const MAX_FECHADAS = 25;

type AbaMinima = { id: string; url: string; titulo: string; espaco: string; grupo?: string; anonima?: boolean; fixada?: boolean };

/** Guarda a aba `id` de `abas` no topo da lista (endereco vazio ou about:blank nao vale a pena) */
export function guardar(lista: Fechada[], abas: AbaMinima[], id: string, quando?: number): Fechada[] {
  const i = abas.findIndex((a) => a.id === id);
  const aba = abas[i];
  if (!aba || !aba.url || aba.url === "about:blank") return lista;
  const f: Fechada = { url: aba.url, titulo: aba.titulo, espaco: aba.espaco, indice: i };
  if (aba.grupo) f.grupo = aba.grupo;
  if (aba.anonima) f.anonima = true;
  if (aba.fixada) f.fixada = true;
  if (i > 0) f.antes = abas[i - 1].id;
  if (quando !== undefined) f.quando = quando;
  return [f, ...lista].slice(0, MAX_FECHADAS);
}

/**
 * Onde a aba reaberta entra em `abas` e em que grupo: logo depois da que vinha antes; sem ela,
 * na mesma posicao (ou no fim). O grupo so volta se ainda tem aba nele.
 */
export function lugar(abas: AbaMinima[], f: Fechada): { indice: number; grupo?: string } {
  const antes = f.antes ? abas.findIndex((a) => a.id === f.antes) : -1;
  const indice = antes >= 0 ? antes + 1 : Math.min(f.indice, abas.length);
  const grupo = f.grupo && abas.some((a) => a.grupo === f.grupo) ? f.grupo : undefined;
  return grupo ? { indice, grupo } : { indice };
}
