// Busca da pagina de Configuracoes: sem acento, sem maiusculas, cada palavra em qualquer ordem
// ("limpar cookies" acha o item Cookies do bloco Limpar dados).

export const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Todas as palavras da consulta aparecem no texto; consulta vazia combina com tudo */
export function combina(texto: string, consulta: string): boolean {
  const q = normalizar(consulta);
  if (!q) return true;
  const t = normalizar(texto);
  return q.split(" ").every((p) => t.includes(p));
}
