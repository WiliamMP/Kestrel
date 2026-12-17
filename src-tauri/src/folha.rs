// Painel por cima do site: Sincronizacao, Senhas, Enderecos e Gerenciador de tarefas abrem numa
// webview dentro da janela do Kestrel, no meio e encostada embaixo, em vez de numa janela a mais.
// O site continua a vista e recebendo clique em volta. Um painel por vez: abrir outro fecha o que
// estava aberto; pedido de outra janela do Kestrel leva o painel para ela.
// A webview e transparente e um pouco maior que o cartao (a sombra); a pagina desenha o cartao,
// sobe de baixo ao abrir e fecha pelo X ou pelo Esc (folha.ts). O rotulo da webview e o da antiga
// janela: as permissoes (capabilities/*.json) e os eventos (emit_to) continuam valendo.
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Webview, WebviewBuilder, WebviewUrl, Window};

use crate::escuro::Ambiente;

/// Rotulo, pagina e tamanho preferido do cartao (px logicos)
const PAGINAS: [(&str, &str, f64, f64); 4] = [
    (crate::sincronia::JANELA, "sincronia.html", 640.0, 700.0),
    ("senhas", "senhas.html", 860.0, 640.0),
    ("enderecos", "enderecos.html", 760.0, 600.0),
    (crate::tarefas::JANELA, "tarefas.html", 680.0, 540.0),
];
/// Margem transparente em volta do cartao, para a sombra (a mesma --folha-sombra do folha.css)
const SOMBRA: f64 = 24.0;
/// Espaco livre entre a barra e o cartao, quando a janela e baixa
const FOLGA_EM_CIMA: f64 = 12.0;

pub fn eh_folha(rotulo: &str) -> bool {
    PAGINAS.iter().any(|(r, ..)| *r == rotulo)
}

fn pagina(rotulo: &str) -> Option<(&'static str, f64, f64)> {
    PAGINAS.iter().find(|(r, ..)| *r == rotulo).map(|(_, p, l, a)| (*p, *l, *a))
}

/// Onde fica a webview (cartao + sombra) na area das abas (`pos`, `tam`). Funcao pura.
pub fn lugar(pos: (f64, f64), tam: (f64, f64), preferido: (f64, f64)) -> ((f64, f64), (f64, f64)) {
    let largura = preferido.0.min(tam.0 - 2.0 * SOMBRA).max(0.0);
    let altura = preferido.1.min(tam.1 - SOMBRA - FOLGA_EM_CIMA).max(0.0);
    let x = pos.0 + (tam.0 - largura) / 2.0 - SOMBRA;
    let y = pos.1 + tam.1 - altura - SOMBRA;
    ((x, y), (largura + 2.0 * SOMBRA, altura + SOMBRA))
}

/// ajustar_layout: a janela mudou de tamanho ou a barra mudou de formato
pub fn posicionar(janela: &Window, w: &Webview) {
    let Some((_, l, a)) = pagina(w.label()) else { return };
    let (pos, tam) = crate::area_abas(janela);
    let ((x, y), (largura, altura)) = lugar((pos.x, pos.y), (tam.width, tam.height), (l, a));
    crate::por_em(w, LogicalPosition::new(x, y), LogicalSize::new(largura, altura));
}

/// Abre o painel na janela de quem pediu (ou so foca, se ja esta aberto nela)
pub fn abrir(app: &AppHandle, janela: &Window, rotulo: &str) -> Result<(), String> {
    let (arquivo, ..) = pagina(rotulo).ok_or("painel desconhecido")?;
    // Um painel por vez: o mesmo na mesma janela so ganha o foco; o resto fecha
    let mut aberto = None;
    for w in app.webviews().into_values().filter(|w| eh_folha(w.label())) {
        if w.label() == rotulo && w.window().label() == janela.label() {
            aberto = Some(w);
        } else {
            let _ = w.close();
        }
    }
    if let Some(w) = aberto {
        let _ = janela.set_focus();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let mut b = WebviewBuilder::new(rotulo, WebviewUrl::App(arquivo.into())).transparent(true).ambiente(); // igual as abas
    if let Some(p) = crate::pasta_do_espaco(app, crate::ESPACO_PADRAO)? {
        b = b.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    let w = janela.add_child(b, LogicalPosition::new(-5000.0, 0.0), LogicalSize::new(400.0, 400.0)).map_err(|e| e.to_string())?;
    posicionar(janela, &w);
    crate::nativo::empilhar(janela);
    let _ = w.set_focus();
    Ok(())
}

/// Vidro fosco (folha.ts): foto pequena do que a aba atras do painel mostra, e onde a aba fica
/// em relacao ao painel (px logicos), para a pagina desfocar e alinhar com o site
#[derive(Serialize)]
pub struct Fundo {
    imagem: String,
    x: f64,
    y: f64,
    largura: f64,
    altura: f64,
}
/// Largura da foto: o vidro desfoca, entao basta pequena
const LARGURA_DA_FOTO: f64 = 320.0;

#[tauri::command]
pub async fn fundo_da_folha(app: AppHandle, webview: Webview) -> Result<Option<Fundo>, String> {
    if !eh_folha(webview.label()) {
        return Err("não é um painel".into());
    }
    let janela = webview.window();
    let escala = janela.scale_factor().map_err(|e| e.to_string())?;
    let retangulo = |w: &Webview| -> Option<(f64, f64, f64, f64)> {
        let (p, t) = (w.position().ok()?, w.size().ok()?);
        Some((p.x as f64 / escala, p.y as f64 / escala, t.width as f64 / escala, t.height as f64 / escala))
    };
    let Some((px, py, pl, _)) = retangulo(&webview) else { return Ok(None) };
    // A aba na tela embaixo do meio do painel (na tela dividida, a metade de baixo dele)
    let meio = px + pl / 2.0;
    let achada = janela
        .webviews()
        .into_iter()
        .filter(|w| w.label().starts_with("aba-") && crate::foto::na_tela(&app, w.label()))
        .filter_map(|w| retangulo(&w).map(|r| (w, r)))
        .find(|(_, (x, _, l, _))| meio >= *x && meio <= x + l);
    let Some((aba, (ax, ay, al, aa))) = achada else { return Ok(None) };
    // So o que esta na tela (a rolagem e o zoom da pagina mudam o que e isso), bem pequeno
    let curto = Duration::from_millis(800);
    let Ok(metricas) = crate::nativo::devtools(&aba, "Page.getLayoutMetrics", "{}".into(), curto).await else { return Ok(None) };
    let v: Value = serde_json::from_str(&metricas).map_err(|e| e.to_string())?;
    let vp = &v["cssVisualViewport"];
    let (Some(x), Some(y), Some(l), Some(a)) = (vp["pageX"].as_f64(), vp["pageY"].as_f64(), vp["clientWidth"].as_f64(), vp["clientHeight"].as_f64()) else {
        return Ok(None);
    };
    if l < 1.0 || a < 1.0 {
        return Ok(None);
    }
    let params = json!({ "format": "jpeg", "quality": 70, "clip": { "x": x, "y": y, "width": l, "height": a, "scale": (LARGURA_DA_FOTO / l).min(1.0) } });
    let Ok(foto) = crate::nativo::devtools(&aba, "Page.captureScreenshot", params.to_string(), curto).await else { return Ok(None) };
    let v: Value = serde_json::from_str(&foto).map_err(|e| e.to_string())?;
    let Some(dados) = v["data"].as_str().filter(|d| !d.is_empty()) else { return Ok(None) };
    Ok(Some(Fundo { imagem: format!("data:image/jpeg;base64,{dados}"), x: ax - px, y: ay - py, largura: al, altura: aa }))
}

/// X ou Esc do painel (folha.ts), depois de ele descer
#[tauri::command]
pub async fn fechar_folha(webview: Webview) -> Result<(), String> {
    if !eh_folha(webview.label()) {
        return Err("não é um painel".into());
    }
    let janela = webview.window();
    webview.close().map_err(|e| e.to_string())?;
    // O foco volta para a aba da frente
    let _ = janela.set_focus();
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn no_meio_encostado_embaixo() {
        // Area das abas 1280x760 a partir de (0, 40): cartao 640x700, sombra de 24 em volta
        let ((x, y), (l, a)) = lugar((0.0, 40.0), (1280.0, 760.0), (640.0, 700.0));
        assert_eq!((x, l), (320.0 - SOMBRA, 640.0 + 2.0 * SOMBRA));
        assert_eq!(y + a, 800.0, "encosta na borda de baixo");
        assert_eq!(a, 700.0 + SOMBRA);
    }

    #[test]
    fn janela_pequena_cabe() {
        // Area 500x300 a partir de (240, 80) (abas do lado): o cartao encolhe
        let ((x, y), (l, a)) = lugar((240.0, 80.0), (500.0, 300.0), (860.0, 640.0));
        assert_eq!((x, l), (240.0, 500.0), "a largura toda da area, com a sombra");
        assert_eq!(y + a, 380.0);
        assert_eq!(y, 80.0 + FOLGA_EM_CIMA, "fica uma folga embaixo da barra");
        assert!(eh_folha("senhas") && !eh_folha("aba-1") && !eh_folha("ui"));
    }
}
