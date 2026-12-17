//! Bloqueio de pop-ups (Configuracoes > Privacidade, ligado por padrao), como no Chrome: janela ou
//! aba que a pagina abre sem a pessoa ter clicado ou teclado nela fica bloqueada, e a barra mostra
//! o selo com o endereco para abrir assim mesmo e "Sempre permitir neste site".
//!
//! O WebView2 desliga o bloqueador do Edge e deixa para o app: o pedido de janela nova diz se veio
//! de um gesto da pessoa (IsUserInitiated). O wry so repassa o endereco e o tamanho, entao a aba
//! tem o proprio ouvinte do mesmo evento (`ligar`), que roda logo depois do do wry e antes da
//! resposta dele (o wry responde depois, pela fila da janela). A resposta (`janela_nova` no
//! main.rs) consulta o que ficou guardado aqui.
//!
//! O IsUserInitiated erra para o lado do "sim" logo depois de a aba carregar uma pagina ou ganhar o
//! foco (testado: pop-up 300 ms depois de carregar, sem clique nenhum, vem com "sim"; 6 s depois,
//! "nao"). Nesse comeco vale tambem o aviso da propria pagina (toque.js): clicou ou teclou nela.

use std::collections::{HashMap, VecDeque};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    LazyLock, Mutex, RwLock,
};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;
use webview2_com::{
    take_pwstr, ContentLoadingEventHandler, FocusChangedEventHandler, Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler,
    NewWindowRequestedEventHandler,
};
use windows::core::{BOOL, PWSTR};

pub static LIGADO: AtomicBool = AtomicBool::new(true);
/// Sites em que a pessoa deixou abrir pop-ups (valem os subdominios), sem "www."
static PERMITIDOS: RwLock<Vec<String>> = RwLock::new(Vec::new());
/// Pedidos de janela nova de cada aba ainda sem resposta
static PEDIDOS: Mutex<Option<HashMap<String, VecDeque<Pedido>>>> = Mutex::new(None);
/// Pedidos guardados por aba (a resposta sempre vem; isto so segura um vazamento)
const MAX_PEDIDOS: usize = 20;

/// Senha da sessao no aviso do toque.js (uma pagina nao tem como saber)
static SENHA: LazyLock<String> = LazyLock::new(|| {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut b = [0u8; 16];
    if SystemRandom::new().fill(&mut b).is_err() {
        // Sem gerador: algo que muda a cada abertura, ainda fora do alcance da pagina
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
        b = (t ^ u128::from(std::process::id()) << 64).to_le_bytes();
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
});

/// Senha da sessao: so os scripts que o Kestrel poe nas abas sabem (toque.js, gestos.js)
pub fn senha() -> &'static str {
    &SENHA
}

/// O toque.js com a senha da sessao (initialization_script das abas)
pub fn script() -> String {
    include_str!("toque.js").replace("__SENHA__", &SENHA)
}

/// Clique ou tecla na pagina vale por esse tempo (a ativacao do Chromium tambem dura 5 s)
const TOQUE_VALE: Duration = Duration::from_secs(5);
/// Depois de carregar pagina ou ganhar o foco, o IsUserInitiated sozinho nao vale por esse tempo
const SEM_CALMA: Duration = Duration::from_secs(6);

/// O que a aba fez por ultimo: clique ou tecla na pagina (toque.js) e pagina nova ou foco
#[derive(Default, Clone, Copy)]
struct Momentos {
    toque: Option<Instant>,
    mudou: Option<Instant>,
}
static MOMENTOS: Mutex<Option<HashMap<String, Momentos>>> = Mutex::new(None);

fn marcar(id: &str, f: impl FnOnce(&mut Momentos)) {
    f(MOMENTOS.lock().unwrap().get_or_insert_with(HashMap::new).entry(id.to_string()).or_default());
}

/// Aviso do toque.js (WebMessageReceived da aba): true se era ele
pub fn tocou(id: &str, texto: &str) -> bool {
    let ok = texto.strip_prefix(r#"{"navegadorToque":""#).and_then(|r| r.strip_suffix(r#""}"#)) == Some(SENHA.as_str());
    if ok {
        marcar(id, |m| m.toque = Some(Instant::now()));
    }
    ok
}

/// O pedido veio mesmo de um gesto? O IsUserInitiated, conferido pelo toque na pagina enquanto ele
/// nao e confiavel (logo depois de pagina nova ou foco)
fn gesto_de_verdade(iniciado: bool, m: Momentos, agora: Instant) -> bool {
    let recente = |t: Option<Instant>, d: Duration| t.is_some_and(|t| agora.saturating_duration_since(t) <= d);
    iniciado && (recente(m.toque, TOQUE_VALE) || !recente(m.mudou, SEM_CALMA))
}

/// Pedido de janela nova: para onde, se veio de um gesto e a pagina que pediu
#[derive(Clone, Debug, PartialEq)]
struct Pedido {
    url: String,
    gesto: bool,
    pagina: String,
}

#[derive(Clone, Serialize)]
struct Bloqueado {
    id: String,
    url: String,
}

/// Configuracoes da barra (configurar)
pub fn definir(ligado: bool, permitidos: &[String]) {
    LIGADO.store(ligado, Ordering::Relaxed);
    *PERMITIDOS.write().unwrap() = permitidos
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 253)
        .take(2000)
        .collect();
}

/// Host da pagina sem "www." (como `hostDoSite` no site.ts)
fn host(url: &str) -> Option<String> {
    let u = tauri::Url::parse(url).ok()?;
    if !matches!(u.scheme(), "http" | "https") {
        return None;
    }
    let h = u.host_str()?.to_ascii_lowercase();
    Some(h.strip_prefix("www.").map(str::to_string).unwrap_or(h))
}

/// O site da pagina esta na lista (ou e subdominio de um site da lista)?
fn permitido(pagina: &str, lista: &[String]) -> bool {
    host(pagina).is_some_and(|h| lista.iter().any(|s| h == *s || h.ends_with(&format!(".{s}"))))
}

/// Pagina do proprio Kestrel ou de extensao: nunca bloqueia (nao e site)
fn pagina_do_navegador(pagina: &str) -> bool {
    crate::pagina_do_app(pagina) || !(pagina.starts_with("http://") || pagina.starts_with("https://"))
}

/// O que decidir: bloquear (`true`) o pedido sem gesto, com o bloqueio ligado, numa pagina de site
/// que nao esta na lista
fn decidir(ligado: bool, gesto: Option<bool>, pagina: &str, lista: &[String]) -> bool {
    ligado && gesto == Some(false) && !pagina_do_navegador(pagina) && !permitido(pagina, lista)
}

/// Ouve os pedidos de janela nova da aba (depois do ouvinte do wry), e quando ela muda de pagina ou
/// ganha o foco
pub fn ligar(controller: &ICoreWebView2Controller, core: &ICoreWebView2, id: &str) {
    let id = id.to_string();
    let mut token = 0i64;
    // Pagina nova: o clique da anterior nao vale para ela
    let i = id.clone();
    let _ = unsafe {
        core.add_ContentLoading(
            &ContentLoadingEventHandler::create(Box::new(move |_, _| {
                marcar(&i, |m| *m = Momentos { toque: None, mudou: Some(Instant::now()) });
                Ok(())
            })),
            &mut token,
        )
    };
    let i = id.clone();
    let _ = unsafe {
        core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, _| {
                marcar(&i, |m| m.mudou = Some(Instant::now()));
                Ok(())
            })),
            &mut token,
        )
    };
    let i = id.clone();
    let _ = unsafe {
        controller.add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                marcar(&i, |m| m.mudou = Some(Instant::now()));
                Ok(())
            })),
            &mut token,
        )
    };
    let _ = unsafe {
        core.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |wv, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let mut gesto = BOOL::default();
                args.IsUserInitiated(&mut gesto)?;
                let mut pagina = PWSTR::null();
                if let Some(wv) = wv {
                    let _ = wv.Source(&mut pagina);
                }
                let momentos = MOMENTOS.lock().unwrap().as_ref().and_then(|m| m.get(&id).copied()).unwrap_or_default();
                let gesto = gesto_de_verdade(gesto.as_bool(), momentos, Instant::now());
                let pedido = Pedido { url: take_pwstr(uri), gesto, pagina: take_pwstr(pagina) };
                let mut p = PEDIDOS.lock().unwrap();
                let fila = p.get_or_insert_with(HashMap::new).entry(id.clone()).or_default();
                if fila.len() >= MAX_PEDIDOS {
                    fila.pop_front();
                }
                fila.push_back(pedido);
                Ok(())
            })),
            &mut token,
        )
    };
}

/// O pedido de `url` da aba: tira da fila (None: a aba nao avisou; nao bloqueia)
fn tirar(aba: &str, url: &str) -> Option<Pedido> {
    let mut p = PEDIDOS.lock().unwrap();
    let fila = p.as_mut()?.get_mut(aba)?;
    let mesmo = |u: &str| u == url || tauri::Url::parse(u).is_ok_and(|x| x.as_str() == url);
    let i = fila.iter().position(|p| mesmo(&p.url))?;
    fila.remove(i)
}

/// Resposta ao pedido de janela nova da aba (`janela_nova`): true = bloqueado (a barra ja sabe)
pub fn bloquear(app: &AppHandle, aba: &str, url: &str) -> bool {
    let Some(pedido) = tirar(aba, url) else { return false };
    if !aba.starts_with("aba-") {
        return false;
    }
    let lista = PERMITIDOS.read().unwrap();
    if !decidir(LIGADO.load(Ordering::Relaxed), Some(pedido.gesto), &pedido.pagina, &lista) {
        return false;
    }
    crate::janelas::emitir_na_aba(app, aba, "popup-bloqueado", Bloqueado { id: aba.to_string(), url: url.to_string() });
    true
}

/// Aba fechada: some a fila dela
pub fn esquecer_aba(id: &str) {
    if let Some(p) = PEDIDOS.lock().unwrap().as_mut() {
        p.remove(id);
    }
    if let Some(m) = MOMENTOS.lock().unwrap().as_mut() {
        m.remove(id);
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn quando_bloqueia() {
        let lista = vec!["exemplo.com".to_string()];
        assert!(decidir(true, Some(false), "https://filmes.xyz/ver", &lista), "sem clique: bloqueia");
        assert!(!decidir(true, Some(true), "https://filmes.xyz/ver", &lista), "com clique: abre");
        assert!(!decidir(true, None, "https://filmes.xyz/ver", &lista), "sem aviso da aba: abre");
        assert!(!decidir(false, Some(false), "https://filmes.xyz/ver", &lista), "bloqueio desligado");
        assert!(!decidir(true, Some(false), "https://www.exemplo.com/a", &lista), "site permitido");
        assert!(!decidir(true, Some(false), "https://login.exemplo.com/a", &lista), "subdominio do permitido");
        assert!(decidir(true, Some(false), "https://outroexemplo.com/a", &lista));
        assert!(!decidir(true, Some(false), "http://tauri.localhost/novaaba.html", &lista), "pagina do Kestrel");
        assert!(!decidir(true, Some(false), "chrome-extension://abc/popup.html", &lista), "extensao");
    }

    #[test]
    fn gesto_conferido() {
        let t0 = Instant::now();
        let s = |n: u64| t0 + Duration::from_millis(n);
        let m = |toque: Option<u64>, mudou: Option<u64>| Momentos { toque: toque.map(s), mudou: mudou.map(s) };
        // Pagina carregou ha 300 ms, sem clique: o "sim" do WebView2 nao vale
        assert!(!gesto_de_verdade(true, m(None, Some(0)), s(300)));
        // ... com clique na pagina logo antes: vale
        assert!(gesto_de_verdade(true, m(Some(200), Some(0)), s(300)));
        // Clique de 6 s atras nao vale mais, mas a pagina ja esta calma: vale o WebView2
        assert!(gesto_de_verdade(true, m(Some(0), Some(0)), s(6_500)));
        assert!(!gesto_de_verdade(true, m(Some(1_000), Some(1_200)), s(6_300)), "clique velho, foco recente");
        // Pagina calma (clique num iframe, que a pagina nao ve)
        assert!(gesto_de_verdade(true, m(None, Some(0)), s(6_500)));
        assert!(gesto_de_verdade(true, m(None, None), s(10)));
        // WebView2 dizendo "nao": nunca
        assert!(!gesto_de_verdade(false, m(Some(200), Some(0)), s(300)));
        assert!(!gesto_de_verdade(false, m(None, None), s(10)));
    }

    #[test]
    fn aviso_com_a_senha() {
        let script = script();
        assert!(!script.contains("__SENHA__") && script.contains(SENHA.as_str()));
        assert_eq!(SENHA.len(), 32);
        assert!(tocou("aba-teste-2", &format!(r#"{{"navegadorToque":"{}"}}"#, *SENHA)));
        assert!(MOMENTOS.lock().unwrap().as_ref().unwrap()["aba-teste-2"].toque.is_some());
        assert!(!tocou("aba-teste-3", r#"{"navegadorToque":"00000000000000000000000000000000"}"#), "senha errada");
        assert!(!tocou("aba-teste-3", r#"{"navegadorToque":""}"#));
        assert!(!tocou("aba-teste-3", r#"{"navegadorAtras":1}"#));
        assert!(!MOMENTOS.lock().unwrap().as_ref().unwrap().contains_key("aba-teste-3"));
        esquecer_aba("aba-teste-2");
    }

    #[test]
    fn fila_por_aba() {
        let mut p = PEDIDOS.lock().unwrap();
        let m = p.get_or_insert_with(HashMap::new);
        let pedido = |url: &str, gesto| Pedido { url: url.into(), gesto, pagina: "https://p.com/".into() };
        m.insert("aba-teste-1".into(), VecDeque::from([pedido("https://a.com/x", true), pedido("https://b.com/", false)]));
        drop(p);
        // O segundo pedido (sem gesto) e o primeiro a ser respondido: cada um acha o seu
        assert_eq!(tirar("aba-teste-1", "https://b.com/").map(|p| p.gesto), Some(false));
        assert_eq!(tirar("aba-teste-1", "https://a.com/x").map(|p| p.gesto), Some(true));
        assert_eq!(tirar("aba-teste-1", "https://a.com/x"), None, "ja respondido");
        // O wry entrega o endereco normalizado (https://c.com vira https://c.com/)
        PEDIDOS.lock().unwrap().as_mut().unwrap().insert("aba-teste-1".into(), VecDeque::from([pedido("https://c.com", false)]));
        assert_eq!(tirar("aba-teste-1", "https://c.com/").map(|p| p.pagina), Some("https://p.com/".to_string()));
        esquecer_aba("aba-teste-1");
        assert_eq!(tirar("aba-teste-1", "https://c.com/"), None);
    }
}
