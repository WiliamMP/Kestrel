// Downloads das abas: no lugar da janelinha do WebView2, a barra mostra a lista (botao de
// download). O arquivo vai para onde o WebView2 escolhe (pasta Downloads do Windows).
use std::{
    cell::RefCell,
    collections::HashMap,
    path::Path,
    process::Command,
    sync::atomic::{AtomicU32, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::AppHandle;
use webview2_com::{
    take_pwstr, BytesReceivedChangedEventHandler, DownloadStartingEventHandler, Microsoft::Web::WebView2::Win32::*,
    StateChangedEventHandler,
};
use windows::core::{Interface, PWSTR};

use crate::janelas;

#[derive(Clone, Serialize)]
pub struct Download {
    id: String,
    url: String,
    arquivo: String,
    recebidos: i64,
    /// -1 ou 0: tamanho desconhecido (sem Content-Length)
    total: i64,
    /// baixando, concluido, cancelado ou falhou
    estado: &'static str,
    /// De aba anonima: a barra mostra, mas nao guarda na lista
    anonima: bool,
}

thread_local! {
    // As operacoes em andamento, para cancelar. COM nao sai da thread da interface,
    // que e onde o evento chega e onde o cancelar roda (run_on_main_thread).
    static ANDAMENTO: RefCell<HashMap<String, ICoreWebView2DownloadOperation>> = RefCell::new(HashMap::new());
}

/// A barra guarda a lista entre sessoes: o id nao pode repetir depois de reabrir
fn novo_id() -> String {
    static N: AtomicU32 = AtomicU32::new(0);
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("d{ms}-{}", N.fetch_add(1, Ordering::Relaxed))
}

/// Arquivo que o proprio navegador gravou (captura da pagina): entra pronto na lista da barra
pub fn concluido(app: &AppHandle, url: &str, arquivo: &str, bytes: i64, anonima: bool) {
    let d = Download { id: novo_id(), url: url.into(), arquivo: arquivo.into(), recebidos: bytes, total: bytes, estado: "concluido", anonima };
    janelas::emitir_nas_barras(app, "download", d);
}

pub fn nome_do_estado(estado: COREWEBVIEW2_DOWNLOAD_STATE, motivo: COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON) -> &'static str {
    match estado {
        COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED => "concluido",
        COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED if motivo == COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_USER_CANCELED => "cancelado",
        COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED => "falhou",
        _ => "baixando",
    }
}

unsafe fn ler(op: &ICoreWebView2DownloadOperation, id: &str, anonima: bool) -> windows::core::Result<Download> {
    let (mut url, mut arquivo) = (PWSTR::null(), PWSTR::null());
    let (mut recebidos, mut total) = (0i64, 0i64);
    let (mut estado, mut motivo) = (COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS, COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_NONE);
    op.Uri(&mut url)?;
    op.ResultFilePath(&mut arquivo)?;
    op.BytesReceived(&mut recebidos)?;
    op.TotalBytesToReceive(&mut total)?;
    op.State(&mut estado)?;
    op.InterruptReason(&mut motivo)?;
    Ok(Download {
        id: id.into(),
        url: take_pwstr(url),
        arquivo: take_pwstr(arquivo),
        recebidos,
        total,
        estado: nome_do_estado(estado, motivo),
        anonima,
    })
}

unsafe fn avisar(app: &AppHandle, op: &ICoreWebView2DownloadOperation, id: &str, anonima: bool) {
    if let Ok(d) = ler(op, id, anonima) {
        janelas::emitir_nas_barras(app, "download", d);
    }
}

/// Liga o download de uma aba (chamado em nativo::ligar_eventos, na thread da interface).
pub unsafe fn ligar(app: &AppHandle, core: &ICoreWebView2, anonima: bool) {
    let Ok(core4) = core.cast::<ICoreWebView2_4>() else { return };
    let a = app.clone();
    let mut token = 0i64;
    let _ = core4.add_DownloadStarting(
        &DownloadStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            args.SetHandled(true)?; // sem a janelinha do WebView2: a barra mostra
            let op = args.DownloadOperation()?;
            let id = novo_id();
            let mut token = 0i64;

            // Progresso: no maximo 4 avisos por segundo
            let (a2, i2) = (a.clone(), id.clone());
            let mut ultimo = Instant::now();
            op.add_BytesReceivedChanged(
                &BytesReceivedChangedEventHandler::create(Box::new(move |op, _| {
                    if let (Some(op), true) = (op, ultimo.elapsed() >= Duration::from_millis(250)) {
                        ultimo = Instant::now();
                        avisar(&a2, &op, &i2, anonima);
                    }
                    Ok(())
                })),
                &mut token,
            )?;

            let (a2, i2) = (a.clone(), id.clone());
            op.add_StateChanged(
                &StateChangedEventHandler::create(Box::new(move |op, _| {
                    if let Some(op) = op {
                        avisar(&a2, &op, &i2, anonima);
                        let mut estado = COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS;
                        if op.State(&mut estado).is_ok() && estado != COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS {
                            ANDAMENTO.with(|m| m.borrow_mut().remove(&i2));
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;

            avisar(&a, &op, &id, anonima);
            ANDAMENTO.with(|m| m.borrow_mut().insert(id, op));
            Ok(())
        })),
        &mut token,
    );
}

#[tauri::command]
pub fn cancelar_download(app: AppHandle, id: String) {
    let _ = app.run_on_main_thread(move || {
        if let Some(op) = ANDAMENTO.with(|m| m.borrow().get(&id).cloned()) {
            let _ = unsafe { op.Cancel() };
        }
    });
}

/// So arquivo que existe, com caminho completo (vem da lista da barra)
fn arquivo_valido(caminho: &str) -> Result<&Path, String> {
    let p = Path::new(caminho);
    if p.is_absolute() && p.is_file() && !caminho.contains('"') {
        Ok(p)
    } else {
        Err("arquivo nao existe mais".into())
    }
}

/// Abre com o programa padrao do Windows (o explorer aplica o SmartScreen como no duplo clique)
#[tauri::command]
pub fn abrir_download(caminho: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let p = arquivo_valido(&caminho)?;
    Command::new("explorer").raw_arg(format!("\"{}\"", p.display())).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mostrar_download(caminho: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let p = arquivo_valido(&caminho)?;
    // Aspas no caminho: virgula no nome nao quebra o /select
    Command::new("explorer").raw_arg(format!("/select,\"{}\"", p.display())).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn estado_cancelado_so_pelo_usuario() {
        let nenhum = COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_NONE;
        assert_eq!(nome_do_estado(COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS, nenhum), "baixando");
        assert_eq!(nome_do_estado(COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED, nenhum), "concluido");
        assert_eq!(
            nome_do_estado(COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED, COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_USER_CANCELED),
            "cancelado"
        );
        assert_eq!(
            nome_do_estado(COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED, COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_NETWORK_FAILED),
            "falhou"
        );
    }

    #[test]
    fn so_abre_arquivo_que_existe_com_caminho_completo() {
        let aqui = std::env::current_exe().unwrap();
        assert!(arquivo_valido(aqui.to_str().unwrap()).is_ok());
        assert!(arquivo_valido("navegador.exe").is_err());
        assert!(arquivo_valido("C:\\nao\\existe.pdf").is_err());
        assert!(arquivo_valido(aqui.parent().unwrap().to_str().unwrap()).is_err()); // pasta
    }
}
