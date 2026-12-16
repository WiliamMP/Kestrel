// Certificado com problema (vencido, de outro site, autoassinado...): o endereco continua https,
// mas a barra nao pode mostrar o cadeado. O WebView2 mostra a pagina de aviso dele; se a pessoa
// segue mesmo assim, o site fica liberado ate fechar o navegador, entao o site fica marcado ate la.
use std::{collections::HashSet, sync::Mutex};

use tauri::{AppHandle, Emitter};
use webview2_com::{take_pwstr, Microsoft::Web::WebView2::Win32::*, ServerCertificateErrorDetectedEventHandler};
use windows::core::{Interface, PWSTR};

static RUINS: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn lista() -> Vec<String> {
    RUINS.lock().unwrap().iter().flatten().cloned().collect()
}

/// Marca o host do endereco; true se ele e novo na lista
fn marcar(url: &str) -> bool {
    let Some(host) = tauri::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_ascii_lowercase)) else { return false };
    let mut ruins = RUINS.lock().unwrap();
    let set = ruins.get_or_insert_with(HashSet::new);
    set.len() < 500 && set.insert(host)
}

/// Escuta os erros de certificado da aba (o WebView2 continua decidindo: mostra o aviso dele)
pub fn ligar(app: &AppHandle, core: &ICoreWebView2) {
    let Ok(core14) = core.cast::<ICoreWebView2_14>() else { return };
    let app = app.clone();
    let mut token = 0i64;
    unsafe {
        let _ = core14.add_ServerCertificateErrorDetected(
            &ServerCertificateErrorDetectedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    args.RequestUri(&mut uri)?;
                    if marcar(&take_pwstr(uri)) {
                        let _ = app.emit("certificados", lista());
                    }
                }
                Ok(())
            })),
            &mut token,
        );
    }
}

/// Janela aberta depois: a barra pede a lista ao abrir
#[tauri::command]
pub fn certificados_ruins() -> Vec<String> {
    lista()
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn marca_cada_site_uma_vez() {
        assert!(marcar("https://Expirado.Example.com:8443/x"));
        assert!(!marcar("https://expirado.example.com/y"));
        assert!(!marcar("nada"));
        assert!(certificados_ruins().contains(&"expirado.example.com".to_string()));
    }
}
