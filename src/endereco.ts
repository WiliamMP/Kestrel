export const BUSCAS = {
  google: { nome: "Google", url: "https://www.google.com/search?q=" },
  duckduckgo: { nome: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  bing: { nome: "Bing", url: "https://www.bing.com/search?q=" },
};
export type Busca = keyof typeof BUSCAS;
/** Google, o padrao (testes contam com ele) */
export const URL_BUSCA = BUSCAS.google.url;
/** Mecanismo em uso: a barra troca pelas Configuracoes */
export const busca = { ...BUSCAS.google };
export const usarBusca = (b: Busca) => Object.assign(busca, BUSCAS[b]);

/** Atalho de busca que a pessoa criou nas Configuracoes: "yt gatos" pesquisa gatos no `url`,
 *  com o texto no lugar do %s. Nao vem nenhum pronto. */
export type AtalhoBusca = { nome: string; palavra: string; url: string };
/** Os atalhos em uso: a barra, a nova aba e a paleta trocam pelas Configuracoes */
export const atalhos: AtalhoBusca[] = [];
export const usarAtalhos = (lista: AtalhoBusca[]) => void atalhos.splice(0, atalhos.length, ...lista);

/** Palavra do atalho: sem espaco, ate 20 caracteres */
export const PALAVRA_VALIDA = /^\S{1,20}$/;
const minusculo = (s: string) => s.toLocaleLowerCase("pt-BR");

/** Atalho valido: palavra sem espaco e endereco http(s) com %s. Devolve o que esta errado. */
export function erroDoAtalho(a: AtalhoBusca, outros: AtalhoBusca[] = []): string | null {
  if (!PALAVRA_VALIDA.test(a.palavra)) return "O atalho é uma palavra só, sem espaço (até 20 letras).";
  if (outros.some((o) => minusculo(o.palavra) === minusculo(a.palavra))) return `Já existe um atalho “${a.palavra}”.`;
  let url: URL;
  try {
    url = new URL(a.url.replaceAll("%s", "kestrel"));
  } catch {
    return "O endereço não é válido. Ele começa com https://";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "O endereço tem de começar com https:// ou http://";
  if (!a.url.includes("%s")) return "Falta o lugar da pesquisa: pesquise kestrel no site e cole o endereço da página de resultados (ou escreva %s nesse lugar).";
  return null;
}

/** Endereco colado nas Configuracoes: sem esquema ganha https://; sem %s, o "kestrel" que a pessoa
 *  pesquisou no site para copiar o endereco vira %s */
export function prepararUrlDoAtalho(url: string): string {
  let u = url.trim();
  if (u && !/^[a-z]+:\/\//i.test(u)) u = "https://" + u;
  if (!u.includes("%s")) u = u.replace(/kestrel/gi, "%s");
  return u;
}

/** Nome para mostrar: o que a pessoa deu, ou o site do endereco */
export function nomeDoAtalho(a: AtalhoBusca): string {
  if (a.nome.trim()) return a.nome.trim();
  try {
    return new URL(a.url.replaceAll("%s", "kestrel")).hostname.replace(/^www\./, "");
  } catch {
    return a.palavra;
  }
}

/** "yt gatos" com o atalho yt: o atalho e o que pesquisar. So a palavra, sem texto, nao conta. */
export function atalhoDoTexto(texto: string): { atalho: AtalhoBusca; termo: string } | null {
  const m = /^(\S+)\s+(\S.*)$/s.exec(texto.trim());
  if (!m) return null;
  const atalho = atalhos.find((a) => minusculo(a.palavra) === minusculo(m[1]));
  return atalho ? { atalho, termo: m[2].trim() } : null;
}

export const urlDoAtalho = (a: AtalhoBusca, termo: string) => a.url.replaceAll("%s", encodeURIComponent(termo));

// Texto da barra de endereco -> URL. Atalho de busca primeiro ("yt gatos"); sem esquema:
// dominio vira https, IP/localhost vira http (rede interna sem HTTPS), o resto vira busca.
export function resolverEndereco(texto: string): string {
  const t = texto.trim();
  if (!t) return "";
  const a = atalhoDoTexto(t);
  if (a) return urlDoAtalho(a.atalho, a.termo);
  if (t.includes("://") || /^(about|edge|data):/i.test(t)) return t;
  if (!t.includes(" ")) {
    if (/^localhost\b/i.test(t) || (/^\d/.test(t) && t.includes("."))) return "http://" + t;
    if (t.includes(".")) return "https://" + t;
  }
  return busca.url + encodeURIComponent(t);
}

/** Pesquisa no mecanismo escolhido (texto selecionado na pagina: botao direito) */
export const urlDaPesquisa = (termo: string) => busca.url + encodeURIComponent(termo.trim());
export const nomeDaPesquisa = () => busca.nome;

/** Parece endereco (vai direto) ou e busca (no mecanismo ou num atalho)? Para o rotulo da sugestao. */
export function pareceEndereco(texto: string): boolean {
  return !atalhoDoTexto(texto) && !resolverEndereco(texto).startsWith(busca.url);
}

/** Rotulo da linha de pesquisa: "Pesquisar no Google" ou, num atalho, "Pesquisar em YouTube" */
export function rotuloDaBusca(texto: string): string {
  const a = atalhoDoTexto(texto);
  return a ? `Pesquisar em ${nomeDoAtalho(a.atalho)}` : `Pesquisar no ${busca.nome}`;
}

/** Titulo da linha de pesquisa: num atalho, so o que vai ser pesquisado ("gatos", sem o "yt") */
export const termoDaBusca = (texto: string) => atalhoDoTexto(texto)?.termo ?? texto.trim();
