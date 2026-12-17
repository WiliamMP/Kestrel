import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { EventCallback } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { atalhoDoTexto, busca as motor, nomeDaPesquisa, pareceEndereco, resolverEndereco, rotuloDaBusca, termoDaBusca, urlDaPesquisa, usarAtalhos, usarBusca } from "./endereco.ts";
import * as C from "./config.ts";
import * as X from "./extensoes.ts";
import * as P from "./padrao.ts";
import * as L from "./limpeza.ts";
import * as Le from "./leitura.ts";
import * as Ld from "./ler-depois.ts";
import * as Ar from "./arquivadas.ts";
import * as Bt from "./botoes.ts";
import * as Mc from "./marcas.ts";
import * as Pl from "./painel-lateral.ts";
import * as Ap from "./aplicativos.ts";
import * as Cl from "./claude.ts";
import * as Pm from "./permissoes.ts";
import * as Im from "./importar.ts";
import * as B from "./downloads.ts";
import * as F from "./favoritos.ts";
import * as Fe from "./fechadas.ts";
import * as D from "./divisao";
import * as E from "./espacos.ts";
import * as G from "./grupos.ts";
import { filtrarAbas, montarPaleta, type AbaPaleta, type ItemPaleta, type TipoItem } from "./paleta.ts";
import * as H from "./historico.ts";
import * as J from "./janelas.ts";
import * as Z from "./zoom.ts";
import * as Fi from "./favicons.ts";
import * as LT from "./linha-do-tempo.ts";
import * as I from "./icones.tsx";
import * as K from "./teclas.ts";
import * as Si from "./site.ts";
import { tomDaBarra } from "./tom.ts";
import * as T from "./traducao.ts";
import * as S from "./sincronia.ts";
import { descrever as descreverAtualizacao, useAtualizacao } from "./atualizacao.ts";
import { calcular } from "./calculo.ts";
import { abasRepetidas } from "./repetidas.ts";

type Aba = {
  id: string;
  titulo: string;
  url: string;
  favicon?: string;
  carregando: boolean;
  podeVoltar: boolean;
  podeAvancar: boolean;
  zoom: number;
  bloqueados: number;
  /** Suspensa pelo WebView2, ou restaurada e ainda nao aberta */
  dormindo: boolean;
  /** Cor da pagina (#rrggbb, do cor.js): a barra se adapta a ela */
  cor?: string;
  /** A webview existe? Abas restauradas so sao criadas quando ativadas */
  criada: boolean;
  /** Id do grupo (G.Grupo) */
  grupo?: string;
  /** InPrivate: cookies so na memoria; fica fora da sessao, do historico e das senhas */
  anonima?: boolean;
  /** Id do espaco (E.Espaco): a pasta do WebView2 onde a aba vive */
  espaco: string;
  /** Idioma que a pagina declara (lang do <html>; vazio = nao declara) */
  idioma?: string;
  /** Pagina traduzida para IDIOMA (a aba segue traduzindo as proximas ate "Mostrar original") */
  traduzida?: boolean;
  /** A pagina parece um artigo: mostra o botao do modo leitura (leitura.rs) */
  legivel?: boolean;
  /** O modo leitura esta aberto na aba */
  lendo?: boolean;
  /** Tem video tocando ou em picture-in-picture: mostra o botao do PiP (pip.rs) */
  video?: boolean;
  /** O video da aba esta na janelinha do picture-in-picture */
  pip?: boolean;
  /** Fixada: pequena, no comeco da faixa, fora de grupo; o Ctrl+W nao fecha (grupos.ts juntar) */
  fixada?: boolean;
  /** Tocando som (mesmo silenciada): alto-falante na aba (som.rs) */
  som?: boolean;
  /** Silenciada; vale ate fechar a aba (volta a valer se a pagina for recriada) */
  mudo?: boolean;
  /** Idioma de onde o tradutor disse que traduziu */
  idiomaOriginal?: string;
  /** A pagina caiu ("saiu"), nao responde ("parou") ou caiu o WebView2 do espaco ("navegador") */
  travou?: "saiu" | "parou" | "navegador";
  /** Pop-ups que a pagina tentou abrir sem clique e o Kestrel bloqueou (popups.rs), ate 10 */
  popups?: string[];
  /** "Recarregar a cada" (menu da aba): segundos; vale ate fechar a aba (nao vai para a sessao) */
  recarregarCada?: number;
  /** Quando a pessoa usou a aba pela ultima vez (ms): abriu, ativou ou saiu dela (arquivadas.ts) */
  usada?: number;
};
type MudancaAba = Partial<Aba> & { id: string };
type Extensao = X.Extensao;
type Atalho = { acao: string; id: string };
type Divisao = D.Divisao;
type Memoria = { totalMb: number; navegadorMb: number; abas: Record<string, number> };
type Sessao = {
  /** f: 1 = fixada; u: quando foi usada (ms) */
  abas: { url: string; titulo: string; favicon?: string; g?: number; e?: string; f?: 1; u?: number }[];
  ativa: number;
  divisao?: D.DivisaoSalva;
  grupos?: G.GrupoSalvo[];
};
/** Menu do botao direito: de uma aba ou de um grupo (rotulo); ou o de trocar de espaco */
/** `pasta`: pasta da barra de favoritos; `favs`: favoritos que nao couberam na barra */
type Menu = {
  x: number;
  y: number;
  aba?: string;
  grupo?: string;
  espacos?: boolean;
  principal?: boolean;
  downloads?: boolean;
  pasta?: string;
  favs?: boolean;
  midia?: boolean;
  pagina?: MenuPagina;
  /** Painel do site (cadeado): conexao, bloqueio de anuncios no site e QR code (`qr`: aberto) */
  site?: boolean;
  qr?: boolean;
  /** Lista das abas e janelas fechadas (menu de tres pontos) */
  fechadas?: boolean;
  /** Grupos salvos (menu de tres pontos) */
  salvos?: boolean;
  /** Lista de leitura (menu de tres pontos) */
  paraLer?: boolean;
  /** Abas arquivadas por ficarem sem uso (menu de tres pontos) */
  arquivadas?: boolean;
  /** Recado curto (some sozinho): "Na lista de leitura" */
  recado?: string;
  /** Aviso curto que some sozinho, sem nada para clicar ("Dados do site apagados") */
  aviso?: string;
  /** Traducao do texto selecionado (botao direito); `texto` null = esperando o tradutor */
  traducao?: { original: string; texto: string | null; idioma?: string };
  /** Painel da traducao da pagina (selo da barra): original, sempre traduzir, nunca neste site */
  traduzirPagina?: boolean;
  /** Painel lateral: botao direito num site da coluna, ou o "+" (adicionar site) */
  painelSite?: string;
  painelAdicionar?: boolean;
  /** Selo do Claude na barra (claude.rs): o que ele usa e como parar */
  claude?: boolean;
  /** Selo dos pop-ups bloqueados (popups.rs): abrir assim mesmo, sempre permitir no site */
  popups?: boolean;
  /** Botao direito (ou segurar) no Voltar ou no Avancar: as paginas da aba */
  historico?: "voltar" | "avancar";
  /** Menu da aba > Recarregar a cada: os tempos */
  recarregarCada?: boolean;
  /** Painel do site: confirmando "Apagar os dados deste site" */
  apagarSite?: boolean;
  /** Botao direito num botao da barra (botoes.ts): tirar ou manter na barra */
  botao?: Bt.IdBotao;
};
/** Item do menu do botao direito que o WebView2 mostraria (menu_pagina.rs) */
type ItemNativo = { id: number; nome: string; rotulo: string; atalho: string; tipo: "comando" | "marcar" | "separador" | "sub"; ativo: boolean; marcado: boolean; filhos: ItemNativo[] };
/** Botao direito na pagina: a barra desenha o menu (x, y: px logicos da janela) */
type MenuPagina = {
  id: string;
  vez: number;
  x: number;
  y: number;
  itens: ItemNativo[];
  alvo: { tipo: string; editavel: boolean; link: string | null; fonte: string | null; selecao: string | null };
};
/** Icones dos itens do WebView2, pelo nome */
const ICONE_NATIVO: Record<string, () => React.JSX.Element> = {
  back: I.Voltar,
  forward: I.Avancar,
  reload: I.Recarregar,
  saveAs: I.Baixar,
  saveImageAs: I.Baixar,
  saveLinkAs: I.Baixar,
  saveMediaAs: I.Baixar,
  print: I.Impressora,
  inspectElement: I.Codigo,
  copy: I.Duplicar,
  copyImage: I.Duplicar,
  copyLinkLocation: I.Link,
  copyImageLocation: I.Link,
  copyLinkToHighlight: I.Link,
};
/** Itens do WebView2 que o Kestrel troca pelos dele ("Abrir link em nova aba") */
const NATIVOS_TROCADOS = new Set(["openLinkInNewWindow"]);
/** "Importar senhas" do Edge: as senhas ficam no cofre do Kestrel */
const ehDoEdge = (it: ItemNativo) => it.nome === "other" && /senha|password/i.test(it.rotulo);
/** "Alt+Seta para a esquerda" -> "Alt+←" */
const atalhoCurto = (a: string) => a.replace(/Seta para a esquerda/i, "←").replace(/Seta para a direita/i, "→").replace(/Seta para cima/i, "↑").replace(/Seta para baixo/i, "↓");
/** O que uma aba esta tocando (midia.rs / midia.js) */
type Midia = { titulo: string; artista: string; tocando: boolean; proxima: boolean; anterior: boolean };
/** `aba`: aba aberta (id; `janela` se for de outra janela), escolher vai para ela */
/** `conta`: a calculadora (o resultado vai para o campo); `sugerida`: sugestao do buscador */
type Sugestao = { tipo: "ir" | "busca" | "historico" | "favorito" | "aba" | "conta" | "sugerida"; url: string; titulo: string; detalhe: string; id?: string; janela?: string };
/** O que o usuario digitou na barra (null = lista de sugestoes fechada) */
type ContaSite = { id: string; origem: string; usuario: string };
/** `salva`: senha forte usada no cadastro, ja salva (a barra so avisa) */
type PedidoSalvar = { id: string; origem: string; usuario: string; atualizar: boolean; salva?: boolean };
/** Endereco enviado num formulario que ainda nao esta salvo (enderecos.rs) */
type PedidoEndereco = { id: string; texto: string };
/** Instalar o site da aba como aplicativo (aplicativos.rs): nome editavel, depois o resultado */
type PedidoApp = { id: string; url: string; titulo: string; estado: "nome" | "instalando" | "feito"; appId?: string; erro?: string };
/** Resposta do capturar_pagina (captura.rs) */
type Captura = { caminho: string; largura: number; altura: number; cortada: boolean; copiada: boolean };
/** Captura de uma area: a parte visivel da aba congelada (captura.rs: congelar_aba) e onde a aba
 *  fica na janela (px logicos) */
type AreaCongelada = { id: string; anonima: boolean; imagem: string; x: number; y: number; largura: number; altura: number };
type Fracao = [number, number, number, number];

/** Tela da captura de uma area: a imagem congelada da aba por cima dela, escurecida; arrastar
 *  marca o retangulo (so dentro da aba) e soltar captura. Esc ou o botao direito cancelam. */
function SelecaoArea({ area, terminar }: { area: AreaCongelada; terminar: (f: Fracao | null) => void }) {
  type Ponto = { x: number; y: number };
  const [inicio, setInicio] = useState<Ponto | null>(null);
  const [ponto, setPonto] = useState<Ponto | null>(null);
  const [natural, setNatural] = useState(0);
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => raiz.current?.focus(), []);
  const limitar = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  const dentro = (e: React.PointerEvent): Ponto => ({
    x: limitar(e.clientX, area.x, area.x + area.largura),
    y: limitar(e.clientY, area.y, area.y + area.altura),
  });
  const r =
    inicio && ponto
      ? { x: Math.min(inicio.x, ponto.x), y: Math.min(inicio.y, ponto.y), l: Math.abs(ponto.x - inicio.x), a: Math.abs(ponto.y - inicio.y) }
      : null;
  // Tamanho em pixels da imagem (tela com escala: mais pixels que px logicos)
  const escala = natural ? natural / area.largura : devicePixelRatio;
  return (
    <div
      ref={raiz}
      className="selecao-area"
      tabIndex={-1}
      role="dialog"
      aria-label="Capturar uma área"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        terminar(null);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        terminar(null);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = dentro(e);
        setInicio(p);
        setPonto(p);
      }}
      onPointerMove={(e) => inicio && setPonto(dentro(e))}
      onPointerUp={() => {
        if (!r) return;
        setInicio(null);
        setPonto(null);
        // Clique sem arrastar: continua escolhendo
        if (r.l < 4 || r.a < 4) return;
        terminar([(r.x - area.x) / area.largura, (r.y - area.y) / area.altura, r.l / area.largura, r.a / area.altura]);
      }}
    >
      <img
        className="imagem-area"
        src={area.imagem}
        alt=""
        draggable={false}
        style={{ left: area.x, top: area.y, width: area.largura, height: area.altura }}
        onLoad={(e) => setNatural(e.currentTarget.naturalWidth)}
      />
      {r ? (
        <div className="recorte-area" style={{ left: r.x, top: r.y, width: r.l, height: r.a }}>
          <span className={"tamanho-area" + (r.y - area.y < 28 ? " dentro" : "")}>
            {Math.round(r.l * escala)} × {Math.round(r.a * escala)}
          </span>
        </div>
      ) : (
        <div className="escurecer-area" />
      )}
      {!inicio && (
        <div className="dica-area" style={{ left: area.x + area.largura / 2, top: area.y + 16 }}>
          Arraste para escolher a área · Esc cancela
        </div>
      )}
    </div>
  );
}
/** `abas`: abas abertas que batem com o digitado (sem a ativa), desta janela e das outras */
/** `buscas`: sugestoes do buscador para `digitado` (chegam depois, do sugestoes.rs) */
type Omni = { digitado: string; hist: H.Entrada[]; fav: F.Favorito[]; abas: AbaPaleta[]; completar: { exibir: string; url: string } | null; buscas?: string[] };

const janela = getCurrentWindow();
const estaBarra = getCurrentWebview();
/** So os eventos desta barra: cada janela tem a dela (janelas.rs) */
const listen = <T,>(evento: string, f: EventCallback<T>) => estaBarra.listen<T>(evento, f);
/** Sessao desta janela (a primeira reabre as das outras ao abrir o navegador) */
const CHAVE_SESSAO = J.chaveDaSessao(janela.label);
const CHAVE_ESPACOS = "espacos";
const URL_HISTORICO = new URL("historico.html", location.href).href;
const URL_NOVA_ABA = new URL("novaaba.html", location.href).href;
const URL_CONFIG = new URL("configuracoes.html", location.href).href;
const URL_FAVORITOS = new URL("favoritos.html", location.href).href;
const LARGURA_DOWNLOADS = 340;
/** Distancia minima entre um menu e a borda de baixo da janela */
const MARGEM_MENU = 8;
/** Janela anonima (outro processo, aberto com --anonima): toda aba e anonima e nada fica guardado */
const ANONIMA = !!(window as unknown as { navegadorAnonima?: boolean }).navegadorAnonima;
/** Na nova aba a barra fica vazia (so o texto de ajuda) */
const exibir = (url = "") => (url === URL_NOVA_ABA ? "" : url);
/** Para onde as paginas sao traduzidas: o idioma do sistema */
const IDIOMA = T.idiomaAlvo(navigator.language);

/** O que o Rust usa da configuracao (configurar) */
const argsConfigurar = (c: C.Config) => ({
  bloquear: c.bloquear,
  dormirMin: c.dormirMin,
  confirmarSenha: c.confirmarSenha,
  fachadas: c.fachadas,
  perguntarDownload: c.perguntarDownload,
  preencherFormularios: c.preencherFormularios,
  semBloqueio: c.semBloqueio,
  limparLinks: c.limparLinks,
  avisosCookies: c.avisosCookies,
  sempreTraduzir: c.sempreTraduzir,
  nuncaTraduzir: c.nuncaTraduzir,
  idioma: IDIOMA,
  apagarCookies: c.apagarCookies,
  manterCookies: c.manterCookies,
  bloquearPopups: c.bloquearPopups,
  popupsPermitidos: c.popupsPermitidos,
});
/** Pedidos ao tradutor ao mesmo tempo */
const vezDoTradutor = T.fila(3);
/** Recarga do codigo no desenvolvimento (HMR): este modulo roda de novo, mas a pagina, as abas e o
 *  estado do React continuam. O contador dos ids e a abertura ficam na pagina: com eles no modulo,
 *  a sessao era restaurada de novo e os ids recomecavam do 1 (abas repetidas). */
const pagina = window as unknown as { kestrelIds?: number; kestrelAbriu?: boolean };
const proximoNumero = () => (pagina.kestrelIds = (pagina.kestrelIds ?? 0) + 1);

function novaAba(url: string, extra: Partial<Aba> = {}): Aba {
  return {
    id: `${J.prefixoDosIds(janela.label)}${proximoNumero()}`,
    titulo: "Nova aba",
    url,
    carregando: true,
    podeVoltar: false,
    podeAvancar: false,
    zoom: 1,
    bloqueados: 0,
    dormindo: false,
    criada: true,
    espaco: E.PADRAO.id,
    usada: Date.now(),
    ...extra,
  };
}

/** Sessoes guardadas das janelas, a da primeira antes */
function lerSessoes(): Sessao[] {
  return J.chavesDeSessao(Object.keys(localStorage)).flatMap((chave) => {
    try {
      const s = JSON.parse(localStorage.getItem(chave) ?? "null") as Sessao | null;
      return s?.abas?.length ? [s] : [];
    } catch {
      return [];
    }
  });
}

const mb = (n: number) => `${Math.round(n)} MB`;

/** Abas abertas nas sugestoes da barra: no maximo estas, e so com 2 letras ou mais digitadas */
const ABAS_NA_BARRA = 3;

/** Sugestoes do buscador na lista da barra, no maximo */
const BUSCAS_NA_BARRA = 4;

// Primeira linha = o que o Enter faz (completar do historico, endereco, busca ou atalho de busca);
// depois a conta (calculadora), as abas abertas que batem ("Ir para a aba", como no Chrome), os
// favoritos, o historico e as sugestoes do buscador
function montarSugestoes(o: Omni): Sugestao[] {
  const t = o.digitado.trim();
  const lista: Sugestao[] = [];
  if (o.completar) lista.push({ tipo: "historico", url: o.completar.url, titulo: H.urlCurta(o.completar.url), detalhe: "" });
  if (pareceEndereco(t)) lista.push({ tipo: "ir", url: resolverEndereco(t), titulo: t, detalhe: "Ir para o endereço" });
  else lista.push({ tipo: "busca", url: resolverEndereco(t), titulo: termoDaBusca(t), detalhe: rotuloDaBusca(t) });
  const conta = calcular(t, navigator.language);
  if (conta) lista.push({ tipo: "conta", url: "", titulo: `= ${conta.texto}`, detalhe: conta.expressao });
  for (const a of o.abas)
    lista.push({
      tipo: "aba",
      url: a.url,
      titulo: a.titulo || H.urlCurta(a.url),
      detalhe: `Ir para a aba${a.janela ? " de outra janela" : ""} · ${H.urlCurta(a.url)}`,
      id: a.id,
      ...(a.janela ? { janela: a.janela } : {}),
    });
  // Site que ja esta aberto: fica so a linha da aba
  const abertas = new Set(o.abas.map((a) => a.url));
  // Com sugestoes do buscador, o historico e os favoritos ficam com o que sobra das 8 linhas
  const buscas = (o.buscas ?? []).map((b): Sugestao => ({ tipo: "sugerida", url: resolverEndereco(b), titulo: b, detalhe: "" }));
  const salvos: Sugestao[] = [];
  for (const f of o.fav) if (!abertas.has(f.url)) salvos.push({ tipo: "favorito", url: f.url, titulo: f.titulo || H.urlCurta(f.url), detalhe: H.urlCurta(f.url) });
  for (const e of o.hist) if (!abertas.has(e.url)) salvos.push({ tipo: "historico", url: e.url, titulo: e.titulo || H.urlCurta(e.url), detalhe: H.urlCurta(e.url) });
  const vistas = new Set<string>();
  const chave = (s: Sugestao) => (s.tipo === "aba" ? `aba:${s.id}` : s.tipo === "conta" ? "conta" : s.url);
  const unicas = (l: Sugestao[]) => l.filter((s) => !vistas.has(chave(s)) && !!vistas.add(chave(s)));
  const comeco = unicas(lista);
  const sugeridas = unicas(buscas).slice(0, BUSCAS_NA_BARRA);
  return [...comeco, ...unicas(salvos).slice(0, Math.max(0, 8 - comeco.length - sugeridas.length)), ...sugeridas].slice(0, 8);
}

/** Altura da barra e largura da coluna de abas: tem de bater com --altura-barra e .lateral no styles.css */
const ALTURA_BARRA = 82;
const ALTURA_BARRA_VERTICAL = 44;
const LARGURA_LATERAL = 240;
/** Coluna de abas recolhida: so os icones (o titulo aparece na previa da aba) */
const LARGURA_RECOLHIDA = 52;
const CHAVE_RECOLHIDA = "lateral-recolhida";
const CHAVE_VERTICAL = "abas-na-lateral";
/** Barra de favoritos embaixo das ferramentas (Ctrl+Shift+B): tem de bater com o CSS (.com-favoritos) */
const ALTURA_FAVORITOS = 30;
const CHAVE_BARRA_FAVORITOS = "barra-favoritos";
/** Espaco para a sombra abaixo da lista */
const SOMBRA_PAINEL = 26;
/** Largura da previa da aba (styles.css .previa-aba) */
const LARGURA_PREVIA = 260;
/** Largura do painel do controle de midia (styles.css .menu-midia) */
const LARGURA_MIDIA = 320;
/** Largura do menu do botao direito na pagina (styles.css .menu-pagina) */
const LARGURA_PAGINA = 270;
const LARGURA_SITE = 300;
/** Lista do historico da aba (botao direito no Voltar e no Avancar) */
const LARGURA_HISTORICO = 320;
/** Paginas do historico da aba na lista do Voltar e do Avancar, no maximo */
const HISTORICO_NO_BOTAO = 15;
/** Segurar o Voltar ou o Avancar por esse tempo abre a lista, como no Chrome */
const SEGURAR_MS = 500;
/** "Recarregar a cada" (menu da aba): segundos e nome */
const TEMPOS_RECARGA: [number, string][] = [
  [30, "30 segundos"],
  [60, "1 minuto"],
  [300, "5 minutos"],
  [900, "15 minutos"],
  [1800, "30 minutos"],
  [3600, "1 hora"],
];
const nomeDoTempo = (seg: number) => TEMPOS_RECARGA.find(([s]) => s === seg)?.[1] ?? `${seg} s`;
const LARGURA_TRADUCAO = 320;
/** Titulo do botao do cadeado e textos do painel do site */
const TITULO_SEGURANCA: Record<NonNullable<Si.Seguranca>, string> = {
  segura: "Conexão segura",
  "nao-segura": "Conexão não segura",
  certificado: "Certificado inválido",
  local: "Página deste computador",
  arquivo: "Arquivo deste computador",
};
const TEXTOS_SEGURANCA: Record<NonNullable<Si.Seguranca>, [string, string]> = {
  segura: ["Conexão segura", "O que você manda para este site (senhas, cartões, mensagens) vai criptografado: ninguém no caminho consegue ler."],
  "nao-segura": [
    "Conexão não segura",
    "Este site não usa HTTPS. Não digite senhas nem dados de cartão: o que você manda pode ser lido ou alterado por outros na mesma rede.",
  ],
  certificado: [
    "Certificado inválido",
    "O certificado deste site não vale (venceu, é de outro site ou não é confiável). Alguém pode estar se passando por ele: não digite senhas nem dados de cartão.",
  ],
  local: ["Página deste computador", "Vem de um programa rodando neste computador (localhost), sem passar pela internet."],
  arquivo: ["Arquivo deste computador", "Arquivo aberto do disco, sem passar pela internet."],
};
const larguraDoMenu = (m: Menu) =>
  m.downloads ? LARGURA_DOWNLOADS : m.midia ? LARGURA_MIDIA : m.pagina ? LARGURA_PAGINA : m.site || m.traduzirPagina || m.popups ? LARGURA_SITE : m.traducao ? LARGURA_TRADUCAO : m.historico ? LARGURA_HISTORICO : 240;

const ICONE_SUGESTAO = { ir: <I.Globo />, busca: <I.Lupa />, historico: <I.Relogio />, favorito: <I.Estrela />, aba: <I.Aba />, conta: <I.Calculadora />, sugerida: <I.Lupa /> };
const ICONE_PALETA: Record<TipoItem, React.ReactNode> = { ir: <I.Globo />, busca: <I.Lupa />, historico: <I.Relogio />, favorito: <I.Estrela />, aba: <I.Globo />, acao: <I.Raio />, remota: <I.Sincronia /> };
/** Uma rodada de sincronizacao a cada (ms); mudou um favorito: logo depois */
const SINCRONIA_A_CADA = 2 * 60_000;
const SINCRONIA_DEPOIS_DE_MUDAR = 5_000;

/** Pedido da pagina de Configuracoes (padrao.ts): navegador padrao do Windows */
async function atenderPadrao(p: P.PedidoPadrao | null) {
  let erro: string | undefined;
  if (p?.acao === "tornar") await invoke("tornar_padrao").catch((e) => (erro = String(e)));
  const { padrao } = await invoke<{ padrao: boolean }>("estado_padrao").catch(() => ({ padrao: false }));
  localStorage.setItem(P.ESTADO_PADRAO, P.gravarEstadoPadrao({ padrao, erro }));
}

/** Pedido da pagina de Configuracoes (limpeza.ts): cookies, cache e dados de sites em todos os espacos */
async function atenderLimpeza(p: L.PedidoLimpeza | null) {
  if (!p) return;
  const espacos = E.ler(localStorage.getItem(CHAVE_ESPACOS)).map((e) => e.id);
  const erros = await invoke<string[]>("limpar_dados", { espacos, desdeMs: p.desde, cookies: p.cookies, cache: p.cache, formularios: p.formularios, origens: p.origens }).catch((e) => [String(e)]);
  localStorage.setItem(L.RESPOSTA_LIMPEZA, L.gravarRespostaLimpeza({ erros }));
}

/** Pedido da pagina de Configuracoes (importar.ts): perfis do Chrome e do Edge, e a importacao.
 *  Favoritos e historico entram no localStorage daqui; as senhas o Rust ja pos no cofre. */
async function atenderImportacao(p: Im.PedidoImportar | null) {
  if (!p) return;
  const responder = (r: Im.RespostaImportar) => localStorage.setItem(Im.RESPOSTA_IMPORTAR, Im.gravarRespostaImportar(r));
  if (p.acao === "perfis") {
    const perfis = await invoke<Im.PerfilExterno[]>("perfis_de_outros_navegadores").catch(() => []);
    return responder({ perfis });
  }
  type Lido = { favoritos: F.Favorito[]; historico: H.Entrada[]; senhas: number; senhas_presas: number; erros: string[] };
  try {
    const { acao: _, ...escolha } = p;
    const r = await invoke<Lido>("importar_de_navegador", escolha);
    // A linha do tempo ganha a ultima visita de cada endereco importado (o que for dos ultimos 90 dias)
    if (r.historico.length) await LT.importar(r.historico).catch((e) => console.warn("linha do tempo:", e));
    responder({
      resultado: {
        favoritos: r.favoritos.length ? F.importar(r.favoritos) : 0,
        historico: r.historico.length ? H.importar(r.historico) : 0,
        senhas: r.senhas,
        senhasPresas: r.senhas_presas,
        erros: r.erros,
      },
    });
  } catch (e) {
    responder({ resultado: { favoritos: 0, historico: 0, senhas: 0, senhasPresas: 0, erros: [String(e)] } });
  }
}

/** Pedido da pagina de Configuracoes (permissoes.ts): lista o que cada espaco guardou e redefine */
/** Pedido da pagina de Configuracoes (aplicativos.ts): abrir ou remover um site instalado */
async function atenderApps(p: Ap.PedidoApps | null) {
  if (!p) return;
  let erro: string | undefined;
  if (p.acao === "abrir") await invoke("abrir_app", { id: p.id }).catch((e) => (erro = String(e)));
  if (p.acao === "remover") await invoke("remover_app", { id: p.id }).catch((e) => (erro = String(e)));
  const lista = await invoke<Ap.Aplicativo[]>("listar_apps").catch(() => []);
  localStorage.setItem(Ap.LISTA_APPS, Ap.gravarListaApps({ lista, erro }));
}

async function atenderPermissoes(p: Pm.PedidoLista | null) {
  if (!p) return;
  const espacos = E.ler(localStorage.getItem(CHAVE_ESPACOS)).map((e) => e.id);
  let erro: string | undefined;
  if (p.acao === "redefinir")
    await invoke("redefinir_permissao", { espaco: p.espaco, origem: p.origem, tipo: p.tipo }).catch((e) => (erro = String(e)));
  const lista = await invoke<Pm.Guardada[]>("permissoes", { espacos }).catch((e) => ((erro ??= String(e)), []));
  localStorage.setItem(Pm.LISTA_PERMISSOES, Pm.gravarRespostaLista({ lista, erro }));
}

/** Pedido da pagina de Configuracoes (extensoes.ts): faz e grava a lista de volta */
async function atenderExtensoes(p: X.Pedido | null): Promise<Extensao[]> {
  let erro: string | undefined;
  try {
    if (p?.acao === "remover") await invoke("remover_extensao", { id: p.id });
    else if (p?.acao === "pasta") await invoke("abrir_pasta_extensoes");
  } catch (e) {
    erro = String(e);
  }
  const lista = await invoke<Extensao[]>("extensoes").catch(() => []);
  localStorage.setItem(X.LISTA, X.gravarResposta({ lista, erro }));
  return lista;
}

export default function App() {
  const [abas, setAbas] = useState<Aba[]>([]);
  const [ativa, setAtiva] = useState("");
  const [texto, setTexto] = useState("");
  const [editando, setEditando] = useState(false);
  const [maximizada, setMaximizada] = useState(false);
  const [busca, setBusca] = useState({ aberta: false, termo: "", atual: 0, total: 0 });
  const [memoria, setMemoria] = useState<Memoria | null>(null);
  const [arrastando, setArrastando] = useState("");
  /** Aba fixada que recusou o Ctrl+W: balanca um instante */
  const [recusada, setRecusada] = useState("");
  const [omni, setOmni] = useState<Omni | null>(null);
  /** Pedido de sugestoes ao buscador: so a resposta da ultima vez vale (`vez`) */
  const pedidoBusca = useRef<{ timer?: number; vez: number }>({ vez: 0 });
  /** Historico da aba aberto no Voltar ou no Avancar (navegacao.rs) */
  const [historicoAba, setHistoricoAba] = useState<{ id: string; atual: number; entradas: { id: number; url: string; titulo: string }[] } | null>(null);
  /** Segurando o Voltar ou o Avancar: o relogio e se a lista ja abriu (o clique nao volta) */
  const segurando = useRef<{ timer?: number; abriu: boolean }>({ abriu: false });
  /** "Recarregar a cada": o relogio de cada aba (o tempo fica na aba) */
  const relogios = useRef(new Map<string, { seg: number; timer: number }>());
  const [selecionada, setSelecionada] = useState(0);
  /** Contas salvas para o site da aba ativa (sem senha: so id e usuario) */
  const [contas, setContas] = useState<ContaSite[]>([]);
  const [menuSenhas, setMenuSenhas] = useState(false);
  const [pedido, setPedido] = useState<PedidoSalvar | null>(null);
  const [pedidoEndereco, setPedidoEndereco] = useState<PedidoEndereco | null>(null);
  const [pedidoApp, setPedidoApp] = useState<PedidoApp | null>(null);
  // Claude no Kestrel (claude.rs): o estado vem do Rust; esta janela pode ser a do Claude
  const [claude, setClaude] = useState<Cl.EstadoClaude | null>(null);
  const claudeAtual = useRef(claude);
  claudeAtual.current = claude;
  const [janelaClaude, setJanelaClaude] = useState(false);
  /** O Claude acabou de mexer numa aba desta janela: o selo pisca */
  const [claudeAgindo, setClaudeAgindo] = useState(false);
  const relogioClaude = useRef<number | undefined>(undefined);
  const souDoClaude = janelaClaude || (!!claude?.janela && claude.janela === janela.label);
  useLayoutEffect(() => void document.documentElement.classList.toggle("janela-claude", souDoClaude), [souDoClaude]);
  /** Para os atalhos (o listener guarda a primeira versao de executar) */
  const claudeAgora = useRef({ claude, souDoClaude });
  claudeAgora.current = { claude, souDoClaude };
  const [abasRemotas, setAbasRemotas] = useState<S.AbasDeOutro[]>([]);
  /** Pede uma rodada de sincronizacao logo (a barra mudou os favoritos ela mesma) */
  const sincronizarEmBreve = useRef<() => void>(() => {});
  /** Aba reaberta: a foto dela cobre a pagina ate a pagina carregar e rolar (foto.rs) */
  const [foto, setFoto] = useState<{ id: string; imagem: string; saindo: boolean } | null>(null);
  /** Previa da aba sob o mouse: titulo, endereco e a foto dela */
  const [previa, setPrevia] = useState<{ id: string; x: number; y: number; imagem?: string } | null>(null);
  const previaTempo = useRef(0);
  const previaVez = useRef(0);
  const previaFechou = useRef(0);
  const cartao = useRef<HTMLDivElement>(null);
  // Sites pedindo camera, localizacao etc. (permissoes.rs), na ordem em que pediram
  const [permissoes, setPermissoes] = useState<Pm.PedidoPermissao[]>([]);
  const [favoritos, setFavoritos] = useState(F.ler);
  /** Texto da paleta do Ctrl+K (null = fechada) */
  const [paleta, setPaleta] = useState<string | null>(null);
  /** Paleta so com abas (Ctrl+Shift+A sem a coluna de abas aberta) */
  const [paletaAbas, setPaletaAbas] = useState(false);
  /** Campo "Pesquisar abas" da coluna de abas: filtra a lista; a escolhida vai com Enter */
  const [buscaAbas, setBuscaAbas] = useState("");
  const [selBuscaAbas, setSelBuscaAbas] = useState(0);
  const campoBuscaAbas = useRef<HTMLInputElement>(null);
  const [selPaleta, setSelPaleta] = useState(0);
  const campoPaleta = useRef<HTMLInputElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  /** Aba -> ultima URL gravada no historico (sincrono: o titulo chega antes do estado do React) */
  const visitada = useRef(new Map<string, string>());
  const endereco = useRef<HTMLInputElement>(null);
  const campoBusca = useRef<HTMLInputElement>(null);
  /** Aba sendo arrastada na faixa: inicio e ultima = posicao do cursor no eixo da faixa; pega =
   *  onde o cursor pegou dentro da aba; desloc = quanto a aba esta deslocada do lugar dela */
  const arrasto = useRef<{ id: string; inicio: number; pega: number; desloc: number; ultima: number; ativo: boolean } | null>(null);
  /** Posicao na tela de cada aba e rotulo antes de uma troca de ordem: dali elas deslizam */
  const antesDaTroca = useRef<Map<string, number> | null>(null);
  const criando = useRef(new Set<string>());
  /** Tela dividida: duas abas lado a lado. Aparece sempre que uma das duas e a ativa. */
  const [divisao, setDivisao] = useState<Divisao | null>(null);
  /** Aba ativa antes da atual: a parceira natural ao dividir */
  const anterior = useRef("");
  /** Abas abertas atras de uma (clique do meio): a proxima vai depois da ultima, como no Chrome */
  const sequenciaAtras = useRef<{ de: string; ultima: string } | null>(null);
  /** Abas numa coluna a esquerda em vez da faixa de cima */
  const [vertical, setVertical] = useState(() => localStorage.getItem(CHAVE_VERTICAL) === "1");
  const [barraFav, setBarraFav] = useState(() => localStorage.getItem(CHAVE_BARRA_FAVORITOS) === "1");
  const [recolhida, setRecolhida] = useState(() => localStorage.getItem(CHAVE_RECOLHIDA) === "1");
  /** O campo "Pesquisar abas" so existe na coluna aberta; sumindo, a pesquisa acaba */
  const campoDeAbas = vertical && !recolhida;
  useEffect(() => {
    if (!campoDeAbas) setBuscaAbas("");
  }, [campoDeAbas]);
  // A escolhida com as setas fica a vista na coluna
  useEffect(() => {
    document.querySelector(".lateral .aba.escolhida")?.scrollIntoView({ block: "nearest" });
  }, [selBuscaAbas, buscaAbas]);
  /** Altura da barra em cima da pagina (ferramentas, faixa de abas e favoritos) */
  const topo = (vertical ? ALTURA_BARRA_VERTICAL : ALTURA_BARRA) + (barraFav ? ALTURA_FAVORITOS : 0);
  const [favicons, setFavicons] = useState(() => Fi.ler(localStorage.getItem(Fi.CHAVE_FAVICONS)));
  const faixaFav = useRef<HTMLDivElement>(null);
  /** Quantos itens da barra de favoritos cabem (os outros vao para o menu »") */
  const [cabem, setCabem] = useState(Infinity);
  const layout = useRef("");
  /** Largura da janela (a barra cobre a janela toda): posiciona a divisoria */
  const [largura, setLargura] = useState(window.innerWidth);
  /** Tema do Windows ou o escolhido nas Configuracoes (definir_tema muda o prefers-color-scheme
   *  da barra tambem): o Mica por baixo da cor da pagina muda com ele */
  const [sistemaEscuro, setSistemaEscuro] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useLayoutEffect(() => void document.documentElement.classList.toggle("escuro", sistemaEscuro || ANONIMA), [sistemaEscuro]);
  const divisoriaPendente = useRef<number | null>(null);
  const [todosGrupos, setGrupos] = useState<G.Grupo[]>([]);
  /** Grupos salvos e fechados ("Salvar e fechar o grupo"); a janela anonima nao usa */
  const [salvos, setSalvos] = useState(() => (ANONIMA ? [] : G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS))));
  // Painel lateral (lateral.rs): os sites fixados valem para todas as janelas; o aberto e desta
  const [sitesPainel, setSitesPainel] = useState(() => (ANONIMA ? [] : Pl.ler(localStorage.getItem(Pl.CHAVE))));
  const [siteAberto, setSiteAberto] = useState<string | null>(null);
  const [larguraPainel, setLarguraPainel] = useState(() => Number(localStorage.getItem(Pl.CHAVE_LARGURA)) || Pl.LARGURA_PADRAO);
  /** Titulo e icone que o site do painel mostrou */
  const [infoPainel, setInfoPainel] = useState<Record<string, { titulo?: string; favicon?: string }>>({});
  /** Lista de leitura ("Ler depois"); a janela anonima nao usa */
  const [paraLer, setParaLer] = useState(() => (ANONIMA ? [] : Ld.ler(localStorage.getItem(Ld.CHAVE))));
  /** Abas arquivadas por ficarem sem uso (arquivadas.ts); a janela anonima nao usa */
  const [arquivadas, setArquivadas] = useState(() => (ANONIMA ? [] : Ar.ler(localStorage.getItem(Ar.CHAVE))));
  /** Abas abertas pela lista: entram no modo leitura quando a pagina mostra que tem artigo */
  const lerAoAbrir = useRef(new Map<string, { url: string; quando: number }>());
  // Grupo sem aba (fechou ou tirou a ultima) some; nao apaga do estado para nao brigar com a restauracao
  const grupos = G.semVazios(todosGrupos, abas);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [espacos, setEspacos] = useState(() => E.ler(localStorage.getItem(CHAVE_ESPACOS)));
  useEffect(() => void (ANONIMA || localStorage.setItem(CHAVE_ESPACOS, JSON.stringify(espacos))), [espacos]);
  // Gravadas pela pagina de Configuracoes; aqui so le e aplica
  const [config, setConfig] = useState(() => C.ler(localStorage.getItem(C.CHAVE)));
  // Extensoes do Chrome instaladas (pasta extensoes): o painel de cada uma abre numa aba
  // (relida ao abrir um menu: a pasta pode ter mudado)
  const [extensoes, setExtensoes] = useState<Extensao[]>([]);
  // Instalacao pela Chrome Web Store: id -> "baixando" ou a mensagem de erro
  const [instalando, setInstalando] = useState<Record<string, string>>({});
  useEffect(() => void (ANONIMA || invoke<Extensao[]>("extensoes").then(setExtensoes, () => {})), [menu === null]);
  /** Barra da janela mais antiga: atende as paginas do app, sincroniza e procura versao nova */
  const [principal, setPrincipal] = useState(false);
  const ehPrincipal = useRef(false);
  ehPrincipal.current = principal;
  // Versao nova do navegador (a janela anonima deixa para a normal)
  const atualizacao = useAtualizacao(!ANONIMA && principal, config.atualizarSozinho);
  // Janela anonima: comeca vazia e nao grava (a lista guardada e da janela normal)
  const [downloads, setDownloads] = useState(() => (ANONIMA ? [] : B.ler(localStorage.getItem(B.CHAVE))));
  /** Linha em cima da lista de downloads (resultado da captura da pagina); some ao fechar */
  const [avisoDownloads, setAvisoDownloads] = useState("");
  // Linha do tempo do historico: na primeira vez recebe o historico de antes; ao abrir, tira o que
  // passou dos 90 dias. A janela anonima nao grava historico.
  useEffect(() => {
    if (!ANONIMA && janela.label === J.PRIMEIRA)
      LT.semear(H.ler())
        .then(() => LT.podar())
        .catch((e) => console.warn("linha do tempo:", e));
  }, []);
  useEffect(() => {
    if (!menu?.downloads) setAvisoDownloads("");
  }, [menu?.downloads]);
  useEffect(() => void (ANONIMA || localStorage.setItem(B.CHAVE, JSON.stringify(B.guardar(downloads)))), [downloads]);
  /** Downloads cujo arquivo foi apagado ou movido (descoberto ao tentar abrir) */
  const [sumidos, setSumidos] = useState<Set<string>>(new Set());
  const botaoMenu = useRef<HTMLButtonElement>(null);
  const botaoDownloads = useRef<HTMLButtonElement>(null);
  const botaoMidia = useRef<HTMLButtonElement>(null);
  const botaoSite = useRef<HTMLButtonElement>(null);
  const botaoTraduzir = useRef<HTMLButtonElement>(null);
  const botaoPopups = useRef<HTMLButtonElement>(null);
  const faixaAbas = useRef<HTMLDivElement>(null);
  // Aba ativa sempre a vista no trilho (muitas abas: ele rola ate ela)
  useEffect(() => {
    const f = faixaAbas.current;
    const el = f?.querySelector<HTMLElement>(".aba.ativa");
    if (!f || !el || vertical) return;
    const r = el.getBoundingClientRect();
    const rf = f.getBoundingClientRect();
    if (r.left < rf.left) f.scrollLeft -= rf.left - r.left + 8;
    else if (r.right > rf.right) f.scrollLeft += r.right - rf.right + 8;
    // So quando a ativa, a quantidade ou a janela muda: a pessoa pode rolar para ver as outras
  }, [ativa, abas.length, vertical, largura]);
  /** Midia de cada aba (a pagina avisa); `ultimaMidia`: a aba que mudou por ultimo (o atalho de
   *  tocar/pausar vai para ela quando nada esta tocando) */
  const [midias, setMidias] = useState<Record<string, Midia>>({});
  const midiasAgora = useRef(midias);
  midiasAgora.current = midias;
  const ultimaMidia = useRef<string | null>(null);
  usarBusca(config.busca);
  usarAtalhos(config.atalhosBusca);
  // Atalhos de teclado: a barra usa a tabela com o foco nela, o Rust com o foco na pagina
  const tabelaTeclas = useRef(K.tabela(config.teclas));
  useEffect(() => {
    tabelaTeclas.current = K.tabela(config.teclas);
    invoke("definir_teclas", { teclas: tabelaTeclas.current }).catch((e) => console.warn("atalhos:", e));
  }, [config.teclas]);
  // O Rust recebe a configuracao de novo quando algum valor que ele usa muda
  const argsDaConfig = argsConfigurar(config);
  const chaveConfigurar = JSON.stringify(argsDaConfig);
  useEffect(() => void invoke("configurar", argsDaConfig), [chaveConfigurar]);
  // Zoom padrao (Configuracoes): as abas abertas sem zoom proprio acompanham
  const zoomPadrao = useRef(config.zoomPadrao);
  useEffect(() => {
    if (Z.mesmoZoom(zoomPadrao.current, config.zoomPadrao)) return;
    zoomPadrao.current = config.zoomPadrao;
    for (const a of estado.current.abas)
      if (a.criada) aplicarZoom(a.id, Z.zoomDoSite(zoomsDe(ANONIMA || !!a.anonima), enderecoDaAba.current.get(a.id) ?? a.url, config.zoomPadrao));
  }, [config.zoomPadrao]);
  /** A barra tambem muda a configuracao (painel do site); as outras janelas e as Configuracoes
   *  ouvem o evento storage */
  function gravarConfig(mudanca: Partial<C.Config>) {
    const c = { ...C.ler(localStorage.getItem(C.CHAVE)), ...mudanca };
    localStorage.setItem(C.CHAVE, JSON.stringify(c));
    setConfig(c);
  }
  // Claude: liga ou desliga o acesso conforme a configuracao (o Rust ignora se ja esta assim)
  useEffect(() => {
    if (ANONIMA) return;
    invoke<Cl.EstadoClaude>("claude_ligar", { sim: config.claude }).then(setClaude, (e) => console.warn("claude:", e));
  }, [config.claude]);
  // Sites com certificado ruim (certificado.rs): o endereco e https, mas fica sem cadeado
  const [certificados, setCertificados] = useState<string[]>([]);
  useEffect(() => {
    invoke<string[]>("certificados_ruins").then(setCertificados, (e) => console.warn("certificados:", e));
    const desligar = listen<string[]>("certificados", ({ payload }) => setCertificados(payload));
    return () => void desligar.then((f) => f());
  }, []);
  // QR code do endereco (qr.rs), gerado quando o painel do site pede
  const [qr, setQr] = useState<{ url: string; svg: string } | null>(null);
  // "Pelo horario": confere a hora a cada 30 s e quando a janela ganha o foco (o PC pode ter
  // dormido); o Rust so troca quando muda
  const [temaAgora, setTemaAgora] = useState(() => C.temaDaHora(config, new Date()));
  useEffect(() => {
    const ver = () => setTemaAgora(C.temaDaHora(config, new Date()));
    ver();
    if (config.tema !== "horario") return;
    const relogio = setInterval(ver, 30_000);
    window.addEventListener("focus", ver);
    return () => {
      clearInterval(relogio);
      window.removeEventListener("focus", ver);
    };
  }, [config.tema, config.escuroDesde, config.claroDesde]);
  useEffect(() => void invoke("definir_tema", { tema: temaAgora }), [temaAgora]);
  // Gestos do mouse: vale para todas as abas, de todas as janelas (gestos.rs)
  useEffect(() => void invoke("definir_gestos", { ligado: config.gestosMouse }).catch(() => {}), [config.gestosMouse]);
  // Escurecer os sites, rolagem fina, video com som e sites perigosos: o Rust guarda para a
  // proxima abertura e diz se ainda falta reabrir
  useEffect(() => {
    if (ANONIMA) return;
    const opcoes = { escurecer: config.escurecerSites, bloquearAutoplay: config.bloquearAutoplay, smartscreen: config.protecaoSites, rolagemFina: config.rolagemFina };
    invoke<boolean>("opcoes_do_navegador", opcoes).then(
      (falta) => localStorage.setItem(C.CHAVE_REABRIR, falta ? "1" : "0"),
      (e) => console.warn("opcoes do navegador:", e),
    );
  }, [config.escurecerSites, config.bloquearAutoplay, config.protecaoSites, config.rolagemFina]);
  // "Recarregar a cada" (menu da aba): um relogio por aba; o Rust deixa essas abas acordadas.
  // Aba que saiu da lista (fechou ou foi para outra janela, que liga o relogio dela) so perde o
  // relogio daqui: quem tira a aba da lista do Rust e o fechar_aba.
  useEffect(() => {
    const m = relogios.current;
    const querem = new Map(abas.filter((a) => a.recarregarCada).map((a) => [a.id, a.recarregarCada!]));
    for (const [id, r] of m) {
      if (querem.get(id) === r.seg) continue;
      clearInterval(r.timer);
      m.delete(id);
      if (!querem.has(id) && abas.some((a) => a.id === id)) invoke("recarga_automatica", { id, ligada: false }).catch(() => {});
    }
    for (const [id, seg] of querem) {
      if (m.has(id)) continue;
      m.set(id, { seg, timer: window.setInterval(() => recarregarSozinha(id), seg * 1000) });
      invoke("recarga_automatica", { id, ligada: true }).catch(() => {});
    }
  }, [abas]);
  // A foto nunca fica presa: pagina lenta ou que nao termina de carregar
  useEffect(() => {
    if (!foto || foto.saindo) return;
    const t = setTimeout(() => tirarFoto(foto.id), 6000);
    return () => clearTimeout(t);
  }, [foto]);
  /** Espaco -> ultima aba ativa nele */
  const ultimaDoEspaco = useRef(new Map<string, string>());
  /** Excluir espaco: o primeiro clique so pede confirmacao */
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);

  // Os listeners sao registrados uma vez; leem o estado atual por aqui
  const estado = useRef({ abas, ativa, busca, divisao, espacos, vertical, recolhida });
  estado.current = { abas, ativa, busca, divisao, espacos, vertical, recolhida };
  // Abas fechadas, para Ctrl+Shift+T (fechadas.ts); o numero so serve ao menu
  const fechadas = useRef<Fe.Fechada[]>([]);
  const [quantasFechadas, setQuantasFechadas] = useState(0);

  const abaAtiva = abas.find((a) => a.id === ativa);
  /** A barra mostra so as abas do espaco da aba ativa */
  const espacoAtual = abaAtiva?.espaco ?? E.PADRAO.id;

  // Zoom por site (zoom.ts). Endereco e zoom de cada aba ficam aqui na hora do aviso (o estado
  // so muda no proximo desenho); `zoomPedido`: zoom que a propria barra aplicou, cujo aviso de
  // volta nao e escolha da pessoa.
  const enderecoDaAba = useRef(new Map<string, string>());
  const zoomDaAba = useRef(new Map<string, number>());
  const zoomPedido = useRef(new Map<string, number>());
  const zoomsAnonimos = useRef<Z.Zooms>({});
  const zoomsDe = (anonima: boolean) => (anonima ? zoomsAnonimos.current : Z.lerZooms(localStorage.getItem(Z.CHAVE_ZOOM)));
  const zoomAtual = (id: string) => zoomDaAba.current.get(id) ?? estado.current.abas.find((a) => a.id === id)?.zoom ?? 1;

  function aplicarZoom(id: string, zoom: number) {
    if (Z.mesmoZoom(zoom, zoomAtual(id))) return;
    zoomPedido.current.set(id, zoom);
    zoomDaAba.current.set(id, zoom);
    invoke("zoom_exato", { id, zoom }).catch(() => zoomPedido.current.delete(id));
  }

  /** A pessoa mudou o zoom: vale para o site e para as outras abas abertas nele */
  function guardarZoomDoSite(id: string, url: string, zoom: number, anonima: boolean) {
    const novos = Z.guardarZoom(zoomsDe(anonima), url, zoom, zoomPadrao.current);
    if (anonima) zoomsAnonimos.current = novos;
    else localStorage.setItem(Z.CHAVE_ZOOM, JSON.stringify(novos));
    const site = Z.siteDoZoom(url);
    if (!site) return;
    for (const a of estado.current.abas)
      if (a.id !== id && a.criada && (ANONIMA || !!a.anonima) === anonima && Z.siteDoZoom(enderecoDaAba.current.get(a.id) ?? a.url) === site)
        aplicarZoom(a.id, zoom);
  }

  /** Aviso da aba: entrou num site (aplica o zoom dele) ou o zoom mudou (guarda para o site) */
  function zoomNaAba(p: MudancaAba) {
    const aba = estado.current.abas.find((a) => a.id === p.id);
    if (!aba) return;
    const anonima = ANONIMA || !!aba.anonima;
    if (p.zoom !== undefined) {
      zoomDaAba.current.set(p.id, p.zoom);
      const pedido = zoomPedido.current.get(p.id);
      if (pedido !== undefined && Z.mesmoZoom(pedido, p.zoom)) zoomPedido.current.delete(p.id);
      else guardarZoomDoSite(p.id, enderecoDaAba.current.get(p.id) ?? aba.url, p.zoom, anonima);
    }
    if (p.url !== undefined) {
      enderecoDaAba.current.set(p.id, p.url);
      aplicarZoom(p.id, Z.zoomDoSite(zoomsDe(anonima), p.url, zoomPadrao.current));
    }
  }

  /** Icone que a aba mostrou: fica para o site (barra de favoritos); aba anonima nao guarda */
  function guardarFavicon(p: MudancaAba) {
    if (!p.favicon || ANONIMA) return;
    const aba = estado.current.abas.find((a) => a.id === p.id);
    if (!aba || aba.anonima) return;
    const antes = Fi.ler(localStorage.getItem(Fi.CHAVE_FAVICONS));
    const depois = Fi.guardar(antes, enderecoDaAba.current.get(p.id) ?? aba.url, p.favicon);
    if (depois === antes) return;
    localStorage.setItem(Fi.CHAVE_FAVICONS, JSON.stringify(depois));
    setFavicons(depois);
  }

  function mudar(id: string, mudanca: Partial<Aba>) {
    setAbas((lista) => lista.map((a) => (a.id === id ? { ...a, ...mudanca } : a)));
  }

  /** Mostra a aba (e a parceira, na tela dividida); o Rust esconde as outras */
  function mostrar(id: string, focar: boolean) {
    return invoke("ativar_aba", { id, focar, divisao: estado.current.divisao });
  }

  async function criar(id: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (aba && !aba.criada && !criando.current.has(id)) {
      criando.current.add(id);
      zoomDaAba.current.delete(id); // a pagina nova nasce em 100%
      mudar(id, { criada: true, dormindo: false, carregando: true });
      await invoke("nova_aba", { id, url: aba.url, espaco: aba.espaco, anonima: aba.anonima });
      if (aba.mudo) invoke("silenciar_aba", { id, mudo: true }); // pagina nova nasce com som
    }
  }

  const fotoDaAba = (id: string) => invoke<{ imagem: string; url: string } | null>("foto_da_aba", { id }).catch(() => null);

  /** Previa ao parar o mouse numa aba: espera um pouco; com uma previa aberta (ou que acabou de
   *  fechar), a da aba vizinha aparece na hora */
  function previaEntrar(a: Aba, el: HTMLElement) {
    clearTimeout(previaTempo.current);
    if (arrasto.current) return;
    const r = el.getBoundingClientRect();
    const pos = vertical ? { x: r.right + 8, y: r.top } : { x: r.left, y: r.bottom + 6 };
    const quente = previa !== null || Date.now() - previaFechou.current < 400;
    const vez = ++previaVez.current;
    previaTempo.current = window.setTimeout(async () => {
      // A aba na tela nao precisa de foto
      const { ativa: atual, divisao: d } = estado.current;
      const naTelaAgora = a.id === atual || (d && [d.esquerda, d.direita].includes(atual) && [d.esquerda, d.direita].includes(a.id));
      const f = naTelaAgora ? null : await fotoDaAba(a.id);
      if (vez !== previaVez.current) return;
      const url = estado.current.abas.find((x) => x.id === a.id)?.url;
      setPrevia({ id: a.id, ...pos, imagem: f && f.url === url ? f.imagem : undefined });
    }, quente ? 0 : 450);
  }

  function previaSair() {
    clearTimeout(previaTempo.current);
    previaVez.current++;
    previaTempo.current = window.setTimeout(() => {
      setPrevia(null);
      previaFechou.current = Date.now();
    }, 80);
  }

  /** Clique, arrasto ou menu: a previa sai e a proxima espera de novo */
  function previaFechar() {
    clearTimeout(previaTempo.current);
    previaVez.current++;
    previaFechou.current = 0;
    setPrevia(null);
  }

  /** A foto sai devagar (a pagina ja esta por baixo) */
  function tirarFoto(id: string) {
    setFoto((f) => (f?.id === id ? { ...f, saindo: true } : f));
    setTimeout(() => setFoto((f) => (f?.id === id ? null : f)), 200);
  }

  async function ativar(id: string, focarPagina = true) {
    if (estado.current.busca.aberta) fecharBusca(false);
    if (id !== estado.current.ativa) {
      anterior.current = estado.current.ativa;
      sequenciaAtras.current = null; // trocou de aba: a proxima aberta atras vai logo depois da nova
      // A que sai e a que entra foram usadas agora (arquivadas.ts)
      const agora = Date.now();
      const usou = (a: Aba) => (a.id === id || a.id === anterior.current ? { ...a, usada: agora } : a);
      estado.current.abas = estado.current.abas.map(usou);
      setAbas((lista) => lista.map(usou));
    }
    estado.current.ativa = id;
    setAtiva(id);
    setEditando(false);
    setFoto((f) => (f && f.id !== id ? null : f));
    const alvo = estado.current.abas.find((a) => a.id === id);
    if (alvo) ultimaDoEspaco.current.set(alvo.espaco, id); // voltar ao espaco reabre nela
    // Aba de grupo recolhido (Ctrl+Tab, Ctrl+K): o grupo abre
    const g = alvo?.grupo;
    if (g) setGrupos((gs) => (gs.some((x) => x.id === g && x.recolhido) ? gs.map((x) => (x.id === g ? { ...x, recolhido: false } : x)) : gs));
    const d = estado.current.divisao;
    const dividida = d && (d.esquerda === id || d.direita === id);
    // Pagina fechada para liberar memoria: a foto aparece na hora, a pagina reabre por baixo
    // (no maximo 300 ms: com o app ocupado, a pagina abre sem a foto)
    if (alvo && !alvo.criada && !dividida && !criando.current.has(id)) {
      const f = await Promise.race([fotoDaAba(id), new Promise<null>((r) => setTimeout(() => r(null), 300))]);
      if (f && f.url === alvo.url && estado.current.ativa === id) setFoto({ id, imagem: f.imagem, saindo: false });
    }
    await criar(id);
    if (dividida) await criar(d.esquerda === id ? d.direita : d.esquerda);
    await mostrar(id, focarPagina);
  }

  /** Arrastando a divisoria: a proporcao vai para o Rust no maximo uma vez por quadro */
  function moverDivisoria(proporcao: number) {
    const d = estado.current.divisao;
    if (!d) return;
    estado.current.divisao = { ...d, proporcao };
    setDivisao(estado.current.divisao);
    if (divisoriaPendente.current === null)
      requestAnimationFrame(() => {
        invoke("ajustar_divisao", { proporcao: divisoriaPendente.current });
        divisoriaPendente.current = null;
      });
    divisoriaPendente.current = proporcao;
  }

  /** Divide a tela entre a aba ativa e `outra` (sem `outra`: a aba de antes, a vizinha ou
   *  uma nova). Com a ativa ja dividida, desfaz. */
  async function dividir(outra?: string) {
    const { abas, ativa, divisao } = estado.current;
    if (divisao && (divisao.esquerda === ativa || divisao.direita === ativa) && !outra) {
      estado.current.divisao = null;
      setDivisao(null);
      return mostrar(ativa, true);
    }
    // A parceira vem do mesmo espaco (a barra so mostra as abas dele)
    const espaco = espacoDaAtiva();
    const doEspaco = abas.filter((a) => a.espaco === espaco);
    const existe = (id: string) => id !== ativa && doEspaco.some((a) => a.id === id);
    const i = doEspaco.findIndex((a) => a.id === ativa);
    let parceira =
      outra && existe(outra) ? outra : existe(anterior.current) ? anterior.current : doEspaco[i + 1]?.id ?? doEspaco[i - 1]?.id;
    let nova = false;
    if (!parceira) {
      const aba = novaAba(URL_NOVA_ABA, { espaco, anonima: ANONIMA });
      estado.current.abas = [...abas, aba];
      setAbas(estado.current.abas);
      await invoke("nova_aba", { id: aba.id, url: aba.url, espaco, anonima: ANONIMA });
      parceira = aba.id;
      nova = true;
    }
    const d = { esquerda: ativa, direita: parceira, proporcao: 0.5 };
    estado.current.divisao = d;
    setDivisao(d);
    // A aba nova ja vem com o cursor no endereco; senao o foco fica na da esquerda
    await ativar(nova ? parceira : ativa, !nova);
    if (nova) focarBarra();
  }

  /** O Rust avisa: aba fora da tela ha muito tempo. A pagina fecha (devolve a memoria) e a aba
   *  fica na barra como as restauradas da sessao: recarrega quando for ativada. */
  async function descartar(id: string) {
    const { abas, ativa, divisao } = estado.current;
    if (!abas.find((a) => a.id === id)?.criada || D.visiveis(divisao, ativa).includes(id)) return;
    const mudanca = { criada: false, dormindo: true, carregando: false, podeVoltar: false, podeAvancar: false, zoom: 1, traduzida: false };
    estado.current.abas = abas.map((a) => (a.id === id ? { ...a, ...mudanca } : a)); // criar() le daqui
    criando.current.delete(id); // senao criar() acha que ela ja foi criada uma vez e nao recria
    zoomDaAba.current.delete(id);
    setMidias(({ [id]: _, ...resto }) => resto); // a pagina nova conta de novo se tocar
    mudar(id, mudanca);
    await invoke("fechar_aba", { id, descartar: true }); // a foto fica para a volta
  }

  /** "Recarregar" no aviso de pagina caida. Caiu o WebView2 do espaco: a aba nasce de novo. */
  async function recuperar(id: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba) return;
    if (aba.travou !== "navegador") {
      mudar(id, { travou: undefined });
      return void invoke("recarregar", { id });
    }
    estado.current.abas = estado.current.abas.map((a) => (a.id === id ? { ...a, criada: false, travou: undefined } : a)); // criar() le daqui
    criando.current.delete(id);
    mudar(id, { criada: false, travou: undefined });
    await invoke("fechar_aba", { id, descartar: true }).catch(() => {});
    await ativar(id);
  }

  /** Espaco da aba ativa: o que a barra esta mostrando (le o estado atual, serve nos listeners) */
  function espacoDaAtiva() {
    return estado.current.abas.find((a) => a.id === estado.current.ativa)?.espaco ?? E.PADRAO.id;
  }

  async function abrirAba(url: string, focarEndereco = false, grupo?: string, espaco = espacoDaAtiva(), anonima = ANONIMA) {
    const aba = novaAba(url, { grupo, espaco, anonima });
    estado.current.abas = G.juntar([...estado.current.abas, aba]); // fechar() logo depois le daqui
    setAbas((lista) => G.juntar([...lista, aba]));
    await invoke("nova_aba", { id: aba.id, url, espaco, anonima });
    await ativar(aba.id, !focarEndereco);
    if (focarEndereco) focarBarra();
  }

  /** Aba pedida pelo Claude (claude.rs): no espaco padrao, nunca anonima. Devolve o id. */
  async function abrirParaClaude(url: string) {
    const aba = novaAba(url, { espaco: E.PADRAO.id, anonima: false });
    estado.current.abas = G.juntar([...estado.current.abas, aba]);
    setAbas((lista) => G.juntar([...lista, aba]));
    await invoke("nova_aba", { id: aba.id, url, espaco: E.PADRAO.id, anonima: false });
    await ativar(aba.id, false);
    return aba.id;
  }

  function responderClaude(pedido: number, valor: unknown) {
    invoke("claude_resposta", { pedido, valor }).catch((e) => console.warn("claude:", e));
  }

  function compartilharComClaude(id: string, sim: boolean) {
    invoke("claude_compartilhar", { id, sim }).catch((e) => console.warn("claude:", e));
  }

  /** Tira a aba da barra e mostra a proxima. Devolve as que ficaram. */
  async function tirar(id: string): Promise<Aba[]> {
    const { abas, ativa } = estado.current;
    const resto = abas.filter((a) => a.id !== id);
    if (resto.length === abas.length) return resto;
    setFoto((f) => (f?.id === id ? null : f));
    estado.current.abas = resto; // fechar varias seguidas (grupo) le daqui
    setAbas(resto);
    const d = estado.current.divisao;
    if (d && (d.esquerda === id || d.direita === id)) {
      estado.current.divisao = null; // saiu uma metade: a outra volta a ocupar tudo
      setDivisao(null);
      if (id === ativa) await ativar(d.esquerda === id ? d.direita : d.esquerda);
      else await mostrar(ativa, false);
      return resto;
    }
    const proxima = E.vizinha(abas, id); // do mesmo espaco; sem ela, de outro
    if (id === ativa && proxima) await ativar(proxima);
    return resto;
  }

  /** `guardar`: entra na lista de reabrir (mover de espaco e excluir espaco nao entram) */
  async function fechar(id: string, guardar = true) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba) return;
    if (guardar) {
      fechadas.current = Fe.guardar(fechadas.current, estado.current.abas, id, Date.now());
      setQuantasFechadas(fechadas.current.length);
    }
    const resto = await tirar(id);
    if (aba.criada) await invoke("fechar_aba", { id }); // a ultima aba fecha a janela (a ultima janela, o navegador)
    else if (!resto.length) await janela.close();
  }

  /** Aba arrastada para fora da faixa: vai para uma janela nova, com a pagina aberta como esta
   *  (janelas.rs). A unica aba leva a janela junto. */
  async function destacar(id: string) {
    const { abas } = estado.current;
    const aba = abas.find((a) => a.id === id);
    if (!aba) return;
    previaFechar();
    if (abas.length === 1) return void invoke("arrastar_janela", { aba }).catch((e) => console.warn("arrastar janela:", e));
    try {
      await invoke("destacar_aba", { aba });
    } catch (e) {
      return console.warn("destacar aba:", e);
    }
    await tirar(id);
  }

  /** Aba solta nesta janela, vinda de outra (janelas.rs): entra na faixa onde soltou e fica ativa */
  function receber(aba: Aba, x: number, y: number) {
    const { abas, vertical } = estado.current;
    if (!abas.some((a) => a.id === aba.id)) {
      const meios = [...document.querySelectorAll<HTMLElement>(".aba")].map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.id ?? "", meio: vertical ? r.top + r.height / 2 : r.left + r.width / 2 };
      });
      const lista = G.mover([...abas, { ...aba, grupo: undefined }], aba.id, J.abaDepois(meios, vertical ? y : x));
      estado.current.abas = lista;
      setAbas(lista);
    }
    return ativar(aba.id);
  }

  /** Botao direito: a aba vai para outra janela aberta (`destino`) ou para uma nova, com a
   *  pagina aberta. A unica aba leva a janela a fechar. */
  async function moverParaJanela(id: string, destino?: string) {
    const { abas } = estado.current;
    const aba = abas.find((a) => a.id === id);
    if (!aba) return;
    const unica = abas.length === 1;
    try {
      await invoke("mover_aba", { aba, destino: destino ?? null, fecharOrigem: unica });
    } catch (e) {
      return console.warn("mover aba:", e);
    }
    if (!unica) await tirar(id);
  }

  /** Sessao guardada volta: so a aba ativa carrega; as outras esperam ser clicadas.
   *  `outras`: ao abrir o navegador, as sessoes das outras janelas, que reabrem em seguida. */
  async function restaurar(sessao: Sessao, inicial: boolean, outras: Sessao[] = []) {
    const grupos = G.restaurar(sessao.grupos, () => `grupo-${proximoNumero()}`);
    const lista = G.juntar(
      sessao.abas.map((s) =>
        novaAba(s.url, {
          titulo: s.titulo,
          favicon: s.favicon,
          carregando: false,
          dormindo: true,
          criada: false,
          grupo: typeof s.g === "number" && s.f !== 1 ? grupos[s.g]?.id : undefined,
          fixada: s.f === 1 || undefined,
          espaco: E.doEspaco(estado.current.espacos, s.e),
          ...(typeof s.u === "number" && Number.isFinite(s.u) ? { usada: s.u } : {}),
        }),
      ),
    );
    setGrupos(grupos);
    setAbas(lista);
    estado.current.abas = lista;
    const d = D.restaurar(sessao.divisao, lista.map((a) => a.id));
    if (d) {
      estado.current.divisao = d;
      setDivisao(d);
    }
    // Fotos guardadas da ultima vez (foto.rs): cada aba aparece na hora quando for aberta. Ao
    // abrir o navegador, as que nenhuma janela usa sao apagadas.
    const comFoto = lista.map((a) => ({ id: a.id, url: a.url }));
    const manter = outras.flatMap((s) => s.abas.map((a) => a.url));
    await invoke("fotos_da_sessao", inicial ? { abas: comFoto, manter } : { abas: comFoto, juntar: true }).catch(() => {});
    await ativar(lista[Math.min(Math.max(sessao.ativa, 0), lista.length - 1)].id);
    for (const s of outras) await invoke("nova_janela", { sessao: s }).catch((e) => console.warn("janela da sessao:", e));
  }

  /** Janela de uma aba arrastada para fora de outra: a aba vem com a pagina ja aberta */
  function adotar(lista: Aba[], ativa?: string) {
    const abas = lista.map((a) => ({ ...a, grupo: undefined }));
    estado.current.abas = abas;
    setAbas(abas);
    return ativar(ativa ?? abas[0].id);
  }

  /** Ctrl+1 a Ctrl+8: a aba na posicao (contando as do espaco que a barra mostra); Ctrl+9 (Infinity): a ultima */
  function irParaPosicao(n: number) {
    const espaco = espacoDaAtiva();
    const daVez = estado.current.abas.filter((a) => a.espaco === espaco);
    const alvo = daVez[Math.min(n, daVez.length) - 1];
    if (alvo && alvo.id !== estado.current.ativa) ativar(alvo.id);
  }

  function trocar(passo: number) {
    const proxima = E.andar(estado.current.abas, estado.current.ativa, passo);
    if (proxima) ativar(proxima);
  }

  /** Volta para a ultima aba vista no espaco; espaco sem aba ganha uma nova */
  function irParaEspaco(espaco: string) {
    const { abas } = estado.current;
    const ultima = ultimaDoEspaco.current.get(espaco);
    const alvo = abas.find((a) => a.id === ultima && a.espaco === espaco) ?? abas.find((a) => a.espaco === espaco);
    return alvo ? ativar(alvo.id) : abrirAba(URL_NOVA_ABA, true, undefined, espaco);
  }

  function novoEspaco() {
    const e: E.Espaco = { id: E.novoId(), nome: `Espaço ${espacos.length + 1}`, cor: G.proximaCor(espacos) };
    setEspacos([...espacos, e]);
    setMenu(null);
    abrirAba(URL_NOVA_ABA, true, undefined, e.id);
  }

  function mudarEspaco(id: string, mudanca: Partial<E.Espaco>) {
    setEspacos((es) => es.map((e) => (e.id === id ? { ...e, ...mudanca } : e)));
  }

  /** Fecha as abas do espaco e apaga a pasta dele (logins juntos). Pede o clique duas vezes. */
  async function excluirEspaco(id: string) {
    setMenu(null);
    setEspacos((es) => es.filter((e) => e.id !== id));
    // Sai do espaco antes de fechar as abas dele; sem aba fora, abre uma no padrao (fechar a
    // ultima aba fecharia o navegador)
    const fora = estado.current.abas.find((a) => a.espaco !== id);
    if (!fora) await abrirAba(URL_NOVA_ABA, false, undefined, E.PADRAO.id);
    else if (espacoDaAtiva() === id) await irParaEspaco(fora.espaco);
    for (const a of estado.current.abas.filter((x) => x.espaco === id)) await fechar(a.id, false);
    await invoke("excluir_espaco", { id });
  }

  /** A webview nao muda de pasta: abre a mesma pagina no outro espaco e fecha esta */
  async function moverParaEspaco(id: string, espaco: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba) return;
    await abrirAba(aba.url, false, undefined, espaco, aba.anonima);
    await fechar(id, false);
  }

  /** Janelas fechadas que o Ctrl+Shift+T reabre (lista comum a todas as janelas) */
  const janelasFechadas = () => (ANONIMA ? [] : J.lerFechadas(localStorage.getItem(J.CHAVE_FECHADAS)));

  /** Ctrl+Shift+T: a ultima aba fechada volta no mesmo lugar, espaco e grupo. Se uma janela
   *  fechou depois, volta a janela. */
  async function reabrirAba() {
    const janelas = janelasFechadas();
    if (J.reabreJanela(janelas, fechadas.current[0]?.quando)) return reabrirJanela(janelas[0].quando);
    return reabrirFechada(fechadas.current[0]);
  }

  /** Janela da lista de fechadas (pelo momento em que fechou) */
  async function reabrirJanela(quando: number) {
    const janelas = janelasFechadas();
    const j = janelas.find((x) => x.quando === quando);
    if (!j) return;
    localStorage.setItem(J.CHAVE_FECHADAS, JSON.stringify(janelas.filter((x) => x !== j)));
    return invoke("nova_janela", { sessao: j.sessao, focar: true }).catch((e) => console.warn("reabrir janela:", e));
  }

  /** Aba da lista de fechadas: volta no mesmo lugar, espaco e grupo */
  async function reabrirFechada(f: Fe.Fechada | undefined) {
    if (!f || !fechadas.current.includes(f)) return;
    const resto = fechadas.current.filter((x) => x !== f);
    fechadas.current = resto;
    setQuantasFechadas(resto.length);
    const { abas, espacos } = estado.current;
    // O espaco pode ter sido excluido depois
    const espaco = espacos.some((e) => e.id === f.espaco) ? f.espaco : E.PADRAO.id;
    const { indice, grupo } = Fe.lugar(abas, f);
    const aba = novaAba(f.url, { titulo: f.titulo, espaco, grupo, anonima: f.anonima || ANONIMA, fixada: f.fixada });
    const lista = G.juntar([...abas.slice(0, indice), aba, ...abas.slice(indice)]);
    estado.current.abas = lista;
    setAbas(lista);
    await invoke("nova_aba", { id: aba.id, url: aba.url, espaco, anonima: aba.anonima });
    await ativar(aba.id);
  }

  function gravarHistorico(p: MudancaAba) {
    if (ANONIMA || estado.current.abas.find((a) => a.id === p.id)?.anonima) return; // anonima nao deixa rastro
    if (p.url && visitada.current.get(p.id) !== p.url) {
      visitada.current.set(p.id, p.url);
      // Sem titulo no aviso: o WebView2 so avisa quando o titulo muda, entao a pagina nova tem o
      // mesmo da anterior (o que a aba mostra). Titulo diferente chega depois e corrige.
      const titulo = p.titulo ?? estado.current.abas.find((a) => a.id === p.id)?.titulo ?? "";
      H.registrarVisita(p.url, titulo);
      LT.registrar(p.url, titulo).catch((e) => console.warn("linha do tempo:", e));
    } else if (p.titulo) {
      const url = visitada.current.get(p.id);
      if (url) {
        H.atualizarTitulo(url, p.titulo);
        LT.atualizarTitulo(url, p.titulo).catch((e) => console.warn("linha do tempo:", e));
      }
    }
  }

  function focarBarra() {
    setOmni(null);
    setEditando(true);
    setTexto(exibir(estado.current.abas.find((a) => a.id === estado.current.ativa)?.url));
    requestAnimationFrame(() => {
      endereco.current?.focus();
      endereco.current?.select();
    });
  }

  function abrirBusca() {
    setBusca((b) => ({ ...b, aberta: true }));
    requestAnimationFrame(() => {
      campoBusca.current?.focus();
      campoBusca.current?.select();
    });
  }

  function fecharBusca(focarPagina = true) {
    const id = estado.current.ativa;
    setBusca({ aberta: false, termo: "", atual: 0, total: 0 });
    invoke("buscar", { id, termo: "" });
    if (focarPagina) mostrar(id, true);
  }

  /** Captura da pagina: copiada para a area de transferencia e salva em Downloads; a lista de
   *  downloads abre com ela em cima e o resultado numa linha */
  async function capturar(inteira: boolean, id: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba?.criada) return;
    let aviso: string;
    try {
      const c = await invoke<Captura>("capturar_pagina", { id, inteira, anonima: !!aba.anonima || ANONIMA });
      aviso =
        (c.copiada ? "Captura copiada e salva em Downloads" : "Captura salva em Downloads") +
        ` (${c.largura} × ${c.altura} px)` +
        (c.cortada ? ". A página é longa demais: foi só o começo dela." : ".");
    } catch (e) {
      aviso = `Não deu para capturar a página: ${e}`;
    }
    setAvisoDownloads(aviso);
    abrirDownloads();
  }

  /** Capturar uma area: congela a parte visivel da aba e a barra cobre a janela para escolher */
  const [area, setArea] = useState<AreaCongelada | null>(null);
  const areaAgora = useRef(area);
  areaAgora.current = area;
  async function capturarArea(id: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba?.criada || aba.travou || areaAgora.current) return;
    setMenu(null);
    try {
      const c = await invoke<Omit<AreaCongelada, "id" | "anonima">>("congelar_aba", { id });
      setArea({ ...c, id, anonima: !!aba.anonima || ANONIMA });
    } catch (e) {
      setAvisoDownloads(`Não deu para capturar a página: ${e}`);
      abrirDownloads();
    }
  }
  async function terminarArea(fracao: Fracao | null) {
    const a = areaAgora.current;
    if (!a) return;
    setArea(null);
    let aviso: string;
    try {
      const c = await invoke<Captura | null>("capturar_area", { id: a.id, anonima: a.anonima, area: fracao });
      if (!c) return;
      aviso = (c.copiada ? "Área copiada e salva em Downloads" : "Área salva em Downloads") + ` (${c.largura} × ${c.altura} px).`;
    } catch (e) {
      aviso = `Não deu para capturar a área: ${e}`;
    }
    setAvisoDownloads(aviso);
    abrirDownloads();
  }
  // A aba fechou, trocou ou foi para outra janela enquanto escolhia: desiste
  useEffect(() => {
    if (area && (ativa !== area.id || !abas.some((a) => a.id === area.id && a.criada))) terminarArea(null);
  });

  /** Pagina Favoritos (organizar): ja aberta, so troca para ela */
  function abrirFavoritos() {
    const ja = estado.current.abas.find((a) => a.url.split(/[?#]/)[0] === URL_FAVORITOS);
    return ja ? ativar(ja.id) : abrirAba(URL_FAVORITOS);
  }

  /** Como no Chrome: ja aberta, so troca para ela (e vai para a secao, se pedida) */
  function abrirConfiguracoes(secao?: string) {
    const url = secao ? `${URL_CONFIG}#${secao}` : URL_CONFIG;
    const ja = estado.current.abas.find((a) => a.url.split("#")[0] === URL_CONFIG);
    if (!ja) return abrirAba(url);
    ativar(ja.id);
    if (secao) invoke("navegar", { id: ja.id, url });
  }

  function executar(acao: string, id = estado.current.ativa) {
    if (acao.startsWith("ir-aba-")) return irParaPosicao(Number(acao.slice(7)));
    switch (acao) {
      case "nova-aba": return abrirAba(URL_NOVA_ABA, true);
      case "reabrir-aba": return reabrirAba();
      case "dividir": return dividir();
      case "abas-laterais": return setVertical((v) => (localStorage.setItem(CHAVE_VERTICAL, v ? "0" : "1"), !v));
      case "barra-favoritos": return setBarraFav((v) => (localStorage.setItem(CHAVE_BARRA_FAVORITOS, v ? "0" : "1"), !v));
      // Recolher so faz sentido com a coluna: pedir com as abas em cima ja leva para a coluna
      case "recolher-lateral":
        if (!estado.current.vertical) {
          localStorage.setItem(CHAVE_VERTICAL, "1");
          setVertical(true);
        }
        return setRecolhida((r) => (localStorage.setItem(CHAVE_RECOLHIDA, r ? "0" : "1"), !r));
      case "fechar-aba": return estado.current.abas.find((a) => a.id === id)?.fixada ? recusarFechar(id) : fechar(id);
      case "fixar-aba": return fixar(id);
      case "duplicar-aba": return duplicar(id);
      case "fechar-repetidas": return fecharRepetidas(id);
      case "midia-alternar": return alternarMidia();
      case "silenciar-aba": return silenciar(id);
      case "descartar": return descartar(id);
      case "endereco": return focarBarra();
      case "buscar": return abrirBusca();
      case "historico": return abrirAba(URL_HISTORICO);
      // Pagina inicial (botao da barra): a aba volta para a nova aba. A pagina do Kestrel precisa do
      // ambiente padrao: em outro espaco ou anonima, abre numa aba nova.
      case "pagina-inicial": {
        const a = estado.current.abas.find((x) => x.id === id);
        if (!a || a.anonima || a.espaco !== E.PADRAO.id || !a.criada) return abrirAba(URL_NOVA_ABA, true, undefined, a?.espaco);
        // O endereco ja e o da nova aba: o campo focado fica vazio, como no Ctrl+T
        const comInicio = (x: Aba) => (x.id === id ? { ...x, url: URL_NOVA_ABA } : x);
        estado.current.abas = estado.current.abas.map(comInicio);
        setAbas((lista) => lista.map(comInicio));
        return invoke("navegar", { id, url: URL_NOVA_ABA }).then(() => focarBarra(), (e) => console.warn("pagina inicial:", e));
      }
      case "favoritos": return abrirFavoritos();
      case "capturar": return capturar(false, id);
      case "capturar-inteira": return capturar(true, id);
      case "capturar-area": return capturarArea(id);
      case "info-site": return abrirSite();
      case "qr-code": return abrirSite(true);
      case "fechadas-recentes": {
        const r = botaoMenu.current?.getBoundingClientRect();
        return r && setMenu({ x: r.right - 240, y: r.bottom, fechadas: true });
      }
      case "painel-lateral": return !ANONIMA && gravarConfig({ painelLateral: !config.painelLateral });
      case "abas-arquivadas": {
        const r = botaoMenu.current?.getBoundingClientRect();
        return !ANONIMA && r && setMenu({ x: r.right - 240, y: r.bottom, arquivadas: true });
      }
      case "lista-leitura": {
        const r = botaoMenu.current?.getBoundingClientRect();
        return !ANONIMA && r && setMenu({ x: r.right - 240, y: r.bottom, paraLer: true });
      }
      case "ler-depois": {
        const a = estado.current.abas.find((x) => x.id === id);
        return a && !a.anonima && lerDepois(exibir(a.url) ?? "", a.titulo);
      }
      case "downloads": return abrirDownloads();
      case "aba-anonima": return abrirAba(URL_NOVA_ABA, true, undefined, undefined, true);
      case "janela-anonima": return invoke("janela_anonima");
      case "nova-janela": return invoke("nova_janela");
      case "atualizacao": return atualizacao.procurar(true);
      case "configuracoes":
        return abrirConfiguracoes();
      case "limpar-dados": return ANONIMA ? undefined : abrirConfiguracoes("secao-limpar");
      case "paleta": return abrirPaleta();
      case "buscar-abas": return buscarAbas();
      case "senhas": return invoke("abrir_senhas");
      case "enderecos": return invoke("abrir_enderecos");
      case "instalar-app": return ANONIMA ? undefined : prepararApp(id);
      case "claude-compartilhar": {
        const a = estado.current.abas.find((x) => x.id === id);
        const { claude: c, souDoClaude: meu } = claudeAgora.current;
        if (!a || !c?.ligado || !Cl.podeCompartilhar(a.url, !!a.anonima || ANONIMA, meu)) return;
        return compartilharComClaude(id, !c.compartilhadas.includes(id));
      }
      case "sincronia": return ANONIMA ? undefined : invoke("abrir_sincronia");
      case "proxima-aba": return trocar(1);
      case "ir-ultima-aba": return irParaPosicao(Infinity);
      case "aba-anterior": return trocar(-1);
      case "voltar": return invoke("voltar", { id });
      case "avancar": return invoke("avancar", { id });
      case "recarregar": return invoke("recarregar", { id });
      case "parar": return invoke("parar", { id });
      case "zoom+": return invoke("zoom", { id, passo: 1 });
      case "zoom-": return invoke("zoom", { id, passo: -1 });
      // Volta ao zoom padrao: o site sai da lista de zooms (zoomNaAba)
      case "zoom0": return invoke("zoom_exato", { id, zoom: zoomPadrao.current });
      case "tarefas": return invoke("abrir_tarefas");
      case "devtools": return invoke("devtools", { id });
      // A previa de impressao e o "Salvar como" aparecem na aba: o foco vai para ela antes
      // A janelinha e do navegador: a aba nao precisa do foco
      case "pip": return invoke("picture_in_picture", { id });
      case "leitura":
        return mostrar(id, true).then(() => invoke("modo_leitura", { id, ...Le.lerPrefLeitura(localStorage.getItem(Le.CHAVE_PREF_LEITURA)) }));
      case "imprimir":
      case "salvar-pagina":
        return mostrar(id, true).then(() => invoke(acao === "imprimir" ? "imprimir" : "salvar_pagina", { id }));
      case "traduzir": {
        // De novo numa aba traduzida: volta ao original
        const traduzida = estado.current.abas.find((a) => a.id === id)?.traduzida;
        return invoke("traduzir", { id, alvo: traduzida ? "" : IDIOMA });
      }
    }
  }

  // Arrastar aba para reordenar: a aba pula para a posicao sob o ponteiro
  // (abas de grupo recolhido nao estao na tela: o lugar sai do id da aba, nao da posicao)
  // Arrastar aba na faixa: a aba segue o cursor e as outras deslizam para abrir o lugar, como no
  // Chrome. As contas usam o lugar de cada peca no layout (offsetLeft/offsetTop), que nao muda com
  // as animacoes; a tela (getBoundingClientRect) so para a animacao sair de onde a peca esta.
  const inicioNoLayout = (el: HTMLElement) => (vertical ? el.offsetTop : el.offsetLeft);
  const tamanhoNoLayout = (el: HTMLElement) => (vertical ? el.offsetHeight : el.offsetWidth);
  const naTelaNoEixo = (el: HTMLElement) => (vertical ? el.getBoundingClientRect().top : el.getBoundingClientRect().left);
  const deslocar = (px: number) => `translate${vertical ? "Y" : "X"}(${px}px)`;
  const abasDaFaixa = () => [...document.querySelectorAll<HTMLElement>(".abas .aba[data-id]")];
  const pecasDaFaixa = () => [...document.querySelectorAll<HTMLElement>(".abas .aba[data-id], .abas .rotulo-grupo[data-grupo]")];
  const chaveDaPeca = (el: HTMLElement) => el.dataset.id ?? `grupo:${el.dataset.grupo}`;
  const semMovimento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DESLIZAR = { duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", id: "deslizar-aba" };

  /** Poe a aba arrastada embaixo do cursor (so no eixo da faixa), sem passar da primeira nem da ultima aba */
  function seguirCursor() {
    const d = arrasto.current;
    const el = d && abasDaFaixa().find((x) => x.dataset.id === d.id);
    if (!d || !el) return;
    // Onde o layout comeca na tela (a aba arrastada so tem o deslocamento que pusemos)
    const origem = naTelaNoEixo(el) - d.desloc - inicioNoLayout(el);
    const todas = abasDaFaixa();
    const min = Math.min(...todas.map(inicioNoLayout));
    const max = Math.max(...todas.map((x) => inicioNoLayout(x) + tamanhoNoLayout(x))) - tamanhoNoLayout(el);
    const lugar = Math.min(Math.max(d.ultima - d.pega - origem, min), max);
    d.desloc = lugar - inicioNoLayout(el);
    el.style.transform = deslocar(d.desloc);
  }

  /** Troca a ordem quando a aba arrastada cobre metade da vizinha (como no Chrome): passa uma aba
   *  de depois quando a ponta da frente cruza o meio dela, e uma de antes quando a ponta de tras cruza */
  function reordenar(id: string) {
    const { abas } = estado.current;
    const d = arrasto.current;
    const el = abasDaFaixa().find((x) => x.dataset.id === id);
    if (!d || !el) return;
    const comeco = inicioNoLayout(el) + d.desloc;
    const fim = comeco + tamanhoNoLayout(el);
    const ficaAntes = (x: HTMLElement) => {
      const meio = inicioNoLayout(x) + tamanhoNoLayout(x) / 2;
      return inicioNoLayout(x) < inicioNoLayout(el) ? comeco >= meio : fim > meio;
    };
    const alvo = abasDaFaixa().find((x) => x.dataset.id !== id && !ficaAntes(x));
    const nova = G.mover(abas, id, alvo?.dataset.id ?? null);
    if (nova.every((a, i) => a === abas[i])) return;
    antesDaTroca.current = new Map(pecasDaFaixa().map((p) => [chaveDaPeca(p), naTelaNoEixo(p)]));
    estado.current.abas = nova;
    setAbas(nova);
  }

  /** Soltou: a aba desliza do cursor para o lugar dela */
  function terminarArrasto() {
    const d = arrasto.current;
    arrasto.current = null;
    if (!d?.ativo) return;
    const el = abasDaFaixa().find((x) => x.dataset.id === d.id);
    if (!el || semMovimento()) {
      if (el) el.style.transform = "";
      return setArrastando("");
    }
    el.style.transform = "";
    const volta = el.animate([{ transform: deslocar(d.desloc) }, { transform: "none" }], { ...DESLIZAR, duration: 160 });
    volta.onfinish = volta.oncancel = () => setArrastando((x) => (x === d.id ? "" : x));
  }

  // Depois de trocar a ordem: a arrastada continua embaixo do cursor e as outras deslizam de onde
  // estavam (antes de pintar, sem piscar)
  useLayoutEffect(() => {
    if (arrasto.current?.ativo) seguirCursor();
    const antes = antesDaTroca.current;
    if (!antes) return;
    antesDaTroca.current = null;
    if (semMovimento()) return;
    for (const el of pecasDaFaixa()) {
      const chave = chaveDaPeca(el);
      const estava = antes.get(chave);
      if (estava === undefined || chave === arrasto.current?.id) continue;
      for (const x of el.getAnimations()) if (x.id === DESLIZAR.id) x.cancel();
      const delta = estava - naTelaNoEixo(el);
      if (Math.abs(delta) > 0.5) el.animate([{ transform: deslocar(delta) }, { transform: "none" }], DESLIZAR);
    }
  });

  /** Fixa ou desafixa a aba: fixada vai para o fim das fixadas e sai do grupo; desafixada fica
   *  logo depois delas (G.juntar) */
  function fixar(id: string) {
    const lista = G.juntar(estado.current.abas.map((a) => (a.id === id ? { ...a, fixada: !a.fixada, grupo: undefined } : a)));
    estado.current.abas = lista;
    setAbas(lista);
  }

  /** Silencia ou volta o som; aba sem pagina (dormindo descartada, sessao) guarda para quando criar */
  function silenciar(id: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba) return;
    if (aba.criada) invoke("silenciar_aba", { id, mudo: !aba.mudo }); // o evento do WebView2 atualiza a aba
    else mudar(id, { mudo: !aba.mudo });
  }

  /** Ctrl+W numa aba fixada: nao fecha, a aba balanca (fecha pelo botao direito ou clique do meio) */
  function recusarFechar(id: string) {
    setRecusada(id);
    setTimeout(() => setRecusada((r) => (r === id ? "" : r)), 400);
  }

  /** Poe as abas no grupo (undefined = tira do grupo); o grupo fica junto na barra */
  function agrupar(ids: string[], grupo: string | undefined) {
    const lista = G.juntar(estado.current.abas.map((a) => (ids.includes(a.id) ? { ...a, grupo } : a)));
    estado.current.abas = lista;
    setAbas(lista);
  }

  function novoGrupo(aba: string) {
    const g: G.Grupo = { id: `grupo-${proximoNumero()}`, nome: "", cor: G.proximaCor(grupos), recolhido: false };
    setGrupos([...grupos, g]);
    agrupar([aba], g.id);
    setMenu((m) => m && { ...m, aba: undefined, grupo: g.id }); // ja abre para dar nome e cor
  }

  function mudarGrupo(id: string, mudanca: Partial<G.Grupo>) {
    setGrupos((gs) => gs.map((g) => (g.id === id ? { ...g, ...mudanca } : g)));
  }

  async function fecharGrupo(id: string) {
    setMenu(null);
    for (const a of estado.current.abas.filter((x) => x.grupo === id)) await fechar(a.id);
  }

  /** Grava os grupos salvos e marca os que sairam (a sincronizacao leva a saida aos outros) */
  const gravarSalvos = (lista: G.GrupoGuardado[]) => {
    const antiga = G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS));
    localStorage.setItem(G.CHAVE_SALVOS, JSON.stringify(lista));
    const saidas = Mc.marcarSaidas(Mc.lerSaidas(Mc.GRUPOS_SALVOS), antiga.map((g) => g.id), lista.map((g) => g.id), Date.now());
    Mc.gravarSaidas(Mc.GRUPOS_SALVOS, saidas);
    setSalvos(lista);
  };

  /** Guarda o grupo com as abas (menos as anonimas) e fecha. As abas nao entram no Ctrl+Shift+T:
   *  voltam com o grupo. Grupo com todas as abas da janela: fica uma aba nova (a janela nao fecha). */
  async function salvarEFecharGrupo(id: string) {
    setMenu(null);
    const g = grupoDe(id);
    const dele = estado.current.abas.filter((a) => a.grupo === id);
    const guardadas = dele.filter((a) => !a.anonima).map((a) => ({ url: a.url, titulo: a.titulo }));
    if (ANONIMA || !g || !guardadas.length) return;
    const agora = Date.now();
    const lista = G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS));
    const nova = G.guardar(lista, { id: `salvo-${agora.toString(36)}`, nome: g.nome, cor: g.cor, espaco: dele[0].espaco, abas: guardadas, quando: agora });
    if (nova === lista) return;
    gravarSalvos(nova);
    if (estado.current.abas.every((a) => a.grupo === id)) await abrirAba(URL_NOVA_ABA);
    for (const a of dele) await fechar(a.id, false);
  }

  /** Muda a lista de leitura a partir do gravado (outra janela pode ter mudado) */
  const gravarParaLer = (mudar: (l: Ld.ParaLer[]) => Ld.ParaLer[]) => {
    const agora = Date.now();
    const antiga = Ld.ler(localStorage.getItem(Ld.CHAVE));
    const l = Ld.carimbar(antiga, mudar(antiga), agora); // o que mudou ganha a hora (sincronizacao)
    localStorage.setItem(Ld.CHAVE, JSON.stringify(l));
    const saidas = Mc.marcarSaidas(Mc.lerSaidas(Mc.LER_DEPOIS), antiga.map((p) => p.url), l.map((p) => p.url), agora);
    Mc.gravarSaidas(Mc.LER_DEPOIS, saidas, agora);
    setParaLer(l);
  };

  /** Muda as abas arquivadas a partir do gravado (outra janela pode ter mudado) */
  const gravarArquivadas = (mudar: (l: Ar.Arquivada[]) => Ar.Arquivada[]) => {
    const l = mudar(Ar.ler(localStorage.getItem(Ar.CHAVE)));
    localStorage.setItem(Ar.CHAVE, JSON.stringify(l));
    setArquivadas(l);
  };

  /** Fecha as abas sem uso ha `limiteMs` e guarda nas arquivadas. Fica a aba com algo digitado,
   *  com som ou recarregando sozinha (o Rust confere na pagina) e a compartilhada com o Claude. */
  async function arquivarParadas(limiteMs: number) {
    const { abas, ativa, divisao } = estado.current;
    const naTela = [ativa, ...(divisao ? [divisao.esquerda, divisao.direita] : []), ...(claudeAtual.current?.compartilhadas ?? [])];
    const vao: Aba[] = [];
    for (const id of Ar.paradas(abas, naTela, limiteMs, Date.now())) {
      const a = estado.current.abas.find((x) => x.id === id);
      if (!a || id === estado.current.ativa) continue;
      if (a.criada && !(await invoke<boolean>("pode_arquivar", { id }).catch(() => false))) continue;
      vao.push(a);
    }
    if (!vao.length) return;
    const agora = Date.now();
    gravarArquivadas((l) =>
      Ar.arquivar(
        l,
        vao.map((a) => ({ url: a.url, titulo: a.titulo, favicon: a.favicon, espaco: a.espaco === E.PADRAO.id ? undefined : a.espaco, quando: agora })),
      ),
    );
    for (const a of vao) if (a.id !== estado.current.ativa) await fechar(a.id, false);
  }

  // Testes no desenvolvimento: arquivar com um prazo curto, sem esperar horas
  if (import.meta.env.DEV) (window as unknown as { kestrelArquivar?: typeof arquivarParadas }).kestrelArquivar = arquivarParadas;

  /** Aba arquivada volta numa aba nova, na frente, no espaco de onde saiu, e sai da lista */
  async function abrirArquivada(x: Ar.Arquivada) {
    setMenu(null);
    gravarArquivadas((l) => Ar.tirar(l, x.url));
    const aba = novaAba(x.url, { titulo: x.titulo || H.urlCurta(x.url), favicon: x.favicon, espaco: E.doEspaco(estado.current.espacos, x.espaco) });
    estado.current.abas = G.juntar([...estado.current.abas, aba]);
    setAbas((lista) => G.juntar([...lista, aba]));
    await invoke("nova_aba", { id: aba.id, url: x.url, espaco: aba.espaco, anonima: false });
    await ativar(aba.id, true);
  }

  /** "Ler depois": poe na lista e avisa embaixo do botao de menu */
  function lerDepois(url: string, titulo: string) {
    if (ANONIMA || !H.guardavel(url)) return;
    gravarParaLer((l) => Ld.adicionar(l, url, titulo, Date.now()));
    const r = botaoMenu.current?.getBoundingClientRect();
    const recado = "Na lista de leitura";
    if (r) setMenu({ x: r.right - 240, y: r.bottom, recado });
    setTimeout(() => setMenu((m) => (m?.recado === recado ? null : m)), 2500);
  }

  /** Pagina da lista numa aba nova, marcada como lida; com artigo, ja no modo leitura */
  async function abrirParaLer(p: Ld.ParaLer) {
    setMenu(null);
    gravarParaLer((l) => Ld.marcarLida(l, p.url));
    const aba = novaAba(p.url, { titulo: p.titulo || H.urlCurta(p.url), espaco: espacoDaAtiva() });
    lerAoAbrir.current.set(aba.id, { url: p.url, quando: Date.now() });
    estado.current.abas = G.juntar([...estado.current.abas, aba]);
    setAbas((lista) => G.juntar([...lista, aba]));
    await invoke("nova_aba", { id: aba.id, url: p.url, espaco: aba.espaco, anonima: false });
    await ativar(aba.id, true);
  }

  /** Grupo salvo volta no fim da janela, com o nome e a cor: so a primeira aba carrega (as
   *  outras quando forem clicadas). Sai da lista; fechar de novo pelo menu do grupo guarda outra vez. */
  async function abrirGrupoSalvo(s: G.GrupoGuardado) {
    setMenu(null);
    gravarSalvos(G.tirarSalvo(G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS)), s.id));
    const { abas, espacos } = estado.current;
    const espaco = espacos.some((e) => e.id === s.espaco) ? s.espaco : E.PADRAO.id;
    const g: G.Grupo = { id: `grupo-${proximoNumero()}`, nome: s.nome, cor: s.cor, recolhido: false };
    setGrupos((gs) => [...gs, g]);
    const novas = s.abas.map((a) =>
      novaAba(a.url, { titulo: a.titulo || H.urlCurta(a.url), carregando: false, dormindo: true, criada: false, grupo: g.id, espaco }),
    );
    const lista = G.juntar([...abas, ...novas]);
    estado.current.abas = lista;
    setAbas(lista);
    await ativar(novas[0].id);
  }

  /** Abas que "Fechar outras abas" ou "Fechar as abas à direita" fecham: do mesmo espaco, menos
   *  as fixadas (como no Chrome) */
  function abasParaFechar(id: string, quais: "outras" | "depois"): Aba[] {
    const { abas } = estado.current;
    const aba = abas.find((a) => a.id === id);
    if (!aba) return [];
    const doEspaco = abas.filter((a) => a.espaco === aba.espaco);
    const i = doEspaco.findIndex((a) => a.id === id);
    return (quais === "outras" ? doEspaco.filter((a) => a.id !== id) : doEspaco.slice(i + 1)).filter((a) => !a.fixada);
  }

  /** Cada uma entra na lista do Ctrl+Shift+T. A ativa indo embora: vai antes para a do menu, para
   *  nao abrir paginas que vao fechar em seguida. */
  async function fecharVarias(id: string, quais: "outras" | "depois") {
    const alvo = abasParaFechar(id, quais);
    if (alvo.some((a) => a.id === estado.current.ativa)) await ativar(id);
    for (const a of alvo) await fechar(a.id);
  }

  /** Recarregar pelo menu da aba. Pagina fechada para liberar memoria (ou ainda nao aberta):
   *  carrega escondida, sem ir para a aba. */
  function recarregarAba(id: string) {
    const aba = estado.current.abas.find((a) => a.id === id);
    if (!aba) return;
    if (aba.travou) return void recuperar(id);
    if (aba.criada || criando.current.has(id)) return void invoke("recarregar", { id }).catch((e) => console.warn("recarregar:", e));
    criando.current.add(id);
    zoomDaAba.current.delete(id);
    mudar(id, { criada: true, dormindo: false, carregando: true });
    const atras = id !== estado.current.ativa;
    invoke("nova_aba", { id, url: aba.url, espaco: aba.espaco, anonima: aba.anonima, atras })
      .then(() => (aba.mudo ? invoke("silenciar_aba", { id, mudo: true }) : undefined))
      .then(() => (atras ? undefined : mostrar(id, false)))
      .catch((e) => console.warn("recarregar:", e));
  }

  /** Duplicar (menu da aba): a mesma pagina numa aba nova logo depois, no mesmo grupo e espaco,
   *  que fica ativa (como no Chrome) */
  async function duplicar(id: string) {
    const { abas } = estado.current;
    const i = abas.findIndex((a) => a.id === id);
    const origem = abas[i];
    if (!origem) return;
    const aba = novaAba(origem.url, { espaco: origem.espaco, anonima: origem.anonima, grupo: origem.fixada ? undefined : origem.grupo });
    const lista = G.juntar([...abas.slice(0, i + 1), aba, ...abas.slice(i + 1)]);
    estado.current.abas = lista;
    setAbas(lista);
    await invoke("nova_aba", { id: aba.id, url: aba.url, espaco: aba.espaco, anonima: aba.anonima });
    await ativar(aba.id);
  }

  /** Copiar endereco (menu da aba). Sem a API da area de transferencia, pelo jeito antigo. */
  async function copiarEndereco(id: string) {
    const url = exibir(estado.current.abas.find((a) => a.id === id)?.url);
    if (url) await copiarTexto(url);
  }

  async function copiarTexto(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
    } catch {
      const campo = Object.assign(document.createElement("textarea"), { value: texto });
      campo.style.cssText = "position:fixed;opacity:0";
      document.body.append(campo);
      campo.select();
      document.execCommand("copy");
      campo.remove();
    }
  }

  useEffect(() => {
    const desligar = [
      listen<MudancaAba>("aba", ({ payload }) => {
        gravarHistorico(payload);
        zoomNaAba(payload);
        guardarFavicon(payload);
        const m = { ...payload };
        // Pagina nova: o modo leitura ficou na anterior
        if (m.url !== undefined && m.lendo === undefined) m.lendo = false;
        // Voltou a carregar: o aviso de pagina caida sai
        if (m.travou === undefined && (m.carregando || m.url !== undefined)) m.travou = undefined;
        // Documento novo: os pop-ups bloqueados eram da pagina anterior
        if (m.carregando === true) m.popups = undefined;
        mudar(payload.id, m);
        // Aberta pela lista de leitura: com artigo, entra no modo leitura (se ainda e a aba da vez
        // e nao foi para outro site)
        const pedidoLer = lerAoAbrir.current.get(payload.id);
        if (pedidoLer && payload.url && Si.hostDoSite(payload.url) !== Si.hostDoSite(pedidoLer.url)) lerAoAbrir.current.delete(payload.id);
        else if (pedidoLer && payload.legivel) {
          lerAoAbrir.current.delete(payload.id);
          if (Date.now() - pedidoLer.quando < 60_000 && estado.current.ativa === payload.id) executar("leitura", payload.id);
        }
      }),
      // Tema e letra do modo leitura: valem para a proxima vez (leitura.js)
      listen<Le.PrefLeitura>("leitura-pref", ({ payload }) => {
        if (!ANONIMA) localStorage.setItem(Le.CHAVE_PREF_LEITURA, JSON.stringify(payload));
      }),
      // Link para nova aba (target=_blank): de aba anonima, abre anonima
      // Link que a pagina abriu em aba nova; clique do meio ou Ctrl+clique (atras): sem ir para ela
      listen<{ url: string; anonima: boolean; atras?: boolean; de?: string }>("abrir-aba", ({ payload }) =>
        payload.atras
          ? abrirAtras(payload.url, "", true, payload.de && estado.current.abas.some((a) => a.id === payload.de) ? payload.de : estado.current.ativa, payload.anonima || ANONIMA)
          : abrirAba(payload.url, false, undefined, undefined, payload.anonima || ANONIMA),
      ),
      // Pop-up sem clique bloqueado (popups.rs): o selo aparece na barra
      listen<{ id: string; url: string }>("popup-bloqueado", ({ payload }) =>
        setAbas((lista) =>
          lista.map((a) => (a.id === payload.id ? { ...a, popups: [...(a.popups ?? []).filter((u) => u !== payload.url), payload.url].slice(-10) } : a)),
        ),
      ),
      // Claude (claude.rs): estado, e os pedidos dele a esta barra (abrir, ativar, fechar, listar abas)
      listen<Cl.EstadoClaude>("claude-estado", ({ payload }) => setClaude(payload)),
      listen<{ pedido: number; url: string }>("claude-abrir", async ({ payload }) =>
        responderClaude(payload.pedido, await abrirParaClaude(payload.url).catch(() => null)),
      ),
      listen<{ pedido: number; id: string }>("claude-ativar", async ({ payload }) => {
        const tem = estado.current.abas.some((a) => a.id === payload.id);
        if (tem && estado.current.ativa !== payload.id) await ativar(payload.id, false);
        responderClaude(payload.pedido, tem);
      }),
      // Responde antes: fechar a ultima aba fecha a janela (e esta barra junto)
      listen<{ pedido: number; id: string }>("claude-fechar", ({ payload }) => {
        responderClaude(payload.pedido, { ultima: estado.current.abas.every((a) => a.id === payload.id) });
        fechar(payload.id);
      }),
      listen<{ pedido: number; ids: string[] | null }>("claude-abas", ({ payload }) =>
        responderClaude(
          payload.pedido,
          // Anonima nunca (mesmo arrastada para a janela do Claude)
          estado.current.abas
            .filter((a) => !a.anonima && (!payload.ids || payload.ids.includes(a.id)))
            .map((a) => ({ id: a.id, titulo: a.titulo, url: exibir(a.url) || a.url, ativa: a.id === estado.current.ativa, dormindo: !a.criada })),
        ),
      ),
      listen("claude-agindo", () => {
        setClaudeAgindo(true);
        clearTimeout(relogioClaude.current);
        relogioClaude.current = window.setTimeout(() => setClaudeAgindo(false), 1500);
      }),
      listen<B.Download>("download", ({ payload }) => setDownloads((l) => B.atualizar(l, payload))),
      listen<MenuPagina>("menu-pagina", ({ payload }) => setMenu({ x: payload.x, y: payload.y, pagina: payload })),
      listen<{ id: string; midia: Midia | null }>("midia", ({ payload }) => {
        if (payload.midia) ultimaMidia.current = payload.id;
        setMidias((m) => {
          const { [payload.id]: _, ...resto } = m;
          return payload.midia ? { ...resto, [payload.id]: payload.midia } : resto;
        });
      }),
      listen<Atalho>("atalho", ({ payload }) => executar(payload.acao, payload.id)),
      // Aba solta nesta janela, vinda de outra
      listen<{ aba: Aba; x: number; y: number }>("receber-aba", ({ payload }) => receber(payload.aba, payload.x, payload.y)),
      // Outra janela fechou: a sessao dela sai (a da ultima fica); a principal pode ter mudado
      // Fechada pela pessoa, vai para a lista do Ctrl+Shift+T
      listen<{ rotulo: string; principal: string; reabrir: boolean }>("janela-fechou", ({ payload }) => {
        const sou = payload.principal === estaBarra.label;
        setPrincipal(sou);
        if (!sou || ANONIMA) return;
        const chave = J.chaveDaSessao(payload.rotulo);
        const gravada = localStorage.getItem(chave);
        if (payload.reabrir && gravada) {
          try {
            const lista = J.guardarFechada(janelasFechadas(), JSON.parse(gravada), Date.now());
            localStorage.setItem(J.CHAVE_FECHADAS, JSON.stringify(lista));
          } catch {
            /* sessao estragada: nao volta */
          }
        }
        localStorage.removeItem(chave);
      }),
      // Paleta de outra janela escolheu uma aba desta
      listen<string>("ir-para-aba", ({ payload: id }) => estado.current.abas.some((a) => a.id === id) && ativar(id)),
      // Aba reaberta carregou e voltou a rolagem: a foto sai
      listen<string>("foto-pronta", ({ payload: id }) => tirarFoto(id)),
      // Lote de textos da pagina (traduzir.js): a barra pede ao tradutor e devolve para a aba
      listen<{ id: string; lote: number; textos: string[] }>("traduzir", async ({ payload: { id, lote, textos } }) => {
        const r = await vezDoTradutor(() => T.traduzirTextos(textos, IDIOMA));
        if (!r) return; // tradutor fora do ar: esse trecho fica no original
        const aba = estado.current.abas.find((a) => a.id === id);
        if (r.idioma && aba && aba.idiomaOriginal !== r.idioma) mudar(id, { idiomaOriginal: r.idioma });
        invoke("traducao", { id, lote, textos: r.textos }).catch(() => {});
      }),
      // Clique na outra metade da tela dividida: a barra passa a ser dela (as duas ja estao na tela)
      listen<string>("aba-focada", ({ payload: id }) => {
        const { ativa, divisao } = estado.current;
        if (id === ativa || !divisao || ![divisao.esquerda, divisao.direita].includes(id)) return;
        if (estado.current.busca.aberta) fecharBusca(false);
        anterior.current = ativa;
        estado.current.ativa = id;
        setAtiva(id);
        setEditando(false);
        setOmni(null);
      }),
      listen<{ id: string; atual: number; total: number }>("busca", ({ payload }) => {
        if (payload.id === estado.current.ativa)
          setBusca((b) => ({ ...b, atual: payload.atual, total: payload.total }));
      }),
      listen<PedidoSalvar>("senha-capturada", ({ payload }) => setPedido(payload)),
      listen<PedidoEndereco>("endereco-capturado", ({ payload }) => setPedidoEndereco(payload)),
      listen<{ site: string; titulo?: string | null; favicon?: string | null }>("painel-lateral", ({ payload: p }) => {
        setInfoPainel((m) => ({ ...m, [p.site]: { ...m[p.site], ...(p.titulo ? { titulo: p.titulo } : {}), ...(p.favicon ? { favicon: p.favicon } : {}) } }));
        // O icone fica para o site, como o das abas (a coluna mostra na proxima vez que abrir)
        if (p.favicon) {
          const antes = Fi.ler(localStorage.getItem(Fi.CHAVE_FAVICONS));
          const depois = Fi.guardar(antes, p.site, p.favicon);
          if (depois !== antes) {
            localStorage.setItem(Fi.CHAVE_FAVICONS, JSON.stringify(depois));
            setFavicons(depois);
          }
        }
      }),
      listen<Pm.PedidoPermissao>("permissao", ({ payload }) => {
        if (Pm.ehTipo(payload.tipo)) setPermissoes((l) => [...l, payload]);
      }),
      janela.onResized(async () => setMaximizada(await janela.isMaximized())),
    ];
    janela.isMaximized().then(setMaximizada);

    // Mesmos atalhos com o foco na propria barra: os do navegador (fixos) e a tabela (teclas.ts)
    function teclado(e: KeyboardEvent) {
      const k = e.key.toLowerCase();
      let acao = "";
      if (e.ctrlKey && (k === "=" || k === "+")) acao = "zoom+";
      else if (e.ctrlKey && k === "-") acao = "zoom-";
      else if (e.ctrlKey && k === "0") acao = "zoom0";
      else if (e.key === "F5" || (e.ctrlKey && !e.shiftKey && k === "r")) acao = "recarregar";
      else if (e.ctrlKey && !e.shiftKey && k === "p") acao = "imprimir";
      else if (e.ctrlKey && !e.shiftKey && k === "s") acao = "salvar-pagina";
      else if (e.altKey && e.key === "ArrowLeft") acao = "voltar";
      else if (e.altKey && e.key === "ArrowRight") acao = "avancar";
      else acao = K.acaoDaTecla(K.teclaDoEvento(e), tabelaTeclas.current) ?? "";
      if (!acao) return;
      e.preventDefault();
      executar(acao);
    }
    window.addEventListener("keydown", teclado);
    const redimensionou = () => setLargura(window.innerWidth);
    window.addEventListener("resize", redimensionou);
    const temaWindows = matchMedia("(prefers-color-scheme: dark)");
    const mudouTema = () => setSistemaEscuro(temaWindows.matches);
    temaWindows.addEventListener("change", mudouTema);
    // Clicou fora da barra (na pagina): fecha o menu de senhas e o do botao direito
    const fecharMenu = () => {
      setMenuSenhas(false);
      setMenu(null);
    };
    window.addEventListener("blur", fecharMenu);
    // Paginas do app (mesma origem) e as barras das outras janelas gravam: nova aba (favoritos),
    // Configuracoes, espacos e downloads. Os pedidos das paginas, so a barra principal atende.
    const mudouGravado = (e: StorageEvent) => {
      const atende = !ANONIMA && ehPrincipal.current;
      if (e.key === "favoritos") setFavoritos(F.ler());
      else if (e.key === C.CHAVE) setConfig(C.ler(e.newValue));
      else if (e.key === CHAVE_VERTICAL) setVertical(e.newValue === "1");
      else if (e.key === CHAVE_BARRA_FAVORITOS) setBarraFav(e.newValue === "1");
      else if (e.key === CHAVE_RECOLHIDA) setRecolhida(e.newValue === "1");
      else if (e.key === C.PEDIDO_SENHAS && e.newValue && atende) invoke("abrir_senhas");
      else if (e.key === C.PEDIDO_ENDERECOS && e.newValue && atende) invoke("abrir_enderecos");
      else if (e.key === Fi.CHAVE_FAVICONS) setFavicons(Fi.ler(e.newValue));
      // Zoom de um site mudou noutra janela: as abas dele aqui acompanham
      else if (e.key === Z.CHAVE_ZOOM && !ANONIMA) {
        const zooms = Z.lerZooms(e.newValue);
        for (const a of estado.current.abas)
          if (a.criada && !a.anonima) aplicarZoom(a.id, Z.zoomDoSite(zooms, enderecoDaAba.current.get(a.id) ?? a.url, zoomPadrao.current));
      }
      else if (e.key === CHAVE_ESPACOS && !ANONIMA) setEspacos(E.ler(e.newValue));
      else if (e.key === G.CHAVE_SALVOS && !ANONIMA) setSalvos(G.lerSalvos(e.newValue));
      else if (e.key === Pl.CHAVE && !ANONIMA) setSitesPainel(Pl.ler(e.newValue));
      else if (e.key === Ld.CHAVE && !ANONIMA) setParaLer(Ld.ler(e.newValue));
      else if (e.key === Ar.CHAVE && !ANONIMA) setArquivadas(Ar.ler(e.newValue));
      // Lista de downloads limpa noutra janela (as outras recebem os mesmos downloads)
      else if (e.key === B.CHAVE && !ANONIMA) {
        const ficam = new Set(B.ler(e.newValue).map((d) => d.id));
        setDownloads((l) => {
          const r = l.filter((d) => ficam.has(d.id) || d.estado === "baixando" || d.anonima);
          return r.length === l.length ? l : r;
        });
      } else if (e.key === S.CHAVE_ABAS && !ehPrincipal.current) setAbasRemotas(S.lerAbasDeOutros());
      else if (e.key === X.PEDIDO && atende) atenderExtensoes(X.lerPedido(e.newValue)).then(setExtensoes);
      else if (e.key === P.PEDIDO_PADRAO && atende) atenderPadrao(P.lerPedidoPadrao(e.newValue));
      else if (e.key === Ap.PEDIDO_APPS && atende) atenderApps(Ap.lerPedidoApps(e.newValue));
      else if (e.key === C.PEDIDO_REABRIR && e.newValue && atende) invoke("reiniciar_kestrel");
      else if (e.key === L.PEDIDO_LIMPEZA && atende) atenderLimpeza(L.lerPedidoLimpeza(e.newValue));
      else if (e.key === Pm.PEDIDO_PERMISSOES && atende) atenderPermissoes(Pm.lerPedidoLista(e.newValue));
      // A barra gravou os favoritos ela mesma: o evento storage nao chega aqui, entao rele
      else if (e.key === Im.PEDIDO_IMPORTAR && atende) atenderImportacao(Im.lerPedidoImportar(e.newValue)).then(() => setFavoritos(F.ler()));
    };
    window.addEventListener("storage", mudouGravado);

    invoke<boolean>("sou_principal").then(setPrincipal, () => setPrincipal(true));
    // O que esta janela abre (janelas.rs dados_da_janela)
    type Dados = { inicial?: boolean; sessao?: Sessao; abas?: Aba[]; ativa?: string; claude?: { pedido: number; url: string } };
    // So uma vez por pagina (a recarga do codigo no desenvolvimento roda este efeito de novo)
    const jaAbriu = pagina.kestrelAbriu;
    pagina.kestrelAbriu = true;
    if (!jaAbriu) invoke<Dados>("dados_da_janela")
      .catch((): Dados => ({ inicial: true }))
      .then(async (dados) => {
        // Janela do Claude (claude.rs): nasce com a primeira aba que ele pediu
        if (dados.claude) {
          setJanelaClaude(true);
          return responderClaude(dados.claude.pedido, await abrirParaClaude(dados.claude.url).catch(() => null));
        }
        if (dados.abas?.length) return adotar(dados.abas, dados.ativa); // aba arrastada de outra janela
        if (dados.sessao?.abas?.length) return restaurar(dados.sessao, false); // janela da sessao anterior
        if (!dados.inicial) return abrirAba(URL_NOVA_ABA, true); // Ctrl+N
        // Abriu o navegador: a primeira janela reabre a sessao, e depois as outras janelas dela.
        // As chaves das outras saem (cada janela reaberta grava a dela de novo).
        const sessoes = ANONIMA ? [] : lerSessoes();
        if (!ANONIMA) for (const c of J.chavesDeSessao(Object.keys(localStorage))) if (c !== CHAVE_SESSAO) localStorage.removeItem(c);
        if (!ANONIMA) localStorage.removeItem(J.CHAVE_FECHADAS); // como as abas fechadas, so valem nesta vez
        const [sessao, ...outras] = config.restaurar ? sessoes : [];
        let restaurada: Promise<unknown> = Promise.resolve();
        if (sessao) restaurada = restaurar(sessao, true, outras);
        else if (!ANONIMA) void invoke("fotos_da_sessao", { abas: [] }).catch(() => {}); // sem sessao: nenhuma foto serve
        // Link de outro programa ou arquivo .html que abriu o navegador (padrao.rs): vira aba
        // nova; sem sessao e sem link, uma nova aba (depois da sessao: o link fica na frente)
        const urls = ANONIMA ? [] : await invoke<string[]>("enderecos_pendentes").catch(() => []);
        await restaurada;
        if (!sessao && !urls.length) return abrirAba(URL_NOVA_ABA);
        for (const u of urls) await abrirAba(u);
      });

    async function lerMemoria() {
      if (document.hidden) return;
      try {
        setMemoria(await invoke<Memoria>("memoria"));
      } catch {
        /* runtime antigo sem a API de processos: o painel some */
      }
    }
    const relogio = setInterval(lerMemoria, 5000);
    setTimeout(lerMemoria, 1500);

    return () => {
      clearInterval(relogio);
      window.removeEventListener("keydown", teclado);
      window.removeEventListener("resize", redimensionou);
      temaWindows.removeEventListener("change", mudouTema);
      window.removeEventListener("blur", fecharMenu);
      window.removeEventListener("storage", mudouGravado);
      desligar.forEach((p) => p.then((f) => f()));
    };
  }, []);

  // Sincronizacao entre computadores (sincronia.ts e sincronia.rs): uma rodada ao abrir, a cada
  // 2 minutos, logo depois de mudar um favorito e quando a janela Sincronizacao pede
  useEffect(() => {
    if (ANONIMA) return;
    // As outras janelas so mostram as abas dos outros computadores que a principal guardou
    if (!principal) return void setAbasRemotas(S.lerAbasDeOutros());
    let ligada = false;
    let logo = 0;
    // Abas desta janela e das outras (pela sessao que cada uma grava)
    const abasAbertas = () => [
      ...estado.current.abas,
      ...J.chavesDeSessao(Object.keys(localStorage))
        .filter((c) => c !== CHAVE_SESSAO)
        .flatMap((c) => {
          try {
            return (JSON.parse(localStorage.getItem(c) ?? "null") as Sessao | null)?.abas ?? [];
          } catch {
            return [];
          }
        }),
    ];
    const rodada = async () => {
      if (!ligada) return;
      try {
        const r = await S.rodar(S.abasParaSincronia(abasAbertas()));
        ligada = r.ligada;
        if (r.favoritos) setFavoritos(F.ler());
        if (r.listas) {
          setParaLer(Ld.ler(localStorage.getItem(Ld.CHAVE)));
          setSalvos(G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS)));
        }
        setAbasRemotas(r.abas);
      } catch (e) {
        console.warn("sincronização:", e);
      }
    };
    const emBreve = () => {
      clearTimeout(logo);
      logo = window.setTimeout(rodada, SINCRONIA_DEPOIS_DE_MUDAR);
    };
    sincronizarEmBreve.current = emBreve;
    const guardarEstado = (e: S.Estado) => {
      ligada = e.ligada;
      localStorage.setItem(S.CHAVE_ESTADO, JSON.stringify(e));
      if (!e.ligada) {
        S.esquecer();
        setAbasRemotas([]);
      }
    };
    invoke<S.Estado>("sincronia_estado")
      .then((e) => {
        guardarEstado(e);
        if (e.ligada) {
          setAbasRemotas(S.lerAbasDeOutros());
          window.setTimeout(rodada, 3000);
        }
      })
      .catch(() => {});
    const relogio = window.setInterval(rodada, SINCRONIA_A_CADA);
    // Paginas do app: favoritos mudaram (nova aba, Favoritos) ou Configuracoes pediu a janela
    const mudouGravado = (e: StorageEvent) => {
      if (e.key === "favoritos") emBreve();
      else if (e.key === S.PEDIDO_ABRIR && e.newValue) invoke("abrir_sincronia");
    };
    window.addEventListener("storage", mudouGravado);
    const desligar = [
      listen("sincronia-agora", () => {
        ligada = true;
        rodada();
      }),
      listen<S.Estado>("sincronia-estado", ({ payload }) => guardarEstado(payload)),
      // Senha salva ou apagada: logo
      listen("sincronia-mudou", emBreve),
    ];
    return () => {
      clearTimeout(logo);
      clearInterval(relogio);
      window.removeEventListener("storage", mudouGravado);
      desligar.forEach((p) => p.then((f) => f()));
      sincronizarEmBreve.current = () => {};
    };
  }, [principal]);

  useEffect(() => sincronizarEmBreve.current(), [favoritos]);
  // Lista de leitura e grupos salvos vao com os favoritos (tambem os mudados noutra janela)
  useEffect(() => sincronizarEmBreve.current(), [paraLer, salvos]);

  useEffect(() => {
    const nome = ANONIMA ? "Kestrel (anônima)" : "Kestrel";
    janela.setTitle(abaAtiva?.titulo ? `${abaAtiva.titulo} - ${nome}` : nome);
  }, [abaAtiva?.titulo]);

  // Grava a sessao so quando muda o que importa (nao a cada evento de carregamento)
  // Aba anonima nao entra na sessao (fechou, sumiu)
  const guardadas = abas.filter((a) => !a.anonima);
  const gruposDaSessao = G.salvar(grupos, guardadas);
  const sessaoJson = JSON.stringify({
    abas: guardadas.map((a, i) => ({
      id: a.id,
      url: a.url,
      titulo: a.titulo,
      favicon: a.favicon,
      g: gruposDaSessao.indices[i],
      e: a.espaco === E.PADRAO.id ? undefined : a.espaco,
      f: a.fixada ? 1 : undefined,
      u: a.usada,
    })),
    ativa: guardadas.findIndex((a) => a.id === ativa),
    divisao: D.salvar(divisao, guardadas.map((a) => a.id)),
    grupos: gruposDaSessao.grupos,
  });
  useEffect(() => {
    // Sem abas = fechou a ultima: fica gravada a sessao de antes, com ela (volta ao reabrir, como no Chrome)
    // A janela do Claude nao volta na proxima vez (e dele, nao da pessoa)
    if (souDoClaude) localStorage.removeItem(CHAVE_SESSAO);
    else if (guardadas.length && !ANONIMA) localStorage.setItem(CHAVE_SESSAO, sessaoJson);
  }, [sessaoJson, souDoClaude]);
  // Abas sem uso vao para as arquivadas (arquivadas.ts): 1 minuto depois de abrir e a cada 5
  useEffect(() => {
    if (ANONIMA || souDoClaude || !config.arquivarHoras) return;
    const verificar = () => void arquivarParadas(config.arquivarHoras * 3_600_000).catch((e) => console.warn("arquivar:", e));
    const logo = setTimeout(verificar, 60_000);
    const relogio = setInterval(verificar, Ar.VERIFICAR_MS);
    return () => {
      clearTimeout(logo);
      clearInterval(relogio);
    };
  }, [config.arquivarHoras, souDoClaude]);
  // A pagina de Configuracoes mostra o estado do Claude (comando para conectar, conectado)
  useEffect(() => {
    if (claude && principal && !ANONIMA) localStorage.setItem(Cl.CHAVE_ESTADO, JSON.stringify(claude));
  }, [claude, principal]);

  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [!!menu]);

  const sugestoes = useMemo(() => (editando && omni ? montarSugestoes(omni) : []), [editando, omni]);
  const urlDaAba = abaAtiva?.url ?? "";
  const carregandoAba = !!abaAtiva?.carregando;

  // Contas do site da aba: o Rust descobre o site pela propria aba (a barra nao escolhe a origem)
  function lerContas() {
    if (!ativa || !abaAtiva?.criada) return setContas([]);
    invoke<ContaSite[]>("contas_do_site", { id: ativa }).then(setContas, () => setContas([]));
  }
  useEffect(lerContas, [ativa, urlDaAba, carregandoAba]);

  // Aba fechou ou saiu do site que pediu: o pedido vence (bloqueia so desta vez)
  useEffect(() => {
    const velhos = Pm.vencidos(permissoes, abas);
    if (!velhos.length) return;
    invoke("responder_permissao", { pedidos: velhos.map((p) => p.pedido), permitir: null });
    setPermissoes((l) => l.filter((p) => !velhos.includes(p)));
  }, [abas, permissoes]);

  // So um painel por vez abaixo da barra: paleta > sugestoes > menu de senhas > permissao > "Salvar senha?"
  const permissaoDaVez = Pm.daVez(permissoes, ativa);
  const mostrarPermissao = permissaoDaVez.length > 0 && !sugestoes.length && !menuSenhas && paleta === null;
  const mostrarPedido = !!pedido && pedido.id === ativa && !sugestoes.length && !menuSenhas && paleta === null && !mostrarPermissao;
  const mostrarPedidoEndereco =
    !!pedidoEndereco && pedidoEndereco.id === ativa && !mostrarPedido && !sugestoes.length && !menuSenhas && paleta === null && !mostrarPermissao;
  const mostrarPedidoApp = !!pedidoApp && pedidoApp.id === ativa && !mostrarPedido && !mostrarPedidoEndereco && !sugestoes.length && !menuSenhas && paleta === null;

  /** Permitir e bloquear ficam guardados no espaco; null fecha sem guardar */
  function responderPermissao(permitir: boolean | null) {
    const ids = permissaoDaVez.map((p) => p.pedido);
    setPermissoes((l) => l.filter((p) => !ids.includes(p.pedido)));
    invoke("responder_permissao", { pedidos: ids, permitir });
  }

  // Abas das outras janelas (pela sessao que cada uma grava), lidas quando a paleta abre
  const outrasJanelas = useMemo(
    () => (paleta === null || ANONIMA ? [] : J.outrasJanelas(Object.keys(localStorage), (c) => localStorage.getItem(c), janela.label)),
    [paleta === null],
  );
  const itensPaleta = useMemo(
    () =>
      paleta === null
        ? []
        : montarPaleta(
            paleta,
            [
              ...abas.filter((a) => a.id !== ativa).map((a) => ({ id: a.id, titulo: a.titulo, url: exibir(a.url) })),
              ...outrasJanelas.flatMap((o) => o.abas.map((a) => ({ id: a.id, titulo: a.titulo, url: exibir(a.url), janela: o.janela }))),
            ],
            favoritos,
            H.ler(),
            Date.now(),
            paletaAbas ? 50 : 9,
            abasRemotas.flatMap((o) => o.abas.map((a) => ({ ...a, onde: o.nome }))),
            paletaAbas,
            config.teclas,
          ),
    [paleta, paletaAbas, abas, ativa, favoritos, abasRemotas, outrasJanelas, config.teclas],
  );

  function abrirPaleta(soAbas = false) {
    if (estado.current.busca.aberta) fecharBusca(false);
    setMenuSenhas(false);
    setPaletaAbas(soAbas);
    setPaleta("");
    setSelPaleta(0);
    requestAnimationFrame(() => campoPaleta.current?.focus());
  }

  /** Ctrl+Shift+A (como no Chrome): com a coluna de abas aberta, o campo dela; senao a paleta
   *  so com as abas (desta e das outras janelas) */
  function buscarAbas() {
    const { vertical: v, recolhida: r } = estado.current;
    if (v && !r && campoBuscaAbas.current) {
      setPaleta(null);
      campoBuscaAbas.current.focus();
      campoBuscaAbas.current.select();
    } else abrirPaleta(true);
  }

  /** Aba escolhida na busca da coluna: vai para ela e a lista volta inteira */
  function irParaAchada(id: string | undefined) {
    setBuscaAbas("");
    setSelBuscaAbas(0);
    campoBuscaAbas.current?.blur();
    if (id) ativar(id);
    else mostrar(estado.current.ativa, true);
  }

  /** Esc devolve o foco para a pagina; clique fora so fecha */
  function fecharPaleta(focarPagina: boolean) {
    setPaleta(null);
    if (focarPagina) mostrar(estado.current.ativa, true);
  }

  function rodarItem(item: ItemPaleta | undefined) {
    if (!item) return;
    setPaleta(null);
    if (item.tipo === "aba" && item.janela) invoke("ir_para_aba", { janela: item.janela, id: item.alvo }).catch((e) => console.warn("ir para aba:", e));
    else if (item.tipo === "aba") ativar(item.alvo);
    else if (item.tipo === "acao") {
      // Essas acoes ja levam o foco para onde precisa (campo de busca, barra, outra aba)
      if (!["buscar", "buscar-abas", "nova-aba", "fechar-aba", "reabrir-aba", "historico", "favoritos", "capturar", "capturar-area", "capturar-inteira", "dividir", "imprimir", "salvar-pagina", "leitura", "info-site", "qr-code", "fechadas-recentes"].includes(item.alvo))
        mostrar(estado.current.ativa, true);
      executar(item.alvo);
    } else abrirAba(item.alvo);
  }

  async function responderPedido(salvar: boolean) {
    if (!pedido) return;
    setPedido(null);
    if (!pedido.salva) await invoke(salvar ? "salvar_pendente" : "descartar_pendente", { id: pedido.id });
    lerContas();
  }

  async function responderEndereco(salvar: boolean) {
    if (!pedidoEndereco) return;
    setPedidoEndereco(null);
    await invoke(salvar ? "salvar_endereco_pendente" : "descartar_endereco_pendente", { id: pedidoEndereco.id }).catch((e) =>
      console.warn("endereco:", e),
    );
  }

  // Lista aberta: a webview da barra cresce por cima da aba. Ela e transparente,
  // entao a pagina continua aparecendo em volta da lista.
  // A barra cobre a janela toda, recortada no formato dela (faixa de cima, coluna de abas e a
  // lista aberta); o resto da janela e da aba.
  useLayoutEffect(() => {
    const p = painel.current;
    // Foto da aba reaberta: a barra cobre a pagina inteira ate a foto sair
    const c = cartao.current;
    const extra = Math.max(
      p ? Math.ceil(p.offsetTop + p.offsetHeight - topo) + SOMBRA_PAINEL : 0,
      foto || abaAtiva?.travou || area ? innerHeight : 0,
      c ? Math.ceil(c.getBoundingClientRect().bottom - topo) + SOMBRA_PAINEL : 0,
    );
    const painelPx = abertoNoPainel ? larguraDoPainel : 0;
    const chave = `${topo}/${lateral}/${extra}/${direita}/${painelPx}/${abertoNoPainel}`;
    if (chave !== layout.current) {
      layout.current = chave;
      invoke("layout_barra", { topo, lateral, extra, direita, painel: painelPx, site: abertoNoPainel }).catch((e) => console.warn("layout:", e));
    }
  });

  // Menu do botao direito (aba, grupo) aberto perto do pe da janela: sobe ate caber, como no
  // Windows. Os dos botoes de cima ficam embaixo do botao e rolam.
  const [topoMenu, setTopoMenu] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = painel.current;
    if (!menu || !el || !(menu.aba || menu.grupo || menu.pagina)) return setTopoMenu(null);
    const cabe = Math.max(MARGEM_MENU, innerHeight - MARGEM_MENU - el.scrollHeight);
    // Botao direito na pagina, como no Windows: sem lugar embaixo, abre para cima do cursor
    if (menu.pagina) return setTopoMenu(menu.y + 2 > cabe ? Math.max(MARGEM_MENU, menu.y - el.scrollHeight - 2) : null);
    setTopoMenu(menu.y + 2 > cabe ? cabe : null);
  }, [menu]);

  // Barra de favoritos: os itens que passam da largura vao para o menu »
  useLayoutEffect(() => {
    const faixa = faixaFav.current;
    if (!faixa) return;
    const itens = [...faixa.querySelectorAll<HTMLElement>(".item-fav:not(.mais-fav)")];
    const limite = faixa.clientWidth - 34; // lugar do »
    const i = itens.findIndex((el) => el.offsetLeft + el.offsetWidth > limite);
    // Todos cabendo sem o », nao precisa dele
    const ultimo = itens[itens.length - 1];
    const todos = !ultimo || ultimo.offsetLeft + ultimo.offsetWidth <= faixa.clientWidth - 6;
    const n = todos ? Infinity : i < 0 ? itens.length : i;
    if (n !== cabem) setCabem(n);
  });

  // Clique em volta da lista cai na barra, nao na pagina: fecha o que estiver aberto
  function fecharPaineis() {
    setMenuSenhas(false);
    if (mostrarPedido) responderPedido(false);
    if (mostrarPedidoEndereco) responderEndereco(false);
    if (mostrarPedidoApp && pedidoApp.estado !== "instalando") setPedidoApp(null);
  }

  /** Instalar como aplicativo: o nome vem do site (manifesto ou titulo) e pode ser trocado */
  async function prepararApp(id: string) {
    try {
      const p = await invoke<{ url: string; titulo: string }>("preparar_app", { id });
      setPedidoApp({ id, url: p.url, titulo: p.titulo, estado: "nome" });
    } catch (e) {
      setPedidoApp({ id, url: "", titulo: "", estado: "feito", erro: String(e) });
    }
  }

  async function instalarApp(e: React.FormEvent) {
    e.preventDefault();
    const p = pedidoApp;
    if (!p || p.estado !== "nome" || !p.titulo.trim()) return;
    setPedidoApp({ ...p, estado: "instalando", erro: undefined });
    try {
      const a = await invoke<Ap.Aplicativo>("instalar_app", { id: p.id, titulo: p.titulo });
      setPedidoApp({ ...p, titulo: a.titulo, estado: "feito", appId: a.id });
      const lista = await invoke<Ap.Aplicativo[]>("listar_apps").catch(() => []);
      localStorage.setItem(Ap.LISTA_APPS, Ap.gravarListaApps({ lista }));
    } catch (erro) {
      setPedidoApp({ ...p, estado: "nome", erro: String(erro) });
    }
  }

  // A lista flutua alinhada ao campo de endereco
  const posicaoPainel = formulario.current
    ? { left: formulario.current.offsetLeft - 6, width: formulario.current.offsetWidth + 12 }
    : undefined;

  function irPara(url: string) {
    if (!url || !ativa) return;
    setEditando(false);
    setOmni(null);
    endereco.current?.blur();
    invoke("navegar", { id: ativa, url });
  }

  /** Aba nova sem ir para ela (clique do meio, Ctrl+clique), como no Chrome: logo depois da aba
   *  de onde veio (e das que ja abriram atras dela, na ordem dos cliques), no mesmo grupo.
   *  Favorito: so carrega quando for aberta. Link de pagina (`carregar`): a pagina ja abre,
   *  escondida (o titulo e o icone aparecem). */
  function abrirAtras(url: string, titulo: string, carregar = false, de = estado.current.ativa, anonima = ANONIMA) {
    const { abas } = estado.current;
    const origem = abas.find((a) => a.id === de);
    const seq = sequenciaAtras.current;
    const depoisDe = seq && seq.de === de && abas.some((a) => a.id === seq.ultima) ? seq.ultima : de;
    const aba = novaAba(url, {
      ...(carregar ? {} : { titulo, carregando: false, dormindo: true, criada: false }),
      espaco: origem?.espaco ?? espacoDaAtiva(),
      anonima,
      grupo: origem && !origem.fixada ? origem.grupo : undefined,
    });
    const i = abas.findIndex((a) => a.id === depoisDe);
    const lista = G.juntar(i < 0 ? [...abas, aba] : [...abas.slice(0, i + 1), aba, ...abas.slice(i + 1)]);
    estado.current.abas = lista;
    setAbas(lista);
    sequenciaAtras.current = { de, ultima: aba.id };
    if (carregar) invoke("nova_aba", { id: aba.id, url, espaco: aba.espaco, anonima, atras: true }).catch((e) => console.warn("aba atras:", e));
  }

  /** Favorito da barra: abre na aba atual; com Ctrl ou o botao do meio, numa aba atras */
  function abrirFavorito(f: F.Favorito, e: React.MouseEvent) {
    setMenu(null);
    if (e.ctrlKey || e.button === 1) abrirAtras(f.url, f.titulo);
    else irPara(f.url);
  }

  function enviarEndereco(e: React.FormEvent) {
    e.preventDefault();
    escolherSugestao(sugestoes[selecionada]);
  }

  /** Linha da lista da barra (ou Enter sem lista): abre o endereco; numa aba aberta, vai para ela.
   *  A conta poe o resultado no campo, selecionado (para copiar ou continuar a conta). */
  function escolherSugestao(s: Sugestao | undefined) {
    if (s?.tipo === "conta") {
      setTexto(s.titulo.replace(/^=\s*/, ""));
      setOmni(null);
      requestAnimationFrame(() => endereco.current?.select());
      return;
    }
    if (s?.tipo !== "aba" || !s.id) return irPara(s?.url ?? resolverEndereco(texto));
    setEditando(false);
    setOmni(null);
    endereco.current?.blur();
    if (s.janela) invoke("ir_para_aba", { janela: s.janela, id: s.id }).catch((e) => console.warn("ir para aba:", e));
    else ativar(s.id);
  }

  /** Abas abertas que batem com o digitado na barra: desta janela (menos a ativa e as abas novas
   *  vazias) e das outras; a anonima nao mostra as das outras janelas */
  function abasParaSugerir(texto: string): AbaPaleta[] {
    if (texto.trim().length < 2) return [];
    const { abas, ativa } = estado.current;
    const daqui = abas.filter((a) => a.id !== ativa).map((a) => ({ id: a.id, titulo: a.titulo, url: exibir(a.url) }));
    const deFora = ANONIMA
      ? []
      : J.outrasJanelas(Object.keys(localStorage), (c) => localStorage.getItem(c), janela.label).flatMap((o) =>
          o.abas.map((a) => ({ id: a.id, titulo: a.titulo, url: exibir(a.url), janela: o.janela })),
        );
    return filtrarAbas(texto, [...daqui, ...deFora].filter((a) => a.url)).slice(0, ABAS_NA_BARRA);
  }

  /** Sugestoes do buscador (sugestoes.rs) para o que esta na barra. Chegam depois e so valem se o
   *  texto ainda for o mesmo. Nao pede na janela ou aba anonima, nem para endereco, atalho de
   *  busca ou conta. */
  function pedirSugestoes(texto: string) {
    const p = pedidoBusca.current;
    clearTimeout(p.timer);
    const vez = ++p.vez;
    const t = texto.trim();
    const anonima = ANONIMA || !!estado.current.abas.find((a) => a.id === estado.current.ativa)?.anonima;
    if (!config.sugestoesBusca || anonima || !t || t.length > 120 || pareceEndereco(t) || atalhoDoTexto(t) || calcular(t, navigator.language)) return;
    p.timer = window.setTimeout(() => {
      invoke<string[]>("sugestoes_da_busca", { motor: config.busca, texto: t, idioma: navigator.language }).then(
        (buscas) => vez === pedidoBusca.current.vez && setOmni((o) => (o && o.digitado.trim() === t ? { ...o, buscas } : o)),
        () => {},
      );
    }, 120);
  }

  function digitar(e: React.ChangeEvent<HTMLInputElement>) {
    const v = e.target.value;
    const apagando = (e.nativeEvent as InputEvent).inputType?.startsWith("delete");
    const hist = v.trim() ? H.sugerir(v, H.ler(), Date.now()) : [];
    // Completa no proprio campo como o Chrome; a parte completada fica selecionada
    const completar = apagando ? null : H.autocompletar(v, hist);
    // As sugestoes do buscador da letra anterior ficam enquanto as novas nao chegam (sem piscar)
    const comeco = v.trim().toLocaleLowerCase();
    const buscas = omni?.buscas?.filter((b) => b.toLocaleLowerCase().startsWith(comeco) && b.toLocaleLowerCase() !== comeco);
    setOmni(v.trim() ? { digitado: v, hist, fav: F.sugerir(v, favoritos), abas: abasParaSugerir(v), completar, buscas } : null);
    pedirSugestoes(v);
    setSelecionada(0);
    setTexto(completar ? completar.exibir : v);
    if (completar) requestAnimationFrame(() => endereco.current?.setSelectionRange(v.length, completar.exibir.length));
  }

  const urlAtual = exibir(abaAtiva?.url);
  const seguranca = Si.seguranca(urlAtual, certificados);
  const semBloqueioAqui = Si.liberado(config.semBloqueio, urlAtual);
  const mantidoAqui = Si.liberado(config.manterCookies, urlAtual);
  const popupsAqui = Si.liberado(config.popupsPermitidos, urlAtual);
  const ehFavorito = favoritos.some((f) => f.url === urlAtual);
  const zoom = abaAtiva?.zoom ?? 1;
  const paginaDaWeb = H.guardavel(urlAtual);
  const nuncaTraduzirAqui = Si.liberado(config.nuncaTraduzir, urlAtual);
  const ofereceTraduzir = paginaDaWeb && (!!abaAtiva?.traduzida || (!nuncaTraduzirAqui && T.ofereceTraduzir(abaAtiva?.idioma, IDIOMA)));
  // Extensoes: nunca na aba anonima
  const comExtensoes = !ANONIMA && !abaAtiva?.anonima;
  const idLoja = comExtensoes ? X.idDaLoja(urlAtual) : null;
  const daLojaInstalada = !!idLoja && extensoes.some((e) => e.id === idLoja);
  const situacaoLoja = idLoja ? instalando[idLoja] : undefined;

  async function instalarDaLoja(id: string) {
    setInstalando((s) => ({ ...s, [id]: "baixando" }));
    try {
      await invoke("instalar_da_loja", { id, aba: ativa });
      setExtensoes(await invoke<Extensao[]>("extensoes"));
      setInstalando(({ [id]: _, ...resto }) => resto);
    } catch (e) {
      setInstalando((s) => ({ ...s, [id]: String(e) }));
    }
  }

  /** Painel da extensao embaixo do botao dela (painel.rs); clicar de novo fecha */
  function abrirPainel(e: Extensao, botao: HTMLElement) {
    const r = botao.getBoundingClientRect();
    const pagina = { aba: ativa, titulo: abaAtiva?.titulo ?? "" };
    invoke("abrir_painel", { url: e.painel, espaco: espacoAtual, direita: r.right, topo: r.bottom + 4, ...pagina }).catch(() => {});
  }
  const dormindo = abas.filter((a) => a.dormindo).length;
  const lateral = vertical ? (recolhida ? LARGURA_RECOLHIDA : LARGURA_LATERAL) : 0;
  // Painel lateral: a coluna de icones e, com um site aberto, o painel (a aba fica com o resto)
  const comPainel = config.painelLateral && !ANONIMA;
  const abertoNoPainel = comPainel && siteAberto && sitesPainel.some((s) => s.url === siteAberto) ? siteAberto : null;
  const larguraDoPainel = Pl.larguraValida(larguraPainel, largura);
  const direita = comPainel ? Pl.FAIXA + (abertoNoPainel ? larguraDoPainel : 0) : 0;
  // As duas abas da tela dividida, quando ela esta aparecendo
  const naTela = divisao && [divisao.esquerda, divisao.direita].includes(ativa) ? [divisao.esquerda, divisao.direita] : [];

  /** Linha de baixo da previa da aba */
  function estadoDaAba(a: Aba) {
    const partes: string[] = [];
    if (a.fixada) partes.push("Fixada (o Ctrl+W não fecha)");
    if (a.mudo) partes.push("Som desligado");
    if (a.recarregarCada) partes.push(`Recarrega a cada ${nomeDoTempo(a.recarregarCada)}`);
    if (!a.criada) partes.push("Memória liberada: volta na hora, pela foto");
    else if (a.dormindo) partes.push("Dormindo");
    else if (memoria?.abas[a.id]) partes.push(`Memória: ${mb(memoria.abas[a.id])}`);
    return partes.join(" · ");
  }

  // ---------- painel lateral ----------

  function gravarSitesPainel(lista: Pl.SitePainel[]) {
    localStorage.setItem(Pl.CHAVE, JSON.stringify(lista));
    setSitesPainel(lista);
  }

  /** Fixa o site no painel e ja abre */
  function fixarNoPainel(site: Pl.SitePainel) {
    const url = Pl.endereco(site.url);
    if (!url) return;
    gravarSitesPainel(Pl.adicionar(Pl.ler(localStorage.getItem(Pl.CHAVE)), site));
    setSiteAberto(url);
    setMenu(null);
  }

  function tirarDoPainel(url: string) {
    gravarSitesPainel(Pl.tirar(Pl.ler(localStorage.getItem(Pl.CHAVE)), url));
    if (siteAberto === url) setSiteAberto(null);
    invoke("painel_tirar", { site: url }).catch((e) => console.warn("painel:", e));
    setMenu(null);
  }

  async function painelNumaAba(url: string) {
    const agora = await invoke<string>("painel_endereco", { site: url }).catch(() => url);
    setMenu(null);
    abrirAba(agora);
  }

  /** Nome fixado (o da sugestao ou o da pagina na hora de fixar) */
  const tituloNoPainel = (s: Pl.SitePainel) => s.titulo || infoPainel[s.url]?.titulo || Pl.nomeDoSite(s.url);
  const iconeNoPainel = (url: string, tamanho = 18) => {
    const icone = infoPainel[url]?.favicon ?? Fi.doSite(favicons, url);
    return icone ? (
      <img src={icone} alt="" width={tamanho} height={tamanho} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
    ) : (
      <I.Globo />
    );
  };

  /** Coluna de icones na direita e, com um site aberto, o cabecalho e a alca do painel */
  function painelLateral() {
    const aberto = sitesPainel.find((s) => s.url === abertoNoPainel);
    return (
      <>
        <nav className="faixa-painel" style={{ top: topo }} aria-label="Painel lateral">
          {sitesPainel.map((s) => (
            <button
              key={s.url}
              className={"site-painel" + (s.url === abertoNoPainel ? " ativo" : "")}
              title={tituloNoPainel(s)}
              aria-pressed={s.url === abertoNoPainel}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setSiteAberto(s.url === abertoNoPainel ? null : s.url)}
              onContextMenu={(e) => {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left - 244, y: r.top - 2, painelSite: s.url });
              }}
            >
              {iconeNoPainel(s.url)}
            </button>
          ))}
          <button
            className="site-painel mais"
            title="Adicionar um site ao painel"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.left - 244, y: r.top - 2, painelAdicionar: true });
            }}
          >
            <I.Mais />
          </button>
        </nav>
        {aberto && (
          <>
            <div className="cabecalho-painel" style={{ top: topo, right: Pl.FAIXA, width: larguraDoPainel }}>
              <span className="icone-painel">{iconeNoPainel(aberto.url, 16)}</span>
              {/* O titulo da pagina agora ("(3) WhatsApp": mensagens novas) */}
              <span className="titulo-painel" title={aberto.url}>
                {infoPainel[aberto.url]?.titulo || tituloNoPainel(aberto)}
              </span>
              <button className="botao-painel" title="Recarregar" onClick={() => invoke("painel_recarregar", { site: aberto.url, inicio: false })}>
                <I.Recarregar />
              </button>
              <button className="botao-painel" title="Abrir numa aba" onClick={() => painelNumaAba(aberto.url)}>
                <I.Aba />
              </button>
              <button className="botao-painel" title="Fechar o painel (o site continua aberto)" onClick={() => setSiteAberto(null)}>
                <I.Fechar />
              </button>
            </div>
            <div
              className="alca-painel"
              style={{ top: topo, right: direita - 1 }}
              title="Arraste para mudar a largura"
              onPointerDown={(e) => e.button === 0 && e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) setLarguraPainel(Pl.larguraValida(window.innerWidth - Pl.FAIXA - e.clientX, window.innerWidth));
              }}
              onPointerUp={() => localStorage.setItem(Pl.CHAVE_LARGURA, String(larguraDoPainel))}
              onDoubleClick={() => (setLarguraPainel(Pl.LARGURA_PADRAO), localStorage.setItem(Pl.CHAVE_LARGURA, String(Pl.LARGURA_PADRAO)))}
            />
          </>
        )}
      </>
    );
  }

  function menuAdicionarAoPainel() {
    const fixados = new Set(sitesPainel.map((s) => s.url));
    const atual = abaAtiva && !abaAtiva.anonima ? Pl.endereco(abaAtiva.url) : null;
    const desta = atual && !fixados.has(atual) && /^https?:/.test(atual) ? atual : null;
    const sugestoes = Pl.SUGESTOES.filter((s) => !fixados.has(s.url));
    return (
      <>
        <div className="titulo-submenu">Adicionar ao painel</div>
        {desta && item("Esta página", () => fixarNoPainel({ url: desta, titulo: abaAtiva?.titulo ?? "" }), iconeFav(desta), Pl.nomeDoSite(desta))}
        {sugestoes.map((s) => (
          <Fragment key={s.url}>{item(s.titulo, () => fixarNoPainel(s), iconeFav(s.url))}</Fragment>
        ))}
        <form
          className="campo-painel"
          onSubmit={(e) => {
            e.preventDefault();
            const campo = e.currentTarget.elements.namedItem("site") as HTMLInputElement;
            const url = Pl.endereco(campo.value);
            if (url) fixarNoPainel({ url, titulo: "" });
            else campo.setCustomValidity("Digite um endereço, como web.whatsapp.com"), campo.reportValidity();
          }}
        >
          <input name="site" placeholder="Outro site (ex.: web.whatsapp.com)" spellCheck={false} autoComplete="off" onInput={(e) => e.currentTarget.setCustomValidity("")} />
        </form>
      </>
    );
  }

  function menuDoSiteDoPainel(url: string) {
    const s = sitesPainel.find((x) => x.url === url);
    if (!s) return null;
    const aberto = url === abertoNoPainel;
    return (
      <>
        <div className="titulo-submenu">{tituloNoPainel(s)}</div>
        {item(aberto ? "Fechar o painel" : "Abrir no painel", () => (setSiteAberto(aberto ? null : url), setMenu(null)), aberto ? <I.Fechar /> : <I.Lateral />)}
        {item("Abrir numa aba", () => painelNumaAba(url), <I.Aba />)}
        {item("Voltar à página inicial do site", () => (invoke("painel_recarregar", { site: url, inicio: true }).catch(() => {}), setMenu(null)), <I.Recarregar />)}
        {item("Tirar do painel", () => tirarDoPainel(url), <I.Lixeira />)}
      </>
    );
  }

  /** Previa da aba sob o mouse (previaEntrar) */
  function cartaoDaAba() {
    const a = previa && abas.find((x) => x.id === previa.id);
    if (!previa || !a) return null;
    let endereco = a.url;
    try {
      const u = new URL(a.url);
      endereco = u.origin === location.origin ? "Kestrel" : u.host;
    } catch {
      /* fica o texto */
    }
    const estadoTexto = estadoDaAba(a);
    // Nao passa da janela (a altura vem do CSS: com foto, ~240 px)
    const x = Math.max(8, Math.min(previa.x, innerWidth - LARGURA_PREVIA - 8));
    const y = Math.max(8, Math.min(previa.y, innerHeight - (previa.imagem ? 250 : 90)));
    return (
      <div className="previa-aba" ref={cartao} style={{ left: x, top: y }} aria-hidden="true">
        <div className="previa-titulo">{a.titulo || a.url}</div>
        <div className="previa-endereco">{endereco}</div>
        {previa.imagem && <img src={previa.imagem} alt="" />}
        {estadoTexto && <div className="previa-estado">{estadoTexto}</div>}
      </div>
    );
  }

  /** Atalho de agora da acao (a pessoa pode trocar nas Configuracoes) */
  const dica = (acao: string) => {
    const k = K.teclasDe(acao, config.teclas)[0];
    return k ? K.textoDaTecla(k) : undefined;
  };
  const item = (rotulo: React.ReactNode, acao: () => void, icone?: React.ReactNode, fim?: React.ReactNode) => (
    <div className="sugestao" onMouseDown={(e) => e.preventDefault()} onClick={acao}>
      <span className="icone-sugestao">{icone}</span>
      <span className="titulo-sugestao">{rotulo}</span>
      {fim && <span className="fim-menu">{fim}</span>}
    </div>
  );
  const bolinha = (g: { cor: G.Cor }) => <span className="bolinha-grupo" style={corDoGrupo(g)} />;
  const seletorCores = (atual: G.Cor, escolher: (c: G.Cor) => void, rotulo: string) => (
    <div className="cores-grupo" role="radiogroup" aria-label={rotulo}>
      {(Object.keys(G.CORES) as G.Cor[]).map((c) => (
        <button
          key={c}
          role="radio"
          aria-checked={atual === c}
          aria-label={c}
          title={c}
          className={"cor-grupo" + (atual === c ? " escolhida" : "")}
          style={{ background: G.CORES[c] }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => escolher(c)}
        />
      ))}
    </div>
  );
  // O que o Ctrl+Shift+T traz de volta (le na hora de montar o menu)
  const reabrir = !menu
    ? ""
    : J.reabreJanela(janelasFechadas(), fechadas.current[0]?.quando)
      ? "Reabrir janela fechada"
      : quantasFechadas > 0
        ? "Reabrir aba fechada"
        : "";
  const fecharMenuE = (f: () => unknown) => () => {
    setMenu(null);
    f();
  };

  /** Lista das paginas da aba no Voltar ou no Avancar (botao direito ou segurar) */
  async function abrirHistoricoDaAba(qual: "voltar" | "avancar", botao: HTMLElement) {
    const id = estado.current.ativa;
    const r = botao.getBoundingClientRect();
    setHistoricoAba(null);
    setMenu({ x: r.left, y: r.bottom + 2, historico: qual });
    try {
      const h = await invoke<{ atual: number; entradas: { id: number; url: string; titulo: string }[] }>("historico_da_aba", { id });
      setHistoricoAba({ id, ...h });
    } catch (e) {
      console.warn("historico da aba:", e);
      setMenu((m) => (m?.historico ? null : m));
    }
  }

  /** Botao direito e segurar no Voltar e no Avancar */
  const comHistorico = (qual: "voltar" | "avancar") => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      const botao = e.currentTarget;
      const s = segurando.current;
      s.abriu = false;
      clearTimeout(s.timer);
      s.timer = window.setTimeout(() => {
        s.abriu = true;
        abrirHistoricoDaAba(qual, botao);
      }, SEGURAR_MS);
    },
    onPointerUp: () => clearTimeout(segurando.current.timer),
    onPointerLeave: () => clearTimeout(segurando.current.timer),
    onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      abrirHistoricoDaAba(qual, e.currentTarget);
    },
    onClick: () => {
      if (segurando.current.abriu) return void (segurando.current.abriu = false);
      executar(qual);
    },
  });

  function menuHistorico(qual: "voltar" | "avancar") {
    const h = historicoAba;
    if (!h || h.id !== ativa) return <p className="texto-site">Carregando…</p>;
    const lado = qual === "voltar" ? h.entradas.slice(0, h.atual).reverse() : h.entradas.slice(h.atual + 1);
    const lista = lado.filter((e) => e.url && e.url !== "about:blank").slice(0, HISTORICO_NO_BOTAO);
    return (
      <>
        {lista.map((e) => (
          <div key={e.id} title={exibir(e.url) || e.titulo}>
            {item(
              e.titulo || H.urlCurta(exibir(e.url)) || "Nova aba",
              fecharMenuE(() => invoke("ir_no_historico", { id: h.id, entrada: e.id }).catch((x) => console.warn("ir no historico:", x))),
              exibir(e.url) ? iconeFav(e.url) : <I.Janela />,
            )}
          </div>
        ))}
        {!lista.length && <p className="texto-site">Nenhuma página {qual === "voltar" ? "antes" : "depois"} desta.</p>}
        <div className="linha-menu" />
        {item("Mostrar o histórico completo", fecharMenuE(() => abrirAba(URL_HISTORICO)), <I.Relogio />, dica("historico"))}
      </>
    );
  }

  /** Uma volta do "Recarregar a cada" da aba. Pagina fechada para liberar memoria ou que caiu:
   *  carrega de novo (escondida); escrevendo na pagina: pula a vez (navegacao.rs). */
  async function recarregarSozinha(id: string) {
    const a = estado.current.abas.find((x) => x.id === id);
    if (!a?.recarregarCada) return;
    if (!a.criada || a.travou) return recarregarAba(id);
    const r = await invoke<string>("recarregar_se_parada", { id }).catch((e) => (console.warn("recarregar a cada:", e), "erro"));
    if (r === "sem-pagina") recarregarAba(id);
  }

  /** Lista dos tempos do "Recarregar a cada" (dentro do menu da aba) */
  function menuRecarregarCada(id: string) {
    const aba = abas.find((a) => a.id === id);
    if (!aba) return null;
    const escolher = (seg?: number) =>
      fecharMenuE(() => {
        mudar(id, { recarregarCada: seg });
        // Pagina fechada para liberar memoria: ja abre, para comecar a contar
        if (seg && !aba.criada) recarregarAba(id);
      });
    return (
      <>
        {item(<>‹ Recarregar a cada</>, () => setMenu((m) => m && { ...m, recarregarCada: false }))}
        <div className="linha-menu" />
        {item("Não recarregar", escolher(undefined), !aba.recarregarCada ? <I.Marca /> : undefined)}
        {TEMPOS_RECARGA.map(([seg, nome]) => (
          <div key={seg}>{item(nome, escolher(seg), aba.recarregarCada === seg ? <I.Marca /> : undefined)}</div>
        ))}
      </>
    );
  }

  /** Fecha as abas repetidas do espaco da aba (repetidas.ts); cada uma entra no Ctrl+Shift+T */
  async function fecharRepetidas(id = estado.current.ativa) {
    const { abas, ativa } = estado.current;
    const espaco = abas.find((a) => a.id === id)?.espaco ?? espacoDaAtiva();
    for (const r of abasRepetidas(abas, espaco, ativa)) await fechar(r);
  }

  function menuDaAba(id: string) {
    if (menu?.recarregarCada) return menuRecarregarCada(id);
    const aba = abas.find((a) => a.id === id);
    if (!aba) return null;
    const fecharOutras = abasParaFechar(id, "outras").length > 0;
    const fecharDepois = abasParaFechar(id, "depois").length > 0;
    const repetidas = abasRepetidas(abas, aba.espaco, ativa).length;
    return (
      <>
        {item("Recarregar", fecharMenuE(() => recarregarAba(id)), <I.Recarregar />)}
        {item(
          "Recarregar a cada…",
          () => setMenu((m) => m && { ...m, recarregarCada: true }),
          <I.Relogio />,
          aba.recarregarCada ? <span className="tempo-recarga">{nomeDoTempo(aba.recarregarCada)} ›</span> : "›",
        )}
        {item("Duplicar", fecharMenuE(() => duplicar(id)), <I.Duplicar />)}
        {exibir(aba.url) && item("Copiar endereço", fecharMenuE(() => copiarEndereco(id)), <I.Link />)}
        {!ANONIMA && !aba.anonima && H.guardavel(exibir(aba.url) ?? "") && item("Ler depois", () => lerDepois(exibir(aba.url) ?? "", aba.titulo), <I.Livro />)}
        {claude?.ligado &&
          Cl.podeCompartilhar(aba.url, !!aba.anonima || ANONIMA, souDoClaude) &&
          item(
            claude.compartilhadas.includes(id) ? "Parar de compartilhar com o Claude" : "Compartilhar com o Claude",
            fecharMenuE(() => compartilharComClaude(id, !claude.compartilhadas.includes(id))),
            <I.Claude />,
          )}
        <div className="linha-menu" />
        {item(aba.fixada ? "Desafixar aba" : "Fixar aba", fecharMenuE(() => fixar(id)), <I.Alfinete />)}
        {item(aba.mudo ? "Ativar o som da aba" : "Silenciar aba", fecharMenuE(() => silenciar(id)), aba.mudo ? <I.Som /> : <I.Mudo />)}
        {/* Aba fixada fica fora dos grupos (desafixe para agrupar) */}
        {!aba.fixada && (
          <>
            <div className="linha-menu" />
            {item("Adicionar a um novo grupo", () => novoGrupo(id), <I.Mais />)}
            {grupos
              .filter((g) => g.id !== aba.grupo && abas.some((x) => x.grupo === g.id && x.espaco === aba.espaco))
              .map((g) => (
                <div key={g.id}>{item(<>Mover para {g.nome ? <b>{g.nome}</b> : "o grupo"}</>, fecharMenuE(() => agrupar([id], g.id)), bolinha(g))}</div>
              ))}
            {aba.grupo && item("Remover do grupo", fecharMenuE(() => agrupar([id], undefined)))}
          </>
        )}
        {espacos.length > 1 && <div className="linha-menu" />}
        {espacos
          .filter((e) => e.id !== aba.espaco)
          .map((e) => (
            <div key={e.id}>
              {item(<>Mover para o espaço <b>{e.nome}</b></>, fecharMenuE(() => moverParaEspaco(id, e.id)), bolinha(e))}
            </div>
          ))}
        <div className="linha-menu" />
        {abas.length > 1 && item("Mover para nova janela", fecharMenuE(() => moverParaJanela(id)), <I.Janela />)}
        {(ANONIMA ? [] : J.outrasJanelas(Object.keys(localStorage), (c) => localStorage.getItem(c), janela.label)).map((o) => (
          <div key={o.janela}>
            {item(<>Mover para a janela <b>{o.titulo}</b></>, fecharMenuE(() => moverParaJanela(id, o.janela)), <I.Janela />)}
          </div>
        ))}
        <div className="linha-menu" />
        {reabrir && item(reabrir, fecharMenuE(() => executar("reabrir-aba")), <I.Recarregar />)}
        {item("Fechar aba", fecharMenuE(() => fechar(id)), <I.Fechar />)}
        {fecharOutras && item("Fechar outras abas", fecharMenuE(() => fecharVarias(id, "outras")))}
        {fecharDepois && item(vertical ? "Fechar as abas abaixo" : "Fechar as abas à direita", fecharMenuE(() => fecharVarias(id, "depois")))}
        {repetidas > 0 && item(`Fechar abas repetidas (${repetidas})`, fecharMenuE(() => fecharRepetidas(id)), undefined, dica("fechar-repetidas"))}
      </>
    );
  }

  function menuDoGrupo(id: string) {
    const g = grupoDe(id);
    if (!g) return null;
    const ids = abas.filter((a) => a.grupo === id).map((a) => a.id);
    return (
      <>
        <input
          className="nome-grupo"
          autoFocus
          value={g.nome}
          placeholder="Nome do grupo"
          aria-label="Nome do grupo"
          spellCheck={false}
          maxLength={40}
          onChange={(e) => mudarGrupo(id, { nome: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && setMenu(null)}
        />
        {seletorCores(g.cor, (cor) => mudarGrupo(id, { cor }), "Cor do grupo")}
        <div className="linha-menu" />
        {item("Nova aba no grupo", fecharMenuE(() => abrirAba(URL_NOVA_ABA, true, id)), <I.Mais />)}
        {item("Desagrupar", fecharMenuE(() => agrupar(ids, undefined)))}
        {!ANONIMA && abas.some((a) => a.grupo === id && !a.anonima) &&
          item("Salvar e fechar o grupo", () => salvarEFecharGrupo(id), <I.Pasta />)}
        {item("Fechar grupo", () => fecharGrupo(id), <I.Fechar />)}
      </>
    );
  }

  /** Menu do botao de espaco: nome e cor do atual, trocar, criar, excluir */
  function menuDosEspacos() {
    const atual = espacos.find((e) => e.id === espacoAtual) ?? E.PADRAO;
    const abasDele = abas.filter((a) => a.espaco === atual.id).length;
    return (
      <>
        <input
          className="nome-grupo"
          value={atual.nome}
          placeholder="Nome do espaço"
          aria-label="Nome do espaço"
          spellCheck={false}
          maxLength={30}
          onChange={(e) => mudarEspaco(atual.id, { nome: e.target.value })}
          onBlur={(e) => !e.target.value.trim() && mudarEspaco(atual.id, { nome: "Espaço" })}
          onKeyDown={(e) => e.key === "Enter" && setMenu(null)}
        />
        {seletorCores(atual.cor, (cor) => mudarEspaco(atual.id, { cor }), "Cor do espaço")}
        <div className="linha-menu" />
        {espacos
          .filter((e) => e.id !== atual.id)
          .map((e) => (
            <div key={e.id}>{item(<>Ir para <b>{e.nome}</b></>, fecharMenuE(() => irParaEspaco(e.id)), bolinha(e))}</div>
          ))}
        {item("Novo espaço", novoEspaco, <I.Mais />)}
        {atual.id !== E.PADRAO.id &&
          item(
            confirmarExclusao
              ? `Clique de novo: fecha ${abasDele} aba(s) e apaga os logins deste espaço`
              : "Excluir este espaço",
            () => (confirmarExclusao ? excluirEspaco(atual.id) : setConfirmarExclusao(true)),
            <I.Fechar />,
          )}
      </>
    );
  }

  const iconeFav = (url: string) => {
    const icone = Fi.doSite(favicons, url);
    return icone ? <img src={icone} alt="" width={16} height={16} onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> : <I.Globo />;
  };
  const itemFav = (f: F.Favorito) => (
    <div
      key={f.url}
      className="sugestao"
      title={`${f.titulo}\n${f.url}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => abrirFavorito(f, e)}
      onAuxClick={(e) => e.button === 1 && abrirFavorito(f, e)}
    >
      <span className="icone-sugestao">{iconeFav(f.url)}</span>
      <span className="titulo-sugestao">{f.titulo || H.urlCurta(f.url)}</span>
    </div>
  );
  const itemPasta = (p: string) => (
    <div key={p}>{item(F.nomeDaPasta(p), () => setMenu((m) => m && { ...m, pasta: p, favs: false }), <I.Pasta />, "›")}</div>
  );

  /** Pasta da barra de favoritos: as pastas de dentro e os favoritos dela */
  function menuDaPasta(pasta: string) {
    const { pastas, favoritos: favs } = F.itensDaPasta(favoritos, pasta);
    const cima = F.pastaDeCima(pasta);
    return (
      <>
        {cima && item(<>‹ {F.nomeDaPasta(cima)}</>, () => setMenu((m) => m && { ...m, pasta: cima }))}
        {pastas.map(itemPasta)}
        {favs.map(itemFav)}
        {!pastas.length && !favs.length && <p className="vazio-menu">Pasta vazia</p>}
      </>
    );
  }

  /** Menu do botao de tres pontos (como no Chrome): o que nao precisa ficar na barra */
  /** Selo do Claude: o que ele pode usar aqui e como parar */
  function menuClaude() {
    const compartilhada = !!claude?.compartilhadas.includes(ativa);
    return (
      <>
        <p className="texto-menu-claude">
          {souDoClaude
            ? "O Claude trabalha nesta janela: abre sites, lê, clica e digita aqui, com os seus logins."
            : "Esta aba está compartilhada com o Claude: ele pode ler a página, clicar e digitar nela."}
          {claude?.conectados ? "" : " Nenhum Claude conectado agora."}
        </p>
        {compartilhada && item("Parar de compartilhar esta aba", fecharMenuE(() => compartilharComClaude(ativa, false)), <I.Fechar />)}
        {item("Desligar o Claude no Kestrel", fecharMenuE(() => gravarConfig({ claude: false })), <I.Claude />)}
        {item("Configurações do Claude", fecharMenuE(() => abrirConfiguracoes("secao-claude")), <I.Engrenagem />)}
      </>
    );
  }

  function menuPrincipal() {
    const ligado = (sim: boolean) => (sim ? <I.Marca /> : null);
    return (
      <>
        {item(ANONIMA ? "Nova aba anônima" : "Nova aba", fecharMenuE(() => executar("nova-aba")), <I.Mais />, dica("nova-aba"))}
        {reabrir && item(reabrir, fecharMenuE(() => executar("reabrir-aba")), <I.Recarregar />, dica("reabrir-aba"))}
        {reabrir && item("Fechadas recentemente", () => setMenu((m) => m && { ...m, principal: false, fechadas: true }), <I.Relogio />, "›")}
        {salvos.length > 0 && item("Grupos salvos", () => setMenu((m) => m && { ...m, principal: false, salvos: true }), <I.Pasta />, "›")}
        {!ANONIMA && item("Lista de leitura", () => setMenu((m) => m && { ...m, principal: false, paraLer: true }), <I.Livro />, <>{Ld.naoLidas(paraLer) || ""} ›</>)}
        {!ANONIMA && arquivadas.length > 0 && item("Abas arquivadas", () => setMenu((m) => m && { ...m, principal: false, arquivadas: true }), <I.Arquivo />, <>{arquivadas.length} ›</>)}
        {!ANONIMA && item("Nova aba anônima", fecharMenuE(() => executar("aba-anonima")), <I.Mascara />)}
        {item("Nova janela", fecharMenuE(() => executar("nova-janela")), <I.Janela />, dica("nova-janela"))}
        {item("Nova janela anônima", fecharMenuE(() => executar("janela-anonima")), <I.Mascara />, dica("janela-anonima"))}
        <div className="linha-menu" />
        {item("Histórico", fecharMenuE(() => executar("historico")), <I.Relogio />, dica("historico"))}
        {item("Favoritos", fecharMenuE(() => executar("favoritos")), <I.Estrela />, dica("favoritos"))}
        {item("Downloads", () => abrirDownloads(), <I.Baixar />, dica("downloads"))}
        {item("Senhas", fecharMenuE(() => executar("senhas")), <I.Chave />)}
        {!ANONIMA && item("Painel lateral", fecharMenuE(() => executar("painel-lateral")), <I.Lateral />, config.painelLateral ? <I.Marca /> : dica("painel-lateral"))}
        {!ANONIMA && item("Sincronização", fecharMenuE(() => executar("sincronia")), <I.Sincronia />)}
        <div className="linha-menu" />
        {item("Abas na lateral", fecharMenuE(() => executar("abas-laterais")), <I.Lateral />, ligado(vertical))}
        {vertical && item("Recolher a coluna de abas", fecharMenuE(() => executar("recolher-lateral")), <I.Recolher />, ligado(recolhida))}
        {item("Barra de favoritos", fecharMenuE(() => executar("barra-favoritos")), <I.Estrela />, barraFav ? <I.Marca /> : dica("barra-favoritos"))}
        {item("Dividir a tela", fecharMenuE(() => executar("dividir")), <I.Dividir />, ligado(naTela.length > 0))}
        {item("Buscar na página", fecharMenuE(() => executar("buscar")), <I.Lupa />, dica("buscar"))}
        {paginaDaWeb &&
          item(abaAtiva?.traduzida ? "Mostrar original" : "Traduzir para o " + T.nomeDoIdioma(IDIOMA, IDIOMA), fecharMenuE(() => executar("traduzir")), <I.Traduzir />)}
        <div className="linha-zoom">
          <span>Zoom</span>
          <button className="botao pequeno" title="Diminuir (Ctrl -)" aria-label="Diminuir o zoom" onClick={() => executar("zoom-")}>
            −
          </button>
          <button className="valor-zoom" title={`Voltar ao zoom padrão, ${Math.round(config.zoomPadrao * 100)}% (Ctrl+0)`} onClick={() => executar("zoom0")}>
            {Math.round(zoom * 100)}%
          </button>
          <button className="botao pequeno" title="Aumentar (Ctrl +)" aria-label="Aumentar o zoom" onClick={() => executar("zoom+")}>
            +
          </button>
        </div>
        <div className="linha-menu" />
        {memoria && (
          <div className="linha-memoria" title={dicaMemoria}>
            <span className="icone-sugestao">
              <I.Chip />
            </span>
            <span>Memória em uso</span>
            <b>{mb(memoria.totalMb)}</b>
          </div>
        )}
        {!ANONIMA && item("Limpar dados de navegação", fecharMenuE(() => executar("limpar-dados")), <I.Lixeira />, dica("limpar-dados"))}
        {!ANONIMA && item("Extensões", fecharMenuE(() => abrirConfiguracoes("secao-extensoes")), <I.Raio />)}
        {(abaAtiva?.legivel || abaAtiva?.lendo) &&
          item(abaAtiva.lendo ? "Sair do modo leitura" : "Modo leitura", fecharMenuE(() => executar("leitura")), <I.Livro />, dica("leitura"))}
        {(abaAtiva?.video || abaAtiva?.pip) &&
          item(abaAtiva.pip ? "Voltar o vídeo para a página" : "Picture-in-picture", fecharMenuE(() => executar("pip")), <I.Pip />)}
        {item("Capturar a parte visível", fecharMenuE(() => executar("capturar")), <I.Captura />, dica("capturar"))}
        {item("Capturar uma área", fecharMenuE(() => executar("capturar-area")), <I.Captura />, dica("capturar-area"))}
        {item("Capturar a página inteira", fecharMenuE(() => executar("capturar-inteira")), <I.Captura />, dica("capturar-inteira"))}
        {item("Imprimir…", fecharMenuE(() => executar("imprimir")), <I.Impressora />, "Ctrl+P")}
        {item("Salvar página como…", fecharMenuE(() => executar("salvar-pagina")), <I.Baixar />, "Ctrl+S")}
        {!ANONIMA && paginaDaWeb && item("Instalar como aplicativo…", fecharMenuE(() => executar("instalar-app")), <I.Instalar />, dica("instalar-app"))}
        {item("Gerenciador de tarefas", fecharMenuE(() => executar("tarefas")), <I.Chip />, dica("tarefas"))}
        {item("Ferramentas do desenvolvedor", fecharMenuE(() => executar("devtools")), <I.Codigo />, dica("devtools"))}
        {item("Configurações", fecharMenuE(() => executar("configuracoes")), <I.Engrenagem />)}
      </>
    );
  }

  /** Lista de downloads abaixo do botao de download (ou do de tres pontos, sem downloads) */
  // Menu do botao direito na pagina: o WebView2 espera a resposta. Fechou sem escolher (Esc,
  // clique fora, outro menu): avisa; o foco volta para a pagina se ficou solto na barra.
  const respondidos = useRef(new WeakSet<MenuPagina>());
  const paginaAberta = useRef<MenuPagina | null>(null);
  useEffect(() => {
    const antes = paginaAberta.current;
    paginaAberta.current = menu?.pagina ?? null;
    if (!antes || antes === menu?.pagina || respondidos.current.has(antes)) return;
    const focar = document.hasFocus() && (!document.activeElement || document.activeElement === document.body);
    invoke("escolher_no_menu", { id: antes.id, vez: antes.vez, comando: null, focar }).catch((e) => console.warn("menu da pagina:", e));
  }, [menu]);
  function escolherNoMenu(p: MenuPagina, comando: number | null, focar = true) {
    respondidos.current.add(p);
    setMenu(null);
    invoke("escolher_no_menu", { id: p.id, vez: p.vez, comando, focar }).catch((e) => console.warn("menu da pagina:", e));
  }

  function menuDaPagina(p: MenuPagina) {
    const { alvo } = p;
    const linhas: { chave: string; no: React.ReactNode }[] = [];
    const separar = (chave: string) => linhas.length && linhas.at(-1)!.chave.startsWith("sep") === false && linhas.push({ chave: "sep-" + chave, no: <div className="linha-menu" /> });
    const doKestrel = (chave: string, rotulo: React.ReactNode, f: () => void, icone: React.ReactNode, focar = true) =>
      linhas.push({ chave, no: item(rotulo, () => (escolherNoMenu(p, null, focar), f()), icone) });
    const link = alvo.link && /^(https?|file):/i.test(alvo.link) ? alvo.link : null;
    if (link) {
      doKestrel("link-aba", "Abrir link em nova aba", () => abrirAtras(link, "", true, p.id), <I.Aba />);
      if (!ANONIMA) doKestrel("link-anonima", "Abrir link em aba anônima", () => abrirAtras(link, "", true, p.id, true), <I.Mascara />);
      if (!ANONIMA && H.guardavel(link)) doKestrel("link-ler", "Ler o link depois", () => lerDepois(link, ""), <I.Livro />, false);
      separar("link");
    }
    if (alvo.tipo === "imagem" && alvo.fonte && /^(https?|data|blob):/i.test(alvo.fonte) && !alvo.fonte.startsWith("data:")) {
      const fonte = alvo.fonte;
      doKestrel("imagem-aba", "Abrir imagem em nova aba", () => abrirAtras(fonte, "", true, p.id), <I.Aba />);
      if (/^https?:/i.test(fonte))
        doKestrel("imagem-lens", "Pesquisar imagem no Google", () => abrirAba(`https://lens.google.com/uploadbyurl?url=${encodeURIComponent(fonte)}`), <I.Lupa />, false);
    }
    const selecao = alvo.selecao?.replace(/\s+/g, " ").trim();
    const pesquisar = () => {
      if (!selecao) return;
      const curto = selecao.length > 24 ? selecao.slice(0, 23) + "…" : selecao;
      doKestrel("pesquisar", `Pesquisar “${curto}” no ${nomeDaPesquisa()}`, () => abrirAba(urlDaPesquisa(selecao)), <I.Lupa />, false);
      doKestrel("traduzir", `Traduzir “${curto}”`, () => traduzirSelecao(selecao, p.x, p.y), <I.Traduzir />, false);
    };
    // Copiar o link: sem utm_, fbclid... (Configuracoes > Privacidade)
    const linkLimpo = config.limparLinks && link ? Si.limparLink(link) : null;
    let pesquisou = false;
    const nativo = (it: ItemNativo, chave: string, filho = false) => {
      if (NATIVOS_TROCADOS.has(it.nome) || ehDoEdge(it)) return;
      if (it.nome === "copyLinkLocation" && linkLimpo) return doKestrel(chave, it.rotulo, () => copiarTexto(linkLimpo), <I.Link />);
      if (it.tipo === "separador") return separar(chave);
      // "Mais ferramentas": os itens dele entram no menu mesmo
      if (it.tipo === "sub" && it.nome === "moreTools") return it.filhos.forEach((f, i) => nativo(f, `${chave}-${i}`, filho));
      if (it.tipo === "sub") {
        separar(chave + "-antes");
        linhas.push({ chave, no: <div className="titulo-submenu">{it.rotulo}</div> });
        it.filhos.forEach((f, i) => nativo(f, `${chave}-${i}`, true));
        return separar(chave + "-depois");
      }
      const Icone = ICONE_NATIVO[it.nome];
      linhas.push({
        chave,
        no: (
          <div
            className={"sugestao" + (it.ativo ? "" : " desativado") + (filho ? " filho-menu" : "")}
            aria-disabled={!it.ativo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={it.ativo ? () => escolherNoMenu(p, it.id) : undefined}
          >
            <span className="icone-sugestao">{Icone && <Icone />}</span>
            <span className="titulo-sugestao">{it.rotulo}</span>
            {(it.marcado || it.atalho) && <span className="fim-menu">{it.marcado ? <I.Marca /> : atalhoCurto(it.atalho)}</span>}
          </div>
        ),
      });
      // Como no Chrome: pesquisar o texto logo depois do Copiar
      if (it.nome === "copy" && !pesquisou) {
        pesquisar();
        pesquisou = true;
      }
    };
    p.itens.forEach((it, i) => nativo(it, String(i)));
    if (!pesquisou && selecao) {
      separar("fim");
      pesquisar();
    }
    while (linhas.length && linhas.at(-1)!.chave.startsWith("sep")) linhas.pop();
    return linhas.map((l) => <Fragment key={l.chave}>{l.no}</Fragment>);
  }

  /** Painel do site embaixo do cadeado (ou do comeco da barra, editando) */
  function abrirSite(comQr = false) {
    const url = exibir(estado.current.abas.find((a) => a.id === estado.current.ativa)?.url);
    if (!Si.seguranca(url, certificados)) return;
    const r = (botaoSite.current ?? formulario.current)?.getBoundingClientRect();
    const baixo = formulario.current?.getBoundingClientRect().bottom ?? r?.bottom ?? 0;
    if (!r) return;
    setMenu({ x: r.left - 4, y: baixo, site: true, qr: comQr });
    if (comQr) gerarQr(url);
  }

  function gerarQr(url: string) {
    if (qr?.url === url) return;
    invoke<string>("qr_code", { texto: url }).then((svg) => setQr({ url, svg }), (e) => console.warn("qr code:", e));
  }

  /** Liga ou desliga o bloqueio no site da aba; a pagina recarrega para valer (como no Brave) */
  async function alternarBloqueioNoSite() {
    const id = estado.current.ativa;
    const url = exibir(estado.current.abas.find((a) => a.id === id)?.url);
    const c = { ...C.ler(localStorage.getItem(C.CHAVE)), semBloqueio: Si.alternarSite(config.semBloqueio, url) };
    gravarConfig({ semBloqueio: c.semBloqueio });
    await invoke("configurar", argsConfigurar(c)).catch((e) => console.warn("configurar:", e));
    recarregarAba(id);
  }

  function menuDoSite() {
    if (!seguranca) return null;
    const [titulo, explicacao] = TEXTOS_SEGURANCA[seguranca];
    const web = seguranca !== "arquivo";
    const n = abaAtiva?.bloqueados ?? 0;
    return (
      <>
        <div className={"cabeca-site " + seguranca}>
          <span className="icone-site">{seguranca === "segura" ? <I.Cadeado /> : seguranca === "local" || seguranca === "arquivo" ? <I.Info /> : <I.Aviso />}</span>
          <span className="textos-site">
            <b>{titulo}</b>
            <span>{web ? Si.hostDoSite(urlAtual) : decodeURI(urlAtual.replace(/^file:\/+/i, ""))}</span>
          </span>
        </div>
        <p className="texto-site">{explicacao}</p>
        {web && (
          <>
            <div className="linha-menu" />
            {config.bloquear ? (
              <label className="chave-site">
                <span className="icone-sugestao">{semBloqueioAqui ? <I.EscudoDesligado /> : <I.Escudo />}</span>
                <span className="textos-site">
                  <span>Bloquear anúncios e rastreadores</span>
                  <small>{semBloqueioAqui ? "Desligado neste site" : n ? `${n} bloqueado${n > 1 ? "s" : ""} nesta página` : "Ligado neste site"}</small>
                </span>
                <input type="checkbox" role="switch" checked={!semBloqueioAqui} onChange={alternarBloqueioNoSite} />
              </label>
            ) : (
              <p className="texto-site">O bloqueio de anúncios está desligado nas Configurações.</p>
            )}
            {config.apagarCookies && !ANONIMA && !abaAtiva?.anonima && (
              <label className="chave-site">
                <span className="icone-sugestao">
                  <I.Cookie />
                </span>
                <span className="textos-site">
                  <span>Continuar conectado</span>
                  <small>{mantidoAqui ? "Os cookies ficam ao fechar" : "Os cookies saem ao fechar"}</small>
                </span>
                <input type="checkbox" role="switch" checked={mantidoAqui} onChange={() => gravarConfig({ manterCookies: Si.alternarSite(config.manterCookies, urlAtual) })} />
              </label>
            )}
            {config.bloquearPopups && popupsAqui && chavePopups()}
            {menu?.apagarSite ? (
              <>
                <div className="linha-menu" />
                <p className="texto-site">
                  Os cookies e os dados que <b>{Si.hostDoSite(urlAtual)}</b> guardou neste computador vão sair: você sai da conta nele e as preferências do site somem. A página recarrega.
                </p>
                <div className="botoes-traducao">
                  <button type="button" className="pedido-botao" onClick={() => setMenu((m) => m && { ...m, apagarSite: false })}>
                    Cancelar
                  </button>
                  <button type="button" className="pedido-botao perigo" onClick={apagarDadosDoSite}>
                    Apagar
                  </button>
                </div>
              </>
            ) : (
              item("Apagar os dados deste site", () => setMenu((m) => m && { ...m, apagarSite: true }), <I.Lixeira />)
            )}
          </>
        )}
        {seguranca !== "arquivo" && seguranca !== "local" && (
          <>
            <div className="linha-menu" />
            {menu?.qr ? (
              <div className="qr-site">
                {qr?.url === urlAtual ? (
                  <img src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.svg)} alt={"QR code de " + urlAtual} width={176} height={176} />
                ) : (
                  <span className="espera-qr" />
                )}
                <small>Aponte a câmera do celular para abrir esta página</small>
              </div>
            ) : (
              item("QR code da página", () => (setMenu((m) => m && { ...m, qr: true }), gerarQr(urlAtual)), <I.Qr />)
            )}
          </>
        )}
      </>
    );
  }

  /** Apaga cookies e dados do site da aba (limpeza.rs) e recarrega; o aviso diz quantos cookies */
  async function apagarDadosDoSite() {
    const id = estado.current.ativa;
    const host = Si.hostDoSite(exibir(estado.current.abas.find((a) => a.id === id)?.url)) ?? "";
    const r = (botaoSite.current ?? formulario.current)?.getBoundingClientRect();
    setMenu(null);
    let aviso: string;
    try {
      const n = await invoke<number>("apagar_dados_do_site", { id });
      aviso = `Dados de ${host} apagados${n ? ` (${n} cookie${n > 1 ? "s" : ""})` : ""}`;
      recarregarAba(id);
    } catch (e) {
      aviso = `Não deu para apagar: ${e}`;
    }
    if (r) setMenu({ x: r.left - 4, y: formulario.current?.getBoundingClientRect().bottom ?? r.bottom, aviso });
    setTimeout(() => setMenu((m) => (m?.aviso === aviso ? null : m)), 3000);
  }

  /** Chave "Pop-ups" do site (selo dos pop-ups e painel do site, quando permitidos) */
  function chavePopups() {
    return (
      <label className="chave-site">
        <span className="icone-sugestao">
          <I.PopupBloqueado />
        </span>
        <span className="textos-site">
          <span>Sempre permitir pop-ups neste site</span>
          <small>{popupsAqui ? "Abrem mesmo sem clique" : "Sem clique, ficam bloqueados"}</small>
        </span>
        <input type="checkbox" role="switch" checked={popupsAqui} onChange={() => gravarConfig({ popupsPermitidos: Si.alternarSite(config.popupsPermitidos, urlAtual) })} />
      </label>
    );
  }

  function abrirPopups() {
    const r = botaoPopups.current?.getBoundingClientRect();
    if (!r) return;
    setMenu({ x: r.right - LARGURA_SITE, y: formulario.current?.getBoundingClientRect().bottom ?? r.bottom, popups: true });
  }

  /** Abre o pop-up bloqueado numa aba nova na frente (do mesmo espaco e modo) e tira da lista; os
   *  outros continuam no selo da aba que pediu */
  function abrirPopupBloqueado(id: string, url: string) {
    const a = estado.current.abas.find((x) => x.id === id);
    if (!a) return;
    const resto = (a.popups ?? []).filter((u) => u !== url);
    mudar(id, { popups: resto.length ? resto : undefined });
    setMenu(null);
    abrirAba(url, false, a.fixada ? undefined : a.grupo, a.espaco, !!a.anonima || ANONIMA);
  }

  /** Selo dos pop-ups bloqueados: a lista para abrir assim mesmo e o "sempre permitir" */
  function menuPopups() {
    const id = estado.current.ativa;
    const lista = abaAtiva?.popups ?? [];
    return (
      <>
        <div className="cabeca-site popup">
          <span className="icone-site">
            <I.PopupBloqueado />
          </span>
          <span className="textos-site">
            <b>{lista.length > 1 ? `${lista.length} pop-ups bloqueados` : "Pop-up bloqueado"}</b>
            <span>{Si.hostDoSite(urlAtual)}</span>
          </span>
        </div>
        <p className="texto-site">
          {lista.length > 1 ? "O site tentou abrir estas páginas" : "O site tentou abrir esta página"} sem você clicar. Clique para abrir assim mesmo.
        </p>
        {lista.map((u) => (
          <div key={u} title={u}>
            {item(<span className="url-popup">{H.urlCurta(u) || u}</span>, () => abrirPopupBloqueado(id, u), <I.Janela />)}
          </div>
        ))}
        <div className="linha-menu" />
        {chavePopups()}
        {item("Configurações de pop-ups", fecharMenuE(() => abrirConfiguracoes("secao-popups")), <I.Engrenagem />)}
      </>
    );
  }

  /** Abas e janelas fechadas, a mais recente primeiro; clicar reabre aquela */
  function menuFechadas() {
    const itens = [
      ...fechadas.current.map((f) => ({ quando: f.quando ?? 0, aba: f })),
      ...janelasFechadas().map((j) => ({ quando: j.quando, janela: j })),
    ]
      .sort((a, b) => b.quando - a.quando)
      .slice(0, 15);
    const voltar = () => setMenu((m) => m && { ...m, fechadas: false, principal: true });
    return (
      <>
        {item(<>‹ Fechadas recentemente</>, voltar)}
        <div className="linha-menu" />
        {itens.map((x, i) => {
          if ("aba" in x && x.aba) {
            const f = x.aba;
            return <div key={"a" + i} title={f.url}>{item(f.titulo || H.urlCurta(f.url), fecharMenuE(() => reabrirFechada(f)), iconeFav(f.url))}</div>;
          }
          const s = ("janela" in x ? x.janela?.sessao : null) as { abas?: { titulo?: string; url?: string }[] } | null;
          const abasDela = Array.isArray(s?.abas) ? s.abas : [];
          const quando = x.quando;
          return (
            <div key={"j" + i} title={abasDela.map((a) => a.titulo || a.url).slice(0, 10).join("\n")}>
              {item(`Janela com ${abasDela.length} aba${abasDela.length === 1 ? "" : "s"}`, fecharMenuE(() => reabrirJanela(quando)), <I.Janela />)}
            </div>
          );
        })}
        {!itens.length && <p className="vazio-menu">Nenhuma aba fechada</p>}
      </>
    );
  }

  /** Lista de leitura: guardar a pagina atual, abrir (no modo leitura) e tirar */
  function menuParaLer(voltar: (() => void) | null) {
    const url = exibir(abaAtiva?.url);
    const daWeb = H.guardavel(url ?? "") && !abaAtiva?.anonima;
    return (
      <>
        {voltar && item(<>‹ Lista de leitura</>, voltar)}
        {voltar && <div className="linha-menu" />}
        {daWeb && url && !Ld.tem(paraLer, url) && item("Adicionar esta página", () => lerDepois(url, abaAtiva?.titulo ?? ""), <I.Mais />, dica("ler-depois"))}
        {daWeb && url && Ld.tem(paraLer, url) && item("Tirar esta página da lista", () => gravarParaLer((l) => Ld.tirar(l, url)), <I.Fechar />)}
        {daWeb && paraLer.length > 0 && <div className="linha-menu" />}
        {paraLer.map((p) => (
          <div key={p.url} className={"linha-salvo" + (p.lida ? " lida" : "")} title={`${p.titulo}\n${p.url}`}>
            {item(
              p.titulo || H.urlCurta(p.url),
              () => abrirParaLer(p),
              iconeFav(p.url),
              <button
                className="tirar-salvo"
                title="Tirar da lista"
                aria-label={"Tirar da lista: " + (p.titulo || p.url)}
                onClick={(e) => {
                  e.stopPropagation();
                  gravarParaLer((l) => Ld.tirar(l, p.url));
                }}
              >
                <I.Fechar />
              </button>,
            )}
          </div>
        ))}
        {!paraLer.length && <p className="vazio-menu">Nada para ler. Use “Ler depois” no menu da aba ou no botão direito de um link.</p>}
      </>
    );
  }

  /** Botao direito num botao da barra: tirar (ou manter, o de Downloads) e personalizar */
  function menuDoBotao(id: Bt.IdBotao) {
    const fixo = config.botoesBarra.includes(id);
    return (
      <>
        {item(fixo ? "Tirar da barra" : "Manter na barra", fecharMenuE(() => gravarConfig({ botoesBarra: Bt.comBotao(config.botoesBarra, id, !fixo) })), fixo ? <I.Fechar /> : <I.Alfinete />)}
        {item("Personalizar a barra…", fecharMenuE(() => abrirConfiguracoes("bloco-botoes")), <I.Engrenagem />)}
      </>
    );
  }

  /** Botao direito num botao da barra: o menu de tirar e personalizar */
  const menuDoBotaoEm = (id: Bt.IdBotao) => (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom, botao: id });
  };

  /** Botao fixado na barra (botoes.ts). Lista de leitura abre embaixo dele. */
  function botaoDaBarra(id: Bt.IdBotao) {
    const b = Bt.botao(id);
    if (!b || (ANONIMA && id === "lista-leitura")) return null;
    const icones: Record<string, ReactNode> = {
      inicio: <I.Casa />,
      historico: <I.Relogio />,
      favoritos: <I.Estrela />,
      "lista-leitura": <I.Livro />,
      capturar: <I.Captura />,
      dividir: <I.Dividir />,
      "janela-anonima": <I.Mascara />,
    };
    const ligado = (id === "dividir" && naTela.length > 0) || (id === "lista-leitura" && !!menu?.paraLer);
    return (
      <button
        key={id}
        className={"botao fraco botao-fixo" + (ligado ? " ligado" : "")}
        title={b.nome}
        aria-label={b.nome}
        data-botao={id}
        onClick={(e) => {
          if (id !== "lista-leitura") return void executar(b.acao);
          const r = e.currentTarget.getBoundingClientRect();
          setMenu(menu?.paraLer ? null : { x: r.right - 240, y: r.bottom, paraLer: true });
        }}
        onContextMenu={menuDoBotaoEm(id)}
      >
        {icones[id]}
      </button>
    );
  }

  /** Abas arquivadas por ficarem sem uso: clicar reabre; o X tira da lista */
  function menuArquivadas(voltar: (() => void) | null) {
    const dica = (x: Ar.Arquivada) => `${x.titulo}\n${x.url}\nArquivada ${Ar.haQuanto(x.quando, Date.now())}`;
    return (
      <>
        {voltar && item(<>‹ Abas arquivadas</>, voltar)}
        {voltar && <div className="linha-menu" />}
        <p className="texto-menu-arquivadas">
          {config.arquivarHoras
            ? `Abas sem uso por ${C.nomeDoPrazo(config.arquivarHoras)} fecham e ficam aqui.`
            : "Arquivar abas sem uso está desligado nas Configurações."}
        </p>
        {arquivadas.map((x) => (
          <div key={x.url} className="linha-salvo" title={dica(x)}>
            {item(
              x.titulo || H.urlCurta(x.url),
              () => abrirArquivada(x),
              x.favicon ? <img src={x.favicon} alt="" width={16} height={16} onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> : iconeFav(x.url),
              <button
                className="tirar-salvo"
                title="Tirar da lista"
                aria-label={"Tirar da lista: " + (x.titulo || x.url)}
                onClick={(e) => {
                  e.stopPropagation();
                  gravarArquivadas((l) => Ar.tirar(l, x.url));
                }}
              >
                <I.Fechar />
              </button>,
            )}
          </div>
        ))}
        {arquivadas.length > 0 && <div className="linha-menu" />}
        {arquivadas.length > 0 && item("Limpar a lista", () => gravarArquivadas(() => []), <I.Lixeira />)}
        {!arquivadas.length && <p className="vazio-menu">Nenhuma aba arquivada.</p>}
        {item("Configurar…", fecharMenuE(() => abrirConfiguracoes("bloco-arquivar")), <I.Engrenagem />)}
      </>
    );
  }

  /** Grupos salvos: clicar reabre; o X apaga sem abrir */
  function menuSalvos() {
    const voltar = () => setMenu((m) => m && { ...m, salvos: false, principal: true });
    return (
      <>
        {item(<>‹ Grupos salvos</>, voltar)}
        <div className="linha-menu" />
        {salvos.map((s) => (
          <div key={s.id} className="linha-salvo" title={s.abas.map((a) => a.titulo || a.url).slice(0, 12).join("\n")}>
            {item(
              G.nomeDoSalvo(s),
              () => abrirGrupoSalvo(s),
              bolinha(s),
              <>
                {s.abas.length} aba{s.abas.length === 1 ? "" : "s"}
                <button
                  className="tirar-salvo"
                  title="Apagar o grupo salvo"
                  aria-label={"Apagar o grupo salvo " + G.nomeDoSalvo(s)}
                  onClick={(e) => {
                    e.stopPropagation();
                    gravarSalvos(G.tirarSalvo(G.lerSalvos(localStorage.getItem(G.CHAVE_SALVOS)), s.id));
                  }}
                >
                  <I.Fechar />
                </button>
              </>,
            )}
          </div>
        ))}
        {!salvos.length && <p className="vazio-menu">Nenhum grupo salvo</p>}
      </>
    );
  }

  /** Texto selecionado traduzido (botao direito), no lugar do menu */
  function traduzirSelecao(original: string, x: number, y: number) {
    setMenu({ x, y, traducao: { original, texto: null } });
    T.traduzirTextos([original], IDIOMA).then((r) =>
      setMenu((m) =>
        m?.traducao?.original === original
          ? { ...m, traducao: { original, texto: r?.textos[0] ?? "", idioma: r?.idioma } }
          : m,
      ),
    );
  }

  function menuTraducao(t: NonNullable<Menu["traducao"]>) {
    const mesmo = !!t.idioma && t.idioma.split("-")[0] === IDIOMA;
    return (
      <div className="traducao-selecao">
        <p className="original-traducao">{t.original}</p>
        {t.texto === null ? (
          <p className="texto-traducao esperando">Traduzindo…</p>
        ) : t.texto ? (
          <p className="texto-traducao">{mesmo ? `O texto já está em ${T.nomeDoIdioma(IDIOMA, IDIOMA)}.` : t.texto}</p>
        ) : (
          <p className="texto-traducao">Não deu para falar com o tradutor. Tente de novo daqui a pouco.</p>
        )}
        <div className="rodape-traducao">
          <span title="Pelo Google Tradutor">{t.idioma && !mesmo ? `Do ${T.nomeDoIdioma(t.idioma, IDIOMA)}` : "Google Tradutor"}</span>
          {!!t.texto && !mesmo && (
            <button type="button" className="botao-texto" onClick={fecharMenuE(() => copiarTexto(t.texto ?? ""))}>
              Copiar
            </button>
          )}
          <button
            type="button"
            className="botao-texto"
            onClick={fecharMenuE(() => abrirAba(`https://translate.google.com/?sl=auto&tl=${IDIOMA}&text=${encodeURIComponent(t.original)}&op=translate`))}
          >
            Abrir no tradutor
          </button>
        </div>
      </div>
    );
  }

  /** Painel da traducao embaixo do selo (a traducao ja comecou se a pessoa clicou para traduzir) */
  function abrirTraducaoDaPagina() {
    const r = botaoTraduzir.current?.getBoundingClientRect();
    const baixo = formulario.current?.getBoundingClientRect().bottom ?? r?.bottom ?? 0;
    if (!r) return;
    setMenu({ x: r.right - LARGURA_SITE + 4, y: baixo, traduzirPagina: true });
  }

  function menuTraducaoDaPagina() {
    if (!abaAtiva) return null;
    const traduzida = !!abaAtiva.traduzida;
    // "Sempre traduzir" vale pelo idioma que a pagina declara (e por ele que o Rust decide)
    const idioma = (abaAtiva.idioma ?? "").split(/[-_]/)[0].toLowerCase();
    const deIdioma = abaAtiva.idiomaOriginal || abaAtiva.idioma || "";
    const sempre = !!idioma && config.sempreTraduzir.includes(idioma);
    const host = Si.hostDoSite(urlAtual);
    const id = abaAtiva.id;
    return (
      <>
        <div className="cabeca-site">
          <span className="icone-site">
            <I.Traduzir />
          </span>
          <span className="textos-site">
            <b>{traduzida ? "Página traduzida" : "Traduzir esta página?"}</b>
            <span title="Pelo Google Tradutor">
              {deIdioma ? `Do ${T.nomeDoIdioma(deIdioma, IDIOMA)} para o ` : "Para o "}
              {T.nomeDoIdioma(IDIOMA, IDIOMA)}
            </span>
          </span>
        </div>
        <div className="botoes-traducao">
          <button type="button" className={"pedido-botao" + (traduzida ? "" : " principal")} onClick={() => executar("traduzir", id)}>
            {traduzida ? "Mostrar original" : "Traduzir"}
          </button>
        </div>
        <div className="linha-menu" />
        {idioma && idioma !== IDIOMA && (
          <label className="chave-site">
            <span className="textos-site">
              <span>Sempre traduzir {T.nomeDoIdioma(idioma, IDIOMA)}</span>
              <small>{sempre ? "As páginas já abrem traduzidas" : "Traduz sozinho ao abrir"}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={sempre}
              onChange={() => {
                gravarConfig({ sempreTraduzir: sempre ? config.sempreTraduzir.filter((x) => x !== idioma) : [...config.sempreTraduzir, idioma].sort() });
                if (!sempre && !traduzida) executar("traduzir", id);
              }}
            />
          </label>
        )}
        {host && (
          <label className="chave-site">
            <span className="textos-site">
              <span>Nunca traduzir este site</span>
              <small>{host}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={nuncaTraduzirAqui}
              onChange={() => {
                gravarConfig({ nuncaTraduzir: Si.alternarSite(config.nuncaTraduzir, urlAtual) });
                if (nuncaTraduzirAqui) return;
                // O selo some neste site: a pagina volta ao original e o painel fecha
                if (traduzida) executar("traduzir", id);
                setMenu(null);
              }}
            />
          </label>
        )}
      </>
    );
  }

  /** Atalho e paleta: tocar ou pausar a midia que esta tocando (a da aba ativa antes); nada
   *  tocando, a ultima que mudou */
  function alternarMidia() {
    const { abas, ativa } = estado.current;
    const ids = abas.filter((a) => a.criada && midiasAgora.current[a.id]).map((a) => a.id);
    const tocando = ids.filter((id) => midiasAgora.current[id].tocando);
    const alvo = tocando.includes(ativa) ? ativa : (tocando[0] ?? (ultimaMidia.current && ids.includes(ultimaMidia.current) ? ultimaMidia.current : ids[0]));
    if (alvo) invoke("midia", { id: alvo, acao: "alternar" }).catch((e) => console.warn("midia:", e));
  }

  function abrirMidia() {
    const botao = botaoMidia.current;
    if (!botao) return;
    const r = botao.getBoundingClientRect();
    setMenu({ x: r.right - LARGURA_MIDIA, y: r.bottom, midia: true });
  }

  /** Painel do controle de midia: cada aba com midia, o titulo leva para a aba */
  function menuMidia() {
    return sessoesMidia.map(({ aba, m }) => (
      <div key={aba.id} className="item-midia">
        <button type="button" className="info-midia" title="Ir para a aba" onClick={fecharMenuE(() => ativar(aba.id))}>
          <span className="icone-midia">{aba.favicon ? <img src={aba.favicon} alt="" width={16} height={16} /> : <I.Globo />}</span>
          <span className="textos-midia">
            <span className="titulo-midia">{m.titulo || aba.titulo}</span>
            <span className="artista-midia">{m.artista || H.urlCurta(exibir(aba.url))}</span>
          </span>
        </button>
        <span className="botoes-midia">
          {m.anterior && (
            <button type="button" className="botao pequeno" title="Anterior" aria-label="Anterior" onClick={() => invoke("midia", { id: aba.id, acao: "anterior" })}>
              <I.Anterior />
            </button>
          )}
          <button type="button" className="botao tocar-midia" title={m.tocando ? "Pausar" : "Tocar"} aria-label={m.tocando ? "Pausar" : "Tocar"} onClick={() => invoke("midia", { id: aba.id, acao: "alternar" })}>
            {m.tocando ? <I.Pausar /> : <I.Continuar />}
          </button>
          {m.proxima && (
            <button type="button" className="botao pequeno" title="Próxima" aria-label="Próxima" onClick={() => invoke("midia", { id: aba.id, acao: "proxima" })}>
              <I.Proxima />
            </button>
          )}
        </span>
      </div>
    ));
  }

  function abrirDownloads() {
    const botao = botaoDownloads.current ?? botaoMenu.current;
    if (!botao) return;
    const r = botao.getBoundingClientRect();
    setMenu({ x: r.right - LARGURA_DOWNLOADS, y: r.bottom, downloads: true });
  }

  function abrirArquivo(d: B.Download, pasta = false) {
    invoke(pasta ? "mostrar_download" : "abrir_download", { caminho: d.arquivo }).then(
      () => !pasta && setMenu(null),
      () => setSumidos((s) => new Set(s).add(d.id)),
    );
  }

  function textoDownload(d: B.Download) {
    if (sumidos.has(d.id)) return "Arquivo apagado ou movido";
    if (d.estado === "cancelado") return "Cancelado";
    if (d.estado === "falhou") return d.continua ? "Interrompido" : "Falhou";
    if (d.estado === "pausado") return `Pausado · ${d.total > 0 ? `${B.tamanho(d.recebidos)} de ${B.tamanho(d.total)}` : B.tamanho(d.recebidos)}`;
    if (d.estado === "concluido") return B.tamanho(d.total > 0 ? d.total : d.recebidos);
    return d.total > 0 ? `${B.tamanho(d.recebidos)} de ${B.tamanho(d.total)}` : B.tamanho(d.recebidos);
  }

  function menuDownloads() {
    return (
      <>
        <div className="cabeca-downloads">
          <b>Downloads</b>
          {downloads.some((d) => !B.andando(d)) && (
            <button className="link-menu" onClick={() => setDownloads(B.limpar)}>
              Limpar lista
            </button>
          )}
        </div>
        {avisoDownloads && (
          <p className="vazio-menu" role="status">
            {avisoDownloads}
          </p>
        )}
        {downloads.length === 0 && <p className="vazio-menu">Nenhum download por aqui. Os arquivos baixados vão para a pasta Downloads.</p>}
        <div className="lista-downloads">
          {downloads.map((d) => {
            const p = B.progresso(d);
            const pronto = d.estado === "concluido" && !sumidos.has(d.id);
            return (
              <div key={d.id} className={"download " + d.estado}>
                <button className="nome-download" disabled={!pronto} title={pronto ? "Abrir" : d.url} onClick={() => abrirArquivo(d)}>
                  {B.nome(d.arquivo)}
                </button>
                <span className="detalhe-download">{textoDownload(d)}</span>
                {B.andando(d) && (
                  <div className={"barra-download" + (p === null && d.estado === "baixando" ? " sem-tamanho" : "")}>
                    <div style={p === null ? undefined : { width: `${p * 100}%` }} />
                  </div>
                )}
                <div className="acoes-download">
                  {pronto && (
                    <button className="botao pequeno" title="Mostrar na pasta" aria-label="Mostrar na pasta" onClick={() => abrirArquivo(d, true)}>
                      <I.Pasta />
                    </button>
                  )}
                  {d.estado === "baixando" && (
                    <button className="botao pequeno" title="Pausar" aria-label="Pausar download" onClick={() => invoke("pausar_download", { id: d.id })}>
                      <I.Pausar />
                    </button>
                  )}
                  {(d.estado === "pausado" || (d.estado === "falhou" && d.continua)) && (
                    <button
                      className="botao pequeno"
                      title={d.estado === "pausado" ? "Continuar" : "Tentar de novo, de onde parou"}
                      aria-label={d.estado === "pausado" ? "Continuar download" : "Tentar o download de novo"}
                      onClick={() => invoke("continuar_download", { id: d.id })}
                    >
                      {d.estado === "pausado" ? <I.Continuar /> : <I.Recarregar />}
                    </button>
                  )}
                  {B.andando(d) || d.continua ? (
                    <button className="botao pequeno" title="Cancelar" aria-label="Cancelar download" onClick={() => invoke("cancelar_download", { id: d.id })}>
                      <I.Fechar />
                    </button>
                  ) : (
                    <button
                      className="botao pequeno"
                      title="Tirar da lista (o arquivo fica)"
                      aria-label="Tirar da lista"
                      onClick={() => setDownloads((l) => l.filter((x) => x.id !== d.id))}
                    >
                      <I.Fechar />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  }

  const baixando = downloads.filter((d) => d.estado === "baixando");
  // Abas desta janela com midia (paginas fechadas ou caidas nao contam)
  const sessoesMidia = abas.filter((a) => a.criada && !a.travou && midias[a.id]).map((a) => ({ aba: a, m: midias[a.id] }));
  const midiaTocando = sessoesMidia.some((s) => s.m.tocando);
  const progressoTotal = baixando.every((d) => d.total > 0)
    ? baixando.reduce((s, d) => s + d.recebidos, 0) / Math.max(1, baixando.reduce((s, d) => s + d.total, 0))
    : null;

  const dicaMemoria = memoria
    ? [
        `Total: ${mb(memoria.totalMb)}`,
        `Navegador e barra: ${mb(memoria.navegadorMb)}`,
        ...abas.filter((a) => memoria.abas[a.id]).map((a) => `${a.titulo.slice(0, 40)}: ${mb(memoria.abas[a.id])}`),
        dormindo ? `${dormindo} aba(s) dormindo` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  // Barra de favoritos: as pastas de cima, depois os favoritos sem pasta
  const topoFav = F.itensDaPasta(favoritos, "");
  const itensBarraFav: (string | F.Favorito)[] = [...topoFav.pastas, ...topoFav.favoritos];
  const sobrasFav = itensBarraFav.slice(cabem);

  // A mesma lista serve em cima (faixa) e na lateral (coluna)
  const grupoDe = (id?: string) => grupos.find((g) => g.id === id);
  const corDoGrupo = (g: { cor: G.Cor }) =>
    ({ "--cor-grupo": G.CORES[g.cor], "--texto-grupo": G.COR_CLARA.includes(g.cor) ? "#1d1d1f" : "#fff" }) as React.CSSProperties;
  const daVez = abas.filter((a) => a.espaco === espacoAtual);
  const espaco = espacos.find((e) => e.id === espacoAtual) ?? E.PADRAO;
  // Pesquisando na coluna: so as abas que batem, sem grupos (as do espaco atual primeiro, depois
  // as dos outros espacos desta janela); nao da para arrastar
  const pesquisando = campoDeAbas && buscaAbas.trim() !== "";
  const achadas = pesquisando
    ? filtrarAbas(buscaAbas, [...daVez, ...abas.filter((a) => a.espaco !== espacoAtual)].map((a) => ({ titulo: a.titulo, url: exibir(a.url), aba: a }))).map((x) => x.aba)
    : [];
  const naLista = pesquisando ? achadas : daVez;
  const listaAbas = (
    <div className={"abas" + (pesquisando ? " pesquisando" : "")}>
      {!ANONIMA && (
        <button
          className="botao-espaco"
          style={corDoGrupo(espaco)}
          data-tauri-drag-region="false"
          title={`Espaço: ${espaco.nome}. Cada espaço tem logins separados.`}
          aria-label={`Espaço ${espaco.nome}: trocar ou criar espaço`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setConfirmarExclusao(false);
            setMenu({ x: r.left, y: r.bottom, espacos: true });
          }}
        >
          <span className="bolinha-grupo" />
          <span className="nome-espaco">{espaco.nome}</span>
        </button>
      )}
      {campoDeAbas && (
        <label className="busca-abas" data-tauri-drag-region="false">
          <I.Lupa />
          <input
            ref={campoBuscaAbas}
            value={buscaAbas}
            placeholder="Pesquisar abas"
            aria-label="Pesquisar abas (Ctrl+Shift+A)"
            spellCheck={false}
            onChange={(e) => {
              setBuscaAbas(e.target.value);
              setSelBuscaAbas(0);
            }}
            onKeyDown={(e) => {
              const n = achadas.length;
              if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault();
                setSelBuscaAbas((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              } else if (e.key === "Enter" && n) irParaAchada(achadas[Math.min(selBuscaAbas, n - 1)].id);
              else if (e.key === "Escape") {
                // Com texto, limpa; vazio, volta para a pagina
                if (buscaAbas) setBuscaAbas("");
                else irParaAchada(undefined);
              }
            }}
          />
          {buscaAbas && (
            <button
              className="limpar-busca-abas"
              title="Limpar a pesquisa"
              aria-label="Limpar a pesquisa"
              onClick={() => {
                setBuscaAbas("");
                campoBuscaAbas.current?.focus();
              }}
            >
              <I.Fechar />
            </button>
          )}
        </label>
      )}
      {vertical && recolhida && (
        <button className="botao-buscar-abas" title="Pesquisar abas (Ctrl+Shift+A)" aria-label="Pesquisar abas" onClick={() => abrirPaleta(true)}>
          <I.Lupa />
        </button>
      )}
      {pesquisando && !achadas.length && <p className="sem-abas">Nenhuma aba com esse nome</p>}
      {/* Trilho das abas: muitas abas rolam por dentro (o espaco e o + ficam no lugar) */}
      <div
        className="trilho-abas"
        ref={faixaAbas}
        onWheel={(e) => {
          const f = e.currentTarget;
          if (!vertical && Math.abs(e.deltaY) > Math.abs(e.deltaX)) f.scrollLeft += e.deltaY;
        }}
      >
      {naLista.flatMap((a, i) => {
        const g = pesquisando ? undefined : grupoDe(a.grupo);
        // Achadas em outro espaco: depois das deste, com um titulo
        const outroEspaco = pesquisando && a.espaco !== espacoAtual && (i === 0 || naLista[i - 1].espaco === espacoAtual) && (
          <p key="outros-espacos" className="sem-abas">
            Em outros espaços
          </p>
        );
        // O rotulo vem antes da primeira aba do grupo; recolhido, so a aba ativa continua na barra
        const rotulo = g && naLista[i - 1]?.grupo !== g.id && (
          <div
            key={g.id}
            data-grupo={g.id}
            className={"rotulo-grupo" + (g.recolhido ? " recolhido" : "") + (g.nome ? "" : " sem-nome")}
            style={corDoGrupo(g)}
            data-tauri-drag-region="false"
            title={(g.nome || "Grupo sem nome") + (g.recolhido ? ": clique para mostrar as abas" : ": clique para recolher")}
            onClick={() => mudarGrupo(g.id, { recolhido: !g.recolhido })}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, grupo: g.id });
            }}
          >
            {g.nome}
            {g.recolhido && <span className="qtd-grupo">{abas.filter((x) => x.grupo === g.id).length}</span>}
          </div>
        );
        // flatMap: rotulo e aba no mesmo nivel, com chave propria (arrastar nao remonta a aba)
        if (g?.recolhido && a.id !== ativa) return [rotulo];
        return [rotulo || outroEspaco, (
        <div
          key={a.id}
          data-id={a.id}
          style={g && corDoGrupo(g)}
          className={
            "aba" +
            (a.id === ativa ? " ativa" : "") +
            (naTela.includes(a.id) && a.id !== ativa ? " na-tela" : "") +
            (a.dormindo ? " dormindo" : "") +
            (a.id === arrastando ? " arrastando" : "") +
            (pesquisando && i === selBuscaAbas ? " escolhida" : "") +
            (g ? " no-grupo" : "") +
            (a.anonima && !ANONIMA ? " anonima" : "") +
            (a.fixada ? " fixada" : "") +
            (a.fixada && !daVez[i + 1]?.fixada ? " ultima-fixada" : "") +
            (a.id === recusada ? " recusada" : "")
          }
          data-tauri-drag-region="false"
          aria-label={a.titulo || a.url}
          onPointerEnter={(e) => previaEntrar(a, e.currentTarget)}
          onPointerLeave={previaSair}
          onPointerDown={(e) => {
            previaFechar();
            if (e.button !== 0) return;
            if (pesquisando) return void irParaAchada(a.id);
            if (e.shiftKey && a.id !== ativa) return void dividir(a.id); // Shift+clique: lado a lado
            if (a.id !== ativa) ativar(a.id);
            const pos = vertical ? e.clientY : e.clientX;
            arrasto.current = { id: a.id, inicio: pos, pega: pos - naTelaNoEixo(e.currentTarget), desloc: 0, ultima: pos, ativo: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = arrasto.current;
            if (d && J.foraDaFaixa(vertical, e.clientX, e.clientY, lateral, innerWidth, innerHeight)) {
              arrasto.current = null;
              e.currentTarget.style.transform = "";
              setArrastando("");
              return void destacar(d.id); // longe da faixa: a aba vai para outra janela
            }
            const pos = vertical ? e.clientY : e.clientX;
            if (!d || (!d.ativo && Math.abs(pos - d.inicio) < 6)) return;
            if (!d.ativo) {
              d.ativo = true;
              setArrastando(d.id);
            }
            d.ultima = pos;
            seguirCursor();
            reordenar(d.id);
          }}
          onPointerUp={terminarArrasto}
          onLostPointerCapture={terminarArrasto}
          onAuxClick={(e) => e.button === 1 && fechar(a.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            previaFechar();
            setMenu({ x: e.clientX, y: e.clientY, aba: a.id });
          }}
        >
          <span className="icone-aba">
            {a.travou ? (
              <I.Travou />
            ) : a.carregando ? (
              <span className="girando" />
            ) : a.anonima && !ANONIMA ? (
              <I.Mascara />
            ) : a.favicon ? (
              <img src={a.favicon} alt="" onError={(e) => (e.currentTarget.style.display = "none")} />
            ) : (
              <I.Globo />
            )}
          </span>
          <span className="titulo-aba">{a.titulo || a.url}</span>
          {claude?.compartilhadas.includes(a.id) && (
            <span className="claude-aba" title="Compartilhada com o Claude">
              <I.Claude />
            </span>
          )}
          {(a.som || a.mudo) && (
            <button
              className={"som-aba" + (a.mudo ? " mudo" : "")}
              title={a.mudo ? "Ativar o som da aba" : "Silenciar aba"}
              aria-label={a.mudo ? "Ativar o som da aba" : "Silenciar aba"}
              aria-pressed={!!a.mudo}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => silenciar(a.id)}
            >
              {a.mudo ? <I.Mudo /> : <I.Som />}
            </button>
          )}
          <button
            className="fechar-aba"
            title="Fechar aba (Ctrl+W)"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => fechar(a.id)}
          >
            <I.Fechar />
          </button>
        </div>
        )];
      })}
      </div>
      {!pesquisando && (
        <button className="nova-aba" title="Nova aba (Ctrl+T)" onClick={() => executar("nova-aba")}>
          <I.Mais />
        </button>
      )}
    </div>
  );
  const controles = (
    <div className="controles-janela">
      {atualizacao.estado && (
        <button
          className={"atualizacao " + atualizacao.estado.fase}
          title={descreverAtualizacao(atualizacao.estado)}
          aria-label={descreverAtualizacao(atualizacao.estado)}
          disabled={atualizacao.estado.fase === "baixando" || atualizacao.estado.fase === "instalando" || atualizacao.estado.fase === "em-dia"}
          onClick={() => atualizacao.clicar()}
        >
          {atualizacao.estado.fase === "em-dia" ? <I.Marca /> : <I.Atualizacao />}
        </button>
      )}
      <button title="Minimizar" onClick={() => janela.minimize()}>
        <I.Minimizar />
      </button>
      <button title={maximizada ? "Restaurar" : "Maximizar"} onClick={() => janela.toggleMaximize()}>
        {maximizada ? <I.Restaurar /> : <I.Maximizar />}
      </button>
      <button className="fechar" title="Fechar" onClick={() => janela.close()}>
        <I.FecharJanela />
      </button>
    </div>
  );

  // A barra (e a coluna de abas, que herda) pega a cor da pagina; o texto vira claro ou escuro com ela
  // anonima: sempre o tom proprio; sem a cor do site: a do tema
  const tom = ANONIMA || !config.corDoSite ? null : tomDaBarra(abaAtiva?.cor, sistemaEscuro);
  const classeTom = tom ? (tom.escuro ? " tom-escuro" : " tom-claro") : "";

  return (
    <div
      className={"barra" + (vertical ? " vertical" : "") + (barraFav ? " com-favoritos" : "") + classeTom + (ANONIMA ? " anonima" : "")}
      style={tom ? ({ "--barra": tom.fundo } as React.CSSProperties) : undefined}
    >
      {/* Bordas de cima para redimensionar: a barra cobre a moldura da janela */}
      {!maximizada && (
        <>
          <div className="borda borda-n" onMouseDown={() => janela.startResizeDragging("North")} />
          <div className="borda borda-nw" onMouseDown={() => janela.startResizeDragging("NorthWest")} />
          <div className="borda borda-ne" onMouseDown={() => janela.startResizeDragging("NorthEast")} />
          {vertical && <div className="borda borda-w" onMouseDown={() => janela.startResizeDragging("West")} />}
        </>
      )}

      {cartaoDaAba()}

      {foto && (
        <img
          className={"foto-aba" + (foto.saindo ? " saindo" : "")}
          src={foto.imagem}
          alt=""
          style={{
            top: topo,
            left: lateral,
            width: `calc(100vw - ${lateral + direita}px)`,
            height: `calc(100vh - ${topo}px)`,
          }}
          onPointerDown={() => tirarFoto(foto.id)}
        />
      )}

      {area && <SelecaoArea area={area} terminar={terminarArea} />}

      {abaAtiva?.travou && (
        <div className="aba-travou" style={{ top: topo, left: lateral, right: direita }}>
          <div className="cartao-travou" role="alert">
            <I.Travou tamanho={44} />
            <h2>{abaAtiva.travou === "parou" ? "A página não está respondendo" : "A página parou de funcionar"}</h2>
            <p>
              {abaAtiva.travou === "parou"
                ? "Você pode esperar ela voltar ou recarregar. Ao recarregar, o que foi digitado nela pode se perder."
                : "Algo deu errado ao mostrar esta página. Recarregue para tentar de novo."}
            </p>
            <div className="botoes-travou">
              {abaAtiva.travou === "parou" && (
                <button className="pedido-botao" onClick={() => mudar(abaAtiva.id, { travou: undefined })}>
                  Esperar
                </button>
              )}
              <button className="pedido-botao principal" onClick={() => recuperar(abaAtiva.id)}>
                Recarregar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* "deep": o espaco vazio em qualquer nivel arrasta a janela; aba e botao nao */}
      {!vertical && (
        <div className="faixa-abas" data-tauri-drag-region="deep">
          {listaAbas}
          {controles}
        </div>
      )}

      <div className="ferramentas" data-tauri-drag-region={vertical ? "deep" : undefined}>
        <div className="grupo">
          <button
            className="botao"
            title="Voltar (Alt+Esquerda). Botão direito ou segurar: as páginas anteriores"
            disabled={!abaAtiva?.podeVoltar}
            aria-expanded={menu?.historico === "voltar"}
            {...comHistorico("voltar")}
          >
            <I.Voltar />
          </button>
          <button
            className="botao"
            title="Avançar (Alt+Direita). Botão direito ou segurar: as páginas seguintes"
            disabled={!abaAtiva?.podeAvancar}
            aria-expanded={menu?.historico === "avancar"}
            {...comHistorico("avancar")}
          >
            <I.Avancar />
          </button>
          {abaAtiva?.carregando ? (
            <button className="botao fraco" title="Parar" onClick={() => executar("parar")}>
              <I.Parar />
            </button>
          ) : (
            <button className="botao fraco" title="Recarregar (F5)" onClick={() => executar("recarregar")}>
              <I.Recarregar />
            </button>
          )}
          {config.botoesBarra.includes("inicio") && botaoDaBarra("inicio")}
        </div>

        <div className="centro">
          <form className="omnibox" ref={formulario} onSubmit={enviarEndereco}>
            {!editando && seguranca && (
              <button
                type="button"
                ref={botaoSite}
                className={"selo-site " + seguranca}
                title={TITULO_SEGURANCA[seguranca] + " · informações do site"}
                aria-label={TITULO_SEGURANCA[seguranca] + " · informações do site"}
                aria-expanded={!!menu?.site}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => abrirSite()}
              >
                {seguranca === "segura" ? <I.Cadeado /> : seguranca === "local" || seguranca === "arquivo" ? <I.Info /> : (
                  <>
                    <I.Aviso />
                    <span>Não seguro</span>
                  </>
                )}
              </button>
            )}
            <input
              ref={endereco}
              value={editando ? texto : urlAtual}
              placeholder={`Pesquise no ${motor.nome} ou digite um endereço`}
              spellCheck={false}
              onFocus={(e) => {
                if (!editando) {
                  setEditando(true);
                  setTexto(urlAtual);
                }
                e.currentTarget.select();
              }}
              onBlur={() => {
                setEditando(false);
                setOmni(null);
              }}
              onChange={digitar}
              onKeyDown={(e) => {
                const n = sugestoes.length;
                if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  setSelecionada((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                } else if (e.key === "Escape") {
                  // Primeiro Esc desfaz a digitacao; o segundo sai da barra
                  if (omni) {
                    setOmni(null);
                    setTexto(urlAtual);
                    requestAnimationFrame(() => endereco.current?.select());
                  } else {
                    setEditando(false);
                    e.currentTarget.blur();
                  }
                }
              }}
            />
            {!Z.mesmoZoom(zoom, config.zoomPadrao) && (
              <button type="button" className="selo" title={`Voltar ao zoom padrão, ${Math.round(config.zoomPadrao * 100)}% (Ctrl+0)`} onClick={() => executar("zoom0")}>
                {Math.round(zoom * 100)}%
              </button>
            )}
            {!editando && contas.length > 0 && (
              <button
                type="button"
                className="selo chave"
                title="Preencher senha salva"
                onClick={() => setMenuSenhas((m) => !m)}
              >
                <I.Chave />
              </button>
            )}
            {!editando && idLoja && (
              <button
                type="button"
                className={"selo loja" + (daLojaInstalada ? " instalada" : situacaoLoja && situacaoLoja !== "baixando" ? " falhou" : "")}
                disabled={daLojaInstalada || situacaoLoja === "baixando"}
                title={
                  daLojaInstalada
                    ? "Esta extensão já está no Kestrel"
                    : situacaoLoja && situacaoLoja !== "baixando"
                      ? `Não deu para instalar: ${situacaoLoja}. Clique para tentar de novo`
                      : "Baixar esta extensão da Chrome Web Store e instalar no Kestrel"
                }
                onClick={() => instalarDaLoja(idLoja)}
              >
                <I.Baixar />
                {daLojaInstalada
                  ? "Instalada"
                  : situacaoLoja === "baixando"
                    ? "Instalando…"
                    : situacaoLoja
                      ? "Tentar de novo"
                      : "Adicionar ao Kestrel"}
              </button>
            )}
            {!editando && (abaAtiva?.video || abaAtiva?.pip) && (
              <button
                type="button"
                className={"selo pip" + (abaAtiva?.pip ? " marcada" : "")}
                title={abaAtiva?.pip ? "Voltar o vídeo para a página" : "Picture-in-picture: o vídeo numa janelinha por cima de tudo"}
                aria-pressed={!!abaAtiva?.pip}
                onClick={() => executar("pip")}
              >
                <I.Pip />
              </button>
            )}
            {!editando && H.guardavel(urlAtual) && (abaAtiva?.legivel || abaAtiva?.lendo) && (
              <button
                type="button"
                className={"selo leitura" + (abaAtiva?.lendo ? " marcada" : "")}
                title={abaAtiva?.lendo ? "Sair do modo leitura (F9)" : "Modo leitura (F9)"}
                aria-pressed={!!abaAtiva?.lendo}
                onClick={() => executar("leitura")}
              >
                <I.Livro />
              </button>
            )}
            {!editando && H.guardavel(urlAtual) && (
            <button
              type="button"
              className={"selo estrela" + (ehFavorito ? " marcada" : "")}
              title={ehFavorito ? "Tirar dos favoritos" : "Adicionar aos favoritos"}
              aria-pressed={ehFavorito}
              onClick={() => setFavoritos(F.alternar(urlAtual, abaAtiva?.titulo ?? ""))}
            >
              {ehFavorito ? <I.EstrelaCheia /> : <I.Estrela />}
            </button>
          )}
          {!editando && ofereceTraduzir && (
            <button
              type="button"
              className={"selo traduzir" + (abaAtiva?.traduzida ? " marcada" : "")}
              title={
                abaAtiva?.traduzida
                  ? `Traduzida${abaAtiva.idiomaOriginal ? " do " + T.nomeDoIdioma(abaAtiva.idiomaOriginal, IDIOMA) : ""}`
                  : `Traduzir do ${T.nomeDoIdioma(abaAtiva?.idioma ?? "", IDIOMA)} para o ${T.nomeDoIdioma(IDIOMA, IDIOMA)}`
              }
              aria-pressed={!!abaAtiva?.traduzida}
              aria-expanded={!!menu?.traduzirPagina}
              ref={botaoTraduzir}
              onClick={() => {
                if (!abaAtiva?.traduzida) executar("traduzir");
                abrirTraducaoDaPagina();
              }}
            >
              <I.Traduzir />
            </button>
          )}
          {!editando && !!abaAtiva?.popups?.length && (
            <button
              type="button"
              ref={botaoPopups}
              className="selo popup"
              title={abaAtiva.popups.length > 1 ? `${abaAtiva.popups.length} pop-ups bloqueados nesta página` : "Pop-up bloqueado nesta página"}
              aria-expanded={!!menu?.popups}
              onMouseDown={(e) => e.preventDefault()}
              onClick={abrirPopups}
            >
              <I.PopupBloqueado />
              {abaAtiva.popups.length > 1 && abaAtiva.popups.length}
            </button>
          )}
          {!!abaAtiva?.bloqueados && !semBloqueioAqui && (
              <button
                type="button"
                className="selo escudo"
                title={`${abaAtiva.bloqueados} anúncio(s) e rastreador(es) bloqueado(s) nesta página`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => abrirSite()}
              >
                <I.Escudo />
                {abaAtiva.bloqueados}
              </button>
            )}
            {semBloqueioAqui && config.bloquear && !editando && (
              <button
                type="button"
                className="selo escudo desligado"
                title="Bloqueio de anúncios desligado neste site"
                aria-label="Bloqueio de anúncios desligado neste site"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => abrirSite()}
              >
                <I.EscudoDesligado />
              </button>
            )}
          </form>

          {busca.aberta && (
            <div className="busca">
              <I.Lupa />
              <input
                ref={campoBusca}
                value={busca.termo}
                placeholder="Buscar na pagina"
                spellCheck={false}
                onChange={(e) => {
                  const termo = e.target.value;
                  setBusca((b) => ({ ...b, termo, atual: 0, total: 0 }));
                  invoke("buscar", { id: ativa, termo });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") invoke("buscar_proximo", { id: ativa, anterior: e.shiftKey });
                  else if (e.key === "Escape") fecharBusca();
                }}
              />
              <span className="contagem">{busca.termo ? `${busca.atual}/${busca.total}` : ""}</span>
              <button className="botao pequeno" title="Anterior (Shift+Enter)" onClick={() => invoke("buscar_proximo", { id: ativa, anterior: true })}>
                <I.Cima />
              </button>
              <button className="botao pequeno" title="Proximo (Enter)" onClick={() => invoke("buscar_proximo", { id: ativa, anterior: false })}>
                <I.Baixo />
              </button>
              <button className="botao pequeno" title="Fechar (Esc)" onClick={() => fecharBusca()}>
                <I.Fechar />
              </button>
            </div>
          )}
        </div>

        <div className="grupo direita">
          {ANONIMA && (
            <span className="selo-anonima" title="Nada desta janela fica guardado: histórico, cookies, senhas e downloads somem ao fechar (os arquivos baixados ficam na pasta)">
              <I.Mascara />
              Anônima
            </span>
          )}
          {comExtensoes &&
            extensoes
              .filter((e) => e.painel)
              .map((e) => (
                <button
                  key={e.id}
                  className="botao fraco botao-extensao"
                  title={e.nome}
                  aria-label={e.nome}
                  onClick={(ev) => abrirPainel(e, ev.currentTarget)}
                >
                  {e.icone ? <img src={e.icone} alt="" width={18} height={18} /> : <I.Raio />}
                </button>
              ))}
          {claude?.ligado && (souDoClaude || claude.compartilhadas.includes(ativa)) && (
            <button
              className={"botao fraco botao-claude" + (menu?.claude ? " ligado" : "") + (claudeAgindo ? " agindo" : "")}
              title={souDoClaude ? "O Claude trabalha nesta janela" : "Esta aba está compartilhada com o Claude"}
              aria-label="Claude"
              aria-expanded={!!menu?.claude}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu(menu?.claude ? null : { x: r.right - 280, y: r.bottom, claude: true });
              }}
            >
              <I.Claude />
              <span>Claude</span>
            </button>
          )}
          {sessoesMidia.length > 0 && (
            <button
              ref={botaoMidia}
              className={"botao fraco botao-midia" + (menu?.midia ? " ligado" : "") + (midiaTocando ? " tocando" : "")}
              title={midiaTocando ? "Mídia tocando" : "Controle de mídia"}
              aria-label="Controle de mídia"
              onClick={() => (menu?.midia ? setMenu(null) : abrirMidia())}
            >
              <I.Musica />
            </button>
          )}
          {config.botoesBarra.filter((b) => b !== "inicio" && b !== "downloads").map(botaoDaBarra)}
          {(downloads.length > 0 || config.botoesBarra.includes("downloads")) && (
            <button
              ref={botaoDownloads}
              onContextMenu={menuDoBotaoEm("downloads")}
              className={"botao fraco botao-download" + (menu?.downloads ? " ligado" : "")}
              title={baixando.length ? `Baixando ${baixando.length} arquivo(s) (Ctrl+J)` : "Downloads (Ctrl+J)"}
              aria-label="Downloads"
              onClick={() => (menu?.downloads ? setMenu(null) : abrirDownloads())}
            >
              {/* key: o icone pula de novo a cada download novo */}
              <span key={downloads[0]?.id} className="seta-download">
                <I.Baixar />
              </span>
              {baixando.length > 0 && (
                <svg className={"anel-download" + (progressoTotal === null ? " sem-tamanho" : "")} viewBox="0 0 32 32" aria-hidden="true">
                  <circle cx="16" cy="16" r="13" pathLength={100} strokeDasharray={`${Math.round((progressoTotal ?? 0.25) * 100)} 100`} />
                </svg>
              )}
            </button>
          )}
          <button
            ref={botaoMenu}
            className={"botao fraco" + (menu?.principal ? " ligado" : "")}
            title="Personalizar e controlar o navegador"
            aria-label="Menu do navegador"
            aria-expanded={!!menu?.principal}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu(menu?.principal ? null : { x: r.right - 240, y: r.bottom, principal: true });
            }}
          >
            <I.Pontos />
          </button>
        </div>
        {vertical && controles}
      </div>

      {barraFav && (
        <div className="barra-favoritos" ref={faixaFav}>
          {salvos.map((s) => (
            <button
              key={s.id}
              className="grupo-fav"
              style={corDoGrupo(s)}
              title={`Abrir o grupo salvo (${s.abas.length} aba${s.abas.length === 1 ? "" : "s"}):\n${s.abas.map((a) => a.titulo || a.url).slice(0, 12).join("\n")}`}
              onClick={() => abrirGrupoSalvo(s)}
            >
              {G.nomeDoSalvo(s)}
            </button>
          ))}
          {itensBarraFav.length === 0 && !salvos.length && (
            <span className="vazio-fav">Para os favoritos aparecerem aqui, clique na estrela da barra de endereço.</span>
          )}
          {itensBarraFav.map((x, i) =>
            typeof x === "string" ? (
              <button
                key={"p:" + x}
                className={"item-fav" + (i >= cabem ? " sobra" : "") + (menu?.pasta === x ? " ligado" : "")}
                title={x}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu(menu?.pasta === x ? null : { x: r.left, y: r.bottom, pasta: x });
                }}
              >
                <I.Pasta />
                <span>{x}</span>
              </button>
            ) : (
              <button
                key={x.url}
                className={"item-fav" + (i >= cabem ? " sobra" : "")}
                title={`${x.titulo}\n${x.url}`}
                onClick={(e) => abrirFavorito(x, e)}
                onAuxClick={(e) => e.button === 1 && abrirFavorito(x, e)}
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              >
                {iconeFav(x.url)}
                <span>{x.titulo || H.urlCurta(x.url)}</span>
              </button>
            ),
          )}
          {cabem < itensBarraFav.length && (
            <button
              className={"item-fav mais-fav" + (menu?.favs ? " ligado" : "")}
              title="Mais favoritos"
              aria-label="Mais favoritos"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu(menu?.favs ? null : { x: r.right - 240, y: r.bottom, favs: true });
              }}
            >
              »
            </button>
          )}
        </div>
      )}

      {vertical && (
        <nav className={"lateral" + (recolhida ? " recolhida" : "")} style={{ width: lateral }} data-tauri-drag-region="deep">
          {listaAbas}
          <button
            className="recolher-lateral"
            title={recolhida ? "Expandir a coluna de abas" : "Recolher a coluna de abas (só os ícones)"}
            aria-label={recolhida ? "Expandir a coluna de abas" : "Recolher a coluna de abas"}
            aria-expanded={!recolhida}
            onClick={() => executar("recolher-lateral")}
          >
            <I.Recolher />
            {!recolhida && <span>Recolher</span>}
          </button>
        </nav>
      )}

      {/* Alca no vao da tela dividida (o recorte da barra inclui ela) */}
      {divisao && naTela.length > 0 && (
        <div
          className="divisoria"
          style={{ left: D.posicaoDivisoria(largura - direita, lateral, divisao.proporcao) - 3 }}
          title="Arraste para mudar o tamanho (duplo clique: meio a meio)"
          onPointerDown={(e) => e.button === 0 && e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              moverDivisoria(D.proporcaoDoPonteiro(e.clientX, window.innerWidth - direita, lateral));
          }}
          onDoubleClick={() => moverDivisoria(0.5)}
        />
      )}

      {comPainel && painelLateral()}

      {(menuSenhas || mostrarPedido || mostrarPedidoEndereco || mostrarPedidoApp) && <div className="em-volta" onMouseDown={fecharPaineis} />}

      {menu && (
        <>
          <div
            className="em-volta tudo"
            onPointerDown={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className={
              "sugestoes menu-aba" +
              (menu.downloads ? " menu-downloads" : menu.midia ? " menu-midia" : menu.pagina ? " menu-pagina" : menu.site || menu.traduzirPagina || menu.popups ? " menu-site" : menu.traducao ? " menu-traducao" : menu.historico ? " menu-historico" : "")
            }
            ref={painel}
            style={{
              left: Math.max(4, Math.min(menu.x, largura - larguraDoMenu(menu) - 4)),
              top: topoMenu ?? menu.y + 2,
              // Janela baixa: o menu vai ate o pe dela e rola por dentro
              maxHeight: `calc(100vh - ${(topoMenu ?? menu.y + 2) + MARGEM_MENU}px)`,
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {menu.aba
              ? menuDaAba(menu.aba)
              : menu.grupo
                ? menuDoGrupo(menu.grupo)
                : menu.espacos
                  ? menuDosEspacos()
                  : menu.claude
                    ? menuClaude()
                  : menu.botao
                    ? menuDoBotao(menu.botao)
                  : menu.popups
                    ? menuPopups()
                  : menu.historico
                    ? menuHistorico(menu.historico)
                  : menu.aviso
                    ? <p className="recado-menu"><I.Marca /> {menu.aviso}</p>
                  : menu.principal
                    ? menuPrincipal()
                    : menu.downloads
                      ? menuDownloads()
                      : menu.midia
                        ? menuMidia()
                        : menu.pagina
                          ? menuDaPagina(menu.pagina)
                          : menu.site
                            ? menuDoSite()
                            : menu.painelAdicionar
                              ? menuAdicionarAoPainel()
                              : menu.painelSite
                                ? menuDoSiteDoPainel(menu.painelSite)
                            : menu.fechadas
                              ? menuFechadas()
                              : menu.salvos
                                ? menuSalvos()
                                : menu.paraLer
                                  ? menuParaLer(menu.principal === false ? () => setMenu((m) => m && { ...m, paraLer: false, principal: true }) : null)
                                  : menu.arquivadas
                                    ? menuArquivadas(menu.principal === false ? () => setMenu((m) => m && { ...m, arquivadas: false, principal: true }) : null)
                                  : menu.recado
                                    ? (
                                        <>
                                          <p className="recado-menu"><I.Marca /> {menu.recado}</p>
                                          {item("Ver a lista de leitura", () => setMenu((m) => m && { ...m, recado: undefined, paraLer: true }), <I.Livro />)}
                                        </>
                                      )
                              : menu.traducao
                                ? menuTraducao(menu.traducao)
                                : menu.traduzirPagina
                                  ? menuTraducaoDaPagina()
                      : menu.pasta
                        ? menuDaPasta(menu.pasta)
                        : menu.favs
                          ? sobrasFav.map((x) => (typeof x === "string" ? itemPasta(x) : itemFav(x)))
                          : null}
          </div>
        </>
      )}

      {paleta !== null && (
        <div className="sugestoes paleta" ref={painel}>
          <label className="campo-paleta">
            <I.Lupa />
            <input
              ref={campoPaleta}
              value={paleta}
              aria-label={paletaAbas ? "Pesquisar abas" : "Ir para uma aba, abrir um site ou fazer uma ação"}
              placeholder={paletaAbas ? "Pesquisar abas" : "Ir para uma aba, abrir um site ou fazer uma ação"}
              spellCheck={false}
              onChange={(e) => {
                setPaleta(e.target.value);
                setSelPaleta(0);
              }}
              onBlur={() => fecharPaleta(false)}
              onKeyDown={(e) => {
                const n = itensPaleta.length;
                if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  setSelPaleta((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                } else if (e.key === "Enter") rodarItem(itensPaleta[selPaleta]);
                else if (e.key === "Escape") fecharPaleta(true);
              }}
            />
          </label>
          {paletaAbas && !itensPaleta.length && <p className="vazio-menu">{paleta.trim() ? "Nenhuma aba com esse nome" : "Nenhuma outra aba aberta"}</p>}
          {itensPaleta.length > 0 && (
            <div className="lista-paleta">
              {itensPaleta.map((item, i) => {
                const favicon =
                  item.tipo !== "aba"
                    ? undefined
                    : item.janela
                      ? outrasJanelas.find((o) => o.janela === item.janela)?.abas.find((a) => a.id === item.alvo)?.favicon
                      : abas.find((a) => a.id === item.alvo)?.favicon;
                return (
                  <div
                    key={item.tipo + item.alvo + (item.janela ?? "")}
                    className={"sugestao" + (i === selPaleta ? " selecionada" : "")}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setSelPaleta(i)}
                    onClick={() => rodarItem(item)}
                  >
                    <span className="icone-sugestao">{favicon ? <img src={favicon} alt="" width={16} height={16} /> : ICONE_PALETA[item.tipo]}</span>
                    <span className="titulo-sugestao">{item.titulo}</span>
                    <span className="detalhe-sugestao">{item.detalhe}</span>
                    {item.tipo === "aba" && <span className="tipo-item">{item.janela ? "Outra janela" : "Aba aberta"}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!sugestoes.length && menuSenhas && (
        <div className="sugestoes" ref={painel} style={posicaoPainel}>
          <div>
            {contas.map((c) => (
              <div
                key={c.id}
                className="sugestao"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setMenuSenhas(false);
                  invoke("preencher", { id: ativa, conta: c.id });
                }}
              >
                <span className="icone-sugestao">
                  <I.Chave />
                </span>
                <span className="titulo-sugestao">{c.usuario || "(sem usuário)"}</span>
                <span className="detalhe-sugestao">preencher</span>
              </div>
            ))}
            <div
              className="sugestao"
              onClick={() => {
                setMenuSenhas(false);
                executar("senhas");
              }}
            >
              <span className="icone-sugestao" />
              <span className="titulo-sugestao">Gerenciar senhas…</span>
            </div>
          </div>
        </div>
      )}

      {mostrarPermissao && (
        <div className="sugestoes" ref={painel} style={posicaoPainel}>
          <div className="pedido-senha">
            <I.Escudo />
            <span className="texto-pedido">
              <b>{H.urlCurta(permissaoDaVez[0].origem)}</b> quer {Pm.frase(permissaoDaVez.map((p) => p.tipo))}
            </span>
            <button className="pedido-botao principal" onClick={() => responderPermissao(true)}>
              Permitir
            </button>
            <button className="pedido-botao" onClick={() => responderPermissao(false)}>
              Bloquear
            </button>
            <button className="pedido-botao" title="Fechar (bloqueia só desta vez)" aria-label="Fechar" onClick={() => responderPermissao(null)}>
              <I.Fechar />
            </button>
          </div>
        </div>
      )}

      {mostrarPedido && (
        <div className="sugestoes" ref={painel} style={posicaoPainel}>
          {pedido.salva ? (
            <div className="pedido-senha">
              <I.Chave />
              <span className="texto-pedido">
                Senha forte salva{pedido.usuario ? ` para ${pedido.usuario}` : ""} em <b>{H.urlCurta(pedido.origem)}</b>. Ela fica nas Senhas.
              </span>
              <button className="pedido-botao principal" onClick={() => responderPedido(false)}>
                OK
              </button>
              <button
                className="pedido-botao"
                onClick={() => {
                  responderPedido(false);
                  executar("senhas");
                }}
              >
                Ver senhas
              </button>
            </div>
          ) : (
            <div className="pedido-senha">
              <I.Chave />
              <span className="texto-pedido">
                {pedido.atualizar ? "Atualizar a senha" : "Salvar a senha"}
                {pedido.usuario ? ` de ${pedido.usuario}` : ""} em <b>{H.urlCurta(pedido.origem)}</b>?
              </span>
              <button className="pedido-botao principal" onClick={() => responderPedido(true)}>
                {pedido.atualizar ? "Atualizar" : "Salvar"}
              </button>
              <button className="pedido-botao" onClick={() => responderPedido(false)}>
                Agora não
              </button>
            </div>
          )}
        </div>
      )}

      {mostrarPedidoEndereco && (
        <div className="sugestoes" ref={painel} style={posicaoPainel}>
          <div className="pedido-senha">
            <I.Local />
            <span className="texto-pedido">
              Salvar o endereço <b>{pedidoEndereco.texto}</b>?
            </span>
            <button className="pedido-botao principal" onClick={() => responderEndereco(true)}>
              Salvar
            </button>
            <button className="pedido-botao" onClick={() => responderEndereco(false)}>
              Agora não
            </button>
          </div>
        </div>
      )}

      {mostrarPedidoApp && (
        <div className="sugestoes" ref={painel} style={posicaoPainel}>
          {pedidoApp.estado === "feito" ? (
            <div className="pedido-senha">
              <I.Instalar />
              <span className="texto-pedido">
                {pedidoApp.erro ? (
                  <>Não deu para instalar: {pedidoApp.erro}</>
                ) : (
                  <>
                    <b>{pedidoApp.titulo}</b> foi instalado. O atalho está na área de trabalho e no menu Iniciar.
                  </>
                )}
              </span>
              {pedidoApp.appId && (
                <button
                  className="pedido-botao principal"
                  onClick={() => {
                    invoke("abrir_app", { id: pedidoApp.appId }).catch((e) => console.warn("abrir app:", e));
                    setPedidoApp(null);
                  }}
                >
                  Abrir
                </button>
              )}
              <button className="pedido-botao" onClick={() => setPedidoApp(null)}>
                OK
              </button>
            </div>
          ) : (
            <form className="pedido-senha" onSubmit={instalarApp}>
              <I.Instalar />
              <span className="texto-pedido curto">Instalar como aplicativo</span>
              <input
                className="campo-app"
                aria-label="Nome do aplicativo"
                autoFocus
                spellCheck={false}
                maxLength={60}
                value={pedidoApp.titulo}
                disabled={pedidoApp.estado === "instalando"}
                onChange={(e) => setPedidoApp({ ...pedidoApp, titulo: e.target.value })}
                onKeyDown={(e) => e.key === "Escape" && setPedidoApp(null)}
              />
              <button className="pedido-botao principal" type="submit" disabled={pedidoApp.estado === "instalando" || !pedidoApp.titulo.trim()}>
                {pedidoApp.estado === "instalando" ? "Instalando…" : "Instalar"}
              </button>
              <button className="pedido-botao" type="button" disabled={pedidoApp.estado === "instalando"} onClick={() => setPedidoApp(null)}>
                Cancelar
              </button>
            </form>
          )}
          {pedidoApp.estado === "nome" && pedidoApp.erro && <p className="erro-app">Não deu para instalar: {pedidoApp.erro}</p>}
        </div>
      )}

      {sugestoes.length > 0 && (
        <div className="sugestoes" ref={painel} style={posicaoPainel}>
          <div>
            {sugestoes.map((s, i) => (
              <div
                key={s.tipo === "aba" ? `aba:${s.id}` : s.tipo === "conta" ? "conta" : s.url}
                className={"sugestao" + (i === selecionada ? " selecionada" : "") + (s.tipo === "conta" ? " conta" : "")}
                onMouseDown={(e) => e.preventDefault()} // nao tira o foco da barra
                onMouseEnter={() => setSelecionada(i)}
                onClick={() => escolherSugestao(s)}
              >
                <span className="icone-sugestao">{ICONE_SUGESTAO[s.tipo]}</span>
                <span className="titulo-sugestao">{s.titulo}</span>
                {s.detalhe && <span className="detalhe-sugestao">{s.detalhe}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
