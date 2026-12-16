// Painel lateral: sites fixos (WhatsApp, musica, e-mail...) ao lado da pagina, como no Opera e
// no Edge. A barra desenha a coluna de icones na direita da janela, o cabecalho do painel e a
// alca de arrastar; o site e uma webview propria em cada janela, que continua viva com o painel
// fechado (a conversa segue conectada e a musica tocando). Fica no perfil padrao: o mesmo login
// das abas do espaco padrao.
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
};

use serde::Serialize;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl, Window};
use webview2_com::{take_pwstr, FaviconChangedEventHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2_15};
use windows::core::{Interface, PWSTR};

use crate::escuro::Ambiente;
use crate::{janelas, nativo};

pub const PREFIXO: &str = "lateral-";
/// Altura do cabecalho do painel, desenhado pela barra (tem de bater com CABECALHO_PAINEL no App.tsx)
pub const CABECALHO: f64 = 36.0;
static PROXIMO: AtomicU32 = AtomicU32::new(1);

/// (janela, site) -> label da webview
#[derive(Default)]
pub struct Lateral(Mutex<HashMap<(String, String), String>>);

/// Titulo ou icone do site do painel mudou: a barra mostra no cabecalho e na coluna
#[derive(Clone, Serialize)]
struct Mudou {
    site: String,
    titulo: Option<String>,
    favicon: Option<String>,
}

pub fn eh_lateral(label: &str) -> bool {
    label.starts_with(PREFIXO)
}

/// So http e https
pub fn site_valido(url: &str) -> Option<Url> {
    let u = Url::parse(url).ok()?;
    matches!(u.scheme(), "http" | "https").then_some(u)
}

/// Onde fica a pagina do painel na janela (px logicos: x, y, largura, altura), embaixo do
/// cabecalho. `direita`: coluna de icones mais o painel; `painel`: largura do painel (0 = fechado).
/// O primeiro px e a linha entre a aba e o painel.
pub fn retangulo(largura: f64, altura: f64, topo: f64, direita: f64, painel: f64) -> Option<(f64, f64, f64, f64)> {
    if painel <= 1.0 || direita < painel || largura <= direita {
        return None;
    }
    let y = topo + CABECALHO;
    Some((largura - direita + 1.0, y, painel - 1.0, (altura - y).max(0.0)))
}

fn label_de(app: &AppHandle, janela: &str, site: &str) -> Option<String> {
    let estado = app.state::<Lateral>();
    let label = estado.0.lock().unwrap().get(&(janela.to_string(), site.to_string())).cloned();
    label.filter(|l| app.get_webview(l).is_some())
}

/// Cria escondida a webview do site nesta janela, se ainda nao existe (ajustar_layout mostra)
pub fn garantir(app: &AppHandle, janela: &Window, site: &str) -> Result<(), String> {
    if label_de(app, janela.label(), site).is_some() {
        return Ok(());
    }
    let url = site_valido(site).ok_or("endereço inválido")?;
    let label = format!("{PREFIXO}{}", PROXIMO.fetch_add(1, Ordering::Relaxed));
    let pasta = crate::pasta_do_espaco(app, crate::ESPACO_PADRAO)?;
    let mut b = WebviewBuilder::new(&label, WebviewUrl::External(url));
    if let Some(p) = pasta.clone() {
        b = b.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    let (a, l) = (app.clone(), label.clone());
    let (a2, l2, s2) = (app.clone(), label.clone(), site.to_string());
    let b = b
        .ambiente() // igual as abas (mesma pasta do WebView2)
        .background_color(crate::FUNDO_ABA)
        .focused(false)
        // Link que abre outra janela: vira aba na janela do painel (login com tamanho: popup)
        .on_new_window(move |url, features| crate::janela_nova(&a, &l, url, features, pasta.clone(), false, false))
        .on_document_title_changed(move |_, titulo| {
            janelas::emitir_na_aba(&a2, &l2, "painel-lateral", Mudou { site: s2.clone(), titulo: Some(titulo), favicon: None });
        });
    let w = janela.add_child(b, LogicalPosition::new(-5000.0, 0.0), LogicalSize::new(400.0, 400.0)).map_err(|e| e.to_string())?;
    let _ = w.hide();
    ligar_icone(app, &w, site);
    app.state::<Lateral>().0.lock().unwrap().insert((janela.label().to_string(), site.to_string()), label);
    // A barra (menus, listas) segue por cima
    if let Some(ui) = app.get_webview(&janelas::barra(janela.label())) {
        nativo::trazer_para_frente(&ui);
    }
    Ok(())
}

/// Icone do site: o mesmo que a aba mostraria
fn ligar_icone(app: &AppHandle, w: &Webview, site: &str) {
    let (a, l, s) = (app.clone(), w.label().to_string(), site.to_string());
    nativo::com_core(w, move |core| unsafe {
        let Ok(c15) = core.cast::<ICoreWebView2_15>() else { return };
        let mut token = 0i64;
        let _ = c15.add_FaviconChanged(
            &FaviconChangedEventHandler::create(Box::new(move |wv, _| {
                if let Some(wv15) = wv.and_then(|w| w.cast::<ICoreWebView2_15>().ok()) {
                    let mut uri = PWSTR::null();
                    wv15.FaviconUri(&mut uri)?;
                    let favicon = take_pwstr(uri);
                    janelas::emitir_na_aba(&a, &l, "painel-lateral", Mudou { site: s.clone(), titulo: None, favicon: Some(favicon) });
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

/// Mostra o site aberto no lugar dele e esconde os outros (vale tambem no video em tela cheia
/// de uma aba: o painel some)
pub fn posicionar(app: &AppHandle, janela: &Window, w: &Webview) {
    let l = janelas::layout(janela.label());
    let aberto = l.site.as_deref().and_then(|s| label_de(app, janela.label(), s));
    let tam = crate::tamanho(janela);
    let r = retangulo(tam.width, tam.height, l.topo as f64, l.direita as f64, l.painel as f64);
    match (aberto.as_deref() == Some(w.label()) && !l.tela_cheia, r) {
        (true, Some((x, y, lg, a))) => {
            crate::por_em(w, LogicalPosition::new(x, y), LogicalSize::new(lg, a));
            let _ = w.show();
        }
        _ => {
            let _ = w.hide();
        }
    }
}

/// Webview do site do painel nesta janela
fn do_site(app: &AppHandle, janela: &Window, site: &str) -> Result<Webview, String> {
    label_de(app, janela.label(), site).and_then(|l| app.get_webview(&l)).ok_or_else(|| "o site não está aberto no painel".into())
}

// ---------- comandos da barra ----------

/// Recarrega o site do painel; `inicio`: volta para o endereco fixado
#[tauri::command]
pub async fn painel_recarregar(app: AppHandle, webview: Webview, site: String, inicio: bool) -> Result<(), String> {
    let w = do_site(&app, &webview.window(), &site)?;
    if inicio {
        w.navigate(site_valido(&site).ok_or("endereço inválido")?).map_err(|e| e.to_string())
    } else {
        w.reload().map_err(|e| e.to_string())
    }
}

/// Endereco em que o site do painel esta agora (para abrir numa aba)
#[tauri::command]
pub async fn painel_endereco(app: AppHandle, webview: Webview, site: String) -> Result<String, String> {
    Ok(do_site(&app, &webview.window(), &site)?.url().map_err(|e| e.to_string())?.to_string())
}

/// Site tirado do painel: fecha a webview dele em todas as janelas
#[tauri::command]
pub async fn painel_tirar(app: AppHandle, site: String) -> Result<(), String> {
    let labels: Vec<String> = {
        let estado = app.state::<Lateral>();
        let mut mapa = estado.0.lock().unwrap();
        let chaves: Vec<_> = mapa.keys().filter(|(_, s)| *s == site).cloned().collect();
        chaves.into_iter().filter_map(|k| mapa.remove(&k)).collect()
    };
    for l in labels {
        if let Some(w) = app.get_webview(&l) {
            let _ = w.close();
        }
    }
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn retangulo_do_painel() {
        // Janela 1280x800, faixa de cima 82, coluna de icones 44 e painel de 400
        assert_eq!(retangulo(1280.0, 800.0, 82.0, 444.0, 400.0), Some((837.0, 118.0, 399.0, 682.0)));
        // Fechado: so a coluna de icones
        assert_eq!(retangulo(1280.0, 800.0, 82.0, 44.0, 0.0), None);
        // Janela menor que o painel: nada
        assert_eq!(retangulo(300.0, 800.0, 82.0, 444.0, 400.0), None);
    }

    #[test]
    fn so_sites() {
        assert!(site_valido("https://web.whatsapp.com/").is_some());
        assert!(site_valido("http://localhost:8080").is_some());
        assert!(site_valido("file:///C:/x.html").is_none());
        assert!(site_valido("javascript:alert(1)").is_none());
        assert!(eh_lateral("lateral-3") && !eh_lateral("aba-3"));
    }
}
