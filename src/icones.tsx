const svg = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export const Voltar = () => (
  <svg {...svg}><path d="M13 8H3M7.5 3.5 3 8l4.5 4.5" /></svg>
);
export const Avancar = () => (
  <svg {...svg}><path d="M3 8h10M8.5 3.5 13 8l-4.5 4.5" /></svg>
);
export const Recarregar = () => (
  <svg {...svg}><path d="M13 3v3.5H9.5" /><path d="M12.6 6.5A5 5 0 1 0 13 9" /></svg>
);
export const Parar = () => (
  <svg {...svg}><path d="m4 4 8 8M12 4l-8 8" /></svg>
);
export const Mais = () => (
  <svg {...svg}><path d="M8 3v10M3 8h10" /></svg>
);
export const Fechar = ({ tamanho = 12 }: { tamanho?: number }) => (
  <svg {...svg} width={tamanho} height={tamanho}><path d="m4 4 8 8M12 4l-8 8" /></svg>
);
export const Globo = () => (
  <svg {...svg} strokeWidth={1.3}>
    <circle cx="8" cy="8" r="6" />
    <path d="M2 8h12M8 2c1.8 1.7 2.6 3.7 2.6 6S9.8 12.3 8 14C6.2 12.3 5.4 10.3 5.4 8S6.2 3.7 8 2Z" />
  </svg>
);
export const Cadeado = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.5}>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </svg>
);
export const Escudo = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.5}>
    <path d="M8 1.8 13 3.6v4c0 3.1-2.1 5.4-5 6.6-2.9-1.2-5-3.5-5-6.6v-4Z" />
    <path d="m5.8 8 1.6 1.6 2.9-3" />
  </svg>
);
export const Lupa = () => (
  <svg {...svg} width={14} height={14}>
    <circle cx="7" cy="7" r="4.2" />
    <path d="m10.2 10.2 3.3 3.3" />
  </svg>
);
export const Cima = () => (
  <svg {...svg} width={14} height={14}><path d="M3.5 10 8 5.5l4.5 4.5" /></svg>
);
export const Baixo = () => (
  <svg {...svg} width={14} height={14}><path d="M3.5 6 8 10.5 12.5 6" /></svg>
);
export const Cookie = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <path d="M13.9 8.6A6 6 0 1 1 7.4 2.1a2 2 0 0 0 2.4 2.4 2 2 0 0 0 2.4 2.4 2 2 0 0 0 1.7 1.7Z" />
    <circle cx="5.6" cy="6.4" r="0.6" fill="currentColor" />
    <circle cx="6.4" cy="10.2" r="0.6" fill="currentColor" />
    <circle cx="10.2" cy="10.6" r="0.6" fill="currentColor" />
  </svg>
);
export const Chip = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
    <path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2" />
  </svg>
);
export const Minimizar = () => (
  <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" /></svg>
);
export const Maximizar = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
    <rect x="0.5" y="0.5" width="9" height="9" rx="1" stroke="currentColor" />
  </svg>
);
export const Restaurar = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor">
    <rect x="0.5" y="2.5" width="7" height="7" rx="1" />
    <path d="M2.5 2.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" />
  </svg>
);
export const FecharJanela = () => (
  <svg width="10" height="10" viewBox="0 0 10 10"><path d="m0 0 10 10M10 0 0 10" stroke="currentColor" /></svg>
);
export const Relogio = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.6V8l2.4 1.6" />
  </svg>
);
export const Raio = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <path d="M9 1.8 3.8 9h4l-1 5.2L12.2 7h-4L9 1.8Z" />
  </svg>
);
export const Chave = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <circle cx="5.5" cy="10.5" r="3" />
    <path d="m7.7 8.3 6-6M11.5 4.5l1.8 1.8M9.8 6.2l1.4 1.4" />
  </svg>
);
/** Endereco (alfinete de mapa) */
export const Local = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <path d="M8 14.2s-4.6-4.3-4.6-7.6a4.6 4.6 0 0 1 9.2 0c0 3.3-4.6 7.6-4.6 7.6Z" />
    <circle cx="8" cy="6.6" r="1.6" />
  </svg>
);
/** Claude no Kestrel: estrela de raios (generica, nao e o logotipo) */
export const Claude = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.5}>
    <path d="M8 1.6v4M8 10.4v4M1.6 8h4M10.4 8h4M3.5 3.5l2.8 2.8M9.7 9.7l2.8 2.8M12.5 3.5 9.7 6.3M6.3 9.7l-2.8 2.8" />
  </svg>
);
/** Instalar como aplicativo: janela com uma seta para dentro */
export const Instalar = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <path d="M6 2.8H3.8a2 2 0 0 0-2 2v6.4a2 2 0 0 0 2 2h8.4a2 2 0 0 0 2-2V9" />
    <path d="M12 1.8v6M9.6 5.6 12 8l2.4-2.4" />
  </svg>
);
export const Estrela = () => (
  <svg {...svg}><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.8Z" /></svg>
);
export const EstrelaCheia = () => (
  <svg {...svg} fill="currentColor"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.8Z" /></svg>
);
export const Dividir = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
    <path d="M8 2.8v10.4" />
  </svg>
);
/** Janela com a barra em cima (Nova janela) */
export const Janela = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
    <path d="M1.8 5.8h12.4" />
  </svg>
);
export const Lateral = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
    <path d="M5.6 2.8v10.4" />
  </svg>
);
export const Pontos = () => (
  <svg {...svg} fill="currentColor" stroke="none">
    <circle cx="8" cy="3.2" r="1.3" />
    <circle cx="8" cy="8" r="1.3" />
    <circle cx="8" cy="12.8" r="1.3" />
  </svg>
);
export const Engrenagem = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.6v1.8M8 12.6v1.8M1.6 8h1.8M12.6 8h1.8M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M3.5 12.5l1.3-1.3M11.2 4.8l1.3-1.3" />
    <circle cx="8" cy="8" r="4.6" />
  </svg>
);
export const Marca = () => (
  <svg {...svg} width={14} height={14}><path d="m3.5 8.5 3 3 6-7" /></svg>
);
export const Baixar = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.5}>
    <path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13h10" />
  </svg>
);
/** Versao nova do navegador: seta para baixo num circulo */
export const Atualizacao = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.5}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.8v5.4M5.6 8 8 10.4 10.4 8" />
  </svg>
);
export const Pasta = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <path d="M2 4.5c0-.8.6-1.5 1.4-1.5h2.8l1.4 1.5h4.9c.8 0 1.5.7 1.5 1.5v5.5c0 .8-.7 1.5-1.5 1.5H3.4c-.8 0-1.4-.7-1.4-1.5z" />
  </svg>
);
/** Anonima: chapeu e oculos */
export const Mascara = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <path d="M1.5 7.5h13M3.5 7.5 5 2.8h6l1.5 4.7" />
    <circle cx="4.8" cy="11.2" r="2" />
    <circle cx="11.2" cy="11.2" r="2" />
    <path d="M6.8 11.2c.8-.6 1.6-.6 2.4 0" />
  </svg>
);
/** Traduzir: "A" e o ideograma, como nos tradutores */
export const Traduzir = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <path d="M1.5 3.5h7M5 2v1.5M3 3.5c.6 2.4 2.2 4.2 4.5 5.2M7 3.5c-.6 2.4-2.2 4.2-4.5 5.2" />
    <path d="m8 14 3-7.5 3 7.5M9 11.5h4" />
  </svg>
);
/** Ferramentas do desenvolvedor: < / > */
export const Codigo = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.5}>
    <path d="M5 4.5 1.5 8 5 11.5M11 4.5 14.5 8 11 11.5M9.2 3 6.8 13" />
  </svg>
);
export const Lixeira = () => (
  <svg {...svg}><path d="M3 4.5h10M6.5 4.5V3h3v1.5" /><path d="M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
);
export const Impressora = () => (
  <svg {...svg}><path d="M4.5 6V2.5h7V6" /><path d="M4.5 11.5h-2v-5h11v5h-2" /><path d="M4.5 9.5h7v4h-7z" /></svg>
);
export const Livro = () => (
  <svg {...svg}><path d="M8 4.5C6.8 3.6 5 3 2.5 3v9.5c2.5 0 4.3.6 5.5 1.5 1.2-.9 3-1.5 5.5-1.5V3C11 3 9.2 3.6 8 4.5z" /><path d="M8 4.5V14" /></svg>
);
export const Casa = () => (
  <svg {...svg}><path d="M2.5 7.2 8 2.8l5.5 4.4" /><path d="M4 6.2V13h3v-3.2h2V13h3V6.2" /></svg>
);
export const Arquivo = () => (
  <svg {...svg}><rect x="2" y="3" width="12" height="3.2" rx=".8" /><path d="M3 6.2V12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6.2" /><path d="M6.5 8.8h3" /></svg>
);
export const Pip = () => (
  <svg {...svg}><rect x="2" y="3" width="12" height="10" rx="1.5" /><rect x="8" y="8" width="4.5" height="3.5" rx=".6" fill="currentColor" /></svg>
);
export const Som = () => (
  <svg {...svg}><path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z" /><path d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.4 3.8a6 6 0 0 1 0 8.4" /></svg>
);
export const Mudo = () => (
  <svg {...svg}><path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z" /><path d="m10.5 6 3.5 4M14 6l-3.5 4" /></svg>
);
export const Alfinete = () => (
  <svg {...svg}><path d="M5.5 2h5M6.5 2v4.5L4.5 9h7l-2-2.5V2M8 9v5" /></svg>
);
export const Captura = () => (
  <svg {...svg}><path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" /><rect x="5.5" y="5.5" width="5" height="5" rx="1" /></svg>
);
export const Sincronia = () => (
  <svg {...svg}><path d="M2.8 7a5.3 5.3 0 0 1 9.4-2.6M13.2 9a5.3 5.3 0 0 1-9.4 2.6" /><path d="M12.6 1.8v2.9H9.7M3.4 14.2v-2.9h2.9" /></svg>
);
/** Pagina que caiu ou travou (aviso por cima da aba) */
export const Travou = ({ tamanho = 16 }: { tamanho?: number }) => (
  <svg {...svg} width={tamanho} height={tamanho} strokeWidth={1.4}>
    <rect x="1.8" y="2.3" width="12.4" height="11.4" rx="2.2" />
    <path d="m5 6 1.6 1.6M6.6 6 5 7.6M9.4 6l1.6 1.6M11 6 9.4 7.6M5.4 11.3c1.6-1.2 3.6-1.2 5.2 0" />
  </svg>
);
/** Recolher/expandir a coluna de abas: coluna com seta (o CSS vira a seta) */
export const Recolher = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
    <path d="M5.8 2.8v10.4M10.6 6.3 9 8l1.6 1.7" />
  </svg>
);
export const Pausar = () => (
  <svg {...svg} width={14} height={14}>
    <path d="M5.5 3.5v9M10.5 3.5v9" />
  </svg>
);
export const Continuar = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}>
    <path d="M5 3.2v9.6L12.6 8z" />
  </svg>
);
/** Aba aberta (sugestao "Ir para a aba") */
export const Aba = () => (
  <svg {...svg} strokeWidth={1.4}><rect x="1.8" y="4.6" width="12.4" height="8.6" rx="1.6" /><path d="M1.8 6.2V4.4c0-.9.7-1.6 1.6-1.6h3.4l1 1.8" /></svg>
);
/** Duplicar aba */
export const Duplicar = () => (
  <svg {...svg} strokeWidth={1.4}><rect x="5.2" y="5.2" width="8.6" height="8.6" rx="1.8" /><path d="M10.8 5.2V3.6c0-.8-.6-1.4-1.4-1.4H3.6c-.8 0-1.4.6-1.4 1.4v5.8c0 .8.6 1.4 1.4 1.4h1.6" /></svg>
);
/** Copiar o endereco (corrente) */
export const Link = () => (
  <svg {...svg} strokeWidth={1.5}><path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2.2-2.2a2.8 2.8 0 0 0-4-4l-.9.9" /><path d="M9.2 6.8a2.8 2.8 0 0 0-4 0L3 9a2.8 2.8 0 0 0 4 4l.9-.9" /></svg>
);
/** Controle de midia: nota musical no botao da barra */
export const Musica = () => (
  <svg {...svg} strokeWidth={1.4}><path d="M6.2 12V3.7l6.6-1.3v8.2" /><circle cx="4.6" cy="12" r="1.6" /><circle cx="11.2" cy="10.6" r="1.6" /></svg>
);
export const Proxima = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}><path d="M3.6 3.4v9.2L10 8z" /><path d="M12.4 3.4v9.2" /></svg>
);
export const Anterior = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.4}><path d="M12.4 3.4v9.2L6 8z" /><path d="M3.6 3.4v9.2" /></svg>
);
/** Painel do site: pagina sem https (o aviso "Nao seguro") */
export const Aviso = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.5}><path d="M8 2.2 14.2 13H1.8z" /><path d="M8 6.4v3" /><path d="M8 11.3v.1" /></svg>
);
/** Painel do site: pagina deste computador (localhost, arquivo) */
export const Info = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.5}><circle cx="8" cy="8" r="6" /><path d="M8 7.3v3.6" /><path d="M8 5.1v.1" /></svg>
);
export const Qr = () => (
  <svg {...svg} strokeWidth={1.4}>
    <rect x="2.5" y="2.5" width="4" height="4" rx=".6" /><rect x="9.5" y="2.5" width="4" height="4" rx=".6" /><rect x="2.5" y="9.5" width="4" height="4" rx=".6" />
    <path d="M9.5 9.5h1.6v1.6M13.5 9.5v.1M9.5 13.5h.1M12.2 12.2h1.3v1.3" />
  </svg>
);
/** Bloqueio de anuncios desligado no site */
export const EscudoDesligado = () => (
  <svg {...svg} width={14} height={14} strokeWidth={1.5}><path d="M8 1.8 13 3.6v4c0 3.1-2.1 5.4-5 6.6-2.9-1.2-5-3.5-5-6.6v-4Z" /><path d="m2.4 2.4 11.2 11.2" /></svg>
);
/** Janela com um risco: pop-up bloqueado (popups.rs) */
export const PopupBloqueado = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
    <path d="M1.8 5.8h12.4M6 8.2l4 3.4M10 8.2l-4 3.4" />
  </svg>
);
/** Calculadora: a conta na barra de endereco (calculo.ts) */
export const Calculadora = () => (
  <svg {...svg} width={15} height={15} strokeWidth={1.4}>
    <rect x="3" y="1.8" width="10" height="12.4" rx="2" />
    <path d="M5.5 4.6h5M5.6 8h.01M8 8h.01M10.4 8h.01M5.6 10.8h.01M8 10.8h.01M10.4 10.8h.01" strokeWidth={1.8} />
  </svg>
);
