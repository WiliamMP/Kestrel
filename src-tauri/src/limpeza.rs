// Limpar dados de navegacao (Configuracoes). O historico fica com a barra (historico.ts); aqui
// cookies, cache e dados de sites de cada espaco (cada espaco e uma pasta do WebView2).
// O "limpar tudo" do WebView2 (ALL_SITE, ALL_DOM_STORAGE) nao serve: a barra guarda historico,
// favoritos, sessao e configuracoes no localStorage do proprio app, e as extensoes guardam
// seus dados (o login do Bitwarden) no mesmo perfil. Por isso:
// - cookies e cache: ClearBrowsingDataInTimeRange, so no periodo (o app nao usa cookie);
// - dados de sites (localStorage, IndexedDB, service workers...): por site, pelo protocolo do
//   DevTools, so nos sites que a barra mandou (os do historico do periodo).
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::Duration;

use tauri::{AppHandle, LogicalPosition, LogicalSize, Webview, WebviewBuilder, WebviewUrl};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, ClearBrowsingDataCompletedHandler,
    Microsoft::Web::WebView2::Win32::*,
};
use windows::core::{Interface, HSTRING};

use crate::{janelas, nativo, ESPACO_PADRAO};

/// O que o DevTools apaga de cada site (tudo menos cookie, que vai pelo periodo)
const TIPOS_DO_SITE: &str = "local_storage,indexeddb,websql,service_workers,cache_storage,file_systems,shader_cache";
static CONTADOR: AtomicUsize = AtomicUsize::new(0);

/// Origem http(s) de site (nunca a do app nem de extensao); devolve "https://host[:porta]"
pub fn origem_de_site(texto: &str) -> Option<String> {
    let u = tauri::Url::parse(texto).ok()?;
    if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none() {
        return None;
    }
    if crate::pagina_do_app(u.as_str()) {
        return None;
    }
    Some(u.origin().ascii_serialization())
}

/// Espera as operacoes de um perfil: cada uma chama `feita` uma vez
struct Contagem {
    faltam: AtomicUsize,
    erros: Mutex<Vec<String>>,
    fim: Mutex<Option<mpsc::Sender<()>>>,
}

impl Contagem {
    fn feita(&self, erro: Option<String>) {
        if let Some(e) = erro {
            self.erros.lock().unwrap().push(e);
        }
        if self.faltam.fetch_sub(1, Ordering::AcqRel) == 1 {
            if let Some(tx) = self.fim.lock().unwrap().take() {
                let _ = tx.send(());
            }
        }
    }
}

fn limpar_perfil(core: ICoreWebView2, tipos: COREWEBVIEW2_BROWSING_DATA_KINDS, desde: f64, origens: Vec<String>, c: Arc<Contagem>) {
    if tipos.0 != 0 {
        let perfil = unsafe { core.cast::<ICoreWebView2_13>().and_then(|w| w.Profile()) }.and_then(|p| p.cast::<ICoreWebView2Profile2>());
        let agora = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
        match perfil {
            Ok(p) => {
                let c2 = c.clone();
                let feito = ClearBrowsingDataCompletedHandler::create(Box::new(move |r| {
                    c2.feita(r.err().map(|e| format!("cookies e cache: {e}")));
                    Ok(())
                }));
                if let Err(e) = unsafe { p.ClearBrowsingDataInTimeRange(tipos, desde, agora + 60.0, &feito) } {
                    c.feita(Some(format!("cookies e cache: {e}")));
                }
            }
            Err(e) => c.feita(Some(format!("perfil: {e}"))),
        }
    }
    for o in origens {
        let params = serde_json::json!({ "origin": o, "storageTypes": TIPOS_DO_SITE }).to_string();
        let c2 = c.clone();
        let feito = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |r, _json| {
            c2.feita(r.err().map(|e| format!("dados de {}: {e}", o)));
            Ok(())
        }));
        if let Err(e) = unsafe { core.CallDevToolsProtocolMethod(&HSTRING::from("Storage.clearDataForOrigin"), &HSTRING::from(params), &feito) } {
            c.feita(Some(format!("dados de site: {e}")));
        }
    }
}

/// Webview escondida no espaco, so para chegar no perfil dele (o espaco pode estar sem abas)
pub fn webview_do_espaco(app: &AppHandle, espaco: &str) -> Result<Webview, String> {
    let janela = janelas::principal(app).ok_or("janela principal nao existe")?;
    let label = format!("limpeza-{}", CONTADOR.fetch_add(1, Ordering::Relaxed));
    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External("about:blank".parse().unwrap()))
        .browser_extensions_enabled(true); // igual as abas: mesmas opcoes na mesma pasta
    if let Some(p) = crate::pasta_do_espaco(app, espaco)? {
        builder = builder.data_directory(p);
    }
    let w = janela.add_child(builder, LogicalPosition::new(-10.0, -10.0), LogicalSize::new(1.0, 1.0)).map_err(|e| e.to_string())?;
    let _ = w.hide();
    Ok(w)
}

/// Limpa os espacos. `desde_ms`: inicio do periodo (0 = tudo). `origens`: sites cujos dados
/// apagar. Devolve os erros (vazio = deu tudo certo).
#[tauri::command]
pub async fn limpar_dados(
    app: AppHandle,
    espacos: Vec<String>,
    desde_ms: f64,
    cookies: bool,
    cache: bool,
    formularios: Option<bool>,
    origens: Vec<String>,
) -> Result<Vec<String>, String> {
    let mut origens: Vec<String> = origens.iter().filter_map(|o| origem_de_site(o)).collect();
    origens.sort();
    origens.dedup();
    if cache {
        crate::foto::apagar_guardadas(&app); // fotos das abas guardadas para a proxima vez
    }
    let mut tipos = COREWEBVIEW2_BROWSING_DATA_KINDS(0);
    if cookies {
        tipos.0 |= COREWEBVIEW2_BROWSING_DATA_KINDS_COOKIES.0;
    }
    if cache {
        tipos.0 |= COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0;
    }
    if formularios == Some(true) {
        tipos.0 |= COREWEBVIEW2_BROWSING_DATA_KINDS_GENERAL_AUTOFILL.0;
    }
    let por_perfil = usize::from(tipos.0 != 0) + origens.len();
    if por_perfil == 0 {
        return Ok(vec![]);
    }
    let desde = (desde_ms / 1000.0).max(0.0);
    let mut erros = Vec::new();
    let mut espacos = espacos;
    if !espacos.iter().any(|e| e == ESPACO_PADRAO) {
        espacos.insert(0, ESPACO_PADRAO.into());
    }
    espacos.dedup();
    for espaco in espacos {
        // O padrao usa a barra (sempre aberta); os outros, uma webview temporaria
        let (webview, temporaria) = if espaco == ESPACO_PADRAO {
            (janelas::barra_principal(&app).ok_or("barra nao existe")?, false)
        } else {
            match webview_do_espaco(&app, &espaco) {
                Ok(w) => (w, true),
                Err(e) => {
                    erros.push(format!("espaço {espaco}: {e}"));
                    continue;
                }
            }
        };
        let (tx, rx) = mpsc::channel();
        let c = Arc::new(Contagem { faltam: AtomicUsize::new(por_perfil), erros: Mutex::default(), fim: Mutex::new(Some(tx)) });
        let (c2, o) = (c.clone(), origens.clone());
        nativo::com_core(&webview, move |core| limpar_perfil(core, tipos, desde, o, c2));
        let terminou = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(60)).is_ok())
            .await
            .unwrap_or(false);
        if !terminou {
            erros.push(format!("espaço {espaco}: demorou demais"));
        }
        erros.extend(c.erros.lock().unwrap().drain(..));
        if temporaria {
            let _ = webview.close();
        }
    }
    Ok(erros)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn so_origem_de_site() {
        assert_eq!(origem_de_site("https://www.exemplo.com/a?b#c").as_deref(), Some("https://www.exemplo.com"));
        assert_eq!(origem_de_site("http://exemplo.com:8080/x").as_deref(), Some("http://exemplo.com:8080"));
        assert_eq!(origem_de_site("chrome-extension://abc/popup.html"), None);
        assert_eq!(origem_de_site("file:///C:/a.html"), None);
        assert_eq!(origem_de_site("http://tauri.localhost/novaaba.html"), None);
        assert_eq!(origem_de_site("lixo"), None);
    }
}
