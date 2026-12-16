// Bloqueio de anuncios e rastreadores com o motor do Brave (crate adblock): regras das listas
// EasyList, EasyPrivacy, EasyList Portuguese, uBlock filters, uBlock Quick fixes e uBlock
// Unbreak (excecoes que evitam quebrar sites), mais a lista de dominios do Peter Lowe que vem
// no app (listas/anuncios.txt). Os scriptlets do uBlock (anuncios do YouTube) ficam em
// scriptlets.rs. Com "Esconder avisos de cookies" (Configuracoes) entram tambem a EasyList
// Cookie Notices e a do uBlock para avisos de cookies.
// - Rede: cada pedido da pagina passa por `bloquear` (nativo.rs, WebResourceRequested).
// - Esconder: o cosmetico.js pede os seletores do site e os das classes/ids que aparecem na
//   pagina; o espaco do anuncio some (display: none).
// As listas sao baixadas na primeira vez e de novo a cada 4 dias; o motor montado fica salvo
// em <dados locais>/bloqueio/motor.dat e abre rapido. Ate o motor ficar pronto, vale so a lista
// de dominios.
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex, OnceLock, RwLock,
    },
    time::{Duration, SystemTime},
};

use adblock::{
    lists::{FilterFormat, FilterSet, ParseOptions},
    request::Request,
    Engine,
};
use webview2_com::Microsoft::Web::WebView2::Win32::*;

static LISTA: &str = include_str!("../listas/anuncios.txt");

/// Baixadas e guardadas em <pasta>/listas/<nome>.txt
pub const LISTAS: [(&str, &str); 6] = [
    ("easylist", "https://easylist.to/easylist/easylist.txt"),
    ("easyprivacy", "https://easylist.to/easylist/easyprivacy.txt"),
    ("easylistportuguese", "https://easylist-downloads.adblockplus.org/easylistportuguese.txt"),
    // As do uBlock: regras de rede e de esconder do YouTube e de outros sites (os +js(...) delas
    // nao rodam aqui; os scriptlets vem prontos do uBlock Origin Lite, scriptlets.rs)
    ("ublock-filters", "https://ublockorigin.github.io/uAssets/filters/filters.txt"),
    ("ublock-quick-fixes", "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt"),
    ("ublock-unbreak", "https://ublockorigin.github.io/uAssets/filters/unbreak.txt"),
];
/// Avisos de cookies: baixadas sempre (ligar vale na hora), entram no motor so quando ligado
pub const LISTAS_AVISOS: [(&str, &str); 2] = [
    ("easylist-cookies", "https://ublockorigin.github.io/uAssets/thirdparties/easylist-cookies.txt"),
    ("ublock-cookies", "https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt"),
];

/// Esconder os avisos de cookies (Configuracoes; comeca ligado)
static AVISOS: AtomicBool = AtomicBool::new(true);
/// O motor em uso foi montado com os avisos? (None = ainda nao abriu)
static MOTOR_COM_AVISOS: Mutex<Option<bool>> = Mutex::new(None);
/// Pasta do bloqueio, para remontar quando a pessoa liga ou desliga os avisos
static PASTA: OnceLock<PathBuf> = OnceLock::new();
/// Uma montagem por vez (ligar e desligar rapido nao monta dois motores juntos)
static MONTANDO: Mutex<()> = Mutex::new(());

const VALIDADE: Duration = Duration::from_secs(4 * 24 * 60 * 60);
const MAX_LISTA: usize = 16 * 1024 * 1024;

static DOMINIOS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    LISTA
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect()
});

static MOTOR: RwLock<Option<Arc<Engine>>> = RwLock::new(None);

/// Host -> classes/ids que o site pede para nao esconder (o cosmetico.js manda as classes
/// depois do primeiro pedido; guardar evita refazer a conta do site a cada lote)
static EXCECOES: LazyLock<Mutex<HashMap<String, Arc<HashSet<String>>>>> = LazyLock::new(Default::default);

fn motor() -> Option<Arc<Engine>> {
    MOTOR.read().unwrap().clone()
}

fn trocar_motor(m: Engine, avisos: bool) {
    *MOTOR.write().unwrap() = Some(Arc::new(m));
    *MOTOR_COM_AVISOS.lock().unwrap() = Some(avisos);
    EXCECOES.lock().unwrap().clear();
}

/// Liga ou desliga os avisos de cookies (configurar): o motor e montado de novo em segundo
/// plano; ate ficar pronto vale o de antes.
pub fn definir_avisos(ligado: bool) {
    AVISOS.store(ligado, Ordering::Relaxed);
    let aberto = MOTOR_COM_AVISOS.lock().unwrap().is_some_and(|a| a != ligado);
    if let (true, Some(p)) = (aberto, PASTA.get()) {
        let p = p.clone();
        tauri::async_runtime::spawn_blocking(move || conferir(&p));
    }
}

/// Monta de novo se o motor em uso nao bate com a escolha dos avisos
fn conferir(pasta: &Path) {
    let _vez = MONTANDO.lock().unwrap();
    if *MOTOR_COM_AVISOS.lock().unwrap() != Some(AVISOS.load(Ordering::Relaxed)) {
        remontar_ja(pasta);
    }
}

/// O host ou algum dominio pai dele esta na lista (ad.doubleclick.net cai por doubleclick.net).
pub fn host_bloqueado(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let mut h = host.as_str();
    loop {
        if DOMINIOS.contains(h) {
            return true;
        }
        match h.find('.') {
            Some(i) => h = &h[i + 1..],
            None => return false,
        }
    }
}

pub fn url_bloqueada(url: &str) -> bool {
    tauri::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(host_bloqueado))
        .unwrap_or(false)
}

// ---------- motor ----------

/// Lista de dominios do app + as listas baixadas (texto de cada uma)
pub fn montar(listas: &[String]) -> Engine {
    let mut regras = FilterSet::new(false);
    regras.add_filter_list(LISTA.to_string(), ParseOptions { format: FilterFormat::Hosts, ..Default::default() });
    for l in listas {
        regras.add_filter_list(l.clone(), ParseOptions::default());
    }
    Engine::new_with_filter_set(regras)
}

/// Tipo do pedido no formato das listas, a partir do contexto do WebView2. `principal`: o
/// documento e a propria pagina da aba (nao um iframe).
pub fn tipo(contexto: COREWEBVIEW2_WEB_RESOURCE_CONTEXT, principal: bool) -> &'static str {
    match contexto {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT if principal => "document",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT => "sub_frame",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET => "stylesheet",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE => "image",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_TEXT_TRACK => "media",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT => "font",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT => "script",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_EVENT_SOURCE => "xmlhttprequest",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET => "websocket",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING => "ping",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_CSP_VIOLATION_REPORT => "csp_report",
        _ => "other",
    }
}

fn decidir(m: &Engine, url: &str, pagina: &str, tipo: &str, metodo: &str) -> bool {
    Request::new(url, pagina, tipo, metodo).is_ok_and(|r| m.check_network_request(&r).should_block())
}

/// Sites em que a pessoa desligou o bloqueio (painel do site na barra): o host sem "www.";
/// vale tambem para os subdominios
static LIBERADOS: RwLock<Vec<String>> = RwLock::new(Vec::new());

/// Lista vinda da barra (Configuracoes). So hosts que parecem hosts, ate 2000.
pub fn definir_liberados(sites: &[String]) {
    let ok = |s: &&String| !s.is_empty() && s.len() <= 253 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b':' || b == b'[' || b == b']');
    *LIBERADOS.write().unwrap() = sites.iter().filter(ok).take(2000).map(|s| s.to_ascii_lowercase()).collect();
}

/// A pagina e de um site sem bloqueio?
pub fn liberado(pagina: &str) -> bool {
    let lista = LIBERADOS.read().unwrap();
    if lista.is_empty() {
        return false;
    }
    let Some(h) = host(pagina) else { return false };
    let h = h.to_ascii_lowercase();
    let h = h.strip_prefix("www.").unwrap_or(&h);
    lista.iter().any(|s| h == s || h.strip_suffix(s.as_str()).is_some_and(|r| r.ends_with('.')))
}

/// O pedido deve ser barrado? `pagina`: endereco da pagina da aba (decide o que e de terceiros
/// e as regras so de um site). `metodo`: GET, POST... (regras com $method).
pub fn bloquear(url: &str, pagina: &str, tipo: &str, metodo: &str) -> bool {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("ws")) || liberado(pagina) {
        return false;
    }
    match motor() {
        Some(m) => decidir(&m, url, pagina, tipo, metodo),
        None => url_bloqueada(url),
    }
}

// ---------- esconder (cosmetico.js) ----------

/// Seletor que vai direto numa folha de estilo: chave quebraria as regras seguintes
fn seletor_seguro(s: &str) -> bool {
    !s.is_empty() && s.len() < 1000 && !s.contains(['{', '}'])
}

/// Do site: seletores para esconder, regras procedurais (`:has-text`, `:upward`, `:remove()`...,
/// que o cosmetico.js aplica), se vale pedir os genericos (classes/ids da pagina) e as excecoes
pub fn do_site(m: &Engine, url: &str) -> (Vec<String>, Vec<serde_json::Value>, bool, HashSet<String>) {
    let r = m.url_cosmetic_resources(url);
    let css = r.hide_selectors.into_iter().filter(|s| seletor_seguro(s)).collect();
    let procedurais = r
        .procedural_actions
        .iter()
        .filter(|p| p.len() < 4000)
        .filter_map(|p| serde_json::from_str(p).ok())
        .take(500)
        .collect();
    (css, procedurais, !r.generichide, r.exceptions)
}

/// Seletores genericos que valem para as classes e ids que apareceram na pagina
pub fn de_classes(m: &Engine, classes: &[String], ids: &[String], excecoes: &HashSet<String>) -> Vec<String> {
    m.hidden_class_id_selectors(classes, ids, excecoes)
        .into_iter()
        .filter(|s| seletor_seguro(s))
        .collect()
}

fn host(url: &str) -> Option<String> {
    tauri::Url::parse(url).ok()?.host_str().map(str::to_owned)
}

/// Resposta (JSON) a um pedido do cosmetico.js; None = a mensagem nao e dele. `fonte` vem do
/// WebView2 (endereco da pagina), nao da mensagem.
pub fn responder(fonte: &str, texto: &str, ligado: bool) -> Option<Option<String>> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Pedido {
        navegador_cosmetico: Option<serde_json::Value>,
        navegador_classes: Option<Vec<String>>,
        navegador_ids: Option<Vec<String>>,
    }
    let p: Pedido = serde_json::from_str(texto).ok()?;
    if p.navegador_cosmetico.is_none() && p.navegador_classes.is_none() {
        return None;
    }
    let (Some(m), true) = (motor(), ligado && !liberado(fonte)) else { return Some(None) };
    let Some(h) = host(fonte) else { return Some(None) };
    if p.navegador_cosmetico.is_some() {
        let (css, procedurais, generico, excecoes) = do_site(&m, fonte);
        let mut mapa = EXCECOES.lock().unwrap();
        if mapa.len() > 200 {
            mapa.clear();
        }
        mapa.insert(h, Arc::new(excecoes));
        return Some(Some(
            serde_json::json!({ "navegadorCosmetico": { "css": css, "procedurais": procedurais, "generico": generico } }).to_string(),
        ));
    }
    let excecoes = EXCECOES.lock().unwrap().get(&h).cloned();
    let excecoes = excecoes.unwrap_or_else(|| Arc::new(do_site(&m, fonte).3));
    let (classes, ids) = (p.navegador_classes.unwrap_or_default(), p.navegador_ids.unwrap_or_default());
    // Lote grande demais: pagina estranha, ignora o excesso
    let css = de_classes(&m, &classes[..classes.len().min(5000)], &ids[..ids.len().min(5000)], &excecoes);
    Some(Some(serde_json::json!({ "navegadorCosmetico": { "css": css } }).to_string()))
}

// ---------- listas no disco ----------

fn arquivo_lista(pasta: &Path, nome: &str) -> PathBuf {
    pasta.join("listas").join(format!("{nome}.txt"))
}

/// Todas as listas baixadas (as de anuncios e as de avisos de cookies)
fn todas() -> impl Iterator<Item = &'static (&'static str, &'static str)> {
    LISTAS.iter().chain(LISTAS_AVISOS.iter())
}

/// Texto das listas no disco que entram no motor
fn ler_listas(pasta: &Path, avisos: bool) -> Vec<String> {
    let extras: &[(&str, &str)] = if avisos { &LISTAS_AVISOS } else { &[] };
    LISTAS.iter().chain(extras).filter_map(|(nome, _)| fs::read_to_string(arquivo_lista(pasta, nome)).ok()).collect()
}

/// Precisa baixar: falta alguma lista ou a mais antiga passou da validade
fn vencidas(pasta: &Path, agora: SystemTime) -> bool {
    todas().any(|(nome, _)| {
        fs::metadata(arquivo_lista(pasta, nome))
            .and_then(|m| m.modified())
            .map_or(true, |t| agora.duration_since(t).unwrap_or_default() > VALIDADE)
    })
}

/// Texto que parece lista de filtros (e nao uma pagina de erro)
pub fn lista_valida(texto: &str) -> bool {
    let inicio = texto.trim_start_matches('\u{feff}').trim_start();
    (inicio.starts_with("[Adblock") || inicio.starts_with('!')) && texto.lines().count() > 10
}

/// Versao do motor salvo: a do app (a lista de dominios vem nele) e o jeito de ler as regras
/// (as procedurais so entram com o css-validation do adblock)
const VERSAO_MOTOR: &str = concat!(env!("CARGO_PKG_VERSION"), "+procedurais");

const MARCA_AVISOS: &str = "+avisos";

/// Motor salvo da mesma versao do app (a lista de dominios vem no app) e se ele tem os avisos
/// de cookies (se nao bater com a escolha, serve ate o novo ficar pronto)
fn carregar_salvo(pasta: &Path) -> Option<(Engine, bool)> {
    let versao = fs::read_to_string(pasta.join("motor.versao")).ok()?;
    let avisos = versao.ends_with(MARCA_AVISOS);
    if versao.trim_end_matches(MARCA_AVISOS) != VERSAO_MOTOR {
        return None;
    }
    let bytes = fs::read(pasta.join("motor.dat")).ok()?;
    let mut m = Engine::default();
    m.deserialize(&bytes).ok()?;
    Some((m, avisos))
}

fn salvar(pasta: &Path, m: &Engine, avisos: bool) {
    let temp = pasta.join("motor.dat.novo");
    if fs::write(&temp, m.serialize()).is_ok() && fs::rename(&temp, pasta.join("motor.dat")).is_ok() {
        let _ = fs::write(pasta.join("motor.versao"), format!("{VERSAO_MOTOR}{}", if avisos { MARCA_AVISOS } else { "" }));
    }
}

fn remontar(pasta: &Path) {
    let _vez = MONTANDO.lock().unwrap();
    remontar_ja(pasta);
}

fn remontar_ja(pasta: &Path) {
    let avisos = AVISOS.load(Ordering::Relaxed);
    let m = montar(&ler_listas(pasta, avisos));
    salvar(pasta, &m, avisos);
    trocar_motor(m, avisos);
}

/// Texto de ate MAX_LISTA bytes
pub async fn baixar_texto(cliente: &reqwest::Client, url: &str) -> Result<String, String> {
    let mut r = cliente.get(url).timeout(Duration::from_secs(60)).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("respondeu {}", r.status()));
    }
    let mut bytes = Vec::new();
    while let Some(parte) = r.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&parte);
        if bytes.len() > MAX_LISTA {
            return Err("lista grande demais".into());
        }
    }
    String::from_utf8(bytes).map_err(|_| "nao e texto".to_string())
}

async fn baixar(cliente: &reqwest::Client, url: &str) -> Result<String, String> {
    let texto = baixar_texto(cliente, url).await?;
    lista_valida(&texto).then_some(texto).ok_or_else(|| "nao parece uma lista de filtros".into())
}

/// Baixa as listas; a que falhar fica com a copia anterior. true = alguma mudou.
async fn atualizar_listas(pasta: &Path) -> bool {
    let Ok((cliente, _)) = crate::loja::cliente() else { return false };
    let _ = fs::create_dir_all(pasta.join("listas"));
    let mut mudou = false;
    for (nome, url) in todas() {
        match baixar(&cliente, url).await {
            Ok(texto) => {
                let destino = arquivo_lista(pasta, nome);
                let temp = destino.with_extension("novo");
                if fs::read_to_string(&destino).ok().as_deref() == Some(texto.as_str()) {
                    // Igual: so marca a data (nao baixa de novo antes da validade)
                    let _ = fs::File::options().append(true).open(&destino).and_then(|f| f.set_modified(SystemTime::now()));
                } else if fs::write(&temp, &texto).is_ok() && fs::rename(&temp, &destino).is_ok() {
                    mudou = true;
                }
            }
            Err(e) => eprintln!("bloqueio: {nome}: {e}"),
        }
    }
    mudou
}

/// Abre o motor salvo (ou monta das listas no disco) e mantem as listas em dia. A janela
/// anonima so le o que a normal baixou.
pub fn iniciar(pasta: PathBuf, atualizar: bool) {
    let _ = PASTA.set(pasta.clone());
    let p = pasta.clone();
    let pronto = tauri::async_runtime::spawn_blocking(move || {
        crate::scriptlets::carregar(&p);
        match carregar_salvo(&p) {
            // A escolha dos avisos pode ter chegado (configurar) enquanto o salvo abria
            Some((m, avisos)) => {
                trocar_motor(m, avisos);
                conferir(&p);
            }
            None => remontar(&p),
        }
    });
    if !atualizar {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let _ = pronto.await;
        // Primeira vez (sem listas): baixa logo; senao deixa o navegador abrir primeiro
        let espera = if ler_listas(&pasta, false).is_empty() { 3 } else { 60 };
        tokio::time::sleep(Duration::from_secs(espera)).await;
        loop {
            crate::scriptlets::atualizar(&pasta).await;
            if vencidas(&pasta, SystemTime::now()) && atualizar_listas(&pasta).await {
                let p = pasta.clone();
                let _ = tauri::async_runtime::spawn_blocking(move || remontar(&p)).await;
            }
            tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
        }
    });
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn site_sem_bloqueio() {
        definir_liberados(&["exemplo.com.br".into(), "mau site".into(), "LOCALHOST:3000".into()]);
        assert!(liberado("https://www.exemplo.com.br/noticia"));
        assert!(liberado("https://videos.exemplo.com.br/"));
        assert!(!liberado("https://outroexemplo.com.br/"));
        assert!(!liberado("https://exemplo.com/"));
        assert!(!bloquear("https://doubleclick.net/x.js", "https://exemplo.com.br/", "script", "GET"));
        definir_liberados(&[]);
        assert!(!liberado("https://exemplo.com.br/"));
    }

    #[test]
    fn dominios_da_lista_do_app() {
        assert!(DOMINIOS.len() > 1000);
        assert!(host_bloqueado("doubleclick.net"));
        assert!(host_bloqueado("stats.g.doubleclick.net"));
        assert!(host_bloqueado("DoubleClick.NET."));
        assert!(!host_bloqueado("notdoubleclick.net"));
        assert!(!host_bloqueado("google.com"));
        assert!(!host_bloqueado("github.com"));
        assert!(url_bloqueada("https://ad.doubleclick.net/x?y=1"));
        assert!(!url_bloqueada("https://www.youtube.com/watch?v=1"));
        assert!(!url_bloqueada("data:text/plain,oi"));
    }

    const AVISOS_COOKIES: &str = "[Adblock Plus 2.0]\n! Title: avisos\n! 1\n! 2\n! 3\n! 4\n! 5\n! 6\n! 7\n||consent.example^\n##.aviso-cookies\n";

    const REGRAS: &str = "[Adblock Plus 2.0]\n! Title: teste\n||anuncios.example^\n/banner/*$image,third-party\n||site.example/ads/*$subdocument\n@@||anuncios.example/permitido.js\n##.anuncio-lateral\n###topo-anuncio\nnoticias.example##.patrocinado\nnoticias.example#@#.anuncio-lateral\n##a[href^=\"https://anuncios.example/\"]\nbloq.example##.quebrado{color:red}\n@@||limpo.example^$generichide\n";

    #[test]
    fn rede() {
        let m = montar(&[REGRAS.to_string()]);
        let pagina = "https://noticias.example/materia";
        assert!(decidir(&m, "https://anuncios.example/x.js", pagina, "script", "GET"));
        assert!(!decidir(&m, "https://anuncios.example/permitido.js", pagina, "script", "GET"));
        // Por caminho e tipo: so imagem de terceiro
        assert!(decidir(&m, "https://cdn.example/banner/a.png", pagina, "image", "GET"));
        assert!(!decidir(&m, "https://cdn.example/banner/a.js", pagina, "script", "GET"));
        assert!(!decidir(&m, "https://noticias.example/banner/a.png", pagina, "image", "GET"));
        // So iframe: a pagina aberta de proposito passa
        assert!(decidir(&m, "https://site.example/ads/frame.html", pagina, "sub_frame", "GET"));
        assert!(!decidir(&m, "https://site.example/ads/frame.html", "https://site.example/ads/frame.html", "document", "GET"));
        // A lista de dominios do app continua valendo
        assert!(decidir(&m, "https://ad.doubleclick.net/x", pagina, "image", "GET"));
        assert!(!decidir(&m, "https://noticias.example/foto.jpg", pagina, "image", "GET"));
    }

    #[test]
    fn regras_do_ublock() {
        let regras = "! Title: uBlock\n||www.youtube.com/youtubei/v1/player?$xhr,1p,replace=/\"adPlacements\"/\"no_ads\"/\n||rastro.example/coleta$xhr,method=post\nwww.youtube.com##+js(set, ytInitialPlayerResponse.adPlacements, undefined)\n";
        let m = montar(&[regras.to_string()]);
        let yt = "https://www.youtube.com/watch?v=x";
        // replace= nao existe aqui: a regra cai inteira (nao vira um bloqueio do player)
        assert!(!decidir(&m, "https://www.youtube.com/youtubei/v1/player?key=1", yt, "xmlhttprequest", "POST"));
        // $method: so o POST
        assert!(decidir(&m, "https://rastro.example/coleta", yt, "xmlhttprequest", "POST"));
        assert!(!decidir(&m, "https://rastro.example/coleta", yt, "xmlhttprequest", "GET"));
        // +js(...) nao vira seletor de esconder
        assert!(do_site(&m, yt).0.is_empty());
    }

    #[test]
    fn esconder() {
        let m = montar(&[REGRAS.to_string()]);
        let (css, _, generico, excecoes) = do_site(&m, "https://noticias.example/materia");
        assert!(css.contains(&".patrocinado".to_string()), "{css:?}");
        assert!(css.iter().any(|s| s.starts_with("a[href^=")), "{css:?}");
        assert!(generico);
        let g = de_classes(&m, &["anuncio-lateral".into(), "texto".into()], &["topo-anuncio".into()], &excecoes);
        assert_eq!(g, vec!["#topo-anuncio".to_string()], "a excecao do site tira .anuncio-lateral");
        let g = de_classes(&m, &["anuncio-lateral".into()], &[], &do_site(&m, "https://outro.example/").3);
        assert_eq!(g, vec![".anuncio-lateral".to_string()]);
        // $generichide: sem genericos
        assert!(!do_site(&m, "https://limpo.example/").2);
        // Seletor com chave nao entra na folha
        assert!(do_site(&m, "https://bloq.example/").0.iter().all(|s| !s.contains('{')));
    }

    #[test]
    fn procedurais() {
        let regras = "noticias.example##div.bloco:has-text(Patrocinado)\nnoticias.example##.x:upward(2)\nnoticias.example##.chato:remove()\nnoticias.example##.anuncio\n";
        let m = montar(&[regras.to_string()]);
        let (css, proc, _, _) = do_site(&m, "https://noticias.example/");
        assert_eq!(css, vec![".anuncio".to_string()]);
        let texto = serde_json::to_string(&proc).unwrap();
        assert_eq!(proc.len(), 3, "{texto}");
        assert!(texto.contains(r#"{"arg":"Patrocinado","type":"has-text"}"#), "{texto}");
        assert!(texto.contains(r#"{"arg":"2","type":"upward"}"#), "{texto}");
        assert!(texto.contains(r#""action":{"type":"remove"}"#), "{texto}");
        // Outro site nao recebe
        assert!(do_site(&m, "https://outro.example/").1.is_empty());
    }

    #[test]
    fn tipos() {
        assert_eq!(tipo(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT, true), "document");
        assert_eq!(tipo(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT, false), "sub_frame");
        assert_eq!(tipo(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH, false), "xmlhttprequest");
        assert_eq!(tipo(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_OTHER, false), "other");
    }

    #[test]
    fn listas() {
        assert!(lista_valida("[Adblock Plus 2.0]\n! Title: EasyList\n".to_string().repeat(6).as_str()));
        assert!(lista_valida(&"! Title: uBlock\n||a.example^\n".repeat(6)));
        assert!(!lista_valida("<!doctype html><html>erro</html>"));
        assert!(!lista_valida("! curta\n"));
        let pasta = std::env::temp_dir().join(format!("kestrel-bloqueio-teste-{}", std::process::id()));
        let _ = fs::remove_dir_all(&pasta);
        assert!(vencidas(&pasta, SystemTime::now()), "sem listas");
        fs::create_dir_all(pasta.join("listas")).unwrap();
        for (nome, _) in LISTAS {
            fs::write(arquivo_lista(&pasta, nome), REGRAS).unwrap();
        }
        assert!(vencidas(&pasta, SystemTime::now()), "faltam as dos avisos de cookies");
        for (nome, _) in LISTAS_AVISOS {
            fs::write(arquivo_lista(&pasta, nome), AVISOS_COOKIES).unwrap();
        }
        assert!(!vencidas(&pasta, SystemTime::now()));
        assert!(vencidas(&pasta, SystemTime::now() + VALIDADE + Duration::from_secs(60)));
        assert_eq!(ler_listas(&pasta, false).len(), LISTAS.len());
        assert_eq!(ler_listas(&pasta, true).len(), LISTAS.len() + LISTAS_AVISOS.len());
        // Motor salvo volta igual, com a marca dos avisos
        let m = montar(&ler_listas(&pasta, true));
        salvar(&pasta, &m, true);
        let (salvo, avisos) = carregar_salvo(&pasta).expect("motor salvo");
        assert!(avisos);
        assert!(decidir(&salvo, "https://anuncios.example/x.js", "https://a.example/", "script", "GET"));
        assert!(decidir(&salvo, "https://consent.example/cmp.js", "https://a.example/", "script", "GET"));
        salvar(&pasta, &montar(&ler_listas(&pasta, false)), false);
        let (sem, avisos) = carregar_salvo(&pasta).expect("motor salvo sem avisos");
        assert!(!avisos);
        assert!(!decidir(&sem, "https://consent.example/cmp.js", "https://a.example/", "script", "GET"));
        fs::write(pasta.join("motor.versao"), "0.0.0").unwrap();
        assert!(carregar_salvo(&pasta).is_none(), "outra versao monta de novo");
        let _ = fs::remove_dir_all(&pasta);
    }
}
