// Varias janelas no mesmo processo, como no Chrome. Cada janela ("main" ou "janela-N") tem a
// barra dela ("ui" ou "ui-N") e as abas dela: a webview de uma aba e filha da janela onde esta.
// Arrastar uma aba para fora da faixa abre uma janela nova com ela, que segue o mouse ate soltar
// (a pagina nao recarrega: a webview muda de janela). Solta sobre a barra de outra janela, a aba
// entra nela. A barra da janela mais antiga e a principal: cuida do que vale para o navegador
// todo (pedidos das paginas do app, sincronizacao, atualizacao).
use crate::escuro::Ambiente;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Webview, WebviewBuilder,
    WebviewUrl, Window, WindowBuilder, WindowEvent,
};
use windows::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{
            GetCursorPos, GetSystemMetrics, GetTopWindow, GetWindow, GetWindowLongW, GetWindowRect, IsIconic,
            IsWindowVisible, GWL_EXSTYLE, GW_HWNDNEXT, SM_SWAPBUTTON, WS_EX_TRANSPARENT,
        },
    },
};

use crate::{ajustar_layout, tamanho, Divisao, ALTURA_BARRA};

pub const PRIMEIRA: &str = "main";
const PREFIXO: &str = "janela-";
const BARRA_DA_PRIMEIRA: &str = "ui";
const PREFIXO_BARRA: &str = "ui-";
/// Abre uma janela nova no Kestrel que ja esta aberto (Ctrl+N na janela anonima)
pub const ARG_NOVA_JANELA: &str = "--nova-janela";
/// Numero da proxima janela: nunca repete (as abas guardam o numero no id)
static PROXIMA: AtomicU32 = AtomicU32::new(2);

fn numero_do_rotulo(rotulo: &str, prefixo: &str) -> Option<u32> {
    rotulo.strip_prefix(prefixo)?.parse().ok()
}

pub fn eh_janela(rotulo: &str) -> bool {
    rotulo == PRIMEIRA || numero_do_rotulo(rotulo, PREFIXO).is_some()
}

pub fn eh_barra(rotulo: &str) -> bool {
    rotulo == BARRA_DA_PRIMEIRA || numero_do_rotulo(rotulo, PREFIXO_BARRA).is_some()
}

/// Ordem da janela: a primeira e 1
fn numero(janela: &str) -> u32 {
    if janela == PRIMEIRA {
        1
    } else {
        numero_do_rotulo(janela, PREFIXO).unwrap_or(u32::MAX)
    }
}

/// Rotulo da barra da janela
pub fn barra(janela: &str) -> String {
    if janela == PRIMEIRA {
        BARRA_DA_PRIMEIRA.into()
    } else {
        format!("{PREFIXO_BARRA}{}", numero(janela))
    }
}

fn novo_rotulo() -> String {
    format!("{PREFIXO}{}", PROXIMA.fetch_add(1, Ordering::Relaxed))
}

// --- Formato de cada janela ---

/// Onde a barra termina e as abas comecam, em px logicos (a barra informa: layout_barra), e o
/// que muda a area das abas: video em tela cheia e tela dividida.
#[derive(Clone)]
pub struct Layout {
    /// Altura da faixa de cima
    pub topo: u32,
    /// Largura da coluna de abas (0 = abas em cima)
    pub lateral: u32,
    /// Quanto a faixa cresce por cima da aba (lista de sugestoes aberta)
    pub extra: u32,
    pub tela_cheia: bool,
    /// So fica guardada enquanto uma das duas e a aba ativa (as duas estao na tela)
    pub divisao: Option<Divisao>,
    /// Painel lateral (lateral.rs): largura da coluna de icones mais a do painel aberto, a
    /// largura do painel (0 = fechado) e o site aberto nele
    pub direita: u32,
    pub painel: u32,
    pub site: Option<String>,
}

impl Default for Layout {
    fn default() -> Self {
        Layout { topo: ALTURA_BARRA, lateral: 0, extra: 0, tela_cheia: false, divisao: None, direita: 0, painel: 0, site: None }
    }
}

static LAYOUTS: Mutex<Option<HashMap<String, Layout>>> = Mutex::new(None);

pub fn layout(janela: &str) -> Layout {
    LAYOUTS.lock().unwrap().as_ref().and_then(|m| m.get(janela).cloned()).unwrap_or_default()
}

pub fn mudar_layout<T>(janela: &str, f: impl FnOnce(&mut Layout) -> T) -> T {
    let mut todos = LAYOUTS.lock().unwrap();
    f(todos.get_or_insert_with(HashMap::new).entry(janela.into()).or_default())
}

/// Video em tela cheia na janela da aba
pub fn em_tela_cheia(app: &AppHandle, aba: &str) -> bool {
    janela_da_aba(app, aba).is_some_and(|j| layout(j.label()).tela_cheia)
}

// --- Quem e quem ---

/// Janelas do navegador abertas, da mais antiga para a mais nova
pub fn janelas(app: &AppHandle) -> Vec<Window> {
    let mut v: Vec<Window> = app.windows().into_values().filter(|j| eh_janela(j.label())).collect();
    v.sort_by_key(|j| numero(j.label()));
    v
}

/// A janela mais antiga: a barra dela e a principal
pub fn principal(app: &AppHandle) -> Option<Window> {
    janelas(app).into_iter().next()
}

/// Webview da barra principal (serve para chegar no perfil padrao do WebView2)
pub fn barra_principal(app: &AppHandle) -> Option<Webview> {
    principal(app).and_then(|j| app.get_webview(&barra(j.label())))
}

pub fn janela_da_aba(app: &AppHandle, aba: &str) -> Option<Window> {
    app.get_webview(aba).map(|w| w.window()).filter(|j| eh_janela(j.label()))
}

/// Barra da janela da aba (sem a aba: a principal)
pub fn barra_da_aba(app: &AppHandle, aba: &str) -> Option<String> {
    janela_da_aba(app, aba).or_else(|| principal(app)).map(|j| barra(j.label()))
}

/// Avisa a barra da janela onde a aba esta
pub fn emitir_na_aba<S: Serialize + Clone>(app: &AppHandle, aba: &str, evento: &str, dado: S) {
    if let Some(b) = barra_da_aba(app, aba) {
        let _ = app.emit_to(b.as_str(), evento, dado);
    }
}

pub fn emitir_na_principal<S: Serialize + Clone>(app: &AppHandle, evento: &str, dado: S) {
    if let Some(j) = principal(app) {
        let _ = app.emit_to(barra(j.label()).as_str(), evento, dado);
    }
}

pub fn emitir_nas_barras<S: Serialize + Clone>(app: &AppHandle, evento: &str, dado: S) {
    for j in janelas(app) {
        let _ = app.emit_to(barra(j.label()).as_str(), evento, dado.clone());
    }
}

/// Ultima janela do navegador que teve o foco
static FOCADA: Mutex<String> = Mutex::new(String::new());

/// Onde vai o link de outro programa: a ultima janela com foco
pub fn focada(app: &AppHandle) -> Option<Window> {
    let rotulo = FOCADA.lock().unwrap().clone();
    app.get_window(&rotulo).filter(|j| eh_janela(j.label())).or_else(|| principal(app))
}

// --- Abrir e fechar ---

/// O que a barra de cada janela nova abre (dados_da_janela)
static DADOS: Mutex<Option<HashMap<String, Value>>> = Mutex::new(None);
static INICIOU: AtomicBool = AtomicBool::new(false);

/// Cria a janela `rotulo` com a barra dela. `onde`: posicao e tamanho em px fisicos (sem: no
/// meio da tela). `dados`: o que a barra vai abrir (dados_da_janela).
pub fn criar(
    app: &AppHandle,
    rotulo: &str,
    onde: Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>,
    dados: Option<Value>,
) -> tauri::Result<Window> {
    if let Some(d) = dados {
        DADOS.lock().unwrap().get_or_insert_with(HashMap::new).insert(rotulo.into(), d);
    }
    let janela = WindowBuilder::new(app, rotulo)
        .title("Kestrel")
        .inner_size(1280.0, 800.0)
        .min_inner_size(480.0, 320.0)
        .decorations(false)
        .theme(crate::tema_da_janela())
        // Mica do Windows 11: a barra (transparente) fica fosca com a cor do papel de parede
        .transparent(true)
        // Fundo vazio de verdade: desde o Tauri 2.13 a janela transparente sem cor de fundo fica
        // com o fundo branco por tras da barra (no escuro, a barra ficava cinza)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .effects(tauri::utils::config::WindowEffectsConfig {
            effects: vec![tauri::window::Effect::Mica],
            ..Default::default()
        })
        .center()
        // Com lugar marcado, so aparece depois de ir para la
        .visible(onde.is_none())
        .build()?;
    if let Some((pos, tam)) = onde {
        let _ = janela.set_size(tam);
        let _ = janela.set_position(pos);
        let _ = janela.show();
    }
    let mut b = WebviewBuilder::new(barra(rotulo), WebviewUrl::App("index.html".into()))
        .transparent(true)
        .ambiente(); // igual as abas (mesma pasta do WebView2)
    if crate::eh_anonima() {
        b = b.initialization_script("window.navegadorAnonima = true;");
    }
    if let Some(p) = crate::perfil_de_teste() {
        b = b.data_directory(p);
    }
    janela.add_child(b, LogicalPosition::new(0.0, 0.0), tamanho(&janela))?;
    ajustar_layout(&janela); // recorta a barra antes da primeira aba aparecer
    let (j, a) = (janela.clone(), app.clone());
    janela.on_window_event(move |e| match e {
        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => ajustar_layout(&j),
        // As webviews filhas nao ficam sabendo sozinhas (screenX, listas de <select>)
        WindowEvent::Moved(_) => j.webviews().iter().for_each(crate::nativo::avisar_mudanca_de_janela),
        WindowEvent::Focused(true) => *FOCADA.lock().unwrap() = j.label().into(),
        // Fechou pelo X: as abas fecham junto (as fotos ficam: sendo a ultima janela, a sessao
        // dela volta ao abrir; senao, saem quando o navegador abrir de novo)
        WindowEvent::CloseRequested { api, .. } => {
            // Ultima janela com "Apagar cookies ao fechar": some, limpa e fecha depois
            if crate::limpeza::segurar_fechamento(&a, &j) {
                api.prevent_close();
                return;
            }
            for w in j.webviews().iter().filter(|w| w.label().starts_with("aba-")) {
                crate::esquecer_aba(&a, w.label(), false);
            }
        }
        WindowEvent::Destroyed => fechou(&a, j.label()),
        _ => {}
    });
    Ok(janela)
}

#[derive(Clone, Serialize)]
struct Fechou {
    rotulo: String,
    /// Barra que passa a ser (ou continua) a principal
    principal: String,
    /// Fechou pela pessoa: a sessao dela vai para a lista do Ctrl+Shift+T. Nao quando fechou
    /// porque a aba que sobrou foi para outra janela.
    reabrir: bool,
}

/// Janelas que fecham porque a ultima aba delas foi para outra janela (nao se reabrem)
static ESVAZIADAS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn fechar_vazia(janela: &Window) {
    ESVAZIADAS.lock().unwrap().push(janela.label().into());
    let _ = janela.close();
}

fn fechou(app: &AppHandle, rotulo: &str) {
    if let Some(m) = LAYOUTS.lock().unwrap().as_mut() {
        m.remove(rotulo);
    }
    if let Some(m) = DADOS.lock().unwrap().as_mut() {
        m.remove(rotulo);
    }
    let restantes: Vec<Window> = janelas(app).into_iter().filter(|j| j.label() != rotulo).collect();
    let Some(primeira) = restantes.first() else {
        app.exit(0); // era a ultima: fecha popups e as janelas de Senhas e Sincronizacao
        return;
    };
    // A principal esquece a sessao da janela que fechou (a da ultima fica, para reabrir)
    let reabrir = {
        let mut v = ESVAZIADAS.lock().unwrap();
        let antes = v.len();
        v.retain(|r| r != rotulo);
        v.len() == antes
    };
    let aviso = Fechou { rotulo: rotulo.into(), principal: barra(primeira.label()), reabrir };
    for j in &restantes {
        let _ = app.emit_to(barra(j.label()).as_str(), "janela-fechou", aviso.clone());
    }
}

/// Janela nova, do tamanho da que tem o foco, em escada a partir dela (uma janela por degrau,
/// para as da sessao nao ficarem uma em cima da outra)
pub fn abrir(app: &AppHandle, dados: Value) -> Result<Window, String> {
    abrir_como(app, dados, None)
}

/// `molde`: a janela nova poe as abas em cima ou na lateral como ela (antes da barra avisar)
fn abrir_como(app: &AppHandle, dados: Value, molde: Option<&Window>) -> Result<Window, String> {
    let rotulo = novo_rotulo();
    if let Some(m) = molde {
        let l = layout(m.label());
        mudar_layout(&rotulo, |n| {
            n.topo = l.topo;
            n.lateral = l.lateral;
        });
    }
    let degrau = (janelas(app).len() as i32 - 1).rem_euclid(8) + 1;
    let onde = focada(app).filter(|j| !j.is_maximized().unwrap_or(false) && !j.is_minimized().unwrap_or(false)).and_then(|j| {
        let escala = j.scale_factor().ok()?;
        let p = j.outer_position().ok()?;
        let passo = (32.0 * escala) as i32 * degrau;
        Some((PhysicalPosition::new(p.x + passo, p.y + passo), j.inner_size().ok()?))
    });
    criar(app, &rotulo, onde, Some(dados)).map_err(|e| e.to_string())
}

/// Ctrl+N: janela nova com uma nova aba. Da janela anonima (outro processo) abre a normal, como
/// no Chrome. `sessao`: janela da sessao anterior (a principal reabre as outras ao iniciar) ou
/// janela fechada que o Ctrl+Shift+T reabre (`focar`: ela vem para a frente).
#[tauri::command]
pub async fn nova_janela(app: AppHandle, sessao: Option<Value>, focar: Option<bool>) -> Result<(), String> {
    if crate::eh_anonima() {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        return std::process::Command::new(exe).arg(ARG_NOVA_JANELA).spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    match sessao {
        Some(s) if focar == Some(true) => {
            let _ = abrir(&app, json!({ "sessao": s }))?.set_focus();
        }
        Some(s) => {
            // Reabrindo a sessao: a janela que estava na frente continua na frente
            let antes = focada(&app);
            abrir(&app, json!({ "sessao": s }))?;
            if let Some(j) = antes {
                let _ = j.set_focus();
            }
        }
        None => {
            let _ = abrir(&app, json!({}))?.set_focus();
        }
    }
    Ok(())
}

/// O que a barra abre ao carregar: {"inicial": true} na primeira janela ao abrir o navegador
/// (sessao e links da linha de comando); {"sessao": ...} numa janela da sessao anterior;
/// {"abas": [...], "ativa": id} na janela de uma aba arrastada para fora; {} numa janela nova.
#[tauri::command]
pub fn dados_da_janela(webview: Webview) -> Value {
    let rotulo = webview.window().label().to_string();
    if let Some(d) = DADOS.lock().unwrap().as_mut().and_then(|m| m.remove(&rotulo)) {
        return d;
    }
    if rotulo == PRIMEIRA && !INICIOU.swap(true, Ordering::Relaxed) {
        return json!({ "inicial": true });
    }
    json!({})
}

#[tauri::command]
pub fn sou_principal(webview: Webview) -> bool {
    principal(webview.app_handle()).is_some_and(|j| j.label() == webview.window().label())
}

// --- Arrastar aba ---

fn id_da_aba(aba: &Value) -> Result<String, String> {
    aba.get("id").and_then(Value::as_str).filter(|i| i.starts_with("aba-")).map(String::from).ok_or_else(|| "id de aba invalido".into())
}

/// Leva a webview da aba para a janela `destino` (a pagina segue aberta)
fn mudar(app: &AppHandle, w: &Webview, destino: &Window) -> Result<(), String> {
    crate::senhas::esconder_popup(app);
    w.reparent(destino).map_err(|e| e.to_string())?;
    crate::nativo::avisar_mudanca_de_janela(w);
    ajustar_layout(destino);
    Ok(())
}

/// Aba arrastada para fora da faixa: vai para uma janela nova, que segue o mouse ate soltar.
/// `aba`: o que a barra sabe dela (titulo, endereco, espaco...), para a barra da janela nova.
#[tauri::command]
pub async fn destacar_aba(app: AppHandle, webview: Webview, aba: Value) -> Result<(), String> {
    let id = id_da_aba(&aba)?;
    let origem = webview.window();
    let rotulo = novo_rotulo();
    let escala = origem.scale_factor().unwrap_or(1.0);
    // Do tamanho da janela de onde saiu (maximizada: o tamanho normal)
    let tam = if origem.is_maximized().unwrap_or(false) {
        LogicalSize::new(1280.0, 800.0).to_physical(escala)
    } else {
        origem.inner_size().map_err(|e| e.to_string())?
    };
    // Abas em cima ou na lateral, como na janela de onde saiu; o mouse fica sobre a aba
    let l = layout(origem.label());
    mudar_layout(&rotulo, |n| {
        n.topo = l.topo;
        n.lateral = l.lateral;
    });
    let (px, py) = ponto_de_pega(l.topo as f64, l.lateral as f64);
    let pega = ((px * escala) as i32, (py * escala) as i32);
    let c = cursor();
    let pos = PhysicalPosition::new(c.x - pega.0, c.y - pega.1);
    let dados = json!({ "abas": [aba.clone()], "ativa": id });
    let nova = criar(&app, &rotulo, Some((pos, tam)), Some(dados)).map_err(|e| e.to_string())?;
    if let Some(w) = app.get_webview(&id).filter(|w| w.window().label() == origem.label()) {
        mudar(&app, &w, &nova)?;
    }
    arrastar(&app, &nova, aba, Some(pega));
    Ok(())
}

/// Onde o mouse segura a janela nova (px logicos): sobre a primeira aba
fn ponto_de_pega(topo: f64, lateral: f64) -> (f64, f64) {
    if lateral > 0.0 {
        (lateral / 2.0, topo + 24.0)
    } else {
        (110.0, 19.0)
    }
}

/// A unica aba da janela arrastada para fora da faixa: a janela toda vai junto (como no Chrome)
#[tauri::command]
pub async fn arrastar_janela(app: AppHandle, webview: Webview, aba: Value) -> Result<(), String> {
    id_da_aba(&aba)?;
    arrastar(&app, &webview.window(), aba, None);
    Ok(())
}

/// O Windows move a janela com o mouse ate o botao soltar. Solta sobre a barra de outra janela,
/// a aba entra nela e esta fecha. `pega`: ponto da janela (px fisicos) que fica sob o mouse (o
/// mouse andou enquanto a janela nascia).
fn arrastar(app: &AppHandle, janela: &Window, aba: Value, pega: Option<(i32, i32)>) {
    if !botao_apertado() {
        return; // ja soltou: a janela fica onde nasceu
    }
    // Na thread da janela, de uma vez: o Windows guarda a distancia mouse-janela ao comecar a
    // mover, e o mouse nao para enquanto os pedidos esperam na fila
    let j = janela.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some((dx, dy)) = pega {
            let c = cursor();
            let _ = j.set_position(PhysicalPosition::new(c.x - dx, c.y - dy));
        }
        let _ = j.set_focus();
        let _ = j.start_dragging();
    });
    let (app, rotulo) = (app.clone(), janela.label().to_string());
    std::thread::spawn(move || {
        for _ in 0..(120_000 / 16) {
            if !botao_apertado() {
                break;
            }
            std::thread::sleep(Duration::from_millis(16));
        }
        let Some(arrastada) = app.get_window(&rotulo) else { return };
        if let Some((alvo, x, y)) = barra_sob(&app, cursor(), &arrastada) {
            juntar(&app, &arrastada, &alvo, aba, x, y);
        }
    });
}

#[derive(Clone, Serialize)]
struct Receber {
    aba: Value,
    /// Onde soltou, em px logicos da janela (a barra poe a aba na faixa ali)
    x: f64,
    y: f64,
}

fn juntar(app: &AppHandle, arrastada: &Window, alvo: &Window, aba: Value, x: f64, y: f64) {
    let Ok(id) = id_da_aba(&aba) else { return };
    if let Some(w) = app.get_webview(&id).filter(|w| w.window().label() == arrastada.label()) {
        if mudar(app, &w, alvo).is_err() {
            return;
        }
    }
    let _ = app.emit_to(barra(alvo.label()).as_str(), "receber-aba", Receber { aba, x, y });
    let _ = alvo.set_focus();
    fechar_vazia(arrastada);
}

/// Botao direito na aba: "Mover para outra janela" (`destino`) ou para uma janela nova. A
/// pagina vai aberta. `fechar_origem`: era a unica aba, a janela de onde saiu fecha.
#[tauri::command]
pub async fn mover_aba(
    app: AppHandle,
    webview: Webview,
    aba: Value,
    destino: Option<String>,
    fechar_origem: bool,
) -> Result<(), String> {
    let id = id_da_aba(&aba)?;
    let origem = webview.window();
    let alvo = match &destino {
        Some(r) => app
            .get_window(r)
            .filter(|j| eh_janela(j.label()) && j.label() != origem.label())
            .ok_or_else(|| format!("a janela {r} fechou"))?,
        None => abrir_como(&app, json!({ "abas": [aba.clone()], "ativa": id }), Some(&origem))?,
    };
    if let Some(w) = app.get_webview(&id).filter(|w| w.window().label() == origem.label()) {
        mudar(&app, &w, &alvo)?;
    }
    if destino.is_some() {
        // No fim da faixa
        let _ = app.emit_to(barra(alvo.label()).as_str(), "receber-aba", Receber { aba, x: 1e9, y: 1e9 });
    }
    if alvo.is_minimized().unwrap_or(false) {
        let _ = alvo.unminimize();
    }
    let _ = alvo.set_focus();
    if fechar_origem {
        fechar_vazia(&origem);
    }
    Ok(())
}

/// Paleta (Ctrl+K): aba de outra janela. A janela dela vem para a frente, ja nessa aba.
#[tauri::command]
pub async fn ir_para_aba(app: AppHandle, janela: String, id: String) -> Result<(), String> {
    let j = app.get_window(&janela).filter(|j| eh_janela(j.label())).ok_or_else(|| format!("a janela {janela} fechou"))?;
    let _ = app.emit_to(barra(&janela).as_str(), "ir-para-aba", id);
    if j.is_minimized().unwrap_or(false) {
        let _ = j.unminimize();
    }
    let _ = j.set_focus();
    Ok(())
}

fn cursor() -> POINT {
    let mut p = POINT::default();
    let _ = unsafe { GetCursorPos(&mut p) };
    p
}

/// Botao principal do mouse apertado (o esquerdo, ou o direito com os botoes trocados)
fn botao_apertado() -> bool {
    unsafe {
        let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
        (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0
    }
}

/// Janela do navegador sob o mouse, se o mouse esta sobre a barra dela (faixa ou coluna de
/// abas): devolve ela e o ponto em px logicos dela. Janela de outro programa na frente tapa.
fn barra_sob(app: &AppHandle, c: POINT, arrastada: &Window) -> Option<(Window, f64, f64)> {
    let fora = arrastada.hwnd().ok()?.0 as isize;
    let nossas: Vec<(isize, Window)> = janelas(app)
        .into_iter()
        .filter(|j| j.label() != arrastada.label())
        .filter_map(|j| Some((j.hwnd().ok()?.0 as isize, j)))
        .collect();
    unsafe {
        // Da janela da frente para as de tras
        let mut h = GetTopWindow(None).ok()?;
        loop {
            if h.0 as isize != fora && aparece_em(h, c) {
                let j = nossas.iter().find(|(x, _)| *x == h.0 as isize)?.1.clone();
                let pos = j.inner_position().ok()?;
                let escala = j.scale_factor().ok()?;
                let (x, y) = ((c.x - pos.x) as f64 / escala, (c.y - pos.y) as f64 / escala);
                let (t, l) = (tamanho(&j), layout(j.label()));
                return na_barra(x, y, t.width, t.height, l.topo as f64, l.lateral as f64).then_some((j, x, y));
            }
            h = GetWindow(h, GW_HWNDNEXT).ok()?;
        }
    }
}

/// A janela aparece no ponto (e pega o clique ali)
unsafe fn aparece_em(h: HWND, c: POINT) -> bool {
    if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
        return false;
    }
    // Camada que deixa o clique passar (sobreposicao de jogo, filtro de tela)
    if GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT.0 != 0 {
        return false;
    }
    // App da loja suspenso: "visivel", mas o Windows nao mostra
    let mut escondida = 0u32;
    let tamanho = std::mem::size_of::<u32>() as u32;
    if DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut escondida as *mut u32 as *mut _, tamanho).is_ok() && escondida != 0 {
        return false;
    }
    let mut r = RECT::default();
    GetWindowRect(h, &mut r).is_ok() && c.x >= r.left && c.x < r.right && c.y >= r.top && c.y < r.bottom
}

/// O ponto (px logicos da janela) cai na barra: a faixa de cima ou a coluna de abas
fn na_barra(x: f64, y: f64, largura: f64, altura: f64, topo: f64, lateral: f64) -> bool {
    x >= 0.0 && y >= 0.0 && x < largura && y < altura && (y < topo || x < lateral)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn rotulos() {
        assert_eq!(barra(PRIMEIRA), "ui");
        assert_eq!(barra("janela-7"), "ui-7");
        assert!(eh_janela("main") && eh_janela("janela-12"));
        assert!(!eh_janela("janela-") && !eh_janela("janela-x") && !eh_janela("sincronia") && !eh_janela("popup-1"));
        assert!(eh_barra("ui") && eh_barra("ui-3"));
        assert!(!eh_barra("aba-1") && !eh_barra("ui-") && !eh_barra("senha-popup"));
        assert!(numero(PRIMEIRA) < numero("janela-2") && numero("janela-2") < numero("janela-10"));
    }

    #[test]
    fn soltar_na_barra() {
        // Abas em cima (barra de 82): faixa e ferramentas juntam; a pagina nao
        assert!(na_barra(300.0, 10.0, 1280.0, 800.0, 82.0, 0.0));
        assert!(na_barra(300.0, 81.0, 1280.0, 800.0, 82.0, 0.0));
        assert!(!na_barra(300.0, 82.0, 1280.0, 800.0, 82.0, 0.0));
        // Coluna de abas: a coluna inteira e a faixa de cima
        assert!(na_barra(100.0, 600.0, 1280.0, 800.0, 44.0, 240.0));
        assert!(!na_barra(300.0, 600.0, 1280.0, 800.0, 44.0, 240.0));
        // Fora da janela
        assert!(!na_barra(-1.0, 10.0, 1280.0, 800.0, 82.0, 0.0));
        assert!(!na_barra(1280.0, 10.0, 1280.0, 800.0, 82.0, 0.0));
    }
}
