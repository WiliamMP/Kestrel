// Lista de downloads da barra (botao de download e Ctrl+J). O Rust avisa cada mudanca;
// a lista fica no localStorage para continuar ali depois de reabrir o navegador.
export type Estado = "baixando" | "pausado" | "concluido" | "cancelado" | "falhou";
/** anonima: de aba anonima, aparece na lista mas nao e guardado. continua: pausado ou
 *  interrompido que da para continuar de onde parou. */
export type Download = {
  id: string;
  url: string;
  arquivo: string;
  recebidos: number;
  total: number;
  estado: Estado;
  anonima?: boolean;
  continua?: boolean;
};

export const CHAVE = "downloads";
export const LIMITE = 50;
const ESTADOS: Estado[] = ["baixando", "pausado", "concluido", "cancelado", "falhou"];

/** Ainda nao terminou: baixando ou pausado */
export const andando = (d: Download) => d.estado === "baixando" || d.estado === "pausado";

/** Le a lista gravada. Baixando ou pausado na sessao anterior = o navegador fechou no meio:
 *  falhou (o WebView2 nao continua download de outra sessao). */
export function ler(json: string | null): Download[] {
  let v: unknown;
  try {
    v = JSON.parse(json ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter(
      (d): d is Download =>
        d && typeof d.id === "string" && typeof d.arquivo === "string" && typeof d.url === "string" &&
        typeof d.recebidos === "number" && typeof d.total === "number" && ESTADOS.includes(d.estado),
    )
    .map((d) => (andando(d) ? { ...d, estado: "falhou" as const, continua: false } : d))
    .slice(0, LIMITE);
}

/** Aviso do Rust: atualiza o que ja esta na lista ou poe o novo em cima */
export function atualizar(lista: Download[], d: Download): Download[] {
  const i = lista.findIndex((x) => x.id === d.id);
  if (i < 0) return [d, ...lista].slice(0, LIMITE);
  return lista.map((x, j) => (j === i ? d : x));
}

/** O que vai para o localStorage: download de aba anonima nao fica registrado */
export const guardar = (lista: Download[]) => lista.filter((d) => !d.anonima);

/** Tira da lista o que ja terminou (o que esta baixando ou pausado fica) */
export const limpar = (lista: Download[]) => lista.filter(andando);

export const nome = (caminho: string) => caminho.split(/[\\/]/).pop() || caminho;

export function tamanho(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const [v, u] = bytes < 1024 ** 2 ? [bytes / 1024, "KB"] : bytes < 1024 ** 3 ? [bytes / 1024 ** 2, "MB"] : [bytes / 1024 ** 3, "GB"];
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u}`;
}

/** Fracao baixada de 0 a 1; null = tamanho desconhecido */
export const progresso = (d: Download) => (d.total > 0 ? Math.min(d.recebidos / d.total, 1) : null);
