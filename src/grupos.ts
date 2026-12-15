// Grupos de abas (como os do Chrome): rotulo colorido antes das abas do grupo, que ficam
// sempre juntas; clicar no rotulo recolhe/expande.

export const CORES = {
  cinza: "#5f6368",
  azul: "#1a73e8",
  vermelho: "#d93025",
  amarelo: "#f9ab00",
  verde: "#188038",
  rosa: "#d01884",
  roxo: "#a142f4",
  ciano: "#007b83",
  laranja: "#fa903e",
} as const;
export type Cor = keyof typeof CORES;
/** Cores claras demais para texto branco no rotulo */
export const COR_CLARA: Cor[] = ["amarelo", "laranja"];

export type Grupo = { id: string; nome: string; cor: Cor; recolhido: boolean };
/** `fixada`: aba fixada (pequena, no comeco da faixa); nao entra em grupo */
type ComGrupo = { id: string; grupo?: string; fixada?: boolean };

/** Na sessao: as abas guardam o indice do grupo (os ids mudam a cada abertura) */
export type GrupoSalvo = { nome: string; cor: Cor; recolhido: boolean };

/**
 * Ordem da faixa: as fixadas primeiro (na ordem delas); depois as abas do mesmo grupo juntas, no
 * lugar da primeira delas; o resto mantem a ordem.
 */
export function juntar<T extends ComGrupo>(abas: T[]): T[] {
  const vistos = new Set<string>();
  const saida: T[] = abas.filter((a) => a.fixada);
  for (const a of abas) {
    if (a.fixada) continue;
    if (!a.grupo) saida.push(a);
    else if (!vistos.has(a.grupo)) {
      vistos.add(a.grupo);
      saida.push(...abas.filter((b) => b.grupo === a.grupo));
    }
  }
  return saida;
}

/** Grupo sem nenhuma aba some. */
export function semVazios(grupos: Grupo[], abas: ComGrupo[]): Grupo[] {
  const usados = new Set(abas.map((a) => a.grupo));
  return grupos.filter((g) => usados.has(g.id));
}

/** Primeira cor que nenhum grupo usa (todas usadas: recomeca). */
export function proximaCor(grupos: { cor: Cor }[]): Cor {
  const cores = Object.keys(CORES) as Cor[];
  return cores.find((c) => !grupos.some((g) => g.cor === c)) ?? cores[grupos.length % cores.length];
}

/** Move a aba `id` para antes de `antesDe` (ou para o fim) e junta os grupos de novo. */
export function mover<T extends ComGrupo>(abas: T[], id: string, antesDe: string | null): T[] {
  const aba = abas.find((a) => a.id === id);
  if (!aba || id === antesDe) return abas;
  const resto = abas.filter((a) => a.id !== id);
  const i = antesDe === null ? resto.length : resto.findIndex((a) => a.id === antesDe);
  resto.splice(i < 0 ? resto.length : i, 0, aba);
  return juntar(resto);
}

export function salvar(grupos: Grupo[], abas: ComGrupo[]): { grupos: GrupoSalvo[]; indices: (number | undefined)[] } {
  const usados = semVazios(grupos, abas);
  return {
    grupos: usados.map(({ nome, cor, recolhido }) => ({ nome, cor, recolhido })),
    indices: abas.map((a) => {
      const i = usados.findIndex((g) => g.id === a.grupo);
      return i < 0 ? undefined : i;
    }),
  };
}

/** A sessao vem do localStorage: cor desconhecida vira cinza, indice fora da lista fica sem grupo. */
export function restaurar(salvos: GrupoSalvo[] | undefined, novoId: () => string): Grupo[] {
  return (Array.isArray(salvos) ? salvos : []).map((s) => ({
    id: novoId(),
    nome: typeof s?.nome === "string" ? s.nome : "",
    cor: s?.cor in CORES ? s.cor : "cinza",
    recolhido: s?.recolhido === true,
  }));
}
