//! Gestos do mouse (Configuracoes > Atalhos de teclado, desligado por padrao): segurar o botao
//! direito e arrastar. O gestos.js de cada aba desenha o gesto e manda o aviso com a senha da
//! sessao (a mesma do toque.js, popups.rs); aqui o aviso vira a acao da barra, como um atalho.
//!
//! O script pergunta ao abrir cada pagina se os gestos estao ligados (sem isso o botao direito
//! fica como sempre); ligar ou desligar avisa as paginas abertas na hora.

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::Value;
use tauri::{AppHandle, Manager};
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
use windows::core::HSTRING;

static LIGADO: AtomicBool = AtomicBool::new(false);

/// O gestos.js com a senha da sessao (initialization_script das abas)
pub fn script() -> String {
    include_str!("gestos.js").replace("__SENHA__", crate::popups::senha())
}

/// Acao da barra (executar no App.tsx) de cada gesto: L, R, U, D na ordem do arrasto
fn acao(gesto: &str) -> Option<&'static str> {
    Some(match gesto {
        "L" => "voltar",
        "R" => "avancar",
        "D" => "nova-aba",
        "DR" => "fechar-aba",
        "UD" => "recarregar",
        _ => return None,
    })
}

enum Mensagem {
    /// A pagina abriu e quer saber se os gestos valem
    Pergunta,
    /// Gesto feito: a acao da barra
    Gesto(&'static str),
}

/// Mensagem do gestos.js com a senha certa; o resto (outra mensagem, senha errada) e None
fn ler(texto: &str) -> Option<Mensagem> {
    if !texto.contains("navegadorGest") {
        return None;
    }
    let v: Value = serde_json::from_str(texto).ok()?;
    let senha = crate::popups::senha();
    if v["navegadorGestos"].as_str() == Some(senha) {
        return Some(Mensagem::Pergunta);
    }
    if v["navegadorGesto"].as_str() == Some(senha) {
        return acao(v["g"].as_str()?).map(Mensagem::Gesto);
    }
    None
}

fn resposta() -> HSTRING {
    HSTRING::from(format!(r#"{{"kestrelGestos":{}}}"#, LIGADO.load(Ordering::Relaxed)))
}

/// Mensagem da aba `id` (nativo.rs, WebMessageReceived). true = era do gestos.js.
pub fn mensagem(app: &AppHandle, core: Option<&ICoreWebView2>, id: &str, texto: &str) -> bool {
    match ler(texto) {
        None => false,
        Some(Mensagem::Pergunta) => {
            if let Some(c) = core {
                let _ = unsafe { c.PostWebMessageAsJson(&resposta()) };
            }
            true
        }
        Some(Mensagem::Gesto(acao)) => {
            if LIGADO.load(Ordering::Relaxed) {
                crate::emitir_atalho(app, acao, id);
            }
            true
        }
    }
}

/// Liga ou desliga os gestos (a barra manda ao abrir e quando a configuracao muda) e avisa as
/// paginas abertas
#[tauri::command]
pub fn definir_gestos(app: AppHandle, ligado: bool) {
    if LIGADO.swap(ligado, Ordering::Relaxed) == ligado {
        return;
    }
    for (label, w) in app.webviews() {
        if label.starts_with("aba-") {
            crate::nativo::com_core(&w, |c| {
                let _ = unsafe { c.PostWebMessageAsJson(&resposta()) };
            });
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn gestos_e_acoes() {
        assert_eq!(acao("L"), Some("voltar"));
        assert_eq!(acao("R"), Some("avancar"));
        assert_eq!(acao("D"), Some("nova-aba"));
        assert_eq!(acao("DR"), Some("fechar-aba"));
        assert_eq!(acao("UD"), Some("recarregar"));
        assert_eq!(acao("LR"), None);
        assert_eq!(acao(""), None);
    }

    #[test]
    fn so_com_a_senha() {
        let s = crate::popups::senha();
        assert!(matches!(ler(&format!(r#"{{"navegadorGestos":"{s}"}}"#)), Some(Mensagem::Pergunta)));
        assert!(matches!(ler(&format!(r#"{{"navegadorGesto":"{s}","g":"DR"}}"#)), Some(Mensagem::Gesto("fechar-aba"))));
        assert!(ler(&format!(r#"{{"navegadorGesto":"{s}","g":"LRLR"}}"#)).is_none(), "gesto que nao existe");
        assert!(ler(r#"{"navegadorGesto":"chute","g":"DR"}"#).is_none(), "senha errada");
        assert!(ler(r#"{"navegadorGestos":""}"#).is_none());
        assert!(ler(r##"{"cor":"#fff"}"##).is_none());
        assert!(ler("navegadorGesto quebrado {").is_none());
    }

    #[test]
    fn script_com_a_senha() {
        let js = script();
        assert!(js.contains(crate::popups::senha()) && !js.contains("__SENHA__"));
    }
}
