// Permissoes por site (camera, microfone, localizacao, notificacoes...). Quando a pagina pede,
// o WebView2 mostraria a caixa dele; aqui o pedido fica em espera (deferral) e a barra pergunta
// embaixo do endereco (evento "permissao"). A resposta fica guardada no perfil do espaco
// (SavesInProfile), e as Configuracoes listam e redefinem o que ficou guardado em cada espaco.
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex,
    },
    time::Duration,
};

use serde::Serialize;
use tauri::AppHandle;
use webview2_com::{
    take_pwstr, GetNonDefaultPermissionSettingsCompletedHandler, Microsoft::Web::WebView2::Win32::*,
    PermissionRequestedEventHandler, SetPermissionStateCompletedHandler,
};
use windows::core::{Interface, HSTRING, PWSTR};

use crate::{janelas, nativo, ESPACO_PADRAO};

/// Tipos que a barra pergunta (os outros ficam com o WebView2: autoplay, por exemplo)
const TIPOS: [(COREWEBVIEW2_PERMISSION_KIND, &str); 11] = [
    (COREWEBVIEW2_PERMISSION_KIND_CAMERA, "camera"),
    (COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, "microfone"),
    (COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION, "localizacao"),
    (COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, "notificacoes"),
    (COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ, "area-transferencia"),
    (COREWEBVIEW2_PERMISSION_KIND_OTHER_SENSORS, "sensores"),
    (COREWEBVIEW2_PERMISSION_KIND_MIDI_SYSTEM_EXCLUSIVE_MESSAGES, "midi"),
    (COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS, "downloads"),
    (COREWEBVIEW2_PERMISSION_KIND_WINDOW_MANAGEMENT, "janelas"),
    (COREWEBVIEW2_PERMISSION_KIND_LOCAL_FONTS, "fontes"),
    (COREWEBVIEW2_PERMISSION_KIND_FILE_READ_WRITE, "arquivos"),
];

pub fn nome_do_tipo(k: COREWEBVIEW2_PERMISSION_KIND) -> Option<&'static str> {
    TIPOS.iter().find(|(t, _)| *t == k).map(|(_, n)| *n)
}

fn tipo_do_nome(n: &str) -> Option<COREWEBVIEW2_PERMISSION_KIND> {
    TIPOS.iter().find(|(_, t)| *t == n).map(|(k, _)| *k)
}

/// "https://exemplo.com:8443/a?b" -> "https://exemplo.com:8443" (so http e https)
pub fn origem(url: &str) -> Option<String> {
    let u = tauri::Url::parse(url).ok()?;
    (matches!(u.scheme(), "http" | "https") && u.host_str().is_some()).then(|| u.origin().ascii_serialization())
}

/// Pedido esperando a resposta da barra. Os objetos do WebView2 so sao usados na thread da
/// janela (run_on_main_thread); aqui so ficam guardados.
struct Pendente {
    args: ICoreWebView2PermissionRequestedEventArgs,
    adiado: ICoreWebView2Deferral,
}
unsafe impl Send for Pendente {}

static PENDENTES: Mutex<Option<HashMap<u64, Pendente>>> = Mutex::new(None);
static PROXIMO: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Serialize)]
pub struct Pedido {
    pub pedido: u64,
    pub aba: String,
    pub origem: String,
    pub tipo: &'static str,
}

/// Liga o pedido de permissao de uma aba a barra (nativo::ligar_eventos)
pub fn ligar(app: &AppHandle, core: &ICoreWebView2, aba: &str) {
    let (app, aba) = (app.clone(), aba.to_string());
    let mut token = 0i64;
    let _ = unsafe {
        core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let (Some(tipo), Some(origem)) = (nome_do_tipo(kind), origem(&take_pwstr(uri))) else {
                    return Ok(()); // a caixa do WebView2 cuida
                };
                let adiado = args.GetDeferral()?;
                let pedido = PROXIMO.fetch_add(1, Ordering::Relaxed);
                PENDENTES.lock().unwrap().get_or_insert_with(HashMap::new).insert(pedido, Pendente { args, adiado });
                janelas::emitir_na_aba(&app, &aba, "permissao", Pedido { pedido, aba: aba.clone(), origem, tipo });
                Ok(())
            })),
            &mut token,
        )
    };
}

/// Resposta da barra: permitir, bloquear (os dois ficam guardados) ou None (fechou sem
/// responder, a aba saiu do site: bloqueia so desta vez)
#[tauri::command]
pub fn responder_permissao(app: AppHandle, pedidos: Vec<u64>, permitir: Option<bool>) {
    let mut lista = PENDENTES.lock().unwrap();
    let achados: Vec<Pendente> = pedidos.iter().filter_map(|p| lista.as_mut()?.remove(p)).collect();
    drop(lista);
    if achados.is_empty() {
        return;
    }
    let _ = app.run_on_main_thread(move || {
        for p in achados {
            unsafe {
                let estado = if permitir == Some(true) { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY };
                let _ = p.args.SetState(estado);
                if let Ok(a3) = p.args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() {
                    let _ = a3.SetSavesInProfile(permitir.is_some());
                }
                let _ = p.adiado.Complete();
            }
        }
    });
}

#[derive(Serialize)]
pub struct Permissao {
    pub espaco: String,
    pub origem: String,
    pub tipo: &'static str,
    pub permitido: bool,
}

/// Perfil do espaco: o padrao pela barra, os outros por uma webview escondida (limpeza.rs)
async fn com_perfil<T: Send + 'static>(
    app: &AppHandle,
    espaco: &str,
    f: impl FnOnce(ICoreWebView2Profile4, mpsc::Sender<T>) + Send + 'static,
) -> Result<T, String> {
    let (webview, temporaria) = if espaco == ESPACO_PADRAO {
        (janelas::barra_principal(app).ok_or("barra nao existe")?, false)
    } else {
        (crate::limpeza::webview_do_espaco(app, espaco)?, true)
    };
    let (tx, rx) = mpsc::channel();
    nativo::com_core(&webview, move |core| {
        let perfil = unsafe { core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()) }.and_then(|p| p.cast::<ICoreWebView2Profile4>());
        if let Ok(p) = perfil {
            f(p, tx);
        }
    });
    let r = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(20)))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r.map_err(|_| "o WebView2 nao respondeu".to_string()));
    if temporaria {
        let _ = webview.close();
    }
    r
}

/// O que cada espaco guardou (so permitido e bloqueado; o resto e "perguntar")
#[tauri::command]
pub async fn permissoes(app: AppHandle, espacos: Vec<String>) -> Result<Vec<Permissao>, String> {
    let mut todas = Vec::new();
    let mut espacos = espacos;
    if !espacos.iter().any(|e| e == ESPACO_PADRAO) {
        espacos.insert(0, ESPACO_PADRAO.into());
    }
    for espaco in espacos {
        let e = espaco.clone();
        let lista = com_perfil(&app, &espaco, move |perfil, tx| {
            let tx2 = tx.clone();
            let feito = GetNonDefaultPermissionSettingsCompletedHandler::create(Box::new(move |r, lista| {
                let mut v = Vec::new();
                if let (Ok(()), Some(lista)) = (r, lista) {
                    let mut n = 0;
                    unsafe { lista.Count(&mut n)? };
                    for i in 0..n {
                        let s = unsafe { lista.GetValueAtIndex(i)? };
                        let (mut kind, mut estado, mut o) = (Default::default(), Default::default(), PWSTR::null());
                        unsafe {
                            s.PermissionKind(&mut kind)?;
                            s.PermissionState(&mut estado)?;
                            s.PermissionOrigin(&mut o)?;
                        }
                        let o = take_pwstr(o);
                        if let (Some(tipo), Some(origem)) = (nome_do_tipo(kind), origem(&o)) {
                            if estado != COREWEBVIEW2_PERMISSION_STATE_DEFAULT {
                                v.push(Permissao { espaco: e.clone(), origem, tipo, permitido: estado == COREWEBVIEW2_PERMISSION_STATE_ALLOW });
                            }
                        }
                    }
                }
                let _ = tx2.send(v);
                Ok(())
            }));
            if unsafe { perfil.GetNonDefaultPermissionSettings(&feito) }.is_err() {
                let _ = tx.send(Vec::new());
            }
        })
        .await;
        match lista {
            Ok(l) => todas.extend(l),
            Err(e) => eprintln!("permissoes do espaco {espaco}: {e}"),
        }
    }
    todas.sort_by(|a, b| (&a.origem, a.tipo, &a.espaco).cmp(&(&b.origem, b.tipo, &b.espaco)));
    Ok(todas)
}

/// Volta a perguntar (some da lista)
#[tauri::command]
pub async fn redefinir_permissao(app: AppHandle, espaco: String, origem: String, tipo: String) -> Result<(), String> {
    let kind = tipo_do_nome(&tipo).ok_or("tipo de permissao invalido")?;
    let origem = self::origem(&origem).ok_or("site invalido")?;
    com_perfil(&app, &espaco, move |perfil, tx| {
        let tx2 = tx.clone();
        let feito = SetPermissionStateCompletedHandler::create(Box::new(move |r| {
            let _ = tx2.send(r.map_err(|e| e.to_string()));
            Ok(())
        }));
        if let Err(e) = unsafe { perfil.SetPermissionState(kind, &HSTRING::from(origem), COREWEBVIEW2_PERMISSION_STATE_DEFAULT, &feito) } {
            let _ = tx.send(Err(e.to_string()));
        }
    })
    .await?
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn tipos_e_origens() {
        assert_eq!(nome_do_tipo(COREWEBVIEW2_PERMISSION_KIND_CAMERA), Some("camera"));
        assert_eq!(nome_do_tipo(COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY), None);
        assert_eq!(tipo_do_nome("notificacoes"), Some(COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS));
        assert_eq!(tipo_do_nome("x"), None);
        assert_eq!(origem("https://meet.exemplo.com/abc?x=1").as_deref(), Some("https://meet.exemplo.com"));
        assert_eq!(origem("http://localhost:8080/").as_deref(), Some("http://localhost:8080"));
        assert_eq!(origem("file:///C:/a.html"), None);
        assert_eq!(origem("chrome-extension://abc/x.html"), None);
    }
}
