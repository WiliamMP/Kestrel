// Downloads das abas: no lugar da janelinha do WebView2, a barra mostra a lista (botao de
// download), com pausar, continuar e cancelar. O arquivo vai para onde o WebView2 escolhe (pasta
// Downloads do Windows) ou, com "Perguntar onde salvar" nas Configuracoes, para onde a pessoa
// escolher.
use std::{
    cell::RefCell,
    collections::HashMap,
    path::Path,
    process::Command,
    sync::atomic::{AtomicBool, AtomicU32, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::AppHandle;
use webview2_com::{
    take_pwstr, BytesReceivedChangedEventHandler, DownloadStartingEventHandler, Microsoft::Web::WebView2::Win32::*,
    StateChangedEventHandler,
};
use windows::{
    core::{Interface, HSTRING, PWSTR},
    Win32::{
        Foundation::HWND,
        System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
        UI::{
            Shell::{FileSaveDialog, IFileSaveDialog, IShellItem, SHCreateItemFromParsingName, SIGDN_FILESYSPATH},
            WindowsAndMessaging::{GetAncestor, GA_ROOT},
        },
    },
};

use crate::janelas;

#[derive(Clone, Serialize)]
pub struct Download {
    id: String,
    url: String,
    arquivo: String,
    recebidos: i64,
    /// -1 ou 0: tamanho desconhecido (sem Content-Length)
    total: i64,
    /// baixando, pausado, concluido, cancelado ou falhou
    estado: &'static str,
    /// Pausado ou interrompido que da para continuar de onde parou
    continua: bool,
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
    let d = Download { id: novo_id(), url: url.into(), arquivo: arquivo.into(), recebidos: bytes, total: bytes, estado: "concluido", continua: false, anonima };
    janelas::emitir_nas_barras(app, "download", d);
}

pub fn nome_do_estado(estado: COREWEBVIEW2_DOWNLOAD_STATE, motivo: COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON) -> &'static str {
    match estado {
        COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED => "concluido",
        COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED if motivo == COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_USER_CANCELED => "cancelado",
        COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED if motivo == COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_USER_PAUSED => "pausado",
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
    let mut continua = windows::core::BOOL::default();
    let _ = op.CanResume(&mut continua);
    Ok(Download {
        id: id.into(),
        url: take_pwstr(url),
        arquivo: take_pwstr(arquivo),
        recebidos,
        total,
        estado: nome_do_estado(estado, motivo),
        continua: estado == COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED && continua.as_bool(),
        anonima,
    })
}

unsafe fn avisar(app: &AppHandle, op: &ICoreWebView2DownloadOperation, id: &str, anonima: bool) {
    if let Ok(d) = ler(op, id, anonima) {
        janelas::emitir_nas_barras(app, "download", d);
    }
}

/// Liga o download de uma aba (chamado em nativo::ligar_eventos, na thread da interface).
pub unsafe fn ligar(app: &AppHandle, controller: &ICoreWebView2Controller, core: &ICoreWebView2, anonima: bool) {
    let Ok(core4) = core.cast::<ICoreWebView2_4>() else { return };
    let controller = controller.clone();
    let a = app.clone();
    let mut token = 0i64;
    let _ = core4.add_DownloadStarting(
        &DownloadStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            args.SetHandled(true)?; // sem a janelinha do WebView2: a barra mostra
            if !PERGUNTAR.load(Ordering::Relaxed) {
                return comecar(&a, &args, anonima);
            }
            // "Salvar como": o WebView2 nao aceita janela modal dentro do evento. Adia o download
            // e abre a janela logo depois, na mesma thread.
            let adiado = MesmaThread((args.clone(), args.GetDeferral()?, controller.clone()));
            let a2 = a.clone();
            let _ = a.run_on_main_thread(move || {
                let (args, adiado, controller) = adiado.tirar();
                perguntar_e_comecar(&a2, &args, &controller, anonima);
                let _ = adiado.Complete();
            });
            Ok(())
        })),
        &mut token,
    );
}

/// COM da thread da interface levado para um run_on_main_thread: so roda na mesma thread
struct MesmaThread<T>(T);
unsafe impl<T> Send for MesmaThread<T> {}
impl<T> MesmaThread<T> {
    /// Metodo (e nao padrao): o closure leva o embrulho inteiro, que e Send
    fn tirar(self) -> T {
        self.0
    }
}

unsafe fn perguntar_e_comecar(app: &AppHandle, args: &ICoreWebView2DownloadStartingEventArgs, controller: &ICoreWebView2Controller, anonima: bool) {
    let mut sugerido = PWSTR::null();
    if args.ResultFilePath(&mut sugerido).is_err() {
        return;
    }
    // Dona da janela "Salvar como": a janela do Kestrel onde a aba esta agora (a aba pode ter
    // mudado de janela). Nunca outra que esteja na frente.
    let mut pai = HWND::default();
    let _ = controller.ParentWindow(&mut pai);
    match escolher_onde_salvar(&take_pwstr(sugerido), GetAncestor(pai, GA_ROOT)) {
        Some(c) if args.SetResultFilePath(&HSTRING::from(c.as_str())).is_ok() => {
            let _ = comecar(app, args, anonima);
        }
        _ => {
            let _ = args.SetCancel(true); // desistiu: nem entra na lista
        }
    }
}

/// Acompanha o download que vai comecar: a barra recebe cada mudanca
unsafe fn comecar(a: &AppHandle, args: &ICoreWebView2DownloadStartingEventArgs, anonima: bool) -> windows::core::Result<()> {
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
                // Pausado ou interrompido que continua fica (para continuar e cancelar)
                let mut estado = COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS;
                let mut continua = windows::core::BOOL::default();
                let terminou = op.State(&mut estado).is_ok()
                    && estado != COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS
                    && !(estado == COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED && op.CanResume(&mut continua).is_ok() && continua.as_bool());
                if terminou {
                    ANDAMENTO.with(|m| m.borrow_mut().remove(&i2));
                }
            }
            Ok(())
        })),
        &mut token,
    )?;

    avisar(a, &op, &id, anonima);
    ANDAMENTO.with(|m| m.borrow_mut().insert(id, op));
    Ok(())
}

/// "Perguntar onde salvar cada arquivo" (Configuracoes)
pub static PERGUNTAR: AtomicBool = AtomicBool::new(false);

/// Janela "Salvar como" do Windows, ja com o nome e a pasta que o WebView2 sugeriu. None = desistiu.
unsafe fn escolher_onde_salvar(sugerido: &str, dona: HWND) -> Option<String> {
    let d: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER).ok()?;
    let caminho = Path::new(sugerido);
    if let Some(nome) = caminho.file_name() {
        let _ = d.SetFileName(&HSTRING::from(nome));
    }
    if let Some(pasta) = caminho.parent() {
        if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(pasta), None) {
            let _ = d.SetFolder(&item);
        }
    }
    // Sem a extensao no nome digitado, fica a do arquivo
    if let Some(ext) = caminho.extension() {
        let _ = d.SetDefaultExtension(&HSTRING::from(ext));
    }
    d.Show((!dona.is_invalid()).then_some(dona)).ok()?;
    let texto = d.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
    let r = texto.to_string().ok();
    CoTaskMemFree(Some(texto.0 as _));
    r
}

/// Roda `f` com a operacao do download, na thread da interface (o COM nao sai dela)
fn com_operacao(app: &AppHandle, id: String, f: impl FnOnce(&ICoreWebView2DownloadOperation) + Send + 'static) {
    let _ = app.run_on_main_thread(move || {
        if let Some(op) = ANDAMENTO.with(|m| m.borrow().get(&id).cloned()) {
            f(&op);
        }
    });
}

#[tauri::command]
pub fn cancelar_download(app: AppHandle, id: String) {
    com_operacao(&app, id, |op| {
        let _ = unsafe { op.Cancel() };
    });
}

#[tauri::command]
pub fn pausar_download(app: AppHandle, id: String) {
    com_operacao(&app, id, |op| {
        let _ = unsafe { op.Pause() };
    });
}

/// Pausado, ou interrompido pela rede: continua de onde parou
#[tauri::command]
pub fn continuar_download(app: AppHandle, id: String) {
    com_operacao(&app, id, |op| {
        let _ = unsafe { op.Resume() };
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
        assert_eq!(
            nome_do_estado(COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED, COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_USER_PAUSED),
            "pausado"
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
