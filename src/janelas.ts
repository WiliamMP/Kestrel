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

/** Janela dona da chave de sessao (o contrario de chaveDaSessao); null se nao for de sessao */
export function janelaDaChave(chave: string): string | null {
  const n = numeroDaChave(chave);
  if (Number.isNaN(n)) return null;
  return n === 0 ? PRIMEIRA : `janela-${n}`;
}

/** O que a barra le da sessao de outra janela (a sessao guarda o id de cada aba) */
export type AbaDeOutra = { id?: string; url: string; titulo: string; favicon?: string };
export type SessaoDeOutra = { abas: AbaDeOutra[]; ativa: number };
export type OutraJanela = { janela: string; titulo: string; abas: (AbaDeOutra & { id: string })[] };

/** As outras janelas abertas, pelas sessoes que cada barra grava. `titulo`: o da aba ativa. */
export function outrasJanelas(chaves: string[], ler: (chave: string) => string | null, minha: string): OutraJanela[] {
  const r: OutraJanela[] = [];
  for (const c of chavesDeSessao(chaves)) {
    const janela = janelaDaChave(c);
    if (!janela || janela === minha) continue;
    let s: SessaoDeOutra | null = null;
    try {
      s = JSON.parse(ler(c) ?? "null");
    } catch {
      /* sessao estragada: fica de fora */
    }
    if (!s || !Array.isArray(s.abas) || !s.abas.length) continue;
    const ativa = s.abas[Math.min(Math.max(s.ativa ?? 0, 0), s.abas.length - 1)];
    r.push({
      janela,
      titulo: ativa.titulo || ativa.url,
      abas: s.abas.filter((a): a is AbaDeOutra & { id: string } => typeof a.id === "string"),
    });
  }
  return r;
}

// Janelas fechadas (Ctrl+Shift+T reabre, como no Chrome): a sessao da janela vai para uma lista
// comum a todas as janelas. Some ao abrir o navegador, como as abas fechadas.
export const CHAVE_FECHADAS = "janelas-fechadas";
export const MAX_JANELAS_FECHADAS = 10;
export type JanelaFechada = { sessao: unknown; quando: number };

export function lerFechadas(texto: string | null): JanelaFechada[] {
  try {
    const l = JSON.parse(texto ?? "[]");
    return Array.isArray(l) ? l.filter((f) => f && typeof f.quando === "number" && f.sessao) : [];
  } catch {
    return [];
  }
}

/** A janela que fechou entra no topo da lista */
export const guardarFechada = (lista: JanelaFechada[], sessao: unknown, quando: number) =>
  [{ sessao, quando }, ...lista].slice(0, MAX_JANELAS_FECHADAS);

/** Ctrl+Shift+T: volta o que fechou por ultimo, a aba (`aba`: quando fechou) ou a janela */
export const reabreJanela = (janelas: JanelaFechada[], aba: number | undefined) =>
  janelas.length > 0 && (aba === undefined || janelas[0].quando > aba);
