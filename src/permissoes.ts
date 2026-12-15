// Permissoes por site (permissoes.rs). A barra pergunta embaixo do endereco quando a pagina
// pede; as Configuracoes listam o que ficou guardado em cada espaco e redefinem, por pedido e
// resposta no localStorage (como extensoes.ts).

export type Tipo =
  | "camera" | "microfone" | "localizacao" | "notificacoes" | "area-transferencia" | "sensores"
  | "midi" | "downloads" | "janelas" | "fontes" | "arquivos";

/** O que o site quer (para "exemplo.com quer ...") e o nome curto (lista das Configuracoes) */
export const TIPOS: Record<Tipo, { quer: string; nome: string }> = {
  camera: { quer: "usar sua câmera", nome: "Câmera" },
  microfone: { quer: "usar seu microfone", nome: "Microfone" },
  localizacao: { quer: "saber sua localização", nome: "Localização" },
  notificacoes: { quer: "mostrar notificações", nome: "Notificações" },
  "area-transferencia": { quer: "ver o que você copiou", nome: "Área de transferência" },
  sensores: { quer: "usar os sensores de movimento", nome: "Sensores" },
  midi: { quer: "controlar seus dispositivos MIDI", nome: "Dispositivos MIDI" },
  downloads: { quer: "baixar vários arquivos", nome: "Vários downloads" },
  janelas: { quer: "abrir e posicionar janelas nas suas telas", nome: "Janelas" },
  fontes: { quer: "usar as fontes do computador", nome: "Fontes" },
  arquivos: { quer: "editar arquivos do computador", nome: "Arquivos" },
};

export const ehTipo = (t: unknown): t is Tipo => typeof t === "string" && Object.hasOwn(TIPOS, t);

export type PedidoPermissao = { pedido: number; aba: string; origem: string; tipo: Tipo };

/** Pedidos da aba, do primeiro site que pediu (camera e microfone chegam separados) */
export function daVez(pedidos: PedidoPermissao[], aba: string): PedidoPermissao[] {
  const primeiro = pedidos.find((p) => p.aba === aba);
  return primeiro ? pedidos.filter((p) => p.aba === aba && p.origem === primeiro.origem) : [];
}

/** "usar sua câmera e usar seu microfone" -> com os tipos sem repetir */
export function frase(tipos: Tipo[]): string {
  const q = [...new Set(tipos)].map((t) => TIPOS[t].quer);
  return q.length > 1 ? `${q.slice(0, -1).join(", ")} e ${q[q.length - 1]}` : (q[0] ?? "");
}

/** Origem de um endereco http(s), ou null */
export function origemDe(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Pedidos que nao valem mais: a aba fechou ou saiu do site que pediu */
export function vencidos(pedidos: PedidoPermissao[], abas: { id: string; url: string }[]): PedidoPermissao[] {
  return pedidos.filter((p) => {
    const a = abas.find((x) => x.id === p.aba);
    return !a || (a.url !== "" && origemDe(a.url) !== p.origem);
  });
}

// Configuracoes <-> barra
export type Guardada = { espaco: string; origem: string; tipo: Tipo; permitido: boolean };
export type PedidoLista = { acao: "listar" } | { acao: "redefinir"; espaco: string; origem: string; tipo: Tipo };
export type RespostaLista = { lista: Guardada[]; erro?: string };

export const PEDIDO_PERMISSOES = "permissoes-pedido";
export const LISTA_PERMISSOES = "permissoes-lista";

const objeto = (texto: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(texto ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const gravarPedidoLista = (p: PedidoLista) => JSON.stringify({ ...p, t: Date.now() });
export const gravarRespostaLista = (r: RespostaLista) => JSON.stringify({ ...r, t: Date.now() });

export function lerPedidoLista(texto: string | null): PedidoLista | null {
  const v = objeto(texto);
  if (v?.acao === "listar") return { acao: "listar" };
  if (v?.acao === "redefinir" && typeof v.espaco === "string" && typeof v.origem === "string" && ehTipo(v.tipo))
    return { acao: "redefinir", espaco: v.espaco, origem: v.origem, tipo: v.tipo };
  return null;
}

export function lerRespostaLista(texto: string | null): RespostaLista | null {
  const v = objeto(texto);
  if (!v || !Array.isArray(v.lista)) return null;
  const lista = v.lista.filter(
    (g): g is Guardada =>
      typeof g?.espaco === "string" && typeof g.origem === "string" && ehTipo(g.tipo) && typeof g.permitido === "boolean",
  );
  return typeof v.erro === "string" ? { lista, erro: v.erro } : { lista };
}
