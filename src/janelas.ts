// Varias janelas (janelas.rs): cada barra grava a sessao da janela dela numa chave propria; ao
// abrir o navegador, a primeira janela reabre todas. Ids de aba unicos entre as janelas (a aba
// leva o id quando muda de janela).

export const CHAVE_SESSAO = "sessao";
export const PRIMEIRA = "main";

/** Chave da sessao da janela: "sessao" na primeira, "sessao:janela-N" nas outras */
export const chaveDaSessao = (janela: string) => (janela === PRIMEIRA ? CHAVE_SESSAO : `${CHAVE_SESSAO}:${janela}`);

const numeroDaChave = (chave: string) => {
  if (chave === CHAVE_SESSAO) return 0;
  const m = /^sessao:janela-(\d+)$/.exec(chave);
  return m ? Number(m[1]) : NaN;
};

/** Chaves de sessao entre `chaves` (as do localStorage), na ordem das janelas */
export function chavesDeSessao(chaves: string[]): string[] {
  return chaves.filter((c) => !Number.isNaN(numeroDaChave(c))).sort((a, b) => numeroDaChave(a) - numeroDaChave(b));
}

/** Comeco dos ids das abas da janela: "aba-" na primeira, "aba-jN-" na janela-N */
export const prefixoDosIds = (janela: string) => (janela === PRIMEIRA ? "aba-" : `aba-${janela.replace(/^janela-/, "j")}-`);

/** Faixa de abas em cima (a barra tem 82: 38 da faixa e 44 das ferramentas) */
export const ALTURA_FAIXA = 38;
/** Quanto o ponteiro passa da faixa antes de a aba sair da janela */
export const MARGEM_DESTACAR = 40;

/** Arrastando uma aba: o ponteiro (px da barra, que cobre a janela) ja saiu da faixa? Em cima,
 *  sai descendo pela pagina ou pelos lados da janela; na coluna, saindo dela pelo lado. */
export function foraDaFaixa(vertical: boolean, x: number, y: number, lateral: number, largura: number, altura: number) {
  const m = MARGEM_DESTACAR;
  if (vertical) return x < -m || x > lateral + m || y < -m || y > altura + m;
  return y < -m || y > ALTURA_FAIXA + m || x < -m || x > largura + m;
}

/** Aba solta na faixa no ponto `pos` (x com abas em cima, y na coluna): entra antes da
 *  primeira aba cujo meio fica depois dele (null = no fim) */
export function abaDepois(meios: { id: string; meio: number }[], pos: number): string | null {
  return meios.find((m) => m.meio > pos)?.id ?? null;
}
