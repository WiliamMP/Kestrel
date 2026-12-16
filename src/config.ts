// Configuracoes do navegador: gravadas no localStorage da barra ("config"). A pagina de
// Configuracoes (aba, mesma origem) grava; a barra ouve o evento storage e aplica.
import { BUSCAS, erroDoAtalho, type AtalhoBusca, type Busca } from "./endereco.ts";
import { lerTrocadas, type TeclasTrocadas } from "./teclas.ts";
import { lerSites } from "./site.ts";

export const CHAVE = "config";
/** Configuracoes pede a janela de senhas (a barra abre) */
export const PEDIDO_SENHAS = "senhas-abrir";
/** Minutos ate a aba fora de vista dormir; 0 = nunca */
export const DORMIR = [5, 15, 30, 60, 0] as const;
/** Tema da barra, das paginas do app e o que os sites recebem (prefers-color-scheme) */
export const TEMAS = { sistema: "Do Windows", claro: "Claro", escuro: "Escuro" } as const;
export type Tema = keyof typeof TEMAS;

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
};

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

export const PADRAO: Config = { busca: "google", bloquear: true, dormirMin: 5, restaurar: true, atualizarSozinho: true, confirmarSenha: true, fachadas: true, tema: "sistema", corDoSite: true, perguntarDownload: false, preencherFormularios: true, atalhosBusca: [], teclas: {}, semBloqueio: [], limparLinks: true };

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
    corDoSite: de("corDoSite", (v) => typeof v === "boolean"),
    perguntarDownload: de("perguntarDownload", (v) => typeof v === "boolean"),
    preencherFormularios: de("preencherFormularios", (v) => typeof v === "boolean"),
    atalhosBusca: lerAtalhos(o.atalhosBusca),
    teclas: lerTrocadas(o.teclas),
    semBloqueio: lerSites(o.semBloqueio),
    limparLinks: de("limparLinks", (v) => typeof v === "boolean"),
  };
}
