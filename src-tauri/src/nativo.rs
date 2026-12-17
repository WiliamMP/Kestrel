// Tudo que fala direto com o WebView2 de uma aba: eventos que o Tauri nao expoe,
// bloqueio de anuncios, tela cheia, busca na pagina, zoom e aba dormindo.
use std::{
    sync::{atomic::Ordering, Mutex, RwLock},
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager, Webview};
use webview2_com::{
    take_pwstr, AcceleratorKeyPressedEventHandler, ContainsFullScreenElementChangedEventHandler, FocusChangedEventHandler,
    FaviconChangedEventHandler, FindActiveMatchIndexChangedEventHandler, FindMatchCountChangedEventHandler,
    FindStartCompletedHandler, HistoryChangedEventHandler, Microsoft::Web::WebView2::Win32::*,
    DOMContentLoadedEventHandler, NavigationStartingEventHandler, ProcessFailedEventHandler, SourceChangedEventHandler, WebMessageReceivedEventHandler, TrySuspendCompletedHandler,
    WebResourceRequestedEventHandler, WindowCloseRequestedEventHandler, ZoomFactorChangedEventHandler,
};
use windows::{
    core::{w, Interface, BOOL, HSTRING, PWSTR},
    Win32::{
        Foundation::HWND,
        Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_OR},
        System::Com::IStream,
        UI::{
            Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT, VK_TAB},
            WindowsAndMessaging::{SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE},
        },
    },
};

use crate::{ajustar_layout, bloqueio, janelas, senhas, emitir, emitir_atalho, EstadoAba, Estado};

/// Aba escondida ha DORMIR_MIN minutos (Configuracoes) e suspensa: libera memoria e volta
/// sozinha ao ser mostrada.
/// Dormindo ha esse tempo, a pagina e fechada de verdade: dormir nao devolve a memoria de
/// GPU e de imagens; so fechar devolve. A aba fica na barra e recarrega quando clicada.
const DESCARTAR_APOS: Duration = Duration::from_secs(30 * 60);

const NIVEIS_ZOOM: [f64; 15] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];

/// Tecla de atalho que a barra manda (teclas.ts): codigo de tecla virtual e modificadoras
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
pub struct TeclaAcao {
    pub vk: u32,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub acao: String,
}

/// Os atalhos que a pessoa usa (Configuracoes). Antes da barra mandar: os padrao (acao_padrao).
static TECLAS: RwLock<Option<Vec<TeclaAcao>>> = RwLock::new(None);

/// A barra manda a tabela inteira ao abrir e quando a pessoa troca um atalho
#[tauri::command]
pub fn definir_teclas(teclas: Vec<TeclaAcao>) -> Result<(), String> {
    let nome_ok = |a: &str| !a.is_empty() && a.len() <= 30 && a.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'+');
    if teclas.len() > 300 || teclas.iter().any(|t| t.vk == 0 || t.vk > 254 || !nome_ok(&t.acao)) {
        return Err("tabela de atalhos invalida".into());
    }
    *TECLAS.write().unwrap() = Some(teclas);
    Ok(())
}

/// Atalhos que a pagina nao recebe: viram acao na barra.
pub fn acao_do_atalho(vk: u32, ctrl: bool, alt: bool, shift: bool) -> Option<String> {
    if let Some(tabela) = TECLAS.read().unwrap().as_ref() {
        return tabela.iter().find(|t| t.vk == vk && t.ctrl == ctrl && t.alt == alt && t.shift == shift).map(|t| t.acao.clone());
    }
    if alt {
        return None;
    }
    acao_padrao(vk, ctrl, shift).map(String::from)
}

/// Configuracoes gravando um atalho novo: a proxima tecla com Ctrl, Alt ou F vai para a pagina
/// dela em vez de virar acao. Vale para aquela aba, uma tecla so, por ate 30 s.
static GRAVANDO: Mutex<Option<(String, Instant)>> = Mutex::new(None);
const GRAVAR_POR: Duration = Duration::from_secs(30);

fn gravar_tecla(id: &str, ligar: bool) {
    let mut g = GRAVANDO.lock().unwrap();
    if ligar {
        *g = Some((id.to_string(), Instant::now()));
    } else if g.as_ref().is_some_and(|(i, _)| i == id) {
        *g = None;
    }
}

/// A aba esta gravando: a tecla e dela (e para de gravar)
fn tecla_gravada(id: &str) -> bool {
    let mut g = GRAVANDO.lock().unwrap();
    match g.as_ref() {
        Some((i, desde)) if i == id && desde.elapsed() < GRAVAR_POR => {
            *g = None;
            true
        }
        _ => false,
    }
}

/// `{"navegadorGravarTecla":true}` das Configuracoes
fn pedido_de_gravar(texto: &str) -> Option<bool> {
    serde_json::from_str::<serde_json::Value>(texto).ok()?.get("navegadorGravarTecla")?.as_bool()
}

/// Teclas sozinhas que nao viram atalho: Shift, Ctrl, Alt e a do Windows
fn so_modificadora(vk: u32) -> bool {
    matches!(vk, 0x10..=0x12 | 0x5B..=0x5D | 0xA0..=0xA5)
}

/// Os atalhos de sempre (teclas.ts tem a mesma lista)
pub fn acao_padrao(vk: u32, ctrl: bool, shift: bool) -> Option<&'static str> {
    if vk == 0x7B && !ctrl && !shift {
        return Some("devtools"); // F12
    }
    if vk == 0x78 && !ctrl && !shift {
        return Some("leitura"); // F9, como no Edge
    }
    if vk == 0x1B && shift && !ctrl {
        return Some("tarefas"); // Shift+Esc, como no Chrome
    }
    if !ctrl {
        return None;
    }
    match vk {
        0x54 if shift => Some("reabrir-aba"),    // Shift+T
        0x2E if shift => Some("limpar-dados"),   // Shift+Delete
        0x54 => Some("nova-aba"),   // T
        0x57 => Some("fechar-aba"), // W
        0x4C => Some("endereco"),   // L
        0x46 => Some("buscar"),     // F
        0x48 => Some("historico"),  // H
        0x4B => Some("paleta"),     // K
        0x4A => Some("downloads"),  // J
        0x4E if shift => Some("janela-anonima"), // Shift+N
        0x4E => Some("nova-janela"),             // N
        0x4F if shift => Some("favoritos"),      // Shift+O, como no Chrome
        0x42 if shift => Some("barra-favoritos"), // Shift+B, como no Chrome
        0x53 if shift => Some("capturar"),       // Shift+S, como a captura do Edge (Ctrl+S fica com a pagina)
        0x49 if shift => Some("devtools"),       // Shift+I
        0x41 if shift => Some("buscar-abas"),    // Shift+A, como no Chrome
        v if v == VK_TAB.0 as u32 => Some(if shift { "aba-anterior" } else { "proxima-aba" }),
        // Ctrl+1 a Ctrl+8: a aba nessa posicao; Ctrl+9: a ultima (numeros de cima ou do teclado
        // numerico, como no Chrome)
        v @ (0x31..=0x39 | 0x61..=0x69) if !shift => Some(IR_PARA_ABA[((v - 0x31) % 0x30) as usize]),
        _ => None,
    }
}

const IR_PARA_ABA: [&str; 9] =
    ["ir-aba-1", "ir-aba-2", "ir-aba-3", "ir-aba-4", "ir-aba-5", "ir-aba-6", "ir-aba-7", "ir-aba-8", "ir-ultima-aba"];

/// O que a barra mostra quando um processo do WebView2 cai. Iframe, GPU e os auxiliares nao
/// derrubam a pagina (o WebView2 se recupera sozinho).
fn tipo_de_queda(tipo: COREWEBVIEW2_PROCESS_FAILED_KIND) -> Option<&'static str> {
    match tipo {
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => Some("saiu"),
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => Some("parou"),
        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => Some("navegador"),
        _ => None,
    }
}

/// Liga ou desliga o preenchimento automatico de formularios na aba (Configuracoes)
pub fn preencher_formularios(webview: &Webview, ligado: bool) {
    let _ = webview.with_webview(move |pw| unsafe {
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        // Aba anonima (InPrivate) segue sem
        let mut privada = BOOL::default();
        let anonima = core
            .cast::<ICoreWebView2_13>()
            .and_then(|c| c.Profile())
            .is_ok_and(|p| p.IsInPrivateModeEnabled(&mut privada).is_ok() && privada.as_bool());
        if let Ok(a4) = core.Settings().and_then(|s| s.cast::<ICoreWebView2Settings4>()) {
            let _ = a4.SetIsGeneralAutofillEnabled(ligado && !anonima);
        }
    });
}

/// Proximo nivel de zoom como no Chrome; passo 0 volta a 100%.
pub fn proximo_zoom(atual: f64, passo: i32) -> f64 {
    match passo {
        0 => 1.0,
        p if p > 0 => NIVEIS_ZOOM.iter().copied().find(|&n| n > atual + 0.001).unwrap_or(NIVEIS_ZOOM[14]),
        _ => NIVEIS_ZOOM.iter().rev().copied().find(|&n| n < atual - 0.001).unwrap_or(NIVEIS_ZOOM[0]),
    }
}

/// Poe a webview por cima das irmas (a barra cobre a aba enquanto mostra as sugestoes).
/// O pai do controller e a janela-container que o wry cria para cada webview filha.
pub fn trazer_para_frente(webview: &Webview) {
    let _ = webview.with_webview(|pw| unsafe {
        let mut pai = HWND::default();
        if pw.controller().ParentWindow(&mut pai).is_ok() {
            let _ = SetWindowPos(pai, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    });
}

/// Por cima das abas, nessa ordem: o painel lateral, o painel por cima do site (folha.rs), a
/// barra e o que abre por cima dela (painel de extensao, lista de senhas). Os menus da barra
/// abrem por cima dos paineis; fora do formato dela (nativo::recortar), o clique chega ao painel.
pub fn empilhar(janela: &tauri::Window) {
    let outras: Vec<_> = janela.webviews().into_iter().filter(|w| !w.label().starts_with("aba-")).collect();
    let nivel = |w: &Webview| {
        if crate::lateral::eh_lateral(w.label()) {
            0
        } else if crate::folha::eh_folha(w.label()) {
            1
        } else if janelas::eh_barra(w.label()) {
            2
        } else {
            3
        }
    };
    for n in 0..4 {
        for w in outras.iter().filter(|w| nivel(w) == n) {
            trazer_para_frente(w);
        }
    }
}

/// A webview mudou de janela (janelas.rs): o WebView2 recalcula onde esta na tela (listas de
/// <select>, leitores de tela)
pub fn avisar_mudanca_de_janela(webview: &Webview) {
    let _ = webview.with_webview(|pw| unsafe {
        let _ = pw.controller().NotifyParentWindowPositionChanged();
    });
}

/// Recorta a webview no formato dado (retangulos em px logicos: x, y, largura, altura). Fora
/// do recorte ela nao aparece nem recebe clique: vale para a janela-container do wry e tudo
/// dentro dela.
pub fn recortar(webview: &Webview, formato: Vec<(f64, f64, f64, f64)>) {
    let escala = webview.window().scale_factor().unwrap_or(1.0);
    let _ = webview.with_webview(move |pw| unsafe {
        let mut pai = HWND::default();
        if pw.controller().ParentWindow(&mut pai).is_err() {
            return;
        }
        let px = |v: f64| (v * escala).round() as i32;
        let regiao = CreateRectRgn(0, 0, 0, 0);
        for (x, y, l, a) in formato {
            let r = CreateRectRgn(px(x), px(y), px(x + l), px(y + a));
            CombineRgn(Some(regiao), Some(regiao), Some(r), RGN_OR);
            let _ = DeleteObject(r.into());
        }
        // O Windows fica dono da regiao: nao apagar
        SetWindowRgn(pai, Some(regiao), true);
    });
}

pub fn com_core(webview: &Webview, f: impl FnOnce(ICoreWebView2) + Send + 'static) {
    let _ = webview.with_webview(move |pw| {
        if let Ok(core) = unsafe { pw.controller().CoreWebView2() } {
            f(core);
        }
    });
}

/// Chama o DevTools (CDP) da aba e espera a resposta em JSON, ate `limite`
pub async fn devtools(webview: &Webview, metodo: &str, params: String, limite: Duration) -> Result<String, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let metodo = HSTRING::from(metodo);
    com_core(webview, move |core| {
        let tx2 = tx.clone();
        let feito = webview2_com::CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |r, json| {
            let _ = tx2.send(r.map(|_| json).map_err(|e| e.to_string()));
            Ok(())
        }));
        if let Err(e) = unsafe { core.CallDevToolsProtocolMethod(&metodo, &HSTRING::from(params), &feito) } {
            let _ = tx.send(Err(e.to_string()));
        }
    });
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(limite))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "a página não respondeu".to_string())?
}

pub(crate) fn emitir_parcial(app: &AppHandle, id: &str, f: impl FnOnce(&mut EstadoAba)) {
    let mut e = EstadoAba { id: id.into(), ..Default::default() };
    f(&mut e);
    emitir(app, e);
}

/// Liga os eventos nativos de uma aba recem-criada.
/// `hospede`: aba de espaco/anonima mostrando pagina do app no ambiente padrao (criar_aba).
/// `privada`: InPrivate de fato; `anonima`: a aba e anonima (hospede anonima nao e privada).
/// Passa o pedido pelo motor de bloqueio (bloqueio.rs) com o tipo e a pagina da aba
fn pedido_bloqueado(
    wv: Option<ICoreWebView2>,
    args: &ICoreWebView2WebResourceRequestedEventArgs,
    uri: &str,
    navegando: &std::sync::Mutex<String>,
) -> windows::core::Result<bool> {
    let mut contexto = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
    unsafe { args.ResourceContext(&mut contexto)? };
    let principal = contexto == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT && *navegando.lock().unwrap() == uri;
    let pagina = match (principal, wv) {
        (false, Some(wv)) => {
            let mut fonte = PWSTR::null();
            unsafe { wv.Source(&mut fonte)? };
            take_pwstr(fonte)
        }
        _ => uri.to_owned(),
    };
    let mut metodo = PWSTR::null();
    unsafe { args.Request()?.Method(&mut metodo)? };
    Ok(bloqueio::bloquear(uri, &pagina, bloqueio::tipo(contexto, principal), &take_pwstr(metodo)))
}

/// `inicial`: o endereco com que a aba nasceu (ela ja esta indo para ele)
pub fn ligar_eventos(webview: &Webview, privada: bool, anonima: bool, hospede: bool, inicial: &str) {
    let app = webview.app_handle().clone();
    let id = webview.label().to_string();
    let inicial = inicial.to_string();
    let _ = webview.with_webview(move |pw| unsafe {
        let controller = pw.controller();
        let ambiente = pw.environment();
        let Ok(core) = controller.CoreWebView2() else { return };
        let mut token = 0i64;
        crate::aplicar_tema(&core); // espaco e anonima tem perfil proprio
        crate::menu_pagina::ligar(&app, &id, &core); // botao direito: o menu e desenhado pela barra
        crate::certificado::ligar(&app, &core); // certificado ruim: sem cadeado na barra

        // Frame principal da aba: liga os processos do WebView2 a aba (painel de memoria)
        if let Ok(core20) = core.cast::<ICoreWebView2_20>() {
            let mut frame = 0u32;
            if core20.FrameId(&mut frame).is_ok() {
                app.state::<Estado>().frames.lock().unwrap().insert(frame, id.clone());
            }
        }

        crate::downloads::ligar(&app, &controller, &core, privada);
        crate::permissoes::ligar(&app, &core, &id);
        crate::popups::ligar(&controller, &core, &id); // pop-up sem clique (popups.rs)

        // F12 e "Inspecionar" no botao direito (o Tauri desliga fora do build de teste)
        if let Ok(ajustes) = core.Settings() {
            let _ = ajustes.SetAreDevToolsEnabled(true);
            // Enderecos e contatos dos formularios: o WebView2 guarda e sugere (no perfil do
            // espaco); aba anonima nao guarda nada
            if let Ok(a4) = ajustes.cast::<ICoreWebView2Settings4>() {
                let _ = a4.SetIsGeneralAutofillEnabled(!anonima && crate::PREENCHER.load(Ordering::Relaxed));
            }
        }

        let (a, i) = (app.clone(), id.clone());
        let _ = core.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |wv, _| {
                if let Some(wv) = wv {
                    let (mut voltar, mut avancar) = (BOOL::default(), BOOL::default());
                    wv.CanGoBack(&mut voltar)?;
                    wv.CanGoForward(&mut avancar)?;
                    emitir_parcial(&a, &i, |e| {
                        e.pode_voltar = Some(voltar.as_bool());
                        e.pode_avancar = Some(avancar.as_bool());
                    });
                }
                Ok(())
            })),
            &mut token,
        );

        let (a, i) = (app.clone(), id.clone());
        let _ = core.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |wv, _| {
                if let Some(wv) = wv {
                    let mut url = PWSTR::null();
                    wv.Source(&mut url)?;
                    let url = take_pwstr(url);
                    emitir_parcial(&a, &i, |e| e.url = Some(url));
                }
                Ok(())
            })),
            &mut token,
        );

        if let Ok(core15) = core.cast::<ICoreWebView2_15>() {
            let (a, i) = (app.clone(), id.clone());
            let _ = core15.add_FaviconChanged(
                &FaviconChangedEventHandler::create(Box::new(move |wv, _| {
                    if let Some(wv15) = wv.and_then(|w| w.cast::<ICoreWebView2_15>().ok()) {
                        let mut uri = PWSTR::null();
                        wv15.FaviconUri(&mut uri)?;
                        let uri = take_pwstr(uri);
                        emitir_parcial(&a, &i, |e| e.favicon = Some(uri));
                    }
                    Ok(())
                })),
                &mut token,
            );
        }

        // Login enviado na pagina (script de captura): a origem vem do WebView2, nao da mensagem
        let (a, i) = (app.clone(), id.clone());
        let _ = core.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |wv, args| {
                if let Some(args) = args {
                    let (mut fonte, mut texto) = (PWSTR::null(), PWSTR::null());
                    args.Source(&mut fonte)?;
                    let fonte = take_pwstr(fonte);
                    if args.TryGetWebMessageAsString(&mut texto).is_ok() {
                        let texto = take_pwstr(texto);
                        // Configuracoes gravando um atalho: a proxima tecla vai para a pagina
                        if let (true, Some(ligar)) = (crate::pagina_do_app(&fonte), pedido_de_gravar(&texto)) {
                            gravar_tecla(&i, ligar);
                            return Ok(());
                        }
                        // Clique ou tecla na pagina (toque.js): o pop-up que vier em seguida pode abrir
                        if crate::popups::tocou(&i, &texto) {
                            return Ok(());
                        }
                        // Gesto do mouse (gestos.js): a acao vai para a barra, como um atalho
                        if crate::gestos::mensagem(&a, wv.as_ref(), &i, &texto) {
                            return Ok(());
                        }
                        // Clique do meio num link (abrir-atras.js): a aba que vier em seguida fica atras
                        if texto == AVISO_ATRAS {
                            crate::avisou_atras(&i);
                            return Ok(());
                        }
                        // Link das paginas do app (links.js): a barra abre, a pagina nao navega
                        if let (true, Some((url, nova, atras))) = (crate::pagina_do_app(&fonte), pedido_de_abrir(&texto)) {
                            if nova {
                                janelas::emitir_na_aba(&a, &i, "abrir-aba", crate::AbrirAba { url, anonima, atras, de: Some(i.clone()) });
                            } else {
                                let _ = crate::navegar_aba(&a, &i, &url);
                            }
                            return Ok(());
                        }
                        // Video e chat ao clicar (fachada.js)
                        if let Some(resposta) = crate::fachada::responder(&fonte, &texto) {
                            if let (Some(wv), false) = (wv, crate::pagina_do_app(&fonte)) {
                                wv.PostWebMessageAsJson(&HSTRING::from(resposta))?;
                            }
                            return Ok(());
                        }
                        // Esconder anuncios (cosmetico.js): a resposta volta como mensagem para a pagina
                        if let Some(resposta) = bloqueio::responder(&fonte, &texto, crate::BLOQUEAR.load(Ordering::Relaxed)) {
                            if let (Some(wv), Some(json), false) = (wv, resposta, crate::pagina_do_app(&fonte)) {
                                wv.PostWebMessageAsJson(&HSTRING::from(json))?;
                            }
                            return Ok(());
                        }
                        match cor_da_pagina(&texto) {
                            Some(cor) => emitir_parcial(&a, &i, |e| e.cor = Some(cor)),
                            None if crate::leitura::mensagem(&a, &i, &texto) => {}
                            None if crate::pip::mensagem(&a, &i, &texto) => {}
                            None if crate::midia::mensagem(&a, &i, &texto) => {}
                            None if crate::traducao::mensagem(&a, &i, &texto) => {}
                            None if !privada && crate::enderecos::mensagem(&a, &i, &texto) => {}
                            None => senhas::mensagem(&a, &i, &fonte, &texto),
                        }
                    }
                }
                Ok(())
            })),
            &mut token,
        );

        let (a, i) = (app.clone(), id.clone());
        let _ = core.add_WindowCloseRequested(
            &WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                emitir_atalho(&a, "fechar-aba", &i);
                Ok(())
            })),
            &mut token,
        );

        // Alto-falante na aba tocando som; clique silencia (som.rs)
        crate::som::ligar(&core, &app, &id);

        // Tela cheia de video: a aba ocupa a janela inteira e a janela vai para tela cheia
        let (a, i) = (app.clone(), id.clone());
        let _ = core.add_ContainsFullScreenElementChanged(
            &ContainsFullScreenElementChangedEventHandler::create(Box::new(move |wv, _| {
                if let Some(wv) = wv {
                    let mut cheia = BOOL::default();
                    wv.ContainsFullScreenElement(&mut cheia)?;
                    if let Some(janela) = janelas::janela_da_aba(&a, &i) {
                        janelas::mudar_layout(janela.label(), |l| l.tela_cheia = cheia.as_bool());
                        let _ = janela.set_fullscreen(cheia.as_bool());
                        if let Some(ui) = a.get_webview(&janelas::barra(janela.label())) {
                            let _ = if cheia.as_bool() { ui.hide() } else { ui.show() };
                        }
                        ajustar_layout(&janela);
                        // Na tela dividida a parceira tambem fica do tamanho da janela: esta vai por cima
                        if let (true, Some(w)) = (cheia.as_bool(), a.get_webview(&i)) {
                            trazer_para_frente(&w);
                        }
                    }
                }
                Ok(())
            })),
            &mut token,
        );

        // Clique numa metade da tela dividida: a barra passa a mostrar essa aba
        let (a, i) = (app.clone(), id.clone());
        let _ = controller.add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                janelas::emitir_na_aba(&a, &i, "aba-focada", i.clone());
                Ok(())
            })),
            &mut token,
        );

        let (a, i) = (app.clone(), id.clone());
        let _ = controller.add_ZoomFactorChanged(
            &ZoomFactorChangedEventHandler::create(Box::new(move |c, _| {
                if let Some(c) = c {
                    let mut zoom = 1.0;
                    c.ZoomFactor(&mut zoom)?;
                    emitir_parcial(&a, &i, |e| e.zoom = Some(zoom));
                }
                Ok(())
            })),
            &mut token,
        );

        // Bloqueio: toda requisicao passa por aqui; dominio da lista recebe 403 sem sair da maquina.
        // ponytail: o filtro "*" faz cada requisicao passar pelo processo do app; se pesar, trocar por
        // filtros so de terceiros.
        match core.cast::<ICoreWebView2_22>() {
            Ok(core22) => {
                let _ = core22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    w!("*"),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                );
            }
            Err(_) => {
                let _ = core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
            }
        }
        // Endereco da navegacao da pagina (NavigationStarting, inclusive redirecionamentos): o
        // documento com esse endereco e a pagina; outro documento e iframe
        let navegando = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let (a, i, nav) = (app.clone(), id.clone(), navegando.clone());
        let _ = core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |wv, args| {
                let Some(args) = args else { return Ok(()) };
                let (requisicao, mut uri) = (args.Request()?, PWSTR::null());
                requisicao.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                // Hospede so fala com o app: o pedido do site sai antes do cancelamento da
                // navegacao (on_navigation) e levaria os cookies do ambiente padrao
                if hospede && !crate::pagina_do_app(&uri) {
                    let resposta = ambiente.CreateWebResourceResponse(None::<&IStream>, 403, w!("Fora do espaco"), w!(""))?;
                    return args.SetResponse(&resposta);
                }
                // Chat de atendimento: so carrega quando a pessoa clicar no botao (fachada.js)
                if let (true, Some(wv)) = (crate::fachada::chat(&uri), &wv) {
                    let mut contexto = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
                    args.ResourceContext(&mut contexto)?;
                    let mut fonte = PWSTR::null();
                    wv.Source(&mut fonte)?;
                    if contexto == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT && crate::fachada::segurar_chat(&take_pwstr(fonte)) {
                        let resposta =
                            ambiente.CreateWebResourceResponse(None::<&IStream>, 403, w!("Chat ao clicar"), w!(""))?;
                        args.SetResponse(&resposta)?;
                        let aviso = serde_json::json!({ "navegadorChat": uri }).to_string();
                        return wv.PostWebMessageAsJson(&HSTRING::from(aviso));
                    }
                }
                if crate::BLOQUEAR.load(Ordering::Relaxed) && pedido_bloqueado(wv, &args, &uri, &nav)? {
                    let resposta =
                        ambiente.CreateWebResourceResponse(None::<&IStream>, 403, w!("Bloqueado"), w!(""))?;
                    args.SetResponse(&resposta)?;
                    let total = {
                        let estado = a.state::<Estado>();
                        let mut mapa = estado.bloqueados.lock().unwrap();
                        let n = mapa.entry(i.clone()).or_default();
                        *n += 1;
                        *n
                    };
                    emitir_parcial(&a, &i, |e| e.bloqueados = Some(total));
                }
                Ok(())
            })),
            &mut token,
        );

        // Aba reaberta da foto: a rolagem volta assim que a estrutura da pagina chega
        if let Ok(core2) = core.cast::<ICoreWebView2_2>() {
            let (a, i) = (app.clone(), id.clone());
            let _ = core2.add_DOMContentLoaded(
                &DOMContentLoadedEventHandler::create(Box::new(move |_, _| {
                    if let Some(w) = a.get_webview(&i) {
                        crate::foto::estrutura_pronta(&a, &w);
                    }
                    Ok(())
                })),
                &mut token,
            );
        }

        // Pagina nova zera o contador de bloqueados
        let (a, i) = (app.clone(), id.clone());
        // Scriptlets do uBlock registrados nesta aba (scriptlets.rs). A aba nova ja nasce indo para
        // o endereco dela, antes destes eventos: o do endereco inicial entra aqui, antes de a
        // pagina chegar (senao o YouTube aberto direto numa aba nova carregava sem eles)
        let scriptlets = std::sync::Arc::new(std::sync::Mutex::new(crate::scriptlets::Registro::default()));
        {
            let ligado = crate::BLOQUEAR.load(Ordering::Relaxed) && !crate::bloqueio::liberado(&inicial);
            crate::scriptlets::aba_nova(&core, &scriptlets, &inicial, ligado);
        }
        // Ultimo endereco que a limpeza de rastreio abriu nesta aba (rastreio.rs)
        let limpos = std::sync::Arc::new(std::sync::Mutex::new(None::<String>));
        let _ = core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |wv, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    let uri = take_pwstr(uri);
                    // Link com utm_, fbclid...: abre o mesmo endereco sem eles (rastreio.rs). Nao
                    // mexe em voltar, avancar e recarregar.
                    if crate::rastreio::LIGADO.load(Ordering::Relaxed) {
                        if let Some(limpo) = crate::rastreio::limpar(&uri) {
                            let nova = args.cast::<ICoreWebView2NavigationStartingEventArgs3>().map_or(true, |a3| {
                                let mut tipo = COREWEBVIEW2_NAVIGATION_KIND::default();
                                a3.NavigationKind(&mut tipo).is_ok() && tipo == COREWEBVIEW2_NAVIGATION_KIND_NEW_DOCUMENT
                            });
                            // Formulario enviado (POST) nao vira GET: so ele leva Content-Type
                            let mut corpo = BOOL::default();
                            let post = args.RequestHeaders().and_then(|h| h.Contains(w!("Content-Type"), &mut corpo)).is_ok() && corpo.as_bool();
                            // Site que volta a pedir o mesmo endereco com o rastreio: deixa (sem loop)
                            let mut redirecionado = BOOL::default();
                            let _ = args.IsRedirected(&mut redirecionado);
                            let insiste = redirecionado.as_bool() && limpos.lock().unwrap().as_deref() == Some(limpo.as_str());
                            if let (true, false, false, Some(w)) = (nova, post, insiste, a.get_webview(&i)) {
                                *limpos.lock().unwrap() = Some(limpo.clone());
                                args.SetCancel(true)?;
                                com_core(&w, move |c| {
                                    let _ = c.Navigate(&HSTRING::from(limpo));
                                });
                                return Ok(());
                            }
                        }
                    }
                    if limpos.lock().unwrap().as_deref() != Some(uri.as_str()) {
                        *limpos.lock().unwrap() = None;
                    }
                    if let Some(wv) = wv {
                        let ligado = crate::BLOQUEAR.load(Ordering::Relaxed) && !crate::bloqueio::liberado(&uri);
                        crate::scriptlets::navegando(&wv, &scriptlets, &uri, ligado);
                    }
                    *navegando.lock().unwrap() = uri;
                }
                a.state::<Estado>().bloqueados.lock().unwrap().insert(i.clone(), 0);
                senhas::esconder_popup(&a);
                crate::traducao::pagina_nova(&a, &i);
                emitir_parcial(&a, &i, |e| e.bloqueados = Some(0));
                Ok(())
            })),
            &mut token,
        );

        // Pagina que caiu ou travou: a barra mostra o aviso com "Recarregar" (sem isso fica em branco)
        let (a, i) = (app.clone(), id.clone());
        let _ = core.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut tipo = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                args.ProcessFailedKind(&mut tipo)?;
                if let Some(t) = tipo_de_queda(tipo) {
                    emitir_parcial(&a, &i, |e| {
                        e.travou = Some(t);
                        e.carregando = Some(false);
                    });
                }
                Ok(())
            })),
            &mut token,
        );

        // Contagem da busca na pagina (Ctrl+F)
        if let Ok(busca) = core.cast::<ICoreWebView2_28>().and_then(|c| c.Find()) {
            for evento in 0..2 {
                let (a, i) = (app.clone(), id.clone());
                let avisar = move |b: Option<ICoreWebView2Find>| -> windows::core::Result<()> {
                    if let Some(b) = b {
                        let (mut atual, mut total) = (0i32, 0i32);
                        b.ActiveMatchIndex(&mut atual)?;
                        b.MatchCount(&mut total)?;
                        janelas::emitir_na_aba(&a, &i, "busca", serde_json::json!({ "id": i, "atual": atual, "total": total }));
                    }
                    Ok(())
                };
                let _ = if evento == 0 {
                    busca.add_MatchCountChanged(
                        &FindMatchCountChangedEventHandler::create(Box::new(move |b, _| avisar(b))),
                        &mut token,
                    )
                } else {
                    busca.add_ActiveMatchIndexChanged(
                        &FindActiveMatchIndexChangedEventHandler::create(Box::new(move |b, _| avisar(b))),
                        &mut token,
                    )
                };
            }
        }

        let (a, i) = (app.clone(), id.clone());
        let _ = controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |controle, args| {
                let Some(args) = args else { return Ok(()) };
                let mut tipo = COREWEBVIEW2_KEY_EVENT_KIND::default();
                args.KeyEventKind(&mut tipo)?;
                // Com o Alt a tecla chega como "de sistema"
                if tipo != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && tipo != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                    return Ok(());
                }
                let mut vk = 0u32;
                args.VirtualKey(&mut vk)?;
                let ctrl = GetKeyState(VK_CONTROL.0 as i32) < 0;
                let shift = GetKeyState(VK_SHIFT.0 as i32) < 0;
                let alt = GetKeyState(VK_MENU.0 as i32) < 0;
                if !so_modificadora(vk) && tecla_gravada(&i) {
                    args.SetHandled(true)?;
                    let tecla = serde_json::json!({ "navegadorTecla": { "vk": vk, "ctrl": ctrl, "alt": alt, "shift": shift } });
                    if let Some(core) = controle.and_then(|c| c.CoreWebView2().ok()) {
                        core.PostWebMessageAsJson(&HSTRING::from(tecla.to_string()))?;
                    }
                    return Ok(());
                }
                // Ctrl+0: volta ao zoom padrao das Configuracoes (o do WebView2 vai sempre a 100%)
                if ctrl && !alt && !shift && matches!(vk, 0x30 | 0x60) {
                    args.SetHandled(true)?;
                    emitir_atalho(&a, "zoom0", &i);
                    return Ok(());
                }
                if let Some(acao) = acao_do_atalho(vk, ctrl, alt, shift) {
                    args.SetHandled(true)?;
                    if matches!(acao.as_str(), "endereco" | "buscar" | "paleta" | "buscar-abas" | "nova-aba" | "capturar-area") {
                        if let Some(ui) = janelas::barra_da_aba(&a, &i).and_then(|b| a.get_webview(&b)) {
                            let _ = ui.set_focus();
                        }
                    }
                    emitir_atalho(&a, &acao, &i);
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

/// Tempo ate liberar a memoria da aba escondida (Configuracoes). So no build de teste:
/// NAVEGADOR_DORMIR_SEG troca por segundos (para medir sem esperar minutos).
fn espera_liberar(minutos: u32) -> Duration {
    #[cfg(debug_assertions)]
    if let Some(s) = std::env::var("NAVEGADOR_DORMIR_SEG").ok().and_then(|s| s.parse().ok()) {
        return Duration::from_secs(s);
    }
    Duration::from_secs(u64::from(minutos) * 60)
}

/// A aba segue escondida desde aquele momento (nao voltou a tela nem fechou)
fn continua_escondida(app: &AppHandle, id: &str, desde: Instant) -> bool {
    app.state::<Estado>().escondidas.lock().unwrap().get(id) == Some(&desde)
}

/// Aba saiu de vista: tira a foto (foto.rs), esconde, pede pouca memoria e agenda liberar a
/// memoria: com foto e nada digitado, a pagina fecha (a volta e imediata pela foto); sem foto,
/// dorme e so fecha bem depois.
pub fn esconder(app: &AppHandle, webview: &Webview) {
    let id = webview.label().to_string();
    let desde = Instant::now();
    let estava_na_tela = crate::foto::saiu(app, &id);
    {
        let estado = app.state::<Estado>();
        let mut escondidas = estado.escondidas.lock().unwrap();
        if escondidas.contains_key(&id) {
            let _ = webview.hide();
            return; // ja estava escondida e com suspensao agendada
        }
        escondidas.insert(id.clone(), desde);
    }
    if estava_na_tela {
        // Escondida o WebView2 nao desenha: a foto sai com ela ainda na tela, por baixo da
        // aba nova (mostrar a pos por cima)
        let (a, w, i) = (app.clone(), webview.clone(), id.clone());
        tauri::async_runtime::spawn(async move {
            crate::foto::tirar(&a, &w).await;
            if continua_escondida(&a, &i, desde) {
                let _ = w.hide();
                nivel_memoria(&w, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
            }
        });
    } else {
        let _ = webview.hide();
        nivel_memoria(webview, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
    }
    let minutos = crate::DORMIR_MIN.load(Ordering::Relaxed);
    if minutos == 0 {
        return; // "Nunca": fica so escondida, com pouca memoria
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(espera_liberar(minutos)).await;
        if !continua_escondida(&app, &id, desde) {
            return;
        }
        if crate::foto::pode_fechar(&app, &id) == Some(true) {
            if let Some(w) = app.get_webview(&id) {
                descartar(&app, &w);
            }
            // A barra fecha a pagina (fechar_aba tira das escondidas); tocando som, segue aqui
            tokio::time::sleep(Duration::from_secs(5)).await;
            if !continua_escondida(&app, &id, desde) {
                return;
            }
        }
        if let Some(w) = app.get_webview(&id) {
            dormir(&app, &w);
        }
        tokio::time::sleep(DESCARTAR_APOS).await;
        if !continua_escondida(&app, &id, desde) {
            return;
        }
        if let Some(w) = app.get_webview(&id) {
            descartar(&app, &w);
        }
    });
}

/// Memoria apertada no Windows (pressao.rs): a aba escondida ha pelo menos 30 s libera a
/// memoria ja; com foto e nada digitado, a pagina fecha (volta pela foto), senao dorme.
/// "Nunca" nas Configuracoes: nao mexe.
pub fn aliviar(app: &AppHandle) {
    if crate::DORMIR_MIN.load(Ordering::Relaxed) == 0 {
        return;
    }
    let ids: Vec<String> = app
        .state::<Estado>()
        .escondidas
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, desde)| desde.elapsed() >= Duration::from_secs(30))
        .map(|(id, _)| id.clone())
        .collect();
    for id in ids {
        let Some(w) = app.get_webview(&id) else { continue };
        if crate::foto::pode_fechar(app, &id) == Some(true) {
            descartar(app, &w);
        } else {
            dormir(app, &w);
        }
    }
}

/// Pede a barra para fechar a pagina da aba (a barra confere se ela segue fora da tela).
/// Com algo digitado pela pessoa (foto.js), nao fecha: o texto se perderia.
fn descartar(app: &AppHandle, webview: &Webview) {
    // Com algo digitado nao fecha; recarregando sozinha (menu da aba) tambem nao
    if crate::foto::pode_fechar(app, webview.label()) == Some(false) || crate::navegacao::recarrega(webview.label()) {
        return;
    }
    let (a, id) = (app.clone(), webview.label().to_string());
    com_core(webview, move |c| {
        if !tocando_audio(&c) && !crate::midia::tocando(&id) {
            emitir_atalho(&a, "descartar", &id);
        }
    });
}

/// Musica/video tocando em segundo plano: a aba nao dorme nem e descartada.
fn tocando_audio(c: &ICoreWebView2) -> bool {
    let mut tocando = BOOL::default();
    unsafe { c.cast::<ICoreWebView2_8>().is_ok_and(|c8| c8.IsDocumentPlayingAudio(&mut tocando).is_ok()) && tocando.as_bool() }
}

/// Aba voltou a vista: memoria normal e acorda se estava suspensa. Fica por cima das outras
/// abas (a que sai ainda aparece por baixo enquanto a foto dela sai); a barra segue no topo.
pub fn mostrar(app: &AppHandle, webview: &Webview) {
    app.state::<Estado>().escondidas.lock().unwrap().remove(webview.label());
    crate::foto::apareceu(app, webview.label());
    let _ = webview.show();
    trazer_para_frente(webview);
    empilhar(&webview.window());
    nivel_memoria(webview, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
    com_core(webview, |c| unsafe {
        if let Ok(c3) = c.cast::<ICoreWebView2_3>() {
            let _ = c3.Resume();
        }
    });
    emitir_parcial(app, webview.label(), |e| e.dormindo = Some(false));
}

fn nivel_memoria(webview: &Webview, nivel: COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL) {
    com_core(webview, move |c| unsafe {
        if let Ok(c19) = c.cast::<ICoreWebView2_19>() {
            let _ = c19.SetMemoryUsageTargetLevel(nivel);
        }
    });
}

fn dormir(app: &AppHandle, webview: &Webview) {
    if crate::navegacao::recarrega(webview.label()) {
        return; // "Recarregar a cada": suspensa nao recarregaria
    }
    let (a, id) = (app.clone(), webview.label().to_string());
    com_core(webview, move |c| unsafe {
        if tocando_audio(&c) || crate::midia::tocando(&id) {
            return;
        }
        if let Ok(c3) = c.cast::<ICoreWebView2_3>() {
            let mut dormindo = BOOL::default();
            if c3.IsSuspended(&mut dormindo).is_ok() && dormindo.as_bool() {
                return; // ja dorme (memoria apertada pede de novo a cada volta)
            }
            let _ = c3.TrySuspend(&TrySuspendCompletedHandler::create(Box::new(move |_, ok| {
                if ok {
                    emitir_parcial(&a, &id, |e| e.dormindo = Some(true));
                }
                Ok(())
            })));
        }
    });
}

pub fn abrir_devtools(webview: &Webview) {
    com_core(webview, |c| unsafe {
        if let Ok(ajustes) = c.Settings() {
            let _ = ajustes.SetAreDevToolsEnabled(true);
        }
        let _ = c.OpenDevToolsWindow();
    });
}

pub fn buscar(webview: &Webview, termo: String) {
    let _ = webview.with_webview(move |pw| unsafe {
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        let Ok(busca) = core.cast::<ICoreWebView2_28>().and_then(|c| c.Find()) else { return };
        if termo.is_empty() {
            let _ = busca.Stop();
            return;
        }
        let Ok(opcoes) = pw.environment().cast::<ICoreWebView2Environment15>().and_then(|e| e.CreateFindOptions())
        else {
            return;
        };
        let _ = opcoes.SetFindTerm(&HSTRING::from(termo));
        let _ = opcoes.SetShouldHighlightAllMatches(true);
        let _ = opcoes.SetSuppressDefaultFindDialog(true);
        let _ = busca.Start(&opcoes, &FindStartCompletedHandler::create(Box::new(|_| Ok(()))));
    });
}

pub fn buscar_proximo(webview: &Webview, anterior: bool) {
    com_core(webview, move |c| unsafe {
        if let Ok(busca) = c.cast::<ICoreWebView2_28>().and_then(|c| c.Find()) {
            let _ = if anterior { busca.FindPrevious() } else { busca.FindNext() };
        }
    });
}

pub fn zoom_exato(app: &AppHandle, webview: &Webview, zoom: f64) {
    let novo = zoom.clamp(NIVEIS_ZOOM[0], NIVEIS_ZOOM[14]);
    let (a, id) = (app.clone(), webview.label().to_string());
    let _ = webview.with_webview(move |pw| unsafe {
        if pw.controller().SetZoomFactor(novo).is_ok() {
            emitir_parcial(&a, &id, |e| e.zoom = Some(novo));
        }
    });
}

pub fn zoom(app: &AppHandle, webview: &Webview, passo: i32) {
    let (a, id) = (app.clone(), webview.label().to_string());
    let _ = webview.with_webview(move |pw| unsafe {
        let c = pw.controller();
        let mut atual = 1.0;
        if c.ZoomFactor(&mut atual).is_ok() {
            let novo = proximo_zoom(atual, passo);
            // SetZoomFactor nao dispara ZoomFactorChanged (so o zoom do usuario dispara): avisa a barra aqui
            if c.SetZoomFactor(novo).is_ok() {
                emitir_parcial(&a, &id, |e| e.zoom = Some(novo));
            }
        }
    });
}

const AVISO_ATRAS: &str = r#"{"navegadorAtras":1}"#;

/// Link clicado numa pagina do app: (url http/https, abrir em aba nova?, atras?)
fn pedido_de_abrir(texto: &str) -> Option<(String, bool, bool)> {
    let v: serde_json::Value = serde_json::from_str(texto).ok()?;
    let url = tauri::Url::parse(v.get("navegadorAbrir")?.as_str()?).ok()?;
    let sim = |k: &str| v.get(k).and_then(|n| n.as_bool()) == Some(true);
    matches!(url.scheme(), "http" | "https").then(|| (url.to_string(), sim("novaAba"), sim("novaAba") && sim("atras")))
}

/// Cor mandada pelo cor.js. A pagina escreve o que quiser na mensagem e a cor vai parar no CSS
/// da barra: so passa #rrggbb.
fn cor_da_pagina(texto: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(texto).ok()?;
    let cor = v.get("navegadorCor")?.as_str()?;
    let valida = cor.len() == 7 && cor.starts_with('#') && cor[1..].bytes().all(|b| b.is_ascii_hexdigit());
    valida.then(|| cor.to_ascii_lowercase())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn cor_da_pagina_so_aceita_rrggbb() {
        assert_eq!(cor_da_pagina(r##"{"navegadorCor":"#0B1D3A"}"##).as_deref(), Some("#0b1d3a"));
        assert_eq!(cor_da_pagina(r##"{"navegadorCor":"red;background:url(x)"}"##), None);
        assert_eq!(cor_da_pagina(r##"{"navegadorCor":"#12345g"}"##), None);
        assert_eq!(cor_da_pagina(r##"{"navegadorCor":"#1234567"}"##), None);
        assert_eq!(cor_da_pagina(r##"{"navegadorCor":"#é1234"}"##), None);
        assert_eq!(cor_da_pagina(r##"{"navegadorCor":5}"##), None);
        assert_eq!(cor_da_pagina(r##"{"navegadorSenha":{}}"##), None); // segue para as senhas
    }

    #[test]
    fn pedido_de_abrir_so_http() {
        assert_eq!(pedido_de_abrir(r#"{"navegadorAbrir":"https://github.com/x","novaAba":true}"#), Some(("https://github.com/x".into(), true, false)));
        assert_eq!(pedido_de_abrir(r#"{"navegadorAbrir":"https://github.com/x","novaAba":true,"atras":true}"#), Some(("https://github.com/x".into(), true, true)));
        assert_eq!(pedido_de_abrir(r#"{"navegadorAbrir":"http://10.0.0.1:8080/"}"#), Some(("http://10.0.0.1:8080/".into(), false, false)));
        // Atras so com aba nova: na mesma aba nao ha o que deixar atras
        assert_eq!(pedido_de_abrir(r#"{"navegadorAbrir":"http://10.0.0.1:8080/","atras":true}"#), Some(("http://10.0.0.1:8080/".into(), false, false)));
        assert_eq!(pedido_de_abrir(r#"{"navegadorAbrir":"javascript:alert(1)"}"#), None);
        assert_eq!(pedido_de_abrir(r#"{"navegadorAbrir":"file:///C:/Windows/win.ini"}"#), None);
        assert_eq!(pedido_de_abrir(r##"{"navegadorCor":"#000000"}"##), None);
    }

    #[test]
    fn atalhos_padrao() {
        assert_eq!(acao_padrao(0x54, true, false), Some("nova-aba"));
        assert_eq!(acao_padrao(0x54, true, true), Some("reabrir-aba"));
        assert_eq!(acao_padrao(0x2E, true, true), Some("limpar-dados"));
        assert_eq!(acao_padrao(0x78, false, false), Some("leitura"));
        assert_eq!(acao_padrao(0x78, true, false), None);
        assert_eq!(acao_padrao(0x1B, false, true), Some("tarefas")); // Shift+Esc
        assert_eq!(acao_padrao(0x1B, false, false), None, "Esc sozinho fica com a pagina");
        assert_eq!(acao_padrao(0x2E, true, false), None);
        assert_eq!(acao_padrao(0x54, false, false), None);
        assert_eq!(acao_padrao(0x46, true, false), Some("buscar"));
        assert_eq!(acao_padrao(0x4E, true, false), Some("nova-janela"));
        assert_eq!(acao_padrao(0x31, true, false), Some("ir-aba-1"));
        assert_eq!(acao_padrao(0x38, true, false), Some("ir-aba-8"));
        assert_eq!(acao_padrao(0x39, true, false), Some("ir-ultima-aba"));
        assert_eq!(acao_padrao(0x63, true, false), Some("ir-aba-3")); // teclado numerico
        assert_eq!(acao_padrao(0x30, true, false), None); // Ctrl+0 e o zoom
        assert_eq!(acao_padrao(0x31, false, false), None);
        assert_eq!(acao_padrao(0x42, true, true), Some("barra-favoritos"));
        assert_eq!(acao_padrao(0x42, true, false), None);
        assert_eq!(acao_padrao(0x4E, true, true), Some("janela-anonima"));
        assert_eq!(acao_padrao(0x09, true, false), Some("proxima-aba"));
        assert_eq!(acao_padrao(0x09, true, true), Some("aba-anterior"));
        assert_eq!(acao_padrao(0x48, true, false), Some("historico"));
        assert_eq!(acao_padrao(0x4F, true, true), Some("favoritos"));
        assert_eq!(acao_padrao(0x4F, true, false), None);
        assert_eq!(acao_padrao(0x53, true, true), Some("capturar"));
        assert_eq!(acao_padrao(0x53, true, false), None);
        assert_eq!(acao_padrao(0x4B, true, false), Some("paleta"));
        assert_eq!(acao_padrao(0x41, true, true), Some("buscar-abas"));
        assert_eq!(acao_padrao(0x41, true, false), None); // Ctrl+A fica com a pagina
        assert_eq!(acao_padrao(0x41, true, false), None);
        assert_eq!(acao_padrao(0x7B, false, false), Some("devtools"));
        assert_eq!(acao_padrao(0x49, true, true), Some("devtools"));
        assert_eq!(acao_padrao(0x49, true, false), None);
    }

    #[test]
    fn tabela_da_barra() {
        let t = |vk, ctrl, alt, acao: &str| TeclaAcao { vk, ctrl, alt, shift: false, acao: acao.into() };
        definir_teclas(vec![t(0x54, true, false, "paleta"), t(0x51, false, true, "nova-aba")]).unwrap();
        assert_eq!(acao_do_atalho(0x54, true, false, false).as_deref(), Some("paleta"));
        assert_eq!(acao_do_atalho(0x51, false, true, false).as_deref(), Some("nova-aba"));
        assert_eq!(acao_do_atalho(0x57, true, false, false), None); // Ctrl+W saiu da tabela
        assert!(definir_teclas(vec![t(0x54, true, false, "<script>")]).is_err());
        assert!(definir_teclas(vec![t(0, true, false, "paleta")]).is_err());
    }

    #[test]
    fn gravar_tecla_vale_uma_vez_para_a_aba() {
        assert_eq!(pedido_de_gravar(r#"{"navegadorGravarTecla":true}"#), Some(true));
        assert_eq!(pedido_de_gravar(r#"{"navegadorGravarTecla":"sim"}"#), None);
        gravar_tecla("aba-teste-1", true);
        assert!(!tecla_gravada("aba-teste-2"));
        assert!(tecla_gravada("aba-teste-1"));
        assert!(!tecla_gravada("aba-teste-1"));
        gravar_tecla("aba-teste-1", true);
        gravar_tecla("aba-teste-2", false); // outra aba nao desliga
        gravar_tecla("aba-teste-1", false);
        assert!(!tecla_gravada("aba-teste-1"));
        assert!(so_modificadora(0x11) && so_modificadora(0xA4) && !so_modificadora(0x54));
    }

    #[test]
    fn zoom() {
        assert_eq!(proximo_zoom(1.0, 1), 1.1);
        assert_eq!(proximo_zoom(1.0, -1), 0.9);
        assert_eq!(proximo_zoom(1.05, 1), 1.1); // fora da escala (Ctrl+roda) vai pro proximo nivel
        assert_eq!(proximo_zoom(1.05, -1), 1.0);
        assert_eq!(proximo_zoom(3.0, 1), 3.0);
        assert_eq!(proximo_zoom(0.25, -1), 0.25);
        assert_eq!(proximo_zoom(2.0, 0), 1.0);
    }
}
