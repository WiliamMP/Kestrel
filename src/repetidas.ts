// "Fechar abas repetidas" (menu da aba, paleta): no espaco da aba, fica uma aba de cada endereco.
// O mesmo endereco e o mesmo sem o que vem depois do # (a mesma pagina). Aba anonima e normal
// nao se misturam (cada uma tem seus cookies). Fixada nunca fecha.

export type AbaRepetida = { id: string; url: string; espaco: string; fixada?: boolean; anonima?: boolean };

/** Endereco sem o # (pedaco da mesma pagina) */
function semPedaco(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

/** Ids das abas a fechar no `espaco`. De cada endereco fica a ativa, senao uma fixada, senao a
 *  primeira; as fixadas repetidas ficam todas. */
export function abasRepetidas(abas: readonly AbaRepetida[], espaco: string, ativa: string | null): string[] {
  const porEndereco = new Map<string, AbaRepetida[]>();
  for (const a of abas) {
    if (a.espaco !== espaco || !a.url) continue;
    const chave = `${a.anonima ? "anonima " : ""}${semPedaco(a.url)}`;
    porEndereco.set(chave, [...(porEndereco.get(chave) ?? []), a]);
  }
  const fechar: string[] = [];
  for (const grupo of porEndereco.values()) {
    if (grupo.length < 2) continue;
    const fica = grupo.find((a) => a.id === ativa) ?? grupo.find((a) => a.fixada) ?? grupo[0];
    for (const a of grupo) if (a !== fica && !a.fixada) fechar.push(a.id);
  }
  // Na ordem da faixa
  return abas.filter((a) => fechar.includes(a.id)).map((a) => a.id);
}
