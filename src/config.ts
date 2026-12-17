// Configuracoes do navegador: gravadas no localStorage da barra ("config"). A pagina de
// Configuracoes (aba, mesma origem) grava; a barra ouve o evento storage e aplica.
import { BUSCAS, erroDoAtalho, type AtalhoBusca, type Busca } from "./endereco.ts";
import { lerTrocadas, type TeclasTrocadas } from "./teclas.ts";
import { lerSites } from "./site.ts";
import { lerBotoes, type IdBotao } from "./botoes.ts";

export const CHAVE = "config";
/** Configuracoes pede a janela de senhas (a barra abre) */
export const PEDIDO_SENHAS = "senhas-abrir";
export const PEDIDO_ENDERECOS = "enderecos-abrir";
/** Minutos ate a aba fora de vista dormir; 0 = nunca */
export const DORMIR = [5, 15, 30, 60, 0] as const;
/** Horas sem uso ate a aba ir para as arquivadas (arquivadas.ts); 0 = nunca */
export const ARQUIVAR = [0, 12, 24, 72, 168, 720] as const;
/** "12 horas", "1 dia", "1 semana"... (Configuracoes e menu das arquivadas) */
export function nomeDoPrazo(horas: number): string {
  if (horas === 168) return "1 semana";
  if (horas % 24 === 0) return horas === 24 ? "1 dia" : `${horas / 24} dias`;
  return `${horas} horas`;
}
/** Tema da barra, das paginas do app e o que os sites recebem (prefers-color-scheme) */
export const TEMAS = { sistema: "Do Windows", claro: "Claro", escuro: "Escuro", horario: "Pelo horário" } as const;
export type Tema = keyof typeof TEMAS;
/** Horas do tema "Pelo horario", de meia em meia hora ("00:00" a "23:30") */
export const HORARIOS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
/** O tema que vale agora: "Pelo horario" vira escuro de escuroDesde ate claroDesde (passando
 *  da meia-noite ou nao) e claro no resto; os outros passam iguais. Horas iguais: escuro. */
export function temaDaHora(c: Pick<Config, "tema" | "escuroDesde" | "claroDesde">, agora: Date): Exclude<Tema, "horario"> {
  if (c.tema !== "horario") return c.tema;
  const m = agora.getHours() * 60 + agora.getMinutes();
  const [e, l] = [minutos(c.escuroDesde), minutos(c.claroDesde)];
  const escuro = e < l ? m >= e && m < l : m >= e || m < l;
  return escuro ? "escuro" : "claro";
}
/** Zoom padrao dos sites (Configuracoes > Aparencia); os niveis sao os do Ctrl + e Ctrl - */
export const ZOOMS_PADRAO = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

export type Config = {
  busca: Busca;
  /** Bloquear anuncios e rastreadores */
  bloquear: boolean;
  dormirMin: (typeof DORMIR)[number];
  /** Ao abrir: volta as abas da ultima vez (ou abre so uma aba nova) */
  restaurar: boolean;
  /** Ao abrir o navegador, procura versao nova e ja baixa (instala no clique ou ao abrir de novo) */
  atualizarSozinho: boolean;
  /** Preencher senha salva pede o Windows Hello ou a senha do Windows */
  confirmarSenha: boolean;
  /** Video do YouTube embutido e chat de atendimento so carregam ao clicar (fachada.rs) */
  fachadas: boolean;
  tema: Tema;
  /** Tema "Pelo horario": a partir de quando fica escuro e a partir de quando volta ao claro */
  escuroDesde: string;
  claroDesde: string;
  /** A barra pega a cor do topo da pagina aberta (cor.js) */
  corDoSite: boolean;
  /** Cada download abre o "Salvar como" do Windows (downloads.rs) */
  perguntarDownload: boolean;
  /** O WebView2 guarda e sugere enderecos, telefones e e-mails nos formularios */
  preencherFormularios: boolean;
  /** Atalhos de busca da pessoa ("yt gatos"); comeca sem nenhum */
  atalhosBusca: AtalhoBusca[];
  /** Atalhos de teclado que a pessoa trocou (teclas.ts); os outros ficam no padrao */
  teclas: TeclasTrocadas;
  /** Sites em que a pessoa desligou o bloqueio de anuncios (painel do site; site.ts) */
  semBloqueio: string[];
  /** Tirar utm_, fbclid e parecidos dos links (rastreio.rs) */
  limparLinks: boolean;
  /** Esconder os avisos de cookies (listas de avisos no bloqueio.rs; vale com o bloqueio ligado) */
  avisosCookies: boolean;
  /** Zoom dos sites sem zoom proprio (zoom.ts) */
  zoomPadrao: number;
  /** Idiomas traduzidos sozinhos ("en"; traducao.rs) */
  sempreTraduzir: string[];
  /** Sites em que a traducao nao e oferecida nem feita sozinha (site.ts) */
  nuncaTraduzir: string[];
  /** Apagar os cookies ao fechar o navegador (limpeza.rs) */
  apagarCookies: boolean;
  /** Sites que continuam conectados com apagarCookies ligado (site.ts) */
  manterCookies: string[];
  /** Escurecer os sites sem tema escuro; vale ao reabrir (escuro.rs) */
  escurecerSites: boolean;
  /** Barra de rolagem fina, por cima da pagina (desligada: a do Windows); vale ao reabrir (escuro.rs) */
  rolagemFina: boolean;
  /** Coluna de sites na direita da janela (painel lateral; lateral.rs) */
  painelLateral: boolean;
  /** Deixar o Claude (Claude Code, Claude Desktop) usar o Kestrel (claude.rs) */
  claude: boolean;
  /** Bloquear janelas e abas que o site abre sem a pessoa clicar (popups.rs) */
  bloquearPopups: boolean;
  /** Sites em que os pop-ups abrem (selo da barra; site.ts) */
  popupsPermitidos: string[];
  /** Video com som so toca sozinho depois de um clique na pagina; vale ao reabrir (escuro.rs) */
  bloquearAutoplay: boolean;
  /** Avisar sobre sites perigosos (Microsoft SmartScreen); vale ao reabrir (escuro.rs) */
  protecaoSites: boolean;
  /** O buscador completa o que se digita na barra de endereco (sugestoes.rs) */
  sugestoesBusca: boolean;
  /** Aba sem uso por estas horas fecha e vai para as arquivadas (arquivadas.ts); 0 = nunca */
  arquivarHoras: (typeof ARQUIVAR)[number];
  /** Segurar o botao direito e arrastar: voltar, avancar, nova aba, fechar, recarregar (gestos.rs) */
  gestosMouse: boolean;
  /** Botoes a mais na barra (botoes.ts) */
  botoesBarra: IdBotao[];
};

/** A barra grava "1" quando o que vale ao reabrir (escurecer os sites, video com som, sites
 *  perigosos) ainda nao vale: falta reabrir */
export const CHAVE_REABRIR = "escurecer-reabrir";
/** A pagina de Configuracoes pede para reabrir o Kestrel (o valor muda a cada pedido) */
export const PEDIDO_REABRIR = "reabrir-pedido";

/** Codigos de idioma gravados que ainda valem ("en", "zh"), sem repetir */
function lerIdiomas(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((s): s is string => typeof s === "string" && /^[a-z]{2,3}$/.test(s)))].slice(0, 200);
}

/** Atalhos guardados que ainda valem (repetido ou quebrado sai), no maximo 50 */
function lerAtalhos(v: unknown): AtalhoBusca[] {
  if (!Array.isArray(v)) return [];
  const ok: AtalhoBusca[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const { nome, palavra, url } = x as Record<string, unknown>;
    if (typeof nome !== "string" || typeof palavra !== "string" || typeof url !== "string") continue;
    const a = { nome: nome.slice(0, 40), palavra, url };
    if (!erroDoAtalho(a, ok) && ok.length < 50) ok.push(a);
  }
  return ok;
}

export const PADRAO: Config = { busca: "google", bloquear: true, dormirMin: 5, restaurar: true, atualizarSozinho: true, confirmarSenha: true, fachadas: true, tema: "sistema", escuroDesde: "19:00", claroDesde: "07:00", corDoSite: true, perguntarDownload: false, preencherFormularios: true, atalhosBusca: [], teclas: {}, semBloqueio: [], limparLinks: true, avisosCookies: true, zoomPadrao: 1, sempreTraduzir: [], nuncaTraduzir: [], apagarCookies: false, manterCookies: [], escurecerSites: false, rolagemFina: true, painelLateral: false, claude: false, bloquearPopups: true, popupsPermitidos: [], bloquearAutoplay: false, protecaoSites: false, sugestoesBusca: true, arquivarHoras: 0, gestosMouse: false, botoesBarra: [] };

/** Le o JSON gravado; campo ausente ou estranho fica no padrao */
export function ler(json: string | null): Config {
  let o: Record<string, unknown> = {};
  try {
    const v = JSON.parse(json ?? "{}");
    if (v && typeof v === "object") o = v;
  } catch {
    /* gravado quebrado: tudo no padrao */
  }
  const de = <K extends keyof Config>(k: K, ok: (v: unknown) => boolean) => (ok(o[k]) ? o[k] : PADRAO[k]) as Config[K];
  return {
    busca: de("busca", (v) => typeof v === "string" && Object.hasOwn(BUSCAS, v)),
    bloquear: de("bloquear", (v) => typeof v === "boolean"),
    dormirMin: de("dormirMin", (v) => (DORMIR as readonly unknown[]).includes(v)),
    restaurar: de("restaurar", (v) => typeof v === "boolean"),
    atualizarSozinho: de("atualizarSozinho", (v) => typeof v === "boolean"),
    confirmarSenha: de("confirmarSenha", (v) => typeof v === "boolean"),
    fachadas: de("fachadas", (v) => typeof v === "boolean"),
    tema: de("tema", (v) => typeof v === "string" && Object.hasOwn(TEMAS, v)),
    escuroDesde: de("escuroDesde", (v) => HORARIOS.includes(v as string)),
    claroDesde: de("claroDesde", (v) => HORARIOS.includes(v as string)),
    corDoSite: de("corDoSite", (v) => typeof v === "boolean"),
    perguntarDownload: de("perguntarDownload", (v) => typeof v === "boolean"),
    preencherFormularios: de("preencherFormularios", (v) => typeof v === "boolean"),
    atalhosBusca: lerAtalhos(o.atalhosBusca),
    teclas: lerTrocadas(o.teclas),
    semBloqueio: lerSites(o.semBloqueio),
    limparLinks: de("limparLinks", (v) => typeof v === "boolean"),
    avisosCookies: de("avisosCookies", (v) => typeof v === "boolean"),
    zoomPadrao: de("zoomPadrao", (v) => (ZOOMS_PADRAO as readonly unknown[]).includes(v)),
    sempreTraduzir: lerIdiomas(o.sempreTraduzir),
    nuncaTraduzir: lerSites(o.nuncaTraduzir),
    apagarCookies: de("apagarCookies", (v) => typeof v === "boolean"),
    manterCookies: lerSites(o.manterCookies),
    escurecerSites: de("escurecerSites", (v) => typeof v === "boolean"),
    rolagemFina: de("rolagemFina", (v) => typeof v === "boolean"),
    painelLateral: de("painelLateral", (v) => typeof v === "boolean"),
    claude: de("claude", (v) => typeof v === "boolean"),
    bloquearPopups: de("bloquearPopups", (v) => typeof v === "boolean"),
    popupsPermitidos: lerSites(o.popupsPermitidos),
    bloquearAutoplay: de("bloquearAutoplay", (v) => typeof v === "boolean"),
    protecaoSites: de("protecaoSites", (v) => typeof v === "boolean"),
    sugestoesBusca: de("sugestoesBusca", (v) => typeof v === "boolean"),
    arquivarHoras: de("arquivarHoras", (v) => (ARQUIVAR as readonly unknown[]).includes(v)),
    gestosMouse: de("gestosMouse", (v) => typeof v === "boolean"),
    botoesBarra: lerBotoes(o.botoesBarra),
  };
}
