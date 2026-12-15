// Navegador: uma janela sem moldura com duas camadas de webview.
// - "ui": a barra (abas + endereco), em React, no topo.
// - "aba-N": uma webview por aba, embaixo da barra; so a ativa fica visivel.
// Tudo WebView2 (o Chromium do Edge que ja vem no Windows).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bloqueio;
mod downloads;
mod fachada;
mod foto;
mod pressao;
mod extensoes;
mod importar;
mod leitura;
mod limpeza;
mod loja;
mod padrao;
mod painel;
mod permissoes;
mod captura;
mod pip;
mod som;
mod memoria;
mod nativo;
mod senhas;
mod scriptlets;
mod sincronia;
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
    window::WindowBuilder,
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl,
    WebviewWindowBuilder, Window, WindowEvent,
};
use webview2_com::{GetProcessExtendedInfosCompletedHandler, Microsoft::Web::WebView2::Win32::*, ShowSaveAsUICompletedHandler};
use windows::core::Interface;

pub const JANELA: &str = "main";
pub const UI: &str = "ui";
// Altura inicial da barra em px logicos (abas em cima: 38 + 44); depois a barra informa a dela
const ALTURA_BARRA: u32 = 82;

/// Fundo da aba: branco como em todo navegador. Pagina sem cor de fundo propria conta com
/// isso (texto preto); fundo escuro no tema escuro deixava esse texto ilegivel.
const FUNDO_ABA: Color = Color(255, 255, 255, 255);

static PROXIMO_POPUP: AtomicU32 = AtomicU32::new(1);
/// Um video em tela cheia: a aba ativa ocupa a janela toda e a barra some
pub static TELA_CHEIA: AtomicBool = AtomicBool::new(false);
/// Px que a barra avanca sobre a aba (lista de sugestoes do endereco aberta)
static EXTRA_BARRA: AtomicU32 = AtomicU32::new(0);
/// Onde a aba comeca: altura da barra e largura da coluna de abas (0 = abas em cima)
static TOPO: AtomicU32 = AtomicU32::new(ALTURA_BARRA);
static LATERAL: AtomicU32 = AtomicU32::new(0);
/// Configuracoes (a barra manda ao abrir e quando mudam)
pub static BLOQUEAR: AtomicBool = AtomicBool::new(true);
/// Minutos ate a aba fora de vista dormir; 0 = nunca
pub static DORMIR_MIN: AtomicU32 = AtomicU32::new(5);
const ARG_ANONIMA: &str = "--anonima";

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
}

/// Espaco de sempre: a pasta padrao do WebView2, com os logins de antes dos espacos.
pub const ESPACO_PADRAO: &str = "padrao";

/// O id do espaco vira nome de pasta: so letra minuscula, numero e hifen.
fn espaco_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// So no build de teste: NAVEGADOR_PERFIL troca a pasta de todas as webviews, para testar
/// sem tocar no perfil do usuario (WEBVIEW2_USER_DATA_FOLDER passaria por cima dos espacos).
fn perfil_de_teste() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(p) = std::env::var_os("NAVEGADOR_PERFIL") {
        return Some(p.into());
    }
    None
}

/// Extensoes do Chrome descompactadas, uma pasta cada, em <dados do app>/extensoes (a pasta
/// pode nao existir). Toda webview liga as extensoes (`browser_extensions_enabled`): as que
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
}

#[derive(Clone, Serialize)]
struct Atalho {
    acao: &'static str,
    id: String,
}

pub fn emitir(app: &AppHandle, estado: EstadoAba) {
    let _ = app.emit_to(UI, "aba", estado);
}

pub fn emitir_atalho(app: &AppHandle, acao: &'static str, id: &str) {
    let _ = app.emit_to(UI, "atalho", Atalho { acao, id: id.into() });
}

/// Tamanho da area util da janela em px logicos.
pub(crate) fn tamanho(janela: &Window) -> LogicalSize<f64> {
    let escala = janela.scale_factor().unwrap_or(1.0);
    janela
        .inner_size()
        .map(|t| t.to_logical::<f64>(escala))
        .unwrap_or(LogicalSize::new(1280.0, 800.0))
}

/// Area das abas: a janela menos a barra e a coluna de abas (ou a janela toda com video em tela cheia).
fn area_abas(janela: &Window) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let tam = tamanho(janela);
    let (topo, lateral) = if TELA_CHEIA.load(Ordering::Relaxed) {
        (0.0, 0.0)
    } else {
        (TOPO.load(Ordering::Relaxed) as f64, LATERAL.load(Ordering::Relaxed) as f64)
    };
    (
        LogicalPosition::new(lateral, topo),
        LogicalSize::new((tam.width - lateral).max(0.0), (tam.height - topo).max(0.0)),
    )
}

/// A barra cobre a janela toda, mas so recebe clique e aparece no formato dela (px logicos
/// x, y, largura, altura): a faixa de cima (crescida pela lista aberta), a coluna de abas e,
/// na tela dividida, a alca da divisoria (`divisoria` = x do vao entre as metades).
/// Fora disso o Windows entrega o clique para a aba de baixo.
fn formato_barra(largura: f64, altura: f64, topo: f64, lateral: f64, extra: f64, divisoria: Option<f64>) -> Vec<(f64, f64, f64, f64)> {
    let mut r = vec![(0.0, 0.0, largura, (topo + extra).min(altura))];
    if lateral > 0.0 && altura > topo {
        r.push((0.0, topo, lateral, altura - topo));
    }
    if let (Some(x), true) = (divisoria, altura > topo) {
        r.push((x - ALCA, topo, VAO + 2.0 * ALCA, altura - topo));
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
/// So fica guardada enquanto uma das duas e a aba ativa (as duas estao na tela)
static DIVISAO: Mutex<Option<Divisao>> = Mutex::new(None);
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
    if TELA_CHEIA.load(Ordering::Relaxed) {
        return (pos, tam);
    }
    match DIVISAO.lock().unwrap().as_ref() {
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
    if TELA_CHEIA.load(Ordering::Relaxed) {
        return None;
    }
    let p = DIVISAO.lock().unwrap().as_ref()?.proporcao;
    let (pos, tam) = area_abas(janela);
    let (le, _, _) = metades(pos.x, tam.width, p);
    Some(pos.x + le)
}

pub fn ajustar_layout(janela: &Window) {
    for w in janela.webviews() {
        if w.label() == senhas::POPUP {
            let _ = w.hide(); // o campo mudou de lugar
        } else if w.label() == UI {
            let vao = vao_da_divisao(janela);
            let janela = tamanho(janela);
            let _ = w.set_size(janela);
            let formato = formato_barra(
                janela.width,
                janela.height,
                TOPO.load(Ordering::Relaxed) as f64,
                LATERAL.load(Ordering::Relaxed) as f64,
                EXTRA_BARRA.load(Ordering::Relaxed) as f64,
                vao,
            );
            nativo::recortar(&w, formato);
        } else {
            let (pos, tam) = area_da_aba(janela, w.label());
            let _ = w.set_position(pos);
            let _ = w.set_size(tam);
        }
    }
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
}

/// Enderecos da linha de comando que a barra abre quando termina de carregar (padrao.rs)
struct Pendentes(std::sync::Mutex<Vec<String>>);

#[tauri::command]
fn enderecos_pendentes(pendentes: tauri::State<Pendentes>) -> Vec<String> {
    std::mem::take(&mut *pendentes.0.lock().unwrap())
}

/// Popup de aba anonima tambem e anonimo (o WebView2 exige o mesmo perfil da webview que abriu)
/// `privada`: a webview que abriu e InPrivate; `anonima`: a aba e anonima (aba nova sai anonima)
fn janela_nova(
    app: &AppHandle,
    url: Url,
    features: NewWindowFeatures,
    pasta: Option<PathBuf>,
    privada: bool,
    anonima: bool,
) -> NewWindowResponse<tauri::Wry> {
    if features.size().is_none() {
        let _ = app.emit_to(UI, "abrir-aba", AbrirAba { url: url.into(), anonima });
        return NewWindowResponse::Deny;
    }
    let label = format!("popup-{}", PROXIMO_POPUP.fetch_add(1, Ordering::Relaxed));
    let mut popup = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().unwrap()));
    if let Some(p) = pasta {
        popup = popup.data_directory(p);
    }
    let popup = popup
        .theme(tema_da_janela())
        .browser_extensions_enabled(true)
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

#[tauri::command]
async fn nova_aba(app: AppHandle, id: String, url: String, espaco: Option<String>, anonima: Option<bool>) -> Result<(), String> {
    // O id vem da barra (ela ja guarda a aba antes dos primeiros eventos chegarem)
    if !id.starts_with("aba-") {
        return Err("id de aba invalido".into());
    }
    foto::reabrindo(&app, &id, &url);
    criar_aba(&app, &id, &url, espaco.as_deref().unwrap_or(ESPACO_PADRAO), anonima.unwrap_or(false)).map(|_| ())
}

fn criar_aba(app: &AppHandle, id: &str, url: &str, espaco: &str, anonima: bool) -> Result<Webview, String> {
    // Pagina do app numa aba de outro espaco ou anonima: abre no ambiente padrao, fora do modo
    // anonimo (onde esta o localStorage da barra), e renasce no espaco/anonima quando sai para
    // um site (nativo::ligar_eventos)
    let hospede = (espaco != ESPACO_PADRAO || anonima) && pagina_do_app(url);
    // Anonima (InPrivate): cookies e cache so na memoria, somem quando a ultima anonima fecha
    let privada = anonima && !hospede;
    let pasta = pasta_do_espaco(app, if hospede { ESPACO_PADRAO } else { espaco })?;
    let url = Url::parse(url).map_err(|e| e.to_string())?;
    let janela = app.get_window(JANELA).ok_or("janela principal nao existe")?;
    let (app_popup, pasta_popup) = (app.clone(), pasta.clone());
    let mut builder = WebviewBuilder::new(id, WebviewUrl::External(url));
    if let Some(p) = pasta {
        builder = builder.data_directory(p);
    }
    // Extensoes: postas depois de criar (extensoes::sincronizar), nao pelo extensions_path
    let builder = builder
        .browser_extensions_enabled(true)
        .background_color(FUNDO_ABA)
        // Nasce sem foco: quem decide e a barra (ativar_aba foca a pagina; Ctrl+T foca o endereco)
        .focused(false)
        .zoom_hotkeys_enabled(true) // Ctrl + roda / Ctrl +- dentro da pagina
        .incognito(privada)
        .initialization_script(if privada { "" } else { senhas::SCRIPT_CAPTURA }) // anonima nao salva nem preenche senha
        .initialization_script(include_str!("cor.js")) // a barra pega a cor da pagina
        .initialization_script(include_str!("idioma.js")) // a barra oferece traduzir
        .initialization_script(leitura::SCRIPT_LEGIVEL) // a barra oferece o modo leitura
        .initialization_script(pip::SCRIPT_VIDEO) // a barra oferece o picture-in-picture
        .initialization_script(include_str!("cosmetico.js")) // esconde os espacos de anuncio (bloqueio.rs)
        .initialization_script(foto::SCRIPT) // aba com texto digitado nao fecha para liberar memoria
        .initialization_script(fachada::SCRIPT) // video do YouTube e chat do site so carregam ao clicar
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
        .on_new_window(move |url, features| janela_nova(&app_popup, url, features, pasta_popup.clone(), privada, anonima));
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
    let (pos, tam) = area_abas(&janela);
    let webview = janela.add_child(builder, pos, tam).map_err(|e| e.to_string())?;
    if let (false, Some(p)) = (privada, raiz_extensoes(app)) {
        nativo::com_core(&webview, move |core| extensoes::sincronizar(&core, p, true));
    }
    nativo::ligar_eventos(&webview, privada, anonima, hospede);
    foto::anonima(app, id, anonima);
    // A barra cobre a janela inteira (recortada): fica sempre por cima das abas
    if let Some(ui) = app.get_webview(UI) {
        nativo::trazer_para_frente(&ui);
    }
    Ok(webview)
}

/// Aba hospede saindo da pagina do app para `url`: fecha a webview do ambiente padrao e cria
/// outra, com o mesmo id, no ambiente do espaco. A barra nem percebe (so chegam eventos novos).
pub async fn renascer_no_espaco(app: AppHandle, id: String, url: String, espaco: String, anonima: bool) {
    let Some(velha) = app.get_webview(&id) else { return };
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
    match criar_aba(&app, &id, &url, &espaco, anonima) {
        Ok(w) => {
            if let Some(janela) = app.get_window(JANELA) {
                ajustar_layout(&janela); // tela dividida: volta para a metade dela
            }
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
#[tauri::command]
async fn ativar_aba(app: AppHandle, id: String, focar: bool, divisao: Option<Divisao>) -> Result<(), String> {
    aba(&app, &id)?;
    let divisao = divisao.filter(|d| d.esquerda != d.direita && (d.esquerda == id || d.direita == id));
    let parceira = match &divisao {
        Some(d) => Some(aba(&app, if d.esquerda == id { &d.direita } else { &d.esquerda })?.label().to_string()),
        None => None,
    };
    let janela = app.get_window(JANELA).ok_or("janela principal nao existe")?;
    senhas::esconder_popup(&app);
    *DIVISAO.lock().unwrap() = divisao;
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
    aba(&app, &id)?.close().map_err(|e| e.to_string())?;
    if descartar != Some(true) {
        foto::esquecer(&app, &id);
    }
    let estado = app.state::<Estado>();
    estado.escondidas.lock().unwrap().remove(&id);
    estado.bloqueados.lock().unwrap().remove(&id);
    estado.hospedes.lock().unwrap().remove(&id);
    estado.frames.lock().unwrap().retain(|_, aba| *aba != id);
    senhas::esquecer_aba(&app, &id);
    traducao::esquecer_aba(&app, &id);
    let restantes = app
        .get_window(JANELA)
        .map(|j| j.webviews().iter().filter(|w| w.label().starts_with("aba-") && w.label() != id).count())
        .unwrap_or(0);
    if restantes == 0 {
        app.exit(0); // nao sobrou aba
    }
    Ok(())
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

/// Arrastando a divisoria da tela dividida: so muda a proporcao (as abas continuam as mesmas).
#[tauri::command]
async fn ajustar_divisao(app: AppHandle, proporcao: f64) -> Result<(), String> {
    if let Some(d) = DIVISAO.lock().unwrap().as_mut() {
        d.proporcao = proporcao_valida(proporcao);
    }
    ajustar_layout(&app.get_window(JANELA).ok_or("janela principal nao existe")?);
    Ok(())
}

/// Formato da barra: `topo` = altura da faixa de cima, `lateral` = largura da coluna de abas
/// (0 = abas em cima), `extra` = quanto a faixa cresce por cima da aba (lista aberta).
#[tauri::command]
async fn layout_barra(app: AppHandle, topo: u32, lateral: u32, extra: u32) -> Result<(), String> {
    TOPO.store(topo.min(200), Ordering::Relaxed);
    LATERAL.store(lateral.min(600), Ordering::Relaxed);
    // Menu do botao direito na coluna de abas pode abrir bem embaixo: a faixa cresce ate ele
    EXTRA_BARRA.store(extra.min(4000), Ordering::Relaxed);
    ajustar_layout(&app.get_window(JANELA).ok_or("janela principal nao existe")?);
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
fn configurar(bloquear: bool, dormir_min: u32, confirmar_senha: bool, fachadas: Option<bool>) {
    BLOQUEAR.store(bloquear, Ordering::Relaxed);
    fachada::LIGADO.store(fachadas != Some(false), Ordering::Relaxed);
    senhas::CONFIRMAR_PREENCHER.store(confirmar_senha, Ordering::Relaxed);
    DORMIR_MIN.store(dormir_min.min(24 * 60), Ordering::Relaxed);
}

#[tauri::command]
async fn memoria(app: AppHandle) -> Result<memoria::Memoria, String> {
    let ui = app.get_webview(UI).ok_or("barra nao existe")?;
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
    let anonima = args.iter().any(|a| a == ARG_ANONIMA);
    let pasta = std::env::current_dir().unwrap_or_default();
    let mut builder = tauri::Builder::default();
    // Uma instancia so (a janela anonima e outro processo e fica de fora): abrir o Kestrel de
    // novo, ou um link de outro programa, vai para a janela que ja esta aberta. O perfil de teste
    // (so no build de desenvolvimento) tambem fica de fora: roda ao lado do Kestrel aberto.
    if !anonima && perfil_de_teste().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, pasta| {
            if let Some(janela) = app.get_window(JANELA) {
                let _ = janela.unminimize();
                let _ = janela.set_focus();
            }
            for url in padrao::enderecos_dos_argumentos(&args, std::path::Path::new(&pasta)) {
                let _ = app.emit_to(UI, "abrir-aba", AbrirAba { url, anonima: false });
            }
        }));
    }
    builder
        // A barra procura versao nova (src/atualizacao.ts); endereco e chave no tauri.conf.json
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Pendentes(std::sync::Mutex::new(padrao::enderecos_dos_argumentos(&args, &pasta))))
        .manage(Estado::default())
        .manage(senhas::Cofre::default())
        .manage(traducao::Traducoes::default())
        .manage(painel::Painel::default())
        .manage(foto::Fotos::default())
        .manage(sincronia::Sincronia::default())
        .invoke_handler(tauri::generate_handler![
            nova_aba, fechar_aba, ativar_aba, foto::foto_da_aba, foto::fotos_da_sessao, navegar, voltar, avancar, parar, recarregar, zoom, buscar,
            buscar_proximo, memoria, layout_barra, ajustar_divisao, senhas::contas_do_site, senhas::preencher,
            senhas::salvar_pendente, senhas::descartar_pendente, senhas::abrir_senhas, senhas::listar_senhas,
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
            sincronia::abrir_sincronia
        ])
        .setup(|app| {
            let janela = WindowBuilder::new(app, JANELA)
                .title("Kestrel")
                .inner_size(1280.0, 800.0)
                .min_inner_size(480.0, 320.0)
                .decorations(false)
                // Mica do Windows 11: a barra (transparente) fica fosca com a cor do papel de parede
                .transparent(true)
                .effects(tauri::utils::config::WindowEffectsConfig {
                    effects: vec![tauri::window::Effect::Mica],
                    ..Default::default()
                })
                .center()
                .build()?;
            let mut barra = WebviewBuilder::new(UI, WebviewUrl::App("index.html".into()))
                .transparent(true)
                .browser_extensions_enabled(true); // igual as abas (mesma pasta do WebView2)
            if std::env::args().any(|a| a == ARG_ANONIMA) {
                barra = barra.initialization_script("window.navegadorAnonima = true;");
            }
            if let Some(p) = perfil_de_teste() {
                barra = barra.data_directory(p);
            }
            janela.add_child(
                barra,
                LogicalPosition::new(0.0, 0.0),
                tamanho(&janela),
            )?;
            ajustar_layout(&janela); // recorta a barra antes da primeira aba aparecer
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
            let (j, app_) = (janela.clone(), app.handle().clone());
            janela.on_window_event(move |e| match e {
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => ajustar_layout(&j),
                WindowEvent::Destroyed => app_.exit(0), // fecha popups que ficaram abertos
                _ => {}
            });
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
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 0.0, None), vec![(0.0, 0.0, 1280.0, 82.0)]);
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 300.0, None), vec![(0.0, 0.0, 1280.0, 382.0)]);
        // Tela dividida: a alca cobre o vao e 3 px de cada lado, da barra ate o fim
        assert_eq!(formato_barra(1280.0, 800.0, 82.0, 0.0, 0.0, Some(639.0))[1], (636.0, 82.0, 8.0, 718.0));
        // Abas na lateral: faixa de cima + coluna ate o fim da janela
        assert_eq!(
            formato_barra(1280.0, 800.0, 44.0, 240.0, 0.0, None),
            vec![(0.0, 0.0, 1280.0, 44.0), (0.0, 44.0, 240.0, 756.0)]
        );
        // A lista nunca passa da janela
        assert_eq!(formato_barra(1280.0, 300.0, 82.0, 0.0, 600.0, None)[0].3, 300.0);
    }
}
