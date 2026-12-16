// Limpar dados de navegacao (Configuracoes). O historico fica com a barra (historico.ts); aqui
// cookies, cache e dados de sites de cada espaco (cada espaco e uma pasta do WebView2).
// O "limpar tudo" do WebView2 (ALL_SITE, ALL_DOM_STORAGE) nao serve: a barra guarda historico,
// favoritos, sessao e configuracoes no localStorage do proprio app, e as extensoes guardam
// seus dados (o login do Bitwarden) no mesmo perfil. Por isso:
// - cookies e cache: ClearBrowsingDataInTimeRange, so no periodo (o app nao usa cookie);
// - dados de sites (localStorage, IndexedDB, service workers...): por site, pelo protocolo do
//   DevTools, so nos sites que a barra mandou (os do historico do periodo).
// "Apagar cookies ao fechar" (Configuracoes): ao fechar a ultima janela ela some na hora, os
// cookies de todos os espacos saem (menos os dos sites que a pessoa manteve) e o navegador
// fecha. Se o navegador cair antes, a marca no disco faz limpar ao abrir.
use crate::escuro::Ambiente;
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::Duration;

use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Webview, WebviewBuilder, WebviewUrl, Window};
use webview2_com::{
    take_pwstr, CallDevToolsProtocolMethodCompletedHandler, ClearBrowsingDataCompletedHandler, GetCookiesCompletedHandler,
    Microsoft::Web::WebView2::Win32::*,
};
use windows::core::{Interface, HSTRING, PWSTR};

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
        .ambiente(); // igual as abas: mesmas opcoes na mesma pasta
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

// ---------- dados de um site (painel do site) ----------

/// Host do site sem "www." e as origens em que ele guarda dados: a da pagina e as variacoes com e
/// sem www, em http e https
fn origens_do_site(pagina: &str) -> Option<(String, Vec<String>)> {
    let origem = origem_de_site(pagina)?;
    let u = tauri::Url::parse(pagina).ok()?;
    let h = u.host_str()?.to_ascii_lowercase();
    let host = h.strip_prefix("www.").unwrap_or(&h).to_string();
    let mut origens = vec![origem];
    // IP e localhost nao tem www
    let com_www = host.contains('.') && !host.bytes().all(|b| b.is_ascii_digit() || b == b'.') && !host.starts_with('[');
    for esquema in ["https", "http"] {
        origens.push(format!("{esquema}://{host}"));
        if com_www {
            origens.push(format!("{esquema}://www.{host}"));
        }
    }
    origens.sort();
    origens.dedup();
    Some((host, origens))
}

/// Apaga os cookies e os dados (localStorage, IndexedDB, service workers, cache storage...) do
/// site da aba, so no perfil (espaco) dela. Cookies: os do site, os dos subdominios e os do
/// dominio de cima (o login do mail.google.com fica em .google.com). Devolve quantos cookies
/// sairam. A barra recarrega a aba depois.
#[tauri::command]
pub async fn apagar_dados_do_site(app: AppHandle, id: String) -> Result<u32, String> {
    let w = crate::aba(&app, &id)?;
    let pagina = w.url().map_err(|e| e.to_string())?;
    let (host, origens) = origens_do_site(pagina.as_str()).ok_or("esta página não é de um site")?;
    let apagados = Arc::new(std::sync::atomic::AtomicU32::new(0));
    let (tx, rx) = mpsc::channel();
    let c = Arc::new(Contagem { faltam: AtomicUsize::new(1 + origens.len()), erros: Mutex::default(), fim: Mutex::new(Some(tx)) });
    let (c2, n) = (c.clone(), apagados.clone());
    nativo::com_core(&w, move |core| {
        apagar_cookies_do_site(&core, host, n, c2.clone());
        limpar_perfil(core, COREWEBVIEW2_BROWSING_DATA_KINDS(0), 0.0, origens, c2);
    });
    let terminou = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(20)).is_ok()).await.unwrap_or(false);
    if !terminou {
        return Err("a limpeza demorou demais".into());
    }
    let erros = c.erros.lock().unwrap().join("; ");
    if !erros.is_empty() {
        return Err(erros);
    }
    Ok(apagados.load(Ordering::Relaxed))
}

/// Apaga os cookies do perfil que sao do site (`mantido` faz a mesma conta de dominio)
fn apagar_cookies_do_site(core: &ICoreWebView2, host: String, apagados: Arc<std::sync::atomic::AtomicU32>, c: Arc<Contagem>) {
    let gerente = match unsafe { core.cast::<ICoreWebView2_2>().and_then(|c| c.CookieManager()) } {
        Ok(g) => g,
        Err(e) => return c.feita(Some(format!("cookies: {e}"))),
    };
    let g2 = gerente.clone();
    let c2 = c.clone();
    let site = [host];
    let feito = GetCookiesCompletedHandler::create(Box::new(move |r, lista| {
        let erro = r.err().map(|e| e.to_string()).or_else(|| {
            let lista = lista?;
            let mut n = 0u32;
            unsafe { lista.Count(&mut n) }.ok()?;
            for i in 0..n {
                let Ok(cookie) = (unsafe { lista.GetValueAtIndex(i) }) else { continue };
                let mut d = PWSTR::null();
                if unsafe { cookie.Domain(&mut d) }.is_err() {
                    continue;
                }
                if mantido(&take_pwstr(d), &site) && unsafe { g2.DeleteCookie(&cookie) }.is_ok() {
                    apagados.fetch_add(1, Ordering::Relaxed);
                }
            }
            None
        });
        c2.feita(erro.map(|e| format!("cookies: {e}")));
        Ok(())
    }));
    // Endereco vazio: todos os cookies do perfil (o filtro e o dominio, acima)
    if let Err(e) = unsafe { gerente.GetCookies(&HSTRING::new(), &feito) } {
        c.feita(Some(format!("cookies: {e}")));
    }
}

// ---------- cookies ao fechar ----------

/// Ligado: os sites que continuam conectados (host sem "www.", vale para os subdominios)
static AO_FECHAR: Mutex<Option<Vec<String>>> = Mutex::new(None);
/// Fechando a ultima janela enquanto limpa (o segundo X nao comeca outra limpeza)
static LIMPANDO: AtomicBool = AtomicBool::new(false);
/// Limpou: o fechamento segue
static LIMPOU: AtomicBool = AtomicBool::new(false);
/// Abriram o Kestrel de novo enquanto limpava: a janela volta em vez de fechar
static VOLTAR: AtomicBool = AtomicBool::new(false);
/// A marca do disco ja foi olhada nesta abertura
static OLHOU_MARCA: AtomicBool = AtomicBool::new(false);
/// Tempo maximo da limpeza ao fechar (a janela ja sumiu)
const LIMITE_AO_FECHAR: Duration = Duration::from_secs(8);

fn raiz(app: &AppHandle) -> Option<std::path::PathBuf> {
    crate::perfil_de_teste().or_else(|| app.path().app_local_data_dir().ok())
}

/// Existe enquanto o navegador esta aberto com a limpeza ligada
fn marca(app: &AppHandle) -> Option<std::path::PathBuf> {
    raiz(app).map(|r| r.join("cookies-ao-fechar"))
}

/// O cookie continua? (dominio do cookie ou site mantido, um dentro do outro: o login do
/// mail.google.com fica em .google.com)
pub fn mantido(dominio: &str, manter: &[String]) -> bool {
    let d = dominio.trim_start_matches('.').to_ascii_lowercase();
    let d = d.strip_prefix("www.").unwrap_or(&d);
    !d.is_empty() && manter.iter().any(|s| d == s || d.ends_with(&format!(".{s}")) || s.ends_with(&format!(".{d}")))
}

/// Configuracoes da barra (configurar). Na primeira vez da abertura, se a marca ficou da vez
/// anterior (o navegador caiu ou atualizou sem limpar), limpa agora.
pub fn definir_ao_fechar(app: &AppHandle, ligado: bool, manter: &[String]) {
    if crate::eh_anonima() {
        return;
    }
    let manter: Vec<String> = manter
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 253 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b)))
        .take(2000)
        .collect();
    *AO_FECHAR.lock().unwrap() = ligado.then(|| manter.clone());
    let Some(m) = marca(app) else { return };
    if !ligado {
        let _ = std::fs::remove_file(&m);
        return;
    }
    let sobrou = m.exists();
    let _ = std::fs::write(&m, "");
    if sobrou && !OLHOU_MARCA.swap(true, Ordering::Relaxed) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = apagar_cookies(&app, manter).await;
        });
    }
    OLHOU_MARCA.store(true, Ordering::Relaxed);
}

/// X da ultima janela com a limpeza ligada: segura o fechamento, esconde a janela, limpa e
/// fecha de novo. false = pode fechar.
pub fn segurar_fechamento(app: &AppHandle, janela: &Window) -> bool {
    if LIMPOU.load(Ordering::Relaxed) || crate::eh_anonima() {
        return false;
    }
    let Some(manter) = AO_FECHAR.lock().unwrap().clone() else { return false };
    if janelas::janelas(app).iter().any(|j| j.label() != janela.label()) {
        return false;
    }
    if LIMPANDO.swap(true, Ordering::Relaxed) {
        return true;
    }
    let _ = janela.hide();
    let (app, janela) = (app.clone(), janela.clone());
    tauri::async_runtime::spawn(async move {
        let limpou = tokio::time::timeout(LIMITE_AO_FECHAR, apagar_cookies(&app, manter)).await;
        if matches!(limpou, Ok(Ok(()))) {
            if let Some(m) = marca(&app) {
                let _ = std::fs::remove_file(m);
            }
        }
        if VOLTAR.swap(false, Ordering::Relaxed) {
            LIMPANDO.store(false, Ordering::Relaxed);
            return;
        }
        LIMPOU.store(true, Ordering::Relaxed);
        let _ = janela.close();
    });
    true
}

/// Abriram o Kestrel de novo (outra instancia) enquanto a ultima janela limpava os cookies: ela
/// volta a aparecer e nao fecha
pub fn desistir_de_fechar(janela: &Window) {
    if LIMPANDO.load(Ordering::Relaxed) && !LIMPOU.load(Ordering::Relaxed) {
        VOLTAR.store(true, Ordering::Relaxed);
        let _ = janela.show();
    }
}

/// Espacos com pasta no disco (o padrao vem a parte)
fn espacos_no_disco(app: &AppHandle) -> Vec<String> {
    let Some(r) = raiz(app) else { return vec![] };
    let Ok(itens) = std::fs::read_dir(r.join("espacos")) else { return vec![] };
    itens
        .flatten()
        .filter(|i| i.path().is_dir())
        .filter_map(|i| i.file_name().into_string().ok())
        .filter(|n| crate::espaco_valido(n))
        .collect()
}

/// Apaga os cookies de um perfil, menos os dos sites mantidos
fn apagar_do_perfil(core: ICoreWebView2, manter: Arc<Vec<String>>, c: Arc<Contagem>) {
    let gerente = match unsafe { core.cast::<ICoreWebView2_2>().and_then(|c| c.CookieManager()) } {
        Ok(g) => g,
        Err(e) => return c.feita(Some(format!("cookies: {e}"))),
    };
    let g2 = gerente.clone();
    let c2 = c.clone();
    let feito = GetCookiesCompletedHandler::create(Box::new(move |r, lista| {
        let erro = r.err().map(|e| e.to_string()).or_else(|| {
            let lista = lista?;
            let mut n = 0u32;
            unsafe { lista.Count(&mut n) }.ok()?;
            for i in 0..n {
                let Ok(cookie) = (unsafe { lista.GetValueAtIndex(i) }) else { continue };
                let mut d = PWSTR::null();
                if unsafe { cookie.Domain(&mut d) }.is_err() {
                    continue;
                }
                if !mantido(&take_pwstr(d), &manter) {
                    let _ = unsafe { g2.DeleteCookie(&cookie) };
                }
            }
            None
        });
        c2.feita(erro.map(|e| format!("cookies: {e}")));
        Ok(())
    }));
    // Endereco vazio: todos os cookies do perfil
    if let Err(e) = unsafe { gerente.GetCookies(&HSTRING::new(), &feito) } {
        c.feita(Some(format!("cookies: {e}")));
    }
}

/// Apaga os cookies de todos os espacos (menos os sites mantidos)
async fn apagar_cookies(app: &AppHandle, manter: Vec<String>) -> Result<(), String> {
    let manter = Arc::new(manter);
    let mut erros = Vec::new();
    let mut espacos = vec![ESPACO_PADRAO.to_string()];
    espacos.extend(espacos_no_disco(app));
    for espaco in espacos {
        let (webview, temporaria) = if espaco == ESPACO_PADRAO {
            (janelas::barra_principal(app).ok_or("barra nao existe")?, false)
        } else {
            match webview_do_espaco(app, &espaco) {
                Ok(w) => (w, true),
                Err(e) => {
                    erros.push(e);
                    continue;
                }
            }
        };
        let (tx, rx) = mpsc::channel();
        let c = Arc::new(Contagem { faltam: AtomicUsize::new(1), erros: Mutex::default(), fim: Mutex::new(Some(tx)) });
        let (c2, m) = (c.clone(), manter.clone());
        nativo::com_core(&webview, move |core| apagar_do_perfil(core, m, c2));
        let terminou = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(5)).is_ok()).await.unwrap_or(false);
        if !terminou {
            erros.push(format!("espaço {espaco}: demorou demais"));
        }
        erros.extend(c.erros.lock().unwrap().drain(..));
        if temporaria {
            let _ = webview.close();
        }
    }
    if erros.is_empty() {
        Ok(())
    } else {
        eprintln!("cookies ao fechar: {}", erros.join("; "));
        Err(erros.join("; "))
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn cookies_que_ficam() {
        let manter = vec!["mail.google.com".to_string(), "exemplo.com.br".to_string()];
        assert!(mantido(".google.com", &manter), "login do mail.google.com");
        assert!(mantido("mail.google.com", &manter));
        assert!(mantido("www.exemplo.com.br", &manter));
        assert!(mantido(".loja.exemplo.com.br", &manter));
        assert!(!mantido("youtube.com", &manter));
        assert!(!mantido("outroexemplo.com.br", &manter));
        assert!(!mantido("", &manter));
        assert!(!mantido(".google.com", &[]));
    }

    #[test]
    fn origens_de_um_site() {
        let (host, origens) = origens_do_site("https://www.exemplo.com.br/a?b").unwrap();
        assert_eq!(host, "exemplo.com.br");
        assert_eq!(origens, ["http://exemplo.com.br", "http://www.exemplo.com.br", "https://exemplo.com.br", "https://www.exemplo.com.br"]);
        let (host, origens) = origens_do_site("http://localhost:8766/x.html").unwrap();
        assert_eq!(host, "localhost");
        assert_eq!(origens, ["http://localhost", "http://localhost:8766", "https://localhost"]);
        let (_, origens) = origens_do_site("https://192.168.0.10/").unwrap();
        assert!(!origens.iter().any(|o| o.contains("www.")), "IP nao tem www");
        assert!(origens_do_site("http://tauri.localhost/novaaba.html").is_none(), "pagina do Kestrel");
        assert!(origens_do_site("file:///C:/a.html").is_none());
    }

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
