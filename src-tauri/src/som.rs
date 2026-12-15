// Som da aba: a barra mostra o alto-falante na aba que esta tocando som (ou silenciada) e o clique
// silencia, como no Chrome. O WebView2 avisa quando o som comeca/para e quando o mudo muda; o mudo
// fica com a aba enquanto ela existir (navegar nao desfaz).
use tauri::AppHandle;
use webview2_com::{IsDocumentPlayingAudioChangedEventHandler, IsMutedChangedEventHandler, Microsoft::Web::WebView2::Win32::*};
use windows::core::{Interface, BOOL};

use crate::nativo;

/// (tocando som, silenciada)
fn estado(c: &ICoreWebView2_8) -> (bool, bool) {
    let (mut tocando, mut mudo) = (BOOL::default(), BOOL::default());
    unsafe {
        let _ = c.IsDocumentPlayingAudio(&mut tocando);
        let _ = c.IsMuted(&mut mudo);
    }
    (tocando.as_bool(), mudo.as_bool())
}

fn avisar(app: &AppHandle, id: &str, c: &ICoreWebView2_8) {
    let (tocando, mudo) = estado(c);
    nativo::emitir_parcial(app, id, |e| {
        e.som = Some(tocando);
        e.mudo = Some(mudo);
    });
}

/// Liga os dois eventos de som na aba (nativo::ligar_eventos)
pub fn ligar(core: &ICoreWebView2, app: &AppHandle, id: &str) {
    let Ok(c8) = core.cast::<ICoreWebView2_8>() else { return };
    let mut token = 0i64;
    let (a, i) = (app.clone(), id.to_string());
    let tocando = IsDocumentPlayingAudioChangedEventHandler::create(Box::new(move |wv, _| {
        if let Some(c) = wv.and_then(|w| w.cast::<ICoreWebView2_8>().ok()) {
            avisar(&a, &i, &c);
        }
        Ok(())
    }));
    let (a, i) = (app.clone(), id.to_string());
    let mudo = IsMutedChangedEventHandler::create(Box::new(move |wv, _| {
        if let Some(c) = wv.and_then(|w| w.cast::<ICoreWebView2_8>().ok()) {
            avisar(&a, &i, &c);
        }
        Ok(())
    }));
    unsafe {
        let _ = c8.add_IsDocumentPlayingAudioChanged(&tocando, &mut token);
        let _ = c8.add_IsMutedChanged(&mudo, &mut token);
    }
}

/// Silencia (`mudo` = true) ou volta o som da aba. O evento IsMutedChanged avisa a barra.
#[tauri::command]
pub fn silenciar_aba(app: AppHandle, id: String, mudo: bool) -> Result<(), String> {
    let webview = crate::aba(&app, &id)?;
    nativo::com_core(&webview, move |core| {
        if let Ok(c8) = core.cast::<ICoreWebView2_8>() {
            let _ = unsafe { c8.SetIsMuted(mudo) };
        }
    });
    Ok(())
}
