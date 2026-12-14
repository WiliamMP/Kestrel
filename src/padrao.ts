// Navegador padrao na pagina de Configuracoes. Como nas extensoes (extensoes.ts), a pagina
// grava um pedido no localStorage, a barra fala com o Rust (padrao.rs) e grava o estado de volta.

export type PedidoPadrao = { acao: "ver" } | { acao: "tornar" };
export type EstadoPadrao = { padrao: boolean; erro?: string };

export const PEDIDO_PADRAO = "padrao-pedido";
export const ESTADO_PADRAO = "padrao-estado";

const objeto = (texto: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(texto ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** O "t" muda a cada gravacao: valor igual nao dispara o evento storage */
export const gravarPedidoPadrao = (p: PedidoPadrao) => JSON.stringify({ ...p, t: Date.now() });
export const gravarEstadoPadrao = (e: EstadoPadrao) => JSON.stringify({ ...e, t: Date.now() });

export function lerPedidoPadrao(texto: string | null): PedidoPadrao | null {
  const v = objeto(texto);
  return v?.acao === "ver" || v?.acao === "tornar" ? { acao: v.acao } : null;
}

export function lerEstadoPadrao(texto: string | null): EstadoPadrao | null {
  const v = objeto(texto);
  if (typeof v?.padrao !== "boolean") return null;
  return typeof v.erro === "string" ? { padrao: v.padrao, erro: v.erro } : { padrao: v.padrao };
}
