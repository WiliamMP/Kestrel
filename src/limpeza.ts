// Limpar dados de navegacao (Configuracoes). A pagina apaga o historico do periodo (mesmo
// localStorage da barra) e pede para a barra o resto: cookies, cache e dados dos sites que
// estavam no historico do periodo, em todos os espacos (limpeza.rs).
import type { Entrada } from "./historico.ts";

export const PERIODOS = [
  { id: "hora", nome: "Última hora", ms: 60 * 60 * 1000 },
  { id: "dia", nome: "Últimas 24 horas", ms: 24 * 60 * 60 * 1000 },
  { id: "semana", nome: "Últimos 7 dias", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "mes", nome: "Últimas 4 semanas", ms: 28 * 24 * 60 * 60 * 1000 },
  { id: "tudo", nome: "Todo o período", ms: Infinity },
] as const;
export type Periodo = (typeof PERIODOS)[number]["id"];

/** Inicio do periodo em ms (0 = desde sempre) */
export function desde(periodo: Periodo, agora: number): number {
  const p = PERIODOS.find((x) => x.id === periodo);
  return !p || p.ms === Infinity ? 0 : Math.max(0, agora - p.ms);
}

/** Origens (https://host) dos sites visitados a partir de `inicio`, sem repetir */
export function origensDoPeriodo(lista: Entrada[], inicio: number): string[] {
  const origens = new Set<string>();
  for (const e of lista) {
    if (e.ultima < inicio) continue;
    try {
      const u = new URL(e.url);
      if (u.protocol === "http:" || u.protocol === "https:") origens.add(u.origin);
    } catch {
      // URL ruim no historico: pula
    }
  }
  return [...origens];
}

/** formularios: enderecos, telefones e e-mails que o WebView2 guardou dos formularios */
export type PedidoLimpeza = { desde: number; cookies: boolean; cache: boolean; formularios: boolean; origens: string[] };
export type RespostaLimpeza = { erros: string[] };

export const PEDIDO_LIMPEZA = "limpeza-pedido";
export const RESPOSTA_LIMPEZA = "limpeza-resposta";

const objeto = (texto: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(texto ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const textos = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** O "t" muda a cada gravacao: valor igual nao dispara o evento storage */
export const gravarPedidoLimpeza = (p: PedidoLimpeza) => JSON.stringify({ ...p, t: Date.now() });
export const gravarRespostaLimpeza = (r: RespostaLimpeza) => JSON.stringify({ ...r, t: Date.now() });

export function lerPedidoLimpeza(texto: string | null): PedidoLimpeza | null {
  const v = objeto(texto);
  if (!v || typeof v.desde !== "number" || !(v.desde >= 0)) return null;
  return { desde: v.desde, cookies: v.cookies === true, cache: v.cache === true, formularios: v.formularios === true, origens: textos(v.origens) };
}

export function lerRespostaLimpeza(texto: string | null): RespostaLimpeza | null {
  const v = objeto(texto);
  return v && Array.isArray(v.erros) ? { erros: textos(v.erros) } : null;
}
