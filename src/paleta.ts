// Paleta do Ctrl+K: um campo so para trocar de aba, rodar uma acao do navegador ou abrir
// favorito/historico/endereco/busca (em aba nova, para nao perder a pagina atual).
import { pareceEndereco, resolverEndereco, rotuloDaBusca, termoDaBusca } from "./endereco.ts";
import * as F from "./favoritos.ts";
import * as H from "./historico.ts";

export type TipoItem = "aba" | "acao" | "favorito" | "historico" | "remota" | "ir" | "busca";
/** alvo: id da aba (aba), nome da acao (acao) ou URL (o resto). `janela`: aba de outra janela. */
export type ItemPaleta = { tipo: TipoItem; titulo: string; detalhe: string; alvo: string; janela?: string };
export type AbaPaleta = { id: string; titulo: string; url: string; janela?: string };
/** Aba aberta em outro computador (sincronizacao): `onde` = nome do computador */
export type AbaRemota = { titulo: string; url: string; onde: string };

export const ACOES = [
  { alvo: "nova-aba", titulo: "Nova aba", detalhe: "Ctrl+T" },
  { alvo: "fechar-aba", titulo: "Fechar aba", detalhe: "Ctrl+W" },
  { alvo: "reabrir-aba", titulo: "Reabrir aba fechada", detalhe: "Ctrl+Shift+T" },
  { alvo: "fixar-aba", titulo: "Fixar ou desafixar aba", detalhe: "Aba pequena no começo, que o Ctrl+W não fecha" },
  { alvo: "silenciar-aba", titulo: "Silenciar ou ativar o som da aba", detalhe: "Também no alto-falante da aba tocando som" },
  { alvo: "limpar-dados", titulo: "Limpar dados de navegação", detalhe: "Ctrl+Shift+Del" },
  { alvo: "aba-anonima", titulo: "Nova aba anônima", detalhe: "Não guarda histórico, cookies nem senhas" },
  { alvo: "buscar-abas", titulo: "Pesquisar abas", detalhe: "Ctrl+Shift+A (pelo título ou endereço)" },
  { alvo: "nova-janela", titulo: "Nova janela", detalhe: "Ctrl+N" },
  { alvo: "janela-anonima", titulo: "Nova janela anônima", detalhe: "Ctrl+Shift+N" },
  { alvo: "abas-laterais", titulo: "Abas na lateral", detalhe: "Coluna à esquerda (de novo: volta para cima)" },
  { alvo: "recolher-lateral", titulo: "Recolher ou expandir a coluna de abas", detalhe: "Abas na lateral só com os ícones" },
  { alvo: "barra-favoritos", titulo: "Barra de favoritos", detalhe: "Mostrar ou esconder (Ctrl+Shift+B)" },
  { alvo: "dividir", titulo: "Dividir a tela", detalhe: "Duas abas lado a lado (de novo: volta para uma)" },
  { alvo: "recarregar", titulo: "Recarregar a página", detalhe: "F5" },
  { alvo: "buscar", titulo: "Buscar na página", detalhe: "Ctrl+F" },
  { alvo: "leitura", titulo: "Modo leitura", detalhe: "F9 (páginas com artigo; de novo: volta para a página)" },
  { alvo: "pip", titulo: "Picture-in-picture", detalhe: "O vídeo da página numa janelinha por cima de tudo (de novo: volta)" },
  { alvo: "capturar", titulo: "Capturar a parte visível", detalhe: "Copia a imagem e salva em Downloads (Ctrl+Shift+S)" },
  { alvo: "capturar-inteira", titulo: "Capturar a página inteira", detalhe: "Copia a imagem e salva em Downloads" },
  { alvo: "imprimir", titulo: "Imprimir", detalhe: "Ctrl+P (também salva em PDF)" },
  { alvo: "salvar-pagina", titulo: "Salvar página como", detalhe: "Ctrl+S" },
  { alvo: "historico", titulo: "Histórico", detalhe: "Ctrl+H" },
  { alvo: "favoritos", titulo: "Favoritos", detalhe: "Organizar: editar, pastas, importar e exportar (Ctrl+Shift+O)" },
  { alvo: "downloads", titulo: "Downloads", detalhe: "Ctrl+J" },
  { alvo: "senhas", titulo: "Senhas", detalhe: "Gerenciar senhas salvas, verificar e exportar" },
  { alvo: "sincronia", titulo: "Sincronização", detalhe: "Favoritos, histórico, senhas e abas entre os seus computadores" },
  { alvo: "zoom+", titulo: "Aumentar o zoom", detalhe: "Ctrl +" },
  { alvo: "zoom-", titulo: "Diminuir o zoom", detalhe: "Ctrl -" },
  { alvo: "zoom0", titulo: "Zoom em 100%", detalhe: "Ctrl+0" },
  { alvo: "traduzir", titulo: "Traduzir a página", detalhe: "Para o idioma do sistema (de novo: mostra o original)" },
  { alvo: "devtools", titulo: "Ferramentas do desenvolvedor", detalhe: "F12 ou Ctrl+Shift+I" },
  { alvo: "atualizacao", titulo: "Procurar atualização", detalhe: "Baixa e instala a versão nova do navegador" },
  { alvo: "configuracoes", titulo: "Configurações", detalhe: "Pesquisa, abas e bloqueio de anúncios" },
];

/** Minusculo e sem acento: "histo" acha "Histórico". */
const normal = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const tem = (alvo: string, termos: string[]) => termos.every((t) => normal(alvo).includes(t));
const termosDe = (texto: string) => normal(texto.trim()).split(/\s+/).filter(Boolean);

/** Abas cujo titulo ou endereco tem todas as palavras, em qualquer ordem e sem acento. O "https://"
 *  e o "www." nao contam ("tt" nao acha todas as abas pelo "http"). */
export function filtrarAbas<T extends { titulo: string; url: string }>(texto: string, abas: T[]): T[] {
  const termos = termosDe(texto);
  return abas.filter((a) => tem(a.titulo + " " + a.url.replace(/^[a-z]+:\/\/(www\.)?/i, ""), termos));
}

export function montarPaleta(
  texto: string,
  abas: AbaPaleta[],
  favoritos: F.Favorito[],
  historico: H.Entrada[],
  agora: number,
  limite = 9,
  remotas: AbaRemota[] = [],
  /** Pesquisar abas (Ctrl+Shift+A): so as abas abertas, sem acoes nem sites */
  soAbas = false,
): ItemPaleta[] {
  const t = texto.trim();
  const termos = termosDe(t);
  const itens: ItemPaleta[] = filtrarAbas(t, abas).map((a) => ({
    tipo: "aba",
    titulo: a.titulo || H.urlCurta(a.url),
    detalhe: H.urlCurta(a.url),
    alvo: a.id,
    ...(a.janela ? { janela: a.janela } : {}),
  }));
  if (soAbas) return itens.slice(0, limite);
  for (const a of ACOES) if (tem(a.titulo, termos)) itens.push({ tipo: "acao", ...a });
  if (!t) return itens.slice(0, limite);

  for (const f of F.sugerir(t, favoritos, 4))
    itens.push({ tipo: "favorito", titulo: f.titulo || H.urlCurta(f.url), detalhe: H.urlCurta(f.url), alvo: f.url });
  for (const e of H.sugerir(t, historico, agora, 4))
    itens.push({ tipo: "historico", titulo: e.titulo || H.urlCurta(e.url), detalhe: H.urlCurta(e.url), alvo: e.url });
  for (const a of remotas.filter((a) => tem(a.titulo + " " + a.url + " " + a.onde, termos)).slice(0, 3))
    itens.push({ tipo: "remota", titulo: a.titulo || H.urlCurta(a.url), detalhe: `Aberta no ${a.onde} · ${H.urlCurta(a.url)}`, alvo: a.url });

  // Mesma URL por dois caminhos (favorito e historico): fica a primeira
  const vistas = new Set<string>();
  const unicos = itens.filter((i) => i.tipo === "aba" || i.tipo === "acao" || (!vistas.has(i.alvo) && !!vistas.add(i.alvo)));
  // A ultima linha sempre aparece: abrir o que foi digitado
  const final: ItemPaleta =
    pareceEndereco(t)
      ? { tipo: "ir", titulo: t, detalhe: "Abrir em nova aba", alvo: resolverEndereco(t) }
      : { tipo: "busca", titulo: termoDaBusca(t), detalhe: rotuloDaBusca(t), alvo: resolverEndereco(t) };
  return [...unicos.slice(0, limite - 1), final];
}
