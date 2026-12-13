// Espacos: conjuntos de abas com cookies e logins separados (ex.: Pessoal e Trabalho). Cada
// espaco e uma pasta propria do WebView2 (pasta_do_espaco no main.rs); a barra mostra so as abas
// do espaco da aba ativa.
import { CORES, type Cor } from "./grupos.ts";

export type Espaco = { id: string; nome: string; cor: Cor };

/** O de sempre: a pasta padrao do WebView2, com os logins de antes dos espacos */
export const PADRAO: Espaco = { id: "padrao", nome: "Pessoal", cor: "azul" };

/** Tem de bater com espaco_valido no main.rs (o id vira nome de pasta) */
const ID = /^[a-z0-9-]{1,40}$/;

/** Lista guardada no localStorage: o padrao sempre primeiro, entrada estragada fica de fora. */
export function ler(json: string | null): Espaco[] {
  let salvos: unknown;
  try {
    salvos = JSON.parse(json ?? "[]");
  } catch {
    salvos = [];
  }
  const lista: Espaco[] = [];
  for (const s of Array.isArray(salvos) ? salvos : []) {
    if (typeof s?.id !== "string" || !ID.test(s.id) || lista.some((e) => e.id === s.id)) continue;
    lista.push({
      id: s.id,
      nome: typeof s.nome === "string" && s.nome.trim() ? s.nome : "Espaço",
      cor: s.cor in CORES ? s.cor : "cinza",
    });
  }
  const padrao = lista.find((e) => e.id === PADRAO.id) ?? PADRAO;
  return [padrao, ...lista.filter((e) => e.id !== PADRAO.id)];
}

/** Id unico entre sessoes (a pasta fica no disco): data + sorteio */
export function novoId(agora = Date.now(), sorte = Math.random()): string {
  return `e-${agora.toString(36)}${Math.floor(sorte * 1296).toString(36)}`;
}

/** Espaco de uma aba vinda da sessao: um que nao existe mais vira o padrao. */
export function doEspaco(espacos: Espaco[], id: unknown): string {
  return espacos.some((e) => e.id === id) ? (id as string) : PADRAO.id;
}

type ComEspaco = { id: string; espaco: string };

/** Quem fica ativa ao fechar `id`: a vizinha no mesmo espaco; sem ela, a primeira de outro. */
export function vizinha(abas: ComEspaco[], id: string): string | undefined {
  const fechada = abas.find((a) => a.id === id);
  if (!fechada) return undefined;
  const mesmo = abas.filter((a) => a.espaco === fechada.espaco);
  const resto = mesmo.filter((a) => a.id !== id);
  if (resto.length) return resto[Math.min(mesmo.indexOf(fechada), resto.length - 1)].id;
  return abas.find((a) => a.id !== id)?.id;
}

/** Ctrl+Tab: anda `passo` abas dentro do espaco da ativa, dando a volta. */
export function andar(abas: ComEspaco[], ativa: string, passo: number): string | undefined {
  const atual = abas.find((a) => a.id === ativa);
  const mesmo = abas.filter((a) => a.espaco === atual?.espaco);
  if (mesmo.length < 2) return undefined;
  const i = mesmo.findIndex((a) => a.id === ativa);
  return mesmo[(i + passo + mesmo.length) % mesmo.length].id;
}
