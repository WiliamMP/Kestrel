// Sites instalados como aplicativo (aplicativos.rs): atalho na area de trabalho e no menu
// Iniciar que abre o site numa janela propria. A pagina de Configuracoes mostra a lista e pede
// para abrir ou remover pelo localStorage; a barra fala com o Rust e grava a lista de volta (como
// no navegador padrao, padrao.ts).

export type Aplicativo = { id: string; url: string; titulo: string };
export type PedidoApps = { acao: "listar" } | { acao: "abrir" | "remover"; id: string };
export type ListaApps = { lista: Aplicativo[]; erro?: string };

export const PEDIDO_APPS = "aplicativos-pedido";
export const LISTA_APPS = "aplicativos-lista";

const objeto = (texto: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(texto ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Id que o Rust da (parte do SHA-256 do endereco, em hexadecimal) */
const idValido = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{1,64}$/.test(id);

/** O "t" muda a cada gravacao: valor igual nao dispara o evento storage */
export const gravarPedidoApps = (p: PedidoApps) => JSON.stringify({ ...p, t: Date.now() });
export const gravarListaApps = (l: ListaApps) => JSON.stringify({ ...l, t: Date.now() });

export function lerPedidoApps(texto: string | null): PedidoApps | null {
  const v = objeto(texto);
  if (v?.acao === "listar") return { acao: "listar" };
  if ((v?.acao === "abrir" || v?.acao === "remover") && idValido(v.id)) return { acao: v.acao, id: v.id };
  return null;
}

export function lerListaApps(texto: string | null): ListaApps | null {
  const v = objeto(texto);
  if (!Array.isArray(v?.lista)) return null;
  const lista = (v.lista as unknown[]).flatMap((a) => {
    const o = a && typeof a === "object" ? (a as Record<string, unknown>) : null;
    return o && idValido(o.id) && typeof o.url === "string" && typeof o.titulo === "string" ? [{ id: o.id, url: o.url, titulo: o.titulo }] : [];
  });
  return typeof v.erro === "string" ? { lista, erro: v.erro } : { lista };
}
