// Tela dividida: onde fica a divisoria e como ela vai e volta da sessao.

export type Divisao = { esquerda: string; direita: string; proporcao: number };
/** Na sessao as abas sao guardadas pela posicao (os ids mudam a cada abertura) */
export type DivisaoSalva = { esquerda: number; direita: number; proporcao: number };

/** Vao entre as metades; tem de bater com VAO no main.rs */
export const VAO = 2;

/** Nenhuma metade some; numero estranho vira o meio. Igual a proporcao_valida no main.rs. */
export function proporcaoValida(p: number): number {
  return Number.isFinite(p) ? Math.min(0.85, Math.max(0.15, p)) : 0.5;
}

/** X do vao na janela: a esquerda fica com `proporcao` da area depois da coluna de abas.
 *  Tem de bater com `metades` no main.rs. */
export function posicaoDivisoria(largura: number, lateral: number, proporcao: number): number {
  return lateral + Math.max(0, Math.floor((largura - lateral - VAO) * proporcaoValida(proporcao)));
}

/** Proporcao com o ponteiro em `x` (arrastando a divisoria). */
export function proporcaoDoPonteiro(x: number, largura: number, lateral: number): number {
  const area = largura - lateral - VAO;
  return proporcaoValida(area > 0 ? (x - lateral - VAO / 2) / area : 0.5);
}

/** Abas aparecendo agora: a ativa e, se a tela dividida e dela, a parceira. */
export function visiveis(d: Divisao | null, ativa: string): string[] {
  return d && (d.esquerda === ativa || d.direita === ativa) ? [d.esquerda, d.direita] : [ativa];
}

export function salvar(d: Divisao | null, ids: string[]): DivisaoSalva | undefined {
  if (!d) return undefined;
  const esquerda = ids.indexOf(d.esquerda);
  const direita = ids.indexOf(d.direita);
  return esquerda < 0 || direita < 0 ? undefined : { esquerda, direita, proporcao: d.proporcao };
}

/** A sessao vem do localStorage: posicao fora da lista ou repetida nao vira divisao. */
export function restaurar(s: DivisaoSalva | undefined, ids: string[]): Divisao | null {
  if (!s) return null;
  const esquerda = ids[s.esquerda];
  const direita = ids[s.direita];
  if (!Number.isInteger(s.esquerda) || !Number.isInteger(s.direita) || !esquerda || !direita || esquerda === direita)
    return null;
  return { esquerda, direita, proporcao: proporcaoValida(s.proporcao) };
}
