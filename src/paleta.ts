// Paleta do Ctrl+K: um campo so para trocar de aba, rodar uma acao do navegador ou abrir
// favorito/historico/endereco/busca (em aba nova, para nao perder a pagina atual).
import { pareceEndereco, resolverEndereco, rotuloDaBusca, termoDaBusca } from "./endereco.ts";
import * as F from "./favoritos.ts";
import * as H from "./historico.ts";
import { teclasDe, textoDaTecla, type TeclasTrocadas } from "./teclas.ts";

export type TipoItem = "aba" | "acao" | "favorito" | "historico" | "remota" | "ir" | "busca";
/** alvo: id da aba (aba), nome da acao (acao) ou URL (o resto). `janela`: aba de outra janela. */
export type ItemPaleta = { tipo: TipoItem; titulo: string; detalhe: string; alvo: string; janela?: string };
export type AbaPaleta = { id: string; titulo: string; url: string; janela?: string };
/** Aba aberta em outro computador (sincronizacao): `onde` = nome do computador */
export type AbaRemota = { titulo: string; url: string; onde: string };

// O atalho de teclado entra no detalhe na hora (teclas.ts: a pessoa pode trocar); os fixos do
// navegador (F5, Ctrl+P, zoom) ficam escritos aqui
export const ACOES = [
  { alvo: "nova-aba", titulo: "Nova aba", detalhe: "" },
  { alvo: "fechar-aba", titulo: "Fechar aba", detalhe: "" },
  { alvo: "reabrir-aba", titulo: "Reabrir aba fechada", detalhe: "" },
  { alvo: "fechadas-recentes", titulo: "Abas fechadas recentemente", detalhe: "Escolha qual aba ou janela reabrir" },
  { alvo: "fixar-aba", titulo: "Fixar ou desafixar aba", detalhe: "Aba pequena no começo, que não fecha pelo atalho" },
  { alvo: "silenciar-aba", titulo: "Silenciar ou ativar o som da aba", detalhe: "Também no alto-falante da aba tocando som" },
  { alvo: "duplicar-aba", titulo: "Duplicar aba", detalhe: "A mesma página numa aba nova, logo depois" },
  { alvo: "fechar-repetidas", titulo: "Fechar abas repetidas", detalhe: "Fica uma aba de cada endereço no espaço" },
  { alvo: "abas-arquivadas", titulo: "Abas arquivadas", detalhe: "As abas que fecharam sozinhas por ficarem sem uso" },
  { alvo: "midia-alternar", titulo: "Tocar ou pausar a mídia", detalhe: "A música ou o vídeo de qualquer aba (também no botão da nota, na barra)" },
  { alvo: "limpar-dados", titulo: "Limpar dados de navegação", detalhe: "" },
  { alvo: "aba-anonima", titulo: "Nova aba anônima", detalhe: "Não guarda histórico, cookies nem senhas" },
  { alvo: "buscar-abas", titulo: "Pesquisar abas", detalhe: "Pelo título ou endereço" },
  { alvo: "nova-janela", titulo: "Nova janela", detalhe: "" },
  { alvo: "janela-anonima", titulo: "Nova janela anônima", detalhe: "" },
  { alvo: "abas-laterais", titulo: "Abas na lateral", detalhe: "Coluna à esquerda (de novo: volta para cima)" },
  { alvo: "recolher-lateral", titulo: "Recolher ou expandir a coluna de abas", detalhe: "Abas na lateral só com os ícones" },
  { alvo: "barra-favoritos", titulo: "Barra de favoritos", detalhe: "Mostrar ou esconder" },
  { alvo: "dividir", titulo: "Dividir a tela", detalhe: "Duas abas lado a lado (de novo: volta para uma)" },
  { alvo: "recarregar", titulo: "Recarregar a página", detalhe: "F5" },
  { alvo: "buscar", titulo: "Buscar na página", detalhe: "" },
  { alvo: "leitura", titulo: "Modo leitura", detalhe: "Páginas com artigo; também lê em voz alta (de novo: volta para a página)" },
  { alvo: "pip", titulo: "Picture-in-picture", detalhe: "O vídeo da página numa janelinha por cima de tudo (de novo: volta)" },
  { alvo: "capturar", titulo: "Capturar a parte visível", detalhe: "Copia a imagem e salva em Downloads" },
  { alvo: "capturar-area", titulo: "Capturar uma área", detalhe: "Escolha com o mouse o pedaço da página" },
  { alvo: "capturar-inteira", titulo: "Capturar a página inteira", detalhe: "Copia a imagem e salva em Downloads" },
  { alvo: "imprimir", titulo: "Imprimir", detalhe: "Ctrl+P (também salva em PDF)" },
  { alvo: "salvar-pagina", titulo: "Salvar página como", detalhe: "Ctrl+S" },
  { alvo: "historico", titulo: "Histórico", detalhe: "" },
  { alvo: "favoritos", titulo: "Favoritos", detalhe: "Organizar: editar, pastas, importar e exportar" },
  { alvo: "downloads", titulo: "Downloads", detalhe: "" },
  { alvo: "senhas", titulo: "Senhas", detalhe: "Gerenciar senhas salvas, verificar e exportar" },
  { alvo: "enderecos", titulo: "Endereços", detalhe: "Endereços que preenchem formulários inteiros" },
  { alvo: "painel-lateral", titulo: "Painel lateral", detalhe: "Sites fixos na direita da janela (WhatsApp, música...)" },
  { alvo: "instalar-app", titulo: "Instalar como aplicativo", detalhe: "O site ganha janela própria e atalho na área de trabalho e no menu Iniciar" },
  { alvo: "claude-compartilhar", titulo: "Compartilhar a aba com o Claude", detalhe: "O Claude passa a poder ler e mexer nesta aba (de novo: para)" },
  { alvo: "sincronia", titulo: "Sincronização", detalhe: "Favoritos, histórico, senhas e abas entre os seus computadores" },
  { alvo: "zoom+", titulo: "Aumentar o zoom", detalhe: "Ctrl +" },
  { alvo: "zoom-", titulo: "Diminuir o zoom", detalhe: "Ctrl -" },
  { alvo: "zoom0", titulo: "Zoom padrão", detalhe: "Ctrl+0" },
  { alvo: "traduzir", titulo: "Traduzir a página", detalhe: "Para o idioma do sistema (de novo: mostra o original)" },
  { alvo: "info-site", titulo: "Informações do site", detalhe: "Conexão segura, bloqueio de anúncios no site, QR code e apagar os dados do site" },
  { alvo: "qr-code", titulo: "QR code da página", detalhe: "Para abrir esta página no celular" },
  { alvo: "devtools", titulo: "Ferramentas do desenvolvedor", detalhe: "" },
  { alvo: "atualizacao", titulo: "Procurar atualização", detalhe: "Baixa e instala a versão nova do navegador" },
  { alvo: "configuracoes", titulo: "Configurações", detalhe: "Pesquisa, abas e bloqueio de anúncios" },
  { alvo: "tarefas", titulo: "Gerenciador de tarefas", detalhe: "Memória e processador de cada aba e extensão" },
  { alvo: "ler-depois", titulo: "Ler depois", detalhe: "Guarda a página na lista de leitura" },
  { alvo: "lista-leitura", titulo: "Lista de leitura", detalhe: "As páginas guardadas para ler depois, no modo leitura" },
];

/** "Copia a imagem (Ctrl+Shift+S)"; so o atalho quando nao ha texto */
export function comAtalho(acao: string, detalhe: string, teclas: TeclasTrocadas): string {
  const atalho = teclasDe(acao, teclas).map(textoDaTecla).join(" ou ");
  return !atalho ? detalhe : detalhe ? `${detalhe} (${atalho})` : atalho;
}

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
  /** Atalhos trocados nas Configuracoes (o detalhe da acao mostra o de agora) */
  teclas: TeclasTrocadas = {},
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
  for (const a of ACOES) if (tem(a.titulo, termos)) itens.push({ tipo: "acao", ...a, detalhe: comAtalho(a.alvo, a.detalhe, teclas) });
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
