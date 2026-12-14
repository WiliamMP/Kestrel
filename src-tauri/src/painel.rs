// Painel de extensao (action.default_popup) embaixo do botao dela na barra, como no Chrome:
// uma webview por cima das abas, no perfil do espaco da aba ativa (cada espaco tem a sua copia
// da extensao, com o seu login). Nasce pequena e cresce ate o tamanho do conteudo (no maximo
// 800x600, o limite do Chrome); fecha quando perde o foco. Cada abertura carrega de novo.
use std::{
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewBuilder, WebviewUrl};
use webview2_com::{ExecuteScriptCompletedHandler, FocusChangedEventHandler};
use windows::core::HSTRING;

use crate::{nativo, JANELA};

const PREFIXO: &str = "extensao-painel-";
const MIN: (f64, f64) = (25.0, 25.0);
const MAX: (f64, f64) = (800.0, 600.0);
/// Conteudo sem largura propria (acompanha a janela, como o do Bitwarden): a largura dos
/// paineis do Chrome
const LARGURA_PADRAO: f64 = 380.0;
/// Clique no botao do painel aberto: o painel perde o foco (fecha) antes do clique chegar na
/// barra. Pedido para abrir o mesmo painel logo depois = era para fechar.
const FECHOU_AGORA: Duration = Duration::from_millis(400);

/// Tamanho do conteudo: o que passa da area visivel, ou o corpo com as margens
const MEDIR: &str = "(() => { const d = document.documentElement, b = document.body; if (!b) return null; \
    const r = b.getBoundingClientRect(), c = getComputedStyle(b); \
    return [Math.ceil(Math.max(d.scrollWidth, r.width + parseFloat(c.marginLeft) + parseFloat(c.marginRight))), \
            Math.ceil(Math.max(d.scrollHeight, r.height + parseFloat(c.marginTop) + parseFloat(c.marginBottom)))]; })()";

#[derive(Default)]
pub struct Painel {
    /// (label da webview, endereco)
    aberto: Mutex<Option<(String, String)>>,
    fechado: Mutex<Option<(String, Instant)>>,
}

static CONTADOR: AtomicU32 = AtomicU32::new(0);

/// Endereco de painel: chrome-extension://<id de 32 letras a-p>/...
fn endereco_valido(url: &Url) -> bool {
    url.scheme() == "chrome-extension"
        && url.host_str().is_some_and(|h| h.len() == 32 && h.bytes().all(|b| (b'a'..=b'p').contains(&b)))
}

/// Cabe na janela: alinhado pela direita do botao, sem passar das bordas
fn posicao(direita: f64, topo: f64, (l, a): (f64, f64), (jl, ja): (f64, f64)) -> (f64, f64, f64, f64) {
    let l = l.clamp(MIN.0, MAX.0).min(jl - 16.0).max(MIN.0);
    let a = a.clamp(MIN.1, MAX.1).min(ja - topo - 8.0).max(MIN.1);
    let x = (direita - l).clamp(8.0, (jl - l - 8.0).max(8.0));
    (x, topo, l, a)
}

fn tamanho_janela(app: &AppHandle) -> Option<(f64, f64)> {
    let janela = app.get_window(JANELA)?;
    let t = janela.inner_size().ok()?.to_logical::<f64>(janela.scale_factor().ok()?);
    Some((t.width, t.height))
}

pub fn fechar(app: &AppHandle) {
    let estado = app.state::<Painel>();
    let Some((label, url)) = estado.aberto.lock().unwrap().take() else { return };
    *estado.fechado.lock().unwrap() = Some((url, Instant::now()));
    if let Some(w) = app.get_webview(&label) {
        let _ = w.close();
    }
}

/// Script que faz o painel ver a aba `aba` como a aba atual (aba-ativa.js)
fn script_aba_ativa(url: &str, titulo: &str) -> String {
    let aba = serde_json::json!({ "url": url, "titulo": titulo });
    include_str!("aba-ativa.js").replace("__ABA__", &aba.to_string())
}

/// Abre o painel `url` embaixo do botao (canto de baixo a direita do botao em `direita`, `topo`,
/// em px da janela), olhando para a aba `aba` (titulo vem da barra; o endereco, da webview).
/// Clicar de novo no botao do painel aberto fecha.
#[tauri::command]
pub async fn abrir_painel(
    app: AppHandle,
    url: String,
    espaco: String,
    direita: f64,
    topo: f64,
    aba: Option<String>,
    titulo: Option<String>,
) -> Result<(), String> {
    let endereco = Url::parse(&url).map_err(|e| e.to_string())?;
    if !endereco_valido(&endereco) {
        return Err("endereco de painel invalido".into());
    }
    {
        // Botao do painel aberto (ou que acabou de fechar por perder o foco): so fecha
        let estado = app.state::<Painel>();
        let recente = estado.fechado.lock().unwrap().take();
        let aberto = estado.aberto.lock().unwrap().as_ref().is_some_and(|(_, u)| *u == url);
        if aberto || recente.is_some_and(|(u, quando)| u == url && quando.elapsed() < FECHOU_AGORA) {
            fechar(&app);
            return Ok(());
        }
    }
    fechar(&app);
    let janela = app.get_window(JANELA).ok_or("janela principal nao existe")?;
    let label = format!("{PREFIXO}{}", CONTADOR.fetch_add(1, Ordering::Relaxed));
    let pagina = aba.and_then(|a| app.get_webview(&a)).and_then(|w| w.url().ok());
    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(endereco))
        .browser_extensions_enabled(true) // igual as abas (mesma pasta do WebView2)
        .background_color(tauri::webview::Color(255, 255, 255, 255));
    if let Some(p) = pagina {
        builder = builder.initialization_script(script_aba_ativa(p.as_str(), titulo.as_deref().unwrap_or("")));
    }
    if let Some(p) = crate::pasta_do_espaco(&app, &espaco)? {
        builder = builder.data_directory(p);
    }
    let jt = tamanho_janela(&app).unwrap_or((1280.0, 800.0));
    let (x, y, l, a) = posicao(direita, topo, MIN, jt);
    let webview = janela
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(l, a))
        .map_err(|e| e.to_string())?;
    *app.state::<Painel>().aberto.lock().unwrap() = Some((label.clone(), url));
    nativo::trazer_para_frente(&webview);
    let _ = webview.set_focus();

    // Clicou fora (pagina, barra, outra janela): fecha. O foco pisca ao nascer (ganha, perde e
    // ganha de novo em milissegundos): so fecha se continuar sem foco um pouco depois, e so
    // depois de ter tido o foco. Fechar dentro do evento do WebView2 trava: vai para fora dele.
    let (a2, l2) = (app.clone(), label.clone());
    let _ = webview.with_webview(move |pw| unsafe {
        // 0 = nunca teve foco, 1 = com foco, 2 = sem foco
        let foco = std::sync::Arc::new(std::sync::atomic::AtomicU8::new(0));
        let mut token = 0i64;
        let f = foco.clone();
        let _ = pw.controller().add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                f.store(1, Ordering::Relaxed);
                Ok(())
            })),
            &mut token,
        );
        let _ = pw.controller().add_LostFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                if foco.swap(2, Ordering::Relaxed) == 0 {
                    foco.store(0, Ordering::Relaxed);
                    return Ok(());
                }
                let (a, l, f) = (a2.clone(), l2.clone(), foco.clone());
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    let aberto = a.state::<Painel>().aberto.lock().unwrap().as_ref().is_some_and(|(x, _)| *x == l);
                    if aberto && f.load(Ordering::Relaxed) == 2 {
                        fechar(&a);
                    }
                });
                Ok(())
            })),
            &mut token,
        );
    });

    // Cresce ate o tamanho do conteudo enquanto estiver aberto (o conteudo muda: login, cofre...)
    tauri::async_runtime::spawn(async move {
        let mut atual = MIN;
        for i in 0u32.. {
            tokio::time::sleep(Duration::from_millis(if i < 20 { 100 } else { 400 })).await;
            let Some(w) = app.get_webview(&label) else { break };
            let (tx, rx) = tokio::sync::oneshot::channel::<String>();
            nativo::com_core(&w, move |core| unsafe {
                let _ = core.ExecuteScript(
                    &HSTRING::from(MEDIR),
                    &ExecuteScriptCompletedHandler::create(Box::new(move |_, json| {
                        let _ = tx.send(json);
                        Ok(())
                    })),
                );
            });
            let Ok(Ok(json)) = tokio::time::timeout(Duration::from_secs(2), rx).await else { continue };
            let Ok([l, a]) = serde_json::from_str::<[f64; 2]>(&json) else { continue };
            let l = if l <= MIN.0 + 1.0 { LARGURA_PADRAO } else { l };
            // So cresce: encolher mexe na largura do conteudo, que muda a medida (vai e volta)
            let novo = (atual.0.max(l), atual.1.max(a));
            if novo == atual {
                continue;
            }
            atual = novo;
            let (x, y, l, a) = posicao(direita, topo, atual, tamanho_janela(&app).unwrap_or(jt));
            let _ = w.set_position(LogicalPosition::new(x, y));
            let _ = w.set_size(LogicalSize::new(l, a));
        }
    });
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn so_painel_de_extensao() {
        let ok = |u: &str| endereco_valido(&Url::parse(u).unwrap());
        assert!(ok("chrome-extension://mimajllkabjcophlbbbmhjailbbaepgb/popup/index.html"));
        assert!(!ok("https://mimajllkabjcophlbbbmhjailbbaepgb/"));
        assert!(!ok("chrome-extension://xyz/popup.html"));
        assert!(!ok("file:///C:/Windows/win.ini"));
    }

    #[test]
    fn script_da_aba_ativa_escapa_o_texto() {
        let s = script_aba_ativa("https://exemplo.com/?a=\"b\"", "Titulo </script> \\ 'x'");
        assert!(s.contains(r#"const aba = {"titulo":"Titulo </script> \\ 'x'","url":"https://exemplo.com/?a=\"b\""};"#));
        assert!(!s.contains("__ABA__"));
    }

    #[test]
    fn painel_cabe_na_janela() {
        // Alinhado pela direita do botao
        assert_eq!(posicao(1200.0, 80.0, (380.0, 600.0), (1280.0, 800.0)), (820.0, 80.0, 380.0, 600.0));
        // Maior que o maximo do Chrome
        assert_eq!(posicao(1200.0, 80.0, (2000.0, 2000.0), (1280.0, 800.0)), (400.0, 80.0, 800.0, 600.0));
        // Botao perto da esquerda: nao sai da janela
        assert_eq!(posicao(100.0, 80.0, (380.0, 600.0), (1280.0, 800.0)).0, 8.0);
        // Janela baixa: corta a altura
        assert_eq!(posicao(1200.0, 80.0, (380.0, 600.0), (1280.0, 400.0)).3, 312.0);
        // Janela minuscula: nunca negativo
        let (x, _, l, a) = posicao(10.0, 80.0, (380.0, 600.0), (20.0, 50.0));
        assert!(x >= 0.0 && l >= MIN.0 && a >= MIN.1);
    }
}
