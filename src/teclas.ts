// Atalhos de teclado do Kestrel. Cada acao tem as teclas de sempre (padrao) e a pessoa pode trocar
// nas Configuracoes (config.ts guarda so o que mudou). A barra (foco nela) e o Rust (foco na
// pagina: nativo.rs) usam a mesma tabela: a barra manda para o Rust (definir_teclas).
// A tecla e o codigo de tecla virtual do Windows (o keyCode do Chromium no Windows e o mesmo).

export type Tecla = { vk: number; ctrl: boolean; alt: boolean; shift: boolean };
export type AcaoTeclado = { acao: string; titulo: string; grupo: string; padrao: Tecla[] };
/** Atalhos que a pessoa trocou: acao -> teclas (lista vazia = sem atalho) */
export type TeclasTrocadas = Record<string, Tecla[]>;

// ---------- Nomes das teclas (teclado brasileiro ABNT2 nas de sinal) ----------
const NOMES: Record<number, string> = {
  8: "Backspace", 9: "Tab", 13: "Enter", 27: "Esc", 32: "Espaço", 33: "Page Up", 34: "Page Down", 35: "End", 36: "Home",
  37: "←", 38: "↑", 39: "→", 40: "↓", 45: "Insert", 46: "Delete", 106: "Num *", 107: "Num +", 109: "Num -", 110: "Num ,", 111: "Num /",
  186: "Ç", 187: "=", 188: ",", 189: "-", 190: ".", 191: ";", 192: "'", 193: "/", 194: "Num .", 219: "´", 220: "]", 221: "[", 222: "~", 226: "\\",
};

export function nomeDaTecla(vk: number): string {
  if ((vk >= 48 && vk <= 57) || (vk >= 65 && vk <= 90)) return String.fromCharCode(vk);
  if (vk >= 96 && vk <= 105) return `Num ${vk - 96}`;
  if (vk >= 112 && vk <= 135) return `F${vk - 111}`;
  return NOMES[vk] ?? `Tecla ${vk}`;
}

function vkDoNome(nome: string): number | undefined {
  if (/^[0-9A-Z]$/.test(nome)) return nome.charCodeAt(0);
  const num = /^Num (\d)$/.exec(nome);
  if (num) return 96 + Number(num[1]);
  const f = /^F(\d{1,2})$/.exec(nome);
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return 111 + Number(f[1]);
  const achado = Object.entries(NOMES).find(([, n]) => n === nome);
  return achado ? Number(achado[0]) : undefined;
}

/** Ctrl+T e companhia: `t("Ctrl+Shift+T")` */
export function t(texto: string): Tecla {
  // "Ctrl+Num +": as modificadoras na frente, o resto e o nome da tecla (que pode ter "+")
  const [, mods = "", nome = ""] = /^((?:(?:Ctrl|Alt|Shift)\+)*)(.+)$/.exec(texto) ?? [];
  const vk = vkDoNome(nome);
  if (!vk) throw new Error(`tecla desconhecida: ${texto}`);
  return { vk, ctrl: mods.includes("Ctrl"), alt: mods.includes("Alt"), shift: mods.includes("Shift") };
}

const ABAS = "Abas e janelas";
const NAVEGAR = "Navegação";
const PAGINAS = "Páginas do navegador";
const MIDIA = "Mídia e captura";

export const ACOES_TECLADO: AcaoTeclado[] = [
  { acao: "nova-aba", titulo: "Nova aba", grupo: ABAS, padrao: [t("Ctrl+T")] },
  { acao: "fechar-aba", titulo: "Fechar aba", grupo: ABAS, padrao: [t("Ctrl+W")] },
  { acao: "reabrir-aba", titulo: "Reabrir aba fechada", grupo: ABAS, padrao: [t("Ctrl+Shift+T")] },
  { acao: "fechadas-recentes", titulo: "Abas fechadas recentemente", grupo: ABAS, padrao: [] },
  { acao: "proxima-aba", titulo: "Próxima aba", grupo: ABAS, padrao: [t("Ctrl+Tab")] },
  { acao: "aba-anterior", titulo: "Aba anterior", grupo: ABAS, padrao: [t("Ctrl+Shift+Tab")] },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ acao: `ir-aba-${n}`, titulo: `Ir para a aba ${n}`, grupo: ABAS, padrao: [t(`Ctrl+${n}`), t(`Ctrl+Num ${n}`)] })),
  { acao: "ir-ultima-aba", titulo: "Ir para a última aba", grupo: ABAS, padrao: [t("Ctrl+9"), t("Ctrl+Num 9")] },
  { acao: "buscar-abas", titulo: "Pesquisar abas", grupo: ABAS, padrao: [t("Ctrl+Shift+A")] },
  { acao: "duplicar-aba", titulo: "Duplicar aba", grupo: ABAS, padrao: [] },
  { acao: "fechar-repetidas", titulo: "Fechar abas repetidas", grupo: ABAS, padrao: [] },
  { acao: "abas-arquivadas", titulo: "Abas arquivadas", grupo: ABAS, padrao: [] },
  { acao: "fixar-aba", titulo: "Fixar ou desafixar aba", grupo: ABAS, padrao: [] },
  { acao: "silenciar-aba", titulo: "Silenciar ou ativar o som da aba", grupo: ABAS, padrao: [] },
  { acao: "dividir", titulo: "Dividir a tela", grupo: ABAS, padrao: [] },
  { acao: "aba-anonima", titulo: "Nova aba anônima", grupo: ABAS, padrao: [] },
  { acao: "nova-janela", titulo: "Nova janela", grupo: ABAS, padrao: [t("Ctrl+N")] },
  { acao: "janela-anonima", titulo: "Nova janela anônima", grupo: ABAS, padrao: [t("Ctrl+Shift+N")] },
  { acao: "abas-laterais", titulo: "Abas na lateral ou em cima", grupo: ABAS, padrao: [] },
  { acao: "recolher-lateral", titulo: "Recolher ou expandir a coluna de abas", grupo: ABAS, padrao: [] },

  { acao: "endereco", titulo: "Ir para a barra de endereço", grupo: NAVEGAR, padrao: [t("Ctrl+L")] },
  { acao: "paleta", titulo: "Paleta de comandos", grupo: NAVEGAR, padrao: [t("Ctrl+K")] },
  { acao: "buscar", titulo: "Buscar na página", grupo: NAVEGAR, padrao: [t("Ctrl+F")] },
  { acao: "leitura", titulo: "Modo leitura", grupo: NAVEGAR, padrao: [t("F9")] },
  { acao: "traduzir", titulo: "Traduzir a página", grupo: NAVEGAR, padrao: [] },
  { acao: "info-site", titulo: "Informações do site", grupo: NAVEGAR, padrao: [] },
  { acao: "qr-code", titulo: "QR code da página", grupo: NAVEGAR, padrao: [] },
  { acao: "devtools", titulo: "Ferramentas do desenvolvedor", grupo: NAVEGAR, padrao: [t("F12"), t("Ctrl+Shift+I")] },

  { acao: "historico", titulo: "Histórico", grupo: PAGINAS, padrao: [t("Ctrl+H")] },
  { acao: "downloads", titulo: "Downloads", grupo: PAGINAS, padrao: [t("Ctrl+J")] },
  { acao: "favoritos", titulo: "Organizar favoritos", grupo: PAGINAS, padrao: [t("Ctrl+Shift+O")] },
  { acao: "barra-favoritos", titulo: "Mostrar ou esconder a barra de favoritos", grupo: PAGINAS, padrao: [t("Ctrl+Shift+B")] },
  { acao: "senhas", titulo: "Senhas", grupo: PAGINAS, padrao: [] },
  { acao: "enderecos", titulo: "Endereços", grupo: PAGINAS, padrao: [] },
  { acao: "painel-lateral", titulo: "Mostrar ou esconder o painel lateral", grupo: PAGINAS, padrao: [] },
  { acao: "instalar-app", titulo: "Instalar o site como aplicativo", grupo: PAGINAS, padrao: [] },
  { acao: "claude-compartilhar", titulo: "Compartilhar a aba com o Claude (ou parar)", grupo: PAGINAS, padrao: [] },
  { acao: "limpar-dados", titulo: "Limpar dados de navegação", grupo: PAGINAS, padrao: [t("Ctrl+Shift+Delete")] },
  { acao: "configuracoes", titulo: "Configurações", grupo: PAGINAS, padrao: [] },
  { acao: "tarefas", titulo: "Gerenciador de tarefas", grupo: PAGINAS, padrao: [t("Shift+Esc")] },
  { acao: "ler-depois", titulo: "Ler depois (guardar a página na lista de leitura)", grupo: PAGINAS, padrao: [] },
  { acao: "lista-leitura", titulo: "Lista de leitura", grupo: PAGINAS, padrao: [] },

  { acao: "midia-alternar", titulo: "Tocar ou pausar a mídia", grupo: MIDIA, padrao: [] },
  { acao: "pip", titulo: "Picture-in-picture", grupo: MIDIA, padrao: [] },
  { acao: "capturar", titulo: "Capturar a parte visível", grupo: MIDIA, padrao: [t("Ctrl+Shift+S")] },
  { acao: "capturar-area", titulo: "Capturar uma área", grupo: MIDIA, padrao: [] },
  { acao: "capturar-inteira", titulo: "Capturar a página inteira", grupo: MIDIA, padrao: [] },
];

/** Os do proprio navegador (WebView2): ficam como estao, nao da para trocar nem usar em outra acao */
export const FIXOS: { titulo: string; teclas: Tecla[] }[] = [
  { titulo: "Recarregar", teclas: [t("F5"), t("Ctrl+R")] },
  { titulo: "Voltar", teclas: [t("Alt+←")] },
  { titulo: "Avançar", teclas: [t("Alt+→")] },
  { titulo: "Imprimir", teclas: [t("Ctrl+P")] },
  { titulo: "Salvar página como", teclas: [t("Ctrl+S")] },
  { titulo: "Aumentar o zoom", teclas: [t("Ctrl+="), t("Ctrl+Num +")] },
  { titulo: "Diminuir o zoom", teclas: [t("Ctrl+-"), t("Ctrl+Num -")] },
  { titulo: "Zoom padrão", teclas: [t("Ctrl+0"), t("Ctrl+Num 0")] },
];

/** Combinacoes de texto e do Windows: nao viram atalho do Kestrel */
const RESERVADAS: { teclas: Tecla[]; motivo: string }[] = [
  { teclas: ["C", "V", "X", "A", "Z", "Y"].map((l) => t(`Ctrl+${l}`)), motivo: "é de copiar, colar e editar texto" },
  { teclas: [t("Alt+F4")], motivo: "fecha a janela no Windows" },
];

/** "Ctrl+Shift+T" */
export const textoDaTecla = (k: Tecla) => [k.ctrl && "Ctrl", k.alt && "Alt", k.shift && "Shift", nomeDaTecla(k.vk)].filter(Boolean).join("+");
export const mesmaTecla = (a: Tecla, b: Tecla) => a.vk === b.vk && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift;
/** Ctrl, Shift, Alt e a tecla do Windows sozinhos nao contam */
const MODIFICADORAS = new Set([16, 17, 18, 91, 92, 93, 160, 161, 162, 163, 164, 165]);
const ehF = (vk: number) => vk >= 112 && vk <= 135;

/** Tecla que veio do Rust ou da pagina: no formato certo (codigo inteiro, modificadoras booleanas) */
export function teclaValida(v: unknown): v is Tecla {
  if (!v || typeof v !== "object") return false;
  const k = v as Record<string, unknown>;
  return Number.isInteger(k.vk) && (k.vk as number) > 0 && (k.vk as number) < 255 && ["ctrl", "alt", "shift"].every((m) => typeof k[m] === "boolean");
}

/** Pode virar atalho? Devolve o motivo quando nao pode. O WebView2 so passa para o Kestrel as
 *  teclas com Ctrl ou Alt, as F1 a F24 e o Esc (as outras escrevem na pagina). Esc sozinho fica
 *  com a pagina (fecha janelinhas e a tela cheia); com o Shift vira atalho, como no Chrome. */
export function problemaDaTecla(k: Tecla): string | null {
  if (MODIFICADORAS.has(k.vk)) return "Falta a tecla junto com o Ctrl, o Alt ou o Shift.";
  if (!k.ctrl && !k.alt && !ehF(k.vk) && !(k.vk === 27 && k.shift)) return "Use o Ctrl ou o Alt junto (ou uma tecla de F1 a F24, ou Shift+Esc).";
  if (k.ctrl && k.alt) return "Ctrl+Alt é o AltGr em vários teclados (escreve @, € etc.): use só um dos dois.";
  const fixo = FIXOS.find((f) => f.teclas.some((x) => mesmaTecla(x, k)));
  if (fixo) return `${textoDaTecla(k)} é de ${fixo.titulo}, do próprio navegador.`;
  const reservada = RESERVADAS.find((r) => r.teclas.some((x) => mesmaTecla(x, k)));
  if (reservada) return `${textoDaTecla(k)} ${reservada.motivo}.`;
  return null;
}

/** Teclas de cada acao, com as trocadas pela pessoa no lugar das padrao */
export function teclasDe(acao: string, trocadas: TeclasTrocadas): Tecla[] {
  return trocadas[acao] ?? ACOES_TECLADO.find((a) => a.acao === acao)?.padrao ?? [];
}

/** A tabela inteira (tecla -> acao) que a barra usa e manda para o Rust. Tecla repetida: fica a
 *  primeira acao (as Configuracoes nao deixam repetir). */
export function tabela(trocadas: TeclasTrocadas): (Tecla & { acao: string })[] {
  const lista: (Tecla & { acao: string })[] = [];
  for (const a of ACOES_TECLADO)
    for (const k of teclasDe(a.acao, trocadas)) if (!lista.some((x) => mesmaTecla(x, k))) lista.push({ ...k, acao: a.acao });
  return lista;
}

/** Acao da tecla apertada (a barra, com o foco nela) */
export function acaoDaTecla(k: Tecla, lista: (Tecla & { acao: string })[]): string | undefined {
  return lista.find((x) => mesmaTecla(x, k))?.acao;
}

/** Quem ja usa a tecla (para perguntar se troca), sem contar a propria acao */
export function quemUsa(k: Tecla, trocadas: TeclasTrocadas, menos: string): AcaoTeclado | undefined {
  return ACOES_TECLADO.find((a) => a.acao !== menos && teclasDe(a.acao, trocadas).some((x) => mesmaTecla(x, k)));
}

/** Troca as teclas da acao (lista vazia = sem atalho). A tecla que era de outra acao sai dela.
 *  Igual ao padrao: sai das trocadas. */
export function trocar(trocadas: TeclasTrocadas, acao: string, teclas: Tecla[]): TeclasTrocadas {
  const novo: TeclasTrocadas = { ...trocadas, [acao]: teclas };
  for (const k of teclas)
    for (const outra of ACOES_TECLADO) {
      if (outra.acao === acao) continue;
      const atuais = teclasDe(outra.acao, novo);
      if (atuais.some((x) => mesmaTecla(x, k))) novo[outra.acao] = atuais.filter((x) => !mesmaTecla(x, k));
    }
  return limpar(novo);
}

/** Tira as que ficaram iguais ao padrao (a lista guardada fica so com o que mudou) */
function limpar(trocadas: TeclasTrocadas): TeclasTrocadas {
  const fora: TeclasTrocadas = {};
  for (const [acao, teclas] of Object.entries(trocadas)) {
    const padrao = ACOES_TECLADO.find((a) => a.acao === acao)?.padrao ?? [];
    const igual = teclas.length === padrao.length && teclas.every((k, i) => mesmaTecla(k, padrao[i]));
    if (!igual) fora[acao] = teclas;
  }
  return fora;
}

/** Volta a acao para as teclas padrao. As padrao que outra acao pegou nesse meio tempo voltam para esta. */
export const restaurar = (trocadas: TeclasTrocadas, acao: string) => trocar(trocadas, acao, ACOES_TECLADO.find((a) => a.acao === acao)?.padrao ?? []);

/** Lido do config: so acoes conhecidas e teclas validas que podem ser atalho */
export function lerTrocadas(v: unknown): TeclasTrocadas {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const fora: TeclasTrocadas = {};
  for (const [acao, teclas] of Object.entries(v as Record<string, unknown>)) {
    if (!ACOES_TECLADO.some((a) => a.acao === acao) || !Array.isArray(teclas)) continue;
    const ok = teclas.filter(teclaValida).filter((k) => !problemaDaTecla(k)).slice(0, 4);
    fora[acao] = ok.map(({ vk, ctrl, alt, shift }) => ({ vk, ctrl, alt, shift }));
  }
  return fora;
}

/** Tecla do evento do teclado (a barra) */
export const teclaDoEvento = (e: KeyboardEvent): Tecla => ({ vk: e.keyCode, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
