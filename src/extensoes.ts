// Extensoes do Chrome na pagina de Configuracoes. A pagina abre numa aba, e aba nao chama o Rust:
// ela grava um pedido no localStorage, a barra atende (App.tsx) e grava a lista de volta.
// O "t" muda a cada gravacao: valor igual nao dispara o evento storage.

/** Extensao instalada (src-tauri/src/extensoes.rs); painel = chrome-extension://... */
export type Extensao = { nome: string; id: string; painel?: string | null; icone?: string | null };
export type Pedido = { acao: "listar" } | { acao: "pasta" } | { acao: "remover"; id: string };
export type Resposta = { lista: Extensao[]; erro?: string };

export const PEDIDO = "extensoes-pedido";
export const LISTA = "extensoes-lista";

const objeto = (texto: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(texto ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Id de extensao do Chromium: 32 letras de a a p */
const idValido = (id: unknown): id is string => typeof id === "string" && /^[a-p]{32}$/.test(id);

export function gravarPedido(p: Pedido): string {
  return JSON.stringify({ ...p, t: Date.now() });
}

export function lerPedido(texto: string | null): Pedido | null {
  const v = objeto(texto);
  if (v?.acao === "listar" || v?.acao === "pasta") return { acao: v.acao };
  if (v?.acao === "remover" && idValido(v.id)) return { acao: "remover", id: v.id };
  return null;
}

export function gravarResposta(r: Resposta): string {
  return JSON.stringify({ ...r, t: Date.now() });
}

export function lerResposta(texto: string | null): Resposta | null {
  const v = objeto(texto);
  if (!v || !Array.isArray(v.lista)) return null;
  const lista = v.lista.filter(
    (e): e is Extensao => !!e && typeof e === "object" && typeof e.nome === "string" && idValido(e.id),
  );
  return { lista, ...(typeof v.erro === "string" ? { erro: v.erro } : {}) };
}

/**
 * Id da extensao na pagina dela na Chrome Web Store (o endereco novo e o antigo), ou null.
 * chromewebstore.google.com/detail/<nome>/<id>
 */
export function idDaLoja(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const partes = u.pathname.split("/").filter(Boolean);
  const detalhe =
    u.hostname === "chromewebstore.google.com"
      ? partes[0] === "detail" && partes.slice(1, 3)
      : u.hostname === "chrome.google.com" && partes[0] === "webstore" && partes[1] === "detail" && partes.slice(2, 4);
  return (detalhe || []).find((p) => idValido(p)) ?? null;
}
