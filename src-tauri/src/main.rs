// Navegador: janelas sem moldura com duas camadas de webview (janelas.rs).
// - "ui" (ou "ui-N" nas outras janelas): a barra (abas + endereco), em React, no topo.
// - "aba-...": uma webview por aba, embaixo da barra; so a ativa fica visivel.
// Tudo WebView2 (o Chromium do Edge que ja vem no Windows).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bloqueio;
mod downloads;
mod escuro;
mod fachada;
mod folha;
mod gestos;
mod foto;
mod pressao;
mod extensoes;
mod importar;
mod janelas;
mod leitura;
mod limpeza;
mod loja;
mod padrao;
mod painel;
mod permissoes;
mod captura;
mod certificado;
mod pip;
mod som;
mod memoria;
mod qr;
mod rastreio;
mod menu_pagina;
mod midia;
mod nativo;
mod navegacao;
mod popups;
mod senhas;
mod sugestoes;
mod enderecos;
mod lateral;
mod aplicativos;
mod claude;
mod scriptlets;
mod sincronia;
mod tarefas;
mod traducao;

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering},
        Mutex,
    },
    time::Instant,
};

use serde::{Deserialize, Serialize};
use tauri::{
    webview::{Color, NewWindowFeatures, NewWindowResponse, PageLoadEvent, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl,
    WebviewWindowBuilder, Window,
};
use webview2_com::{GetProcessExtendedInfosCompletedHandler, Microsoft::Web::WebView2::Win32::*, ShowSaveAsUICompletedHandler};
use windows::core::Interface;
use escuro::Ambiente;

// Altura inicial da barra em px logicos (abas em cima: 38 + 44); depois a barra informa a dela
pub(crate) const ALTURA_BARRA: u32 = 82;

/// Fundo da aba: branco como em todo navegador. Pagina sem cor de fundo propria conta com
/// isso (texto preto); fundo escuro no tema escuro deixava esse texto ilegivel.
pub(crate) const FUNDO_ABA: Color = Color(255, 255, 255, 255);

static PROXIMO_POPUP: AtomicU32 = AtomicU32::new(1);
/// Configuracoes (a barra manda ao abrir e quando mudam)
pub static BLOQUEAR: AtomicBool = AtomicBool::new(true);
/// Preenchimento automatico do WebView2 (enderecos, telefones, e-mails dos formularios)
pub static PREENCHER: AtomicBool = AtomicBool::new(true);
/// Minutos ate a aba fora de vista dormir; 0 = nunca
pub static DORMIR_MIN: AtomicU32 = AtomicU32::new(5);
const ARG_ANONIMA: &str = "--anonima";

/// Processo da janela anonima (aberto com --anonima)
pub fn eh_anonima() -> bool {
    std::env::args().any(|a| a == ARG_ANONIMA)
}

#[derive(Default)]
pub struct Estado {
    /// Aba escondida -> desde quando (para a suspensao)
    pub escondidas: Mutex<HashMap<String, Instant>>,
    /// Frame principal -> aba (para o painel de memoria)
    pub frames: Mutex<HashMap<u32, String>>,
    /// Anuncios/rastreadores bloqueados na pagina atual de cada aba
    pub bloqueados: Mutex<HashMap<String, u32>>,
    /// Aba de espaco ou anonima mostrando pagina do app no ambiente padrao -> (espaco, anonima).
    /// Ela nunca navega para um site: renasce no ambiente/modo dela (navegar_aba).
    pub hospedes: Mutex<HashMap<String, (String, bool)>>,
    /// Abas anonimas (o Claude nunca usa: claude.rs)
    pub anonimas: Mutex<std::collections::HashSet<String>>,
}

/// Espaco de sempre: a pasta padrao do WebView2, com os logins de antes dos espacos.
pub const ESPACO_PADRAO: &str = "padrao";

/// O id do espaco vira nome de pasta: so letra minuscula, numero e hifen.
pub fn espaco_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// So no build de teste: NAVEGADOR_PERFIL troca a pasta de todas as webviews, para testar
/// sem tocar no perfil do usuario (WEBVIEW2_USER_DATA_FOLDER passaria por cima dos espacos).
pub(crate) fn perfil_de_teste() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(p) = std::env::var_os("NAVEGADOR_PERFIL") {
        return Some(p.into());
    }
    None
}

/// Extensoes do Chrome descompactadas, uma pasta cada, em <dados do app>/extensoes (a pasta
/// pode nao existir). Toda webview liga as extensoes (`escuro::Ambiente`): as que
/// dividem a pasta de dados precisam nascer com as mesmas opcoes do WebView2, senao a criacao
/// falha. So as abas normais recebem extensao (anonima nao carrega).
pub fn raiz_extensoes(app: &AppHandle) -> Option<PathBuf> {
    // Perfil de teste: extensoes proprias, sem tocar nas do usuario
    let base = match perfil_de_teste() {
        Some(p) => p,
        None => app.path().app_local_data_dir().ok()?,
    };
    Some(base.join("extensoes"))
}

/// Fotos das abas guardadas para a proxima vez (foto.rs)
fn pasta_fotos(app: &AppHandle) -> Option<PathBuf> {
    let base = match perfil_de_teste() {
        Some(p) => p,
        None => app.path().app_local_data_dir().ok()?,
    };
    Some(base.join("fotos"))
}

/// Listas de bloqueio baixadas e o motor montado (bloqueio.rs)
fn pasta_bloqueio(app: &AppHandle) -> Option<PathBuf> {
    let base = match perfil_de_teste() {
        Some(p) => p,
        None => app.path().app_local_data_dir().ok()?,
    };
    Some(base.join("bloqueio"))
}

/// Pasta de dados do WebView2 do espaco (None = a padrao). Cada pasta e um ambiente com
/// cookies, logins e cache proprios.
pub fn pasta_do_espaco(app: &AppHandle, espaco: &str) -> Result<Option<PathBuf>, String> {
    if espaco == ESPACO_PADRAO {
        return Ok(perfil_de_teste());
    }
    if !espaco_valido(espaco) {
        return Err("espaco invalido".into());
    }
    let raiz = match perfil_de_teste() {
        Some(p) => p,
        None => app.path().app_local_data_dir().map_err(|e| e.to_string())?,
    };
    Ok(Some(raiz.join("espacos").join(espaco)))
}

/// Pagina do proprio app (nova aba, historico): le o localStorage da barra, que fica no
/// ambiente padrao.
pub fn pagina_do_app(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else { return false };
    // No npm run tauri dev as paginas vem do Vite (devUrl em tauri.conf.json)
    let dev = cfg!(debug_assertions) && u.host_str() == Some("localhost") && u.port() == Some(1430);
    u.host_str() == Some("tauri.localhost") || dev
}

/// Mudanca parcial no estado de uma aba; a barra junta os campos que vierem.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EstadoAba {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub titulo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub carregando: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pode_voltar: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pode_avancar: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub favicon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zoom: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bloqueados: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dormindo: Option<bool>,
    /// Cor da pagina (#rrggbb), para a barra se adaptar
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cor: Option<String>,
    /// Idioma que a pagina declara (lang do <html>; vazio = nao declara)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idioma: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub traduzida: Option<bool>,
    /// A pagina parece um artigo: a barra oferece o modo leitura (leitura.rs)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub legivel: Option<bool>,
    /// O modo leitura esta aberto
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lendo: Option<bool>,
    /// Tem video tocando (ou em picture-in-picture): a barra oferece o PiP (pip.rs)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video: Option<bool>,
    /// O video da aba esta na janelinha do picture-in-picture
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pip: Option<bool>,
    /// A aba esta tocando som (mesmo silenciada) (som.rs)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub som: Option<bool>,
    /// A aba esta silenciada
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mudo: Option<bool>,
    /// A pagina caiu: "saiu" (o processo dela fechou), "parou" (nao responde) ou "navegador"
    /// (caiu o WebView2 do espaco inteiro); a barra mostra o aviso por cima
    #[serde(skip_serializing_if = "Option::is_none")]
    pub travou: Option<&'static str>,
}

#[derive(Clone, Serialize)]
struct Atalho {
    acao: String,
    id: String,
}

pub fn emitir(app: &AppHandle, estado: EstadoAba) {
    let id = estado.id.clone();
    janelas::emitir_na_aba(app, &id, "aba", estado);
}

pub fn emitir_atalho(app: &AppHandle, acao: &str, id: &str) {
    janelas::emitir_na_aba(app, id, "atalho", Atalho { acao: acao.into(), id: id.into() });
}

/// Tamanho da area util da janela em px logicos.
pub(crate) fn tamanho(janela: &Window) -> LogicalSize<f64> {
    let escala = janela.scale_factor().unwrap_or(1.0);
    janela
        .inner_size()
        .map(|t| t.to_logical::<f64>(escala))
        .unwrap_or(LogicalSize::new(1280.0, 800.0))
}

/// Area das abas: a janela menos a barra, a coluna de abas e o painel lateral (ou a janela toda
/// com video em tela cheia).
pub(crate) fn area_abas(janela: &Window) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let tam = tamanho(janela);
    let l = janelas::layout(janela.label());
    let (topo, lateral, direita) = if l.tela_cheia { (0.0, 0.0, 0.0) } else { (l.topo as f64, l.lateral as f64, l.direita as f64) };
    (
        LogicalPosition::new(lateral, topo),
        LogicalSize::new((tam.width - lateral - direita).max(0.0), (tam.height - topo).max(0.0)),
    )
}

/// A barra cobre a janela toda, mas so recebe clique e aparece no formato dela (px logicos
/// x, y, largura, altura): a faixa de cima (crescida pela lista aberta), a coluna de abas e,
/// na tela dividida, a alca da divisoria (`divisoria` = x do vao entre as metades) e o painel
/// lateral (`direita` = coluna de icones mais o painel, `painel` = largura do painel): a coluna,
/// o cabecalho do painel e a alca de arrastar na beira dele.
/// Fora disso o Windows entrega o clique para a aba de baixo.
fn formato_barra(largura: f64, altura: f64, topo: f64, lateral: f64, extra: f64, divisoria: Option<f64>, (direita, painel): (f64, f64)) -> Vec<(f64, f64, f64, f64)> {
    let mut r = vec![(0.0, 0.0, largura, (topo + extra).min(altura))];
    if lateral > 0.0 && altura > topo {
        r.push((0.0, topo, lateral, altura - topo));
    }
    if let (Some(x), true) = (divisoria, altura > topo) {
        r.push((x - ALCA, topo, VAO + 2.0 * ALCA, altura - topo));
    }
    if direita > painel && altura > topo {
        let icones = direita - painel;
        r.push((largura - icones, topo, icones, altura - topo));
        if painel > 0.0 {
            let x = largura - direita;
            r.push((x, topo, painel, lateral::CABECALHO.min(altura - topo)));
            r.push((x - 2.0 * ALCA, topo, 2.0 * ALCA + 1.0, altura - topo));
        }
    }
    r
}

/// Tela dividida: duas abas lado a lado. Vem da barra a cada troca de aba.
#[derive(Clone, Deserialize, PartialEq, Debug)]
pub struct Divisao {
    pub esquerda: String,
    pub direita: String,
    /// Quanto da area fica com a esquerda (a divisoria arrasta entre 15% e 85%)
    #[serde(default = "meio")]
    pub proporcao: f64,
}
fn meio() -> f64 {
    0.5
}
/// Vao entre as metades (a janela aparece nele como uma linha)
const VAO: f64 = 2.0;
/// Quanto a alca da divisoria passa do vao para cada lado (por cima das paginas)
const ALCA: f64 = 3.0;

/// Proporcao valida da divisoria: numero estranho vira o meio, e nenhuma metade some.
fn proporcao_valida(p: f64) -> f64 {
    if p.is_finite() { p.clamp(0.15, 0.85) } else { 0.5 }
}

/// Metades da area das abas que comeca em `x` (depois da coluna de abas, se houver), com a
/// esquerda ficando com `proporcao` dela: (largura da esquerda, x da direita na janela,
/// largura da direita). Tem de bater com `posicaoDivisoria` no App.tsx.
fn metades(x: f64, largura: f64, proporcao: f64) -> (f64, f64, f64) {
    let esquerda = ((largura - VAO) * proporcao_valida(proporcao)).floor().max(0.0);
    let direita = (largura - esquerda - VAO).max(0.0);
    (esquerda, x + esquerda + VAO, direita)
}

/// Onde fica cada aba (px logicos da janela): a area toda, ou uma metade na tela dividida.
/// No video em tela cheia a aba ocupa tudo.
pub(crate) fn area_da_aba(janela: &Window, label: &str) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let (pos, tam) = area_abas(janela);
    let l = janelas::layout(janela.label());
    if l.tela_cheia {
        return (pos, tam);
    }
    match l.divisao.as_ref() {
        Some(d) if d.esquerda == label || d.direita == label => {
            let (le, xd, ld) = metades(pos.x, tam.width, d.proporcao);
            if d.esquerda == label {
                (pos, LogicalSize::new(le, tam.height))
            } else {
                (LogicalPosition::new(xd, pos.y), LogicalSize::new(ld, tam.height))
            }
        }
        _ => (pos, tam),
    }
}

/// X do vao da tela dividida na janela, se ela esta aparecendo.
fn vao_da_divisao(janela: &Window) -> Option<f64> {
    let l = janelas::layout(janela.label());
    if l.tela_cheia {
        return None;
    }
    let p = l.divisao?.proporcao;
    let (pos, tam) = area_abas(janela);
    let (le, _, _) = metades(pos.x, tam.width, p);
    Some(pos.x + le)
}

pub fn ajustar_layout(janela: &Window) {
    for w in janela.webviews() {
        if w.label() == senhas::POPUP {
            let _ = w.hide(); // o campo mudou de lugar
        } else if janelas::eh_barra(w.label()) {
            let vao = vao_da_divisao(janela);
            let l = janelas::layout(janela.label());
            let janela = tamanho(janela);
            let _ = w.set_size(janela);
            let direita = if l.tela_cheia { (0.0, 0.0) } else { (l.direita as f64, l.painel as f64) };
            let formato = formato_barra(janela.width, janela.height, l.topo as f64, l.lateral as f64, l.extra as f64, vao, direita);
            nativo::recortar(&w, formato);
        } else if lateral::eh_lateral(w.label()) {
            lateral::posicionar(janela.app_handle(), janela, &w);
        } else if folha::eh_folha(w.label()) {
            folha::posicionar(janela, &w);
        } else {
            let (pos, tam) = area_da_aba(janela, w.label());
            por_em(&w, pos, tam);
        }
    }
}

/// Posicao e tamanho de uma vez: mudar so o tamanho faz o wry refazer a posicao pela janela em
/// que a webview nasceu, que sai errada numa aba que mudou de janela (janelas.rs)
pub(crate) fn por_em(w: &Webview, pos: LogicalPosition<f64>, tam: LogicalSize<f64>) {
    let _ = w.set_bounds(tauri::Rect { position: pos.into(), size: tam.into() });
}

pub(crate) fn aba(app: &AppHandle, id: &str) -> Result<Webview, String> {
    if !id.starts_with("aba-") {
        return Err("id de aba invalido".into());
    }
    app.get_webview(id).ok_or_else(|| format!("aba {id} nao existe"))
}

/// window.open: popup com tamanho (login OAuth etc.) abre em janela propria e mantem o
/// window.opener; link com target=_blank vira aba nova.
/// O popup fica no ambiente (`pasta`) da aba que abriu: o WebView2 exige, e o login dele vale
/// para o espaco certo.
#[derive(Clone, Serialize)]
pub struct AbrirAba {
    pub url: String,
    pub anonima: bool,
    /// Clique do meio ou Ctrl+clique: a aba abre atras, logo depois de `de` (a aba do link)
    pub atras: bool,
    pub de: Option<String>,
}

impl AbrirAba {
    pub fn na_frente(url: String, anonima: bool) -> Self {
        AbrirAba { url, anonima, atras: false, de: None }
    }
}

/// Aviso do abrir-atras.js: a proxima aba que esta aba pedir, logo em seguida, abre atras
static ATRAS: Mutex<Option<(String, Instant)>> = Mutex::new(None);

pub fn avisou_atras(aba: &str) {
    *ATRAS.lock().unwrap() = Some((aba.to_string(), Instant::now()));
}

/// O aviso vale uma vez, so para a aba que avisou e so por pouco tempo
fn tirar_atras(aba: &str) -> bool {
    matches!(ATRAS.lock().unwrap().take(), Some((de, quando)) if de == aba && quando.elapsed() < std::time::Duration::from_millis(1500))
}

/// Enderecos da linha de comando que a barra abre quando termina de carregar (padrao.rs)
struct Pendentes(std::sync::Mutex<Vec<String>>);

#[tauri::command]
fn enderecos_pendentes(pendentes: tauri::State<Pendentes>) -> Vec<String> {
    std::mem::take(&mut *pendentes.0.lock().unwrap())
}

/// Popup de aba anonima tambem e anonimo (o WebView2 exige o mesmo perfil da webview que abriu)
/// `privada`: a webview que abriu e InPrivate; `anonima`: a aba e anonima (aba nova sai anonima)
pub(crate) fn janela_nova(
    app: &AppHandle,
    aba: &str,
    url: Url,
    features: NewWindowFeatures,
    pasta: Option<PathBuf>,
    privada: bool,
    anonima: bool,
) -> NewWindowResponse<tauri::Wry> {
    // Aba ou janela aberta sem clique da pessoa: bloqueada (a barra mostra o selo para abrir
    // assim mesmo)
    if popups::bloquear(app, aba, url.as_str()) {
        return NewWindowResponse::Deny;
    }
    if features.size().is_none() {
        let atras = tirar_atras(aba);
        janelas::emitir_na_aba(app, aba, "abrir-aba", AbrirAba { url: url.into(), anonima, atras, de: Some(aba.to_string()) });
        return NewWindowResponse::Deny;
    }
    let label = format!("popup-{}", PROXIMO_POPUP.fetch_add(1, Ordering::Relaxed));
    let mut popup = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().unwrap()));
    if let Some(p) = pasta {
        popup = popup.data_directory(p);
    }
    let popup = popup
        .theme(tema_da_janela())
        .ambiente()
        .incognito(privada)
        .window_features(features)
        .title(url.as_str())
        .on_document_title_changed(|w, titulo| {
            let _ = w.set_title(&titulo);
        })
        .build();
    match popup {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}

/// Aba nova na janela da barra que pediu
#[tauri::command]
/// `atras`: aba aberta sem ir para ela (clique do meio): a pagina carrega escondida
async fn nova_aba(app: AppHandle, webview: Webview, id: String, url: String, espaco: Option<String>, anonima: Option<bool>, atras: Option<bool>) -> Result<(), String> {
    // O id vem da barra (ela ja guarda a aba antes dos primeiros eventos chegarem)
    if !id.starts_with("aba-") {
        return Err("id de aba invalido".into());
    }
    foto::reabrindo(&app, &id, &url);
    let janela = webview.window();
    let atras = atras == Some(true);
    let w = criar_aba(&app, &janela, &id, &url, espaco.as_deref().unwrap_or(ESPACO_PADRAO), anonima.unwrap_or(false), atras)?;
    if atras {
        nativo::esconder(&app, &w);
    }
    Ok(())
}

fn criar_aba(app: &AppHandle, janela: &Window, id: &str, url: &str, espaco: &str, anonima: bool, atras: bool) -> Result<Webview, String> {
    // Pagina do app numa aba de outro espaco ou anonima: abre no ambiente padrao, fora do modo
    // anonimo (onde esta o localStorage da barra), e renasce no espaco/anonima quando sai para
    // um site (nativo::ligar_eventos)
    let hospede = (espaco != ESPACO_PADRAO || anonima) && pagina_do_app(url);
    if anonima {
        app.state::<Estado>().anonimas.lock().unwrap().insert(id.to_string());
    }
    // Anonima (InPrivate): cookies e cache so na memoria, somem quando a ultima anonima fecha
    let privada = anonima && !hospede;
    let pasta = pasta_do_espaco(app, if hospede { ESPACO_PADRAO } else { espaco })?;
    let url = Url::parse(url).map_err(|e| e.to_string())?;
    let inicial = url.to_string();
    let (app_popup, pasta_popup, id_popup) = (app.clone(), pasta.clone(), id.to_string());
    let mut builder = WebviewBuilder::new(id, WebviewUrl::External(url));
    if let Some(p) = pasta {
        builder = builder.data_directory(p);
    }
    // Extensoes: postas depois de criar (extensoes::sincronizar), nao pelo extensions_path
    let builder = builder
        .ambiente()
        .background_color(FUNDO_ABA)
        // Nasce sem foco: quem decide e a barra (ativar_aba foca a pagina; Ctrl+T foca o endereco)
        .focused(false)
        .zoom_hotkeys_enabled(true) // Ctrl + roda / Ctrl +- dentro da pagina
        .incognito(privada)
        .initialization_script(if privada { "" } else { senhas::SCRIPT_CAPTURA }) // anonima nao salva nem preenche senha
        .initialization_script(if privada { "" } else { enderecos::SCRIPT }) // nem endereco
        .initialization_script(include_str!("cor.js")) // a barra pega a cor da pagina
        .initialization_script(include_str!("idioma.js")) // a barra oferece traduzir
        .initialization_script(leitura::SCRIPT_LEGIVEL) // a barra oferece o modo leitura
        .initialization_script(pip::SCRIPT_VIDEO) // a barra oferece o picture-in-picture
        .initialization_script(include_str!("cosmetico.js")) // esconde os espacos de anuncio (bloqueio.rs)
        .initialization_script(foto::SCRIPT) // aba com texto digitado nao fecha para liberar memoria
        .initialization_script(fachada::SCRIPT) // video do YouTube e chat do site so carregam ao clicar
        .initialization_script(include_str!("abrir-atras.js")) // clique do meio num link: aba atras
        .initialization_script(popups::script()) // clique ou tecla na pagina: o pop-up pode abrir
        .initialization_script(gestos::script()) // gestos do mouse (botao direito e arrastar)
        // Video com som so depois de um clique (opcao da abertura, como as do Chromium)
        .initialization_script_for_all_frames(if escuro::bloquear_autoplay() { include_str!("som.js") } else { "" })
        .initialization_script(midia::SCRIPT) // controle de midia da barra
        .on_document_title_changed(|w, titulo| {
            emitir(w.app_handle(), EstadoAba { id: w.label().into(), titulo: Some(titulo), ..Default::default() });
        })
        .on_page_load(|w, carga| {
            let terminou = matches!(carga.event(), PageLoadEvent::Finished);
            emitir(w.app_handle(), EstadoAba { id: w.label().into(), carregando: Some(!terminou), ..Default::default() });
            if terminou {
                foto::carregou(w.app_handle(), &w); // aba reaberta da foto: rolagem de volta
            }
        })
        .on_new_window(move |url, features| janela_nova(&app_popup, &id_popup, url, features, pasta_popup.clone(), privada, anonima));
    // Rede de seguranca: hospede saindo para um site por outro caminho que nao navegar_aba
    // (script da pagina). Cancela e renasce, mas o WebView2 ja mandou o pedido do documento com
    // os cookies do ambiente padrao: por isso a barra e as paginas do app usam navegar_aba.
    {
        let estado = app.state::<Estado>();
        let mut hospedes = estado.hospedes.lock().unwrap();
        if hospede {
            hospedes.insert(id.into(), (espaco.into(), anonima));
        } else {
            hospedes.remove(id);
        }
    }
    let builder = if hospede {
        let (app_nav, id_nav, espaco_nav) = (app.clone(), id.to_string(), espaco.to_string());
        let renasceu = std::sync::atomic::AtomicBool::new(false);
        builder.on_navigation(move |destino| {
            if pagina_do_app(destino.as_str()) {
                return true;
            }
            if !renasceu.swap(true, Ordering::Relaxed) {
                let (a, i, e) = (app_nav.clone(), id_nav.clone(), espaco_nav.clone());
                tauri::async_runtime::spawn(renascer_no_espaco(a, i, destino.to_string(), e, anonima));
            }
            false
        })
    } else {
        builder
    };
    let (mut pos, tam) = area_abas(janela);
    if atras {
        // Nasce fora da janela ate ser escondida (sem piscar por cima da aba atual); ao ser
        // mostrada, ajustar_layout poe no lugar
        pos.x = -(tam.width + 100.0);
    }
    let webview = janela.add_child(builder, pos, tam).map_err(|e| e.to_string())?;
    if let (false, Some(p)) = (privada, raiz_extensoes(app)) {
        nativo::com_core(&webview, move |core| extensoes::sincronizar(&core, p, true));
    }
    nativo::ligar_eventos(&webview, privada, anonima, hospede, &inicial);
    foto::anonima(app, id, anonima);
    // A barra cobre a janela inteira (recortada): fica sempre por cima das abas
    if let Some(ui) = app.get_webview(&janelas::barra(janela.label())) {
        nativo::trazer_para_frente(&ui);
    }
    Ok(webview)
}

/// Aba hospede saindo da pagina do app para `url`: fecha a webview do ambiente padrao e cria
/// outra, com o mesmo id, no ambiente do espaco. A barra nem percebe (so chegam eventos novos).
pub async fn renascer_no_espaco(app: AppHandle, id: String, url: String, espaco: String, anonima: bool) {
    let Some(velha) = app.get_webview(&id) else { return };
    let janela = velha.window();
    let visivel = !app.state::<Estado>().escondidas.lock().unwrap().contains_key(&id);
    app.state::<Estado>().frames.lock().unwrap().retain(|_, aba| *aba != id);
    let _ = velha.close();
    // O label so fica livre quando o fechamento termina
    for _ in 0..60 {
        if app.get_webview(&id).is_none() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    match criar_aba(&app, &janela, &id, &url, &espaco, anonima, false) {
        Ok(w) => {
            ajustar_layout(&janela); // tela dividida: volta para a metade dela
            if visivel {
                let _ = w.set_focus();
            } else {
                nativo::esconder(&app, &w);
            }
        }
        Err(e) => eprintln!("aba {id} nao renasceu no espaco {espaco}: {e}"),
    }
}

/// Espaco excluido (a barra ja fechou as abas dele): apaga a pasta, com cookies e logins. O
/// WebView2 demora a soltar os arquivos depois da ultima aba fechar; tenta por ate 30 s.
#[tauri::command]
async fn excluir_espaco(app: AppHandle, id: String) -> Result<(), String> {
    if id == ESPACO_PADRAO {
        return Err("o espaco padrao nao se exclui".into());
    }
    let Some(pasta) = pasta_do_espaco(&app, &id)? else { return Ok(()) };
    tauri::async_runtime::spawn(async move {
        for _ in 0..60 {
            if !pasta.exists() || std::fs::remove_dir_all(&pasta).is_ok() {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
        eprintln!("pasta do espaco ficou: {}", pasta.display());
    });
    Ok(())
}

/// Mostra a aba `id` e esconde as outras. Com `divisao` que inclui `id`, a parceira aparece
/// junto, cada uma numa metade.
/// So mexe nas abas da janela da barra que pediu (a aba pode ter acabado de ir para outra janela)
#[tauri::command]
async fn ativar_aba(app: AppHandle, webview: Webview, id: String, focar: bool, divisao: Option<Divisao>) -> Result<(), String> {
    let janela = aba(&app, &id)?.window();
    if janela.label() != webview.window().label() {
        return Ok(());
    }
    let divisao = divisao.filter(|d| d.esquerda != d.direita && (d.esquerda == id || d.direita == id));
    let parceira = match &divisao {
        Some(d) => Some(aba(&app, if d.esquerda == id { &d.direita } else { &d.esquerda })?.label().to_string()),
        None => None,
    };
    senhas::esconder_popup(&app);
    janelas::mudar_layout(janela.label(), |l| l.divisao = divisao);
    ajustar_layout(&janela); // antes de mostrar: a parceira ja aparece na metade dela
    for w in janela.webviews() {
        if !w.label().starts_with("aba-") {
            continue;
        }
        if parceira.as_deref() == Some(w.label()) {
            nativo::mostrar(&app, &w);
        } else if w.label() == id {
            nativo::mostrar(&app, &w);
            if focar {
                let _ = w.set_focus();
            }
        } else {
            nativo::esconder(&app, &w);
        }
    }
    Ok(())
}

/// `descartar`: so a pagina fecha (para liberar memoria); a aba continua na barra, com a foto
#[tauri::command]
async fn fechar_aba(app: AppHandle, id: String, descartar: Option<bool>) -> Result<(), String> {
    let w = aba(&app, &id)?;
    let janela = w.window();
    w.close().map_err(|e| e.to_string())?;
    let descartar = descartar == Some(true);
    esquecer_aba(&app, &id, !descartar);
    let restantes = janela.webviews().iter().filter(|w| w.label().starts_with("aba-") && w.label() != id).count();
    if restantes == 0 && !descartar {
        let _ = janela.close(); // nao sobrou aba: a janela fecha (a ultima fecha o navegador)
    }
    Ok(())
}

/// Aba fechada (ou descartada, `foto` = false: a foto fica para a volta): esquece o que era dela
pub fn esquecer_aba(app: &AppHandle, id: &str, foto: bool) {
    if foto {
        foto::esquecer(app, id);
        navegacao::esquecer_aba(id); // descartada segue recarregando (a barra recria a pagina)
    }
    midia::esquecer(id);
    popups::esquecer_aba(id);
    let estado = app.state::<Estado>();
    estado.escondidas.lock().unwrap().remove(id);
    estado.bloqueados.lock().unwrap().remove(id);
    estado.hospedes.lock().unwrap().remove(id);
    estado.anonimas.lock().unwrap().remove(id);
    claude::esquecer_aba(app, id);
    estado.frames.lock().unwrap().retain(|_, aba| aba != id);
    senhas::esquecer_aba(app, id);
    enderecos::esquecer_aba(app, id);
    traducao::esquecer_aba(app, id);
}

#[tauri::command]
async fn navegar(app: AppHandle, id: String, url: String) -> Result<(), String> {
    navegar_aba(&app, &id, &url)
}

/// Leva a aba ao endereco. Hospede indo para um site nao navega (o pedido sairia com os cookies
/// do ambiente padrao): renasce direto no ambiente/modo dela.
pub fn navegar_aba(app: &AppHandle, id: &str, url: &str) -> Result<(), String> {
    let destino = Url::parse(url).map_err(|e| e.to_string())?;
    let hospede = app.state::<Estado>().hospedes.lock().unwrap().get(id).cloned();
    if let (Some((espaco, anonima)), false) = (hospede, pagina_do_app(url)) {
        tauri::async_runtime::spawn(renascer_no_espaco(app.clone(), id.into(), url.into(), espaco, anonima));
        return Ok(());
    }
    let w = aba(app, id)?;
    w.navigate(destino).map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(())
}

#[tauri::command]
async fn voltar(app: AppHandle, id: String) -> Result<(), String> {
    nativo::com_core(&aba(&app, &id)?, |c| unsafe {
        let _ = c.GoBack();
    });
    Ok(())
}

#[tauri::command]
async fn avancar(app: AppHandle, id: String) -> Result<(), String> {
    nativo::com_core(&aba(&app, &id)?, |c| unsafe {
        let _ = c.GoForward();
    });
    Ok(())
}

#[tauri::command]
async fn parar(app: AppHandle, id: String) -> Result<(), String> {
    nativo::com_core(&aba(&app, &id)?, |c| unsafe {
        let _ = c.Stop();
    });
    Ok(())
}

#[tauri::command]
async fn recarregar(app: AppHandle, id: String) -> Result<(), String> {
    aba(&app, &id)?.reload().map_err(|e| e.to_string())
}

/// Previa de impressao do navegador (tem "Salvar como PDF" no destino). Ctrl+P dentro da pagina
/// o WebView2 ja abre sozinho; isto e para o menu e para o atalho com o foco na barra.
#[tauri::command]
async fn imprimir(app: AppHandle, id: String) -> Result<(), String> {
    let (tx, rx) = std::sync::mpsc::channel();
    nativo::com_core(&aba(&app, &id)?, move |c| {
        let r = c.cast::<ICoreWebView2_16>()
            .map_err(|_| "o WebView2 deste computador é antigo demais para imprimir".to_string())
            .and_then(|c| unsafe { c.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER) }.map_err(|e| e.to_string()));
        let _ = tx.send(r);
    });
    rx.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "a aba não respondeu".to_string())?
}

/// "Salvar como" do navegador: pagina completa, so o HTML ou arquivo unico (MHTML). Ctrl+S dentro
/// da pagina o WebView2 ja abre sozinho (e o site pode usar o atalho para ele mesmo).
#[tauri::command]
async fn salvar_pagina(app: AppHandle, id: String) -> Result<(), String> {
    let (tx, rx) = std::sync::mpsc::channel();
    nativo::com_core(&aba(&app, &id)?, move |c| {
        let r = c.cast::<ICoreWebView2_25>()
            .map_err(|_| "o WebView2 deste computador é antigo demais para salvar a página".to_string())
            .and_then(|c| unsafe { c.ShowSaveAsUI(&ShowSaveAsUICompletedHandler::create(Box::new(|_, _| Ok(())))) }.map_err(|e| e.to_string()));
        let _ = tx.send(r);
    });
    rx.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "a aba não respondeu".to_string())?
}

/// Ferramentas do desenvolvedor da aba, em janela propria (F12, Ctrl+Shift+I ou o menu).
#[tauri::command]
async fn devtools(app: AppHandle, id: String) -> Result<(), String> {
    nativo::abrir_devtools(&aba(&app, &id)?);
    Ok(())
}

#[tauri::command]
async fn zoom(app: AppHandle, id: String, passo: i32) -> Result<(), String> {
    nativo::zoom(&app, &aba(&app, &id)?, passo);
    Ok(())
}

/// Zoom guardado do site (zoom.ts): a barra aplica ao entrar no site
#[tauri::command]
async fn zoom_exato(app: AppHandle, id: String, zoom: f64) -> Result<(), String> {
    nativo::zoom_exato(&app, &aba(&app, &id)?, zoom);
    Ok(())
}

/// Arrastando a divisoria da tela dividida: so muda a proporcao (as abas continuam as mesmas).
#[tauri::command]
async fn ajustar_divisao(webview: Webview, proporcao: f64) -> Result<(), String> {
    let janela = webview.window();
    janelas::mudar_layout(janela.label(), |l| {
        if let Some(d) = l.divisao.as_mut() {
            d.proporcao = proporcao_valida(proporcao);
        }
    });
    ajustar_layout(&janela);
    Ok(())
}

/// Formato da barra: `topo` = altura da faixa de cima, `lateral` = largura da coluna de abas
/// (0 = abas em cima), `extra` = quanto a faixa cresce por cima da aba (lista aberta).
#[tauri::command]
/// `direita`, `painel` e `site`: o painel lateral (lateral.rs)
async fn layout_barra(
    webview: Webview,
    topo: u32,
    lateral: u32,
    extra: u32,
    direita: Option<u32>,
    painel: Option<u32>,
    site: Option<String>,
) -> Result<(), String> {
    let janela = webview.window();
    let site = site.filter(|s| lateral::site_valido(s).is_some());
    if let Some(s) = &site {
        lateral::garantir(webview.app_handle(), &janela, s)?;
    }
    janelas::mudar_layout(janela.label(), |l| {
        l.topo = topo.min(200);
        l.lateral = lateral.min(600);
        // Menu do botao direito na coluna de abas pode abrir bem embaixo: a faixa cresce ate ele
        l.extra = extra.min(4000);
        l.painel = if site.is_some() { painel.unwrap_or(0).min(2000) } else { 0 };
        l.direita = direita.unwrap_or(0).min(2200).max(l.painel);
        l.site = site;
    });
    ajustar_layout(&janela);
    Ok(())
}

/// Termo vazio encerra a busca.
#[tauri::command]
async fn buscar(app: AppHandle, id: String, termo: String) -> Result<(), String> {
    nativo::buscar(&aba(&app, &id)?, termo);
    Ok(())
}

#[tauri::command]
async fn buscar_proximo(app: AppHandle, id: String, anterior: bool) -> Result<(), String> {
    nativo::buscar_proximo(&aba(&app, &id)?, anterior);
    Ok(())
}

/// Janela anonima: outro processo do navegador, com a barra em modo anonimo (todas as abas
/// InPrivate, sem sessao, historico nem lista de downloads guardados)
#[tauri::command]
fn janela_anonima() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::process::Command::new(exe).arg(ARG_ANONIMA).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Tema escolhido nas Configuracoes: 0 = o do Windows, 1 = claro, 2 = escuro
static TEMA: AtomicU8 = AtomicU8::new(0);

/// Tema das janelas (Mica, barra de titulo); None = o do Windows
pub fn tema_da_janela() -> Option<tauri::Theme> {
    match TEMA.load(Ordering::Relaxed) {
        1 => Some(tauri::Theme::Light),
        2 => Some(tauri::Theme::Dark),
        _ => None,
    }
}

/// Os sites e as paginas do app recebem o tema (prefers-color-scheme) do perfil do WebView2.
/// Cada espaco e a anonima tem o seu: a aba nova tambem passa aqui (nativo::ligar_eventos).
pub fn aplicar_tema(core: &ICoreWebView2) {
    let esquema = match TEMA.load(Ordering::Relaxed) {
        1 => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT,
        2 => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
        _ => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO,
    };
    if let Ok(perfil) = core.cast::<ICoreWebView2_13>().and_then(|c| unsafe { c.Profile() }) {
        let _ = unsafe { perfil.SetPreferredColorScheme(esquema) };
    }
}

/// Tema escolhido nas Configuracoes: "sistema", "claro" ou "escuro"
#[tauri::command]
fn definir_tema(app: AppHandle, tema: String) {
    let t = match tema.as_str() {
        "claro" => 1,
        "escuro" => 2,
        _ => 0,
    };
    if TEMA.swap(t, Ordering::Relaxed) == t {
        return;
    }
    for w in app.windows().values() {
        let _ = w.set_theme(tema_da_janela());
    }
    for wv in app.webviews().values() {
        let _ = wv.with_webview(|pw| {
            if let Ok(core) = unsafe { pw.controller().CoreWebView2() } {
                aplicar_tema(&core);
            }
        });
    }
}

#[tauri::command]
fn configurar(
    app: AppHandle,
    bloquear: bool,
    dormir_min: u32,
    confirmar_senha: bool,
    fachadas: Option<bool>,
    perguntar_download: Option<bool>,
    preencher_formularios: Option<bool>,
    sem_bloqueio: Option<Vec<String>>,
    limpar_links: Option<bool>,
    avisos_cookies: Option<bool>,
    sempre_traduzir: Option<Vec<String>>,
    nunca_traduzir: Option<Vec<String>>,
    idioma: Option<String>,
    apagar_cookies: Option<bool>,
    manter_cookies: Option<Vec<String>>,
    bloquear_popups: Option<bool>,
    popups_permitidos: Option<Vec<String>>,
) {
    BLOQUEAR.store(bloquear, Ordering::Relaxed);
    popups::definir(bloquear_popups != Some(false), &popups_permitidos.unwrap_or_default());
    bloqueio::definir_liberados(&sem_bloqueio.unwrap_or_default());
    bloqueio::definir_avisos(avisos_cookies != Some(false));
    traducao::definir(&sempre_traduzir.unwrap_or_default(), &nunca_traduzir.unwrap_or_default(), &idioma.unwrap_or_default());
    limpeza::definir_ao_fechar(&app, apagar_cookies == Some(true), &manter_cookies.unwrap_or_default());
    rastreio::LIGADO.store(limpar_links != Some(false), Ordering::Relaxed);
    downloads::PERGUNTAR.store(perguntar_download == Some(true), Ordering::Relaxed);
    let preencher = preencher_formularios != Some(false);
    if PREENCHER.swap(preencher, Ordering::Relaxed) != preencher {
        for w in app.webviews().into_values().filter(|w| w.label().starts_with("aba-")) {
            nativo::preencher_formularios(&w, preencher);
        }
    }
    fachada::LIGADO.store(fachadas != Some(false), Ordering::Relaxed);
    senhas::CONFIRMAR_PREENCHER.store(confirmar_senha, Ordering::Relaxed);
    DORMIR_MIN.store(dormir_min.min(24 * 60), Ordering::Relaxed);
}

#[tauri::command]
async fn memoria(app: AppHandle) -> Result<memoria::Memoria, String> {
    let ui = janelas::barra_principal(&app).ok_or("barra nao existe")?;
    let frames = app.state::<Estado>().frames.lock().unwrap().clone();
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<memoria::Memoria, String>>();
    ui.with_webview(move |pw| unsafe {
        let mut tx = Some(tx);
        let env13 = match pw.environment().cast::<ICoreWebView2Environment13>() {
            Ok(e) => e,
            Err(e) => {
                let _ = tx.take().unwrap().send(Err(e.to_string()));
                return;
            }
        };
        let _ = env13.GetProcessExtendedInfos(&GetProcessExtendedInfosCompletedHandler::create(Box::new(
            move |_, lista| {
                let r = match lista {
                    Some(l) => memoria::somar(&l, &frames).map_err(|e| e.to_string()),
                    None => Err("WebView2 nao devolveu os processos".into()),
                };
                if let Some(tx) = tx.take() {
                    let _ = tx.send(r);
                }
                Ok(())
            },
        )));
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    // Ponte do Claude (claude.rs): fala MCP pelo stdin/stdout com o Claude e repassa ao Kestrel aberto
    if args.iter().any(|a| a == claude::ARG_MCP) {
        claude::ponte();
        return;
    }
    let anonima = args.iter().any(|a| a == ARG_ANONIMA);
    // Site instalado como aplicativo (aplicativos.rs): processo proprio, so com a janela dele
    let aplicativo = aplicativos::url_do_argumento(&args);
    if let Some(u) = &aplicativo {
        if !aplicativos::comecar(u) {
            return; // ja estava aberto: foi para a frente
        }
    }
    let pasta = std::env::current_dir().unwrap_or_default();
    let mut builder = tauri::Builder::default();
    // Uma instancia so (a janela anonima e outro processo e fica de fora): abrir o Kestrel de
    // novo, ou um link de outro programa, vai para a ultima janela com foco. O perfil de teste
    // (so no build de desenvolvimento) tambem fica de fora: roda ao lado do Kestrel aberto.
    if !anonima && aplicativo.is_none() && perfil_de_teste().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, pasta| {
            // Ctrl+N na janela anonima: janela nova aqui
            if args.iter().any(|a| a == janelas::ARG_NOVA_JANELA) {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Ok(j) = janelas::abrir(&app, serde_json::json!({})) {
                        let _ = j.set_focus();
                    }
                });
                return;
            }
            let Some(janela) = janelas::focada(app) else { return };
            limpeza::desistir_de_fechar(&janela);
            let _ = janela.unminimize();
            let _ = janela.set_focus();
            for url in padrao::enderecos_dos_argumentos(&args, std::path::Path::new(&pasta)) {
                let _ = app.emit_to(janelas::barra(janela.label()).as_str(), "abrir-aba", AbrirAba::na_frente(url, false));
            }
        }));
    }
    builder
        // A barra procura versao nova (src/atualizacao.ts); endereco e chave no tauri.conf.json
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Pendentes(std::sync::Mutex::new(padrao::enderecos_dos_argumentos(&args, &pasta))))
        .manage(Estado::default())
        .manage(senhas::Cofre::default())
        .manage(enderecos::Enderecos::default())
        .manage(claude::Claude::default())
        .manage(lateral::Lateral::default())
        .manage(traducao::Traducoes::default())
        .manage(painel::Painel::default())
        .manage(foto::Fotos::default())
        .manage(sincronia::Sincronia::default())
        .invoke_handler(tauri::generate_handler![
            nova_aba, fechar_aba, ativar_aba, foto::foto_da_aba, foto::fotos_da_sessao, navegar, voltar, avancar, parar, recarregar, zoom, buscar,
            buscar_proximo, memoria, layout_barra, ajustar_divisao, senhas::contas_do_site, senhas::preencher,
            senhas::salvar_pendente, senhas::descartar_pendente, senhas::abrir_senhas, senhas::listar_senhas,
            enderecos::preencher_endereco, enderecos::salvar_endereco_pendente, enderecos::descartar_endereco_pendente,
            enderecos::abrir_enderecos, enderecos::listar_enderecos, enderecos::salvar_endereco, enderecos::excluir_endereco,
            lateral::painel_recarregar, lateral::painel_endereco, lateral::painel_tirar,
            aplicativos::preparar_app, aplicativos::instalar_app, aplicativos::listar_apps, aplicativos::remover_app, aplicativos::abrir_app,
            claude::claude_ligar, claude::claude_estado, claude::claude_resposta, claude::claude_compartilhar,
            senhas::revelar_senha, senhas::salvar_conta, senhas::excluir_conta, senhas::importar_csv,
            senhas::popup_contas,
            senhas::sair_da_lista,
            excluir_espaco,
            configurar,
            definir_tema,
            janela_anonima,
            devtools,
            extensoes::extensoes,
            extensoes::remover_extensao,
            extensoes::abrir_pasta_extensoes,
            loja::instalar_da_loja,
            painel::abrir_painel,
            imprimir,
            salvar_pagina,
            leitura::modo_leitura,
            pip::picture_in_picture,
            som::silenciar_aba,
            nativo::definir_teclas,
            midia::midia,
            captura::congelar_aba,
            captura::capturar_area,
            menu_pagina::escolher_no_menu,
            qr::qr_code,
            tarefas::tarefas,
            tarefas::encerrar_tarefa,
            tarefas::ir_para_tarefa,
            tarefas::abrir_tarefas,
            certificado::certificados_ruins,
            captura::capturar_pagina,
            limpeza::limpar_dados,
            importar::perfis_de_outros_navegadores,
            importar::importar_de_navegador,
            permissoes::responder_permissao,
            permissoes::permissoes,
            permissoes::redefinir_permissao,
            padrao::estado_padrao,
            padrao::tornar_padrao,
            enderecos_pendentes,
            traducao::traduzir,
            traducao::traducao,
            downloads::cancelar_download,
            downloads::abrir_download,
            downloads::mostrar_download,
            senhas::usar_senha_forte,
            senhas::saude_das_senhas,
            senhas::verificar_vazamentos,
            senhas::exportar_senhas,
            sincronia::sincronizar,
            sincronia::sincronia_estado,
            sincronia::sincronia_pastas,
            sincronia::sincronia_pasta_usada,
            sincronia::sincronia_escolher,
            sincronia::sincronia_ligar,
            sincronia::sincronia_tipos,
            sincronia::sincronia_desligar,
            sincronia::sincronia_agora,
            sincronia::sincronia_abrir_pasta,
            sincronia::abrir_sincronia,
            janelas::nova_janela,
            janelas::dados_da_janela,
            janelas::sou_principal,
            janelas::destacar_aba,
            janelas::arrastar_janela,
            downloads::continuar_download,
            downloads::pausar_download,
            zoom_exato,
            janelas::ir_para_aba,
            janelas::mover_aba,
            escuro::opcoes_do_navegador,
            escuro::reiniciar_kestrel,
            sugestoes::sugestoes_da_busca,
            navegacao::historico_da_aba,
            navegacao::ir_no_historico,
            navegacao::recarga_automatica,
            navegacao::recarregar_se_parada,
            navegacao::pode_arquivar,
            gestos::definir_gestos,
            folha::fechar_folha,
            folha::fundo_da_folha,
            limpeza::apagar_dados_do_site
        ])
        .setup(move |app| {
            escuro::iniciar(app.handle()); // antes da primeira webview
            if let Some(u) = &aplicativo {
                aplicativos::abrir_janela(app.handle(), u)?;
                return Ok(());
            }
            janelas::criar(app.handle(), janelas::PRIMEIRA, None, None)?;
            // Bloqueio: motor do Brave com as listas (a janela anonima so usa o que a normal baixou)
            if let Some(p) = pasta_bloqueio(app.handle()) {
                bloqueio::iniciar(p, !std::env::args().any(|a| a == ARG_ANONIMA));
            }
            // Memoria apertada no Windows: as abas escondidas liberam a memoria na hora
            pressao::vigiar(app.handle().clone());
            // Fotos das abas para a proxima vez (a janela anonima nao guarda)
            if let (false, Some(p)) = (std::env::args().any(|a| a == ARG_ANONIMA), pasta_fotos(app.handle())) {
                foto::iniciar(app.handle(), p);
            }
            // Extensoes da Chrome Web Store: versao nova sozinha (a janela anonima deixa para a normal)
            if !std::env::args().any(|a| a == ARG_ANONIMA) {
                loja::agendar_atualizacoes(app.handle().clone());
                // Instalado: se registra como navegador no Windows (e mantem o caminho do exe em
                // dia). No desenvolvimento so pelo botao das Configuracoes.
                if !cfg!(debug_assertions) {
                    std::thread::spawn(|| {
                        let _ = padrao::registrar();
                    });
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o navegador");
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn metades_da_tela_dividida() {
        // 1280 - vao de 2 = 1278: 639 de cada lado, a direita comeca em 641
        assert_eq!(metades(0.0, 1280.0, 0.5), (639.0, 641.0, 639.0));
        // impar: a sobra fica na direita, nada passa da janela
        assert_eq!(metades(0.0, 1001.0, 0.5), (499.0, 501.0, 500.0));
        assert_eq!(metades(0.0, 0.0, 0.5), (0.0, 2.0, 0.0));
        // Com a coluna de abas (240): a area comeca depois dela, a direita vai ate o fim da janela
        assert_eq!(metades(240.0, 1040.0, 0.5), (519.0, 761.0, 519.0));
        // Divisoria arrastada: 1278 * 0.3 = 383,4 -> 383 para a esquerda
        assert_eq!(metades(0.0, 1280.0, 0.3), (383.0, 385.0, 895.0));
        // Fora dos limites ou numero estranho: nenhuma metade some
        assert_eq!(metades(0.0, 1280.0, 0.0).0, 191.0);
        assert_eq!(metades(0.0, 1280.0, f64::NAN).0, 639.0);
    }

    #[test]
    fn espaco_vira_pasta_so_com_nome_seguro() {
        assert!(espaco_valido("e-mk3j2a7"));
        assert!(espaco_valido("trabalho"));
        for ruim in ["", "..", "a/b", "a\\b", "C:", "Trabalho", "e x", "e.1", &"a".repeat(41)] {
            assert!(!espaco_valido(ruim), "{ruim:?}");
        }
    }

    #[test]
    fn aviso_atras_vale_uma_vez_e_so_para_a_aba_que_avisou() {
        avisou_atras("aba-1");
        assert!(!tirar_atras("aba-2")); // outra aba nao usa (e o aviso se perde)
        assert!(!tirar_atras("aba-1"));
        avisou_atras("aba-1");
        assert!(tirar_atras("aba-1"));
        assert!(!tirar_atras("aba-1")); // so uma vez
        *ATRAS.lock().unwrap() = Some(("aba-1".into(), Instant::now() - std::time::Duration::from_secs(2)));
        assert!(!tirar_atras("aba-1")); // velho demais
    }

    #[test]
    fn pagina_do_app_so_tauri_localhost() {
        assert!(pagina_do_app("http://tauri.localhost/novaaba.html"));
        assert!(pagina_do_app("http://tauri.localhost/historico.html?q=1"));
        assert!(!pagina_do_app("https://tauri.localhost.exemplo.com/"));
        assert!(!pagina_do_app("https://github.com/"));
        assert!(!pagina_do_app("about:blank"));
        assert!(!pagina_do_app("lixo"));
    }

    #[test]
    fn formato_da_barra() {
        // Abas em cima: so a faixa, crescida pela lista aberta
        let sem = (0.0, 0.0);
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 0.0, None, sem), vec![(0.0, 0.0, 1280.0, 82.0)]);
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 300.0, None, sem), vec![(0.0, 0.0, 1280.0, 382.0)]);
        // Tela dividida: a alca cobre o vao e 3 px de cada lado, da barra ate o fim
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 0.0, Some(639.0), sem)[1], (636.0, 82.0, 8.0, 718.0));
        // Abas na lateral: faixa de cima + coluna ate o fim da janela
        assert_eq!(
            formato_barra(1280.0, 800.0, 44.0, 240.0, 0.0, None, sem),
            vec![(0.0, 0.0, 1280.0, 44.0), (0.0, 44.0, 240.0, 756.0)]
        );
        // A lista nunca passa da janela
        assert_eq!(formato_barra(1280.0, 300.0, 82.0, 0.0, 600.0, None, sem)[0].3, 300.0);
        // Painel lateral fechado: so a coluna de icones na direita
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 0.0, None, (44.0, 0.0))[1], (1236.0, 82.0, 44.0, 718.0));
        // Aberto (400): coluna, cabecalho do painel e a alca na beira dele (6 px na aba + a linha)
        assert_eq!(
            formato_barra(1280.0, 800.0, 82.0, 0.0, 0.0, None, (444.0, 400.0))[1..],
            [(1236.0, 82.0, 44.0, 718.0), (836.0, 82.0, 400.0, 36.0), (830.0, 82.0, 7.0, 718.0)]
        );
    }
}
