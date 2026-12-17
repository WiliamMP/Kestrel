// Botoes que a pessoa fixa na barra (Configuracoes > Aparencia > Botoes da barra; botao direito
// num deles: "Tirar da barra"). A barra comeca so com voltar, avancar, recarregar e o menu; os
// daqui sao a mais. A Pagina inicial fica do lado do recarregar; os outros, antes do menu.

export type IdBotao = "inicio" | "downloads" | "historico" | "favoritos" | "lista-leitura" | "capturar" | "dividir" | "janela-anonima";

export type Botao = {
  id: IdBotao;
  nome: string;
  /** O que faz (Configuracoes) */
  detalhe: string;
  /** Acao da barra (executar no App.tsx); o botao de Downloads e o de sempre, so fica a vista */
  acao: string;
};

export const BOTOES: readonly Botao[] = [
  { id: "inicio", nome: "Página inicial", detalhe: "Volta a aba para a página de nova aba, do lado do recarregar", acao: "pagina-inicial" },
  { id: "downloads", nome: "Downloads", detalhe: "Sempre à vista, não só quando há downloads", acao: "downloads" },
  { id: "historico", nome: "Histórico", detalhe: "Abre o histórico (Ctrl+H)", acao: "historico" },
  { id: "favoritos", nome: "Favoritos", detalhe: "Organizar os favoritos", acao: "favoritos" },
  { id: "lista-leitura", nome: "Lista de leitura", detalhe: "As páginas guardadas para ler depois", acao: "lista-leitura" },
  { id: "capturar", nome: "Capturar a página", detalhe: "A parte visível vai para a área de transferência e para Downloads", acao: "capturar" },
  { id: "dividir", nome: "Dividir a tela", detalhe: "Duas abas lado a lado", acao: "dividir" },
  { id: "janela-anonima", nome: "Janela anônima", detalhe: "Abre uma janela anônima", acao: "janela-anonima" },
];

/** Os gravados que ainda existem, sem repetir, na ordem da lista acima */
export function lerBotoes(v: unknown): IdBotao[] {
  if (!Array.isArray(v)) return [];
  return BOTOES.filter((b) => v.includes(b.id)).map((b) => b.id);
}

/** Liga ou desliga um botao (a ordem segue a da lista) */
export function comBotao(atual: readonly IdBotao[], id: IdBotao, sim: boolean): IdBotao[] {
  return lerBotoes(sim ? [...atual, id] : atual.filter((b) => b !== id));
}

export const botao = (id: string) => BOTOES.find((b) => b.id === id);
