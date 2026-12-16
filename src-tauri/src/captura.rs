// Captura da pagina (menu ⋮, paleta, Ctrl+Shift+S): a parte visivel, a pagina inteira ou uma
// area escolhida com o mouse, pelo DevTools da aba (Page.captureScreenshot). Como a Ferramenta de Captura do Windows: o PNG vai
// para a area de transferencia e para a pasta Downloads, e entra na lista de downloads da barra.
// Area de transferencia e hora sao chamadas diretas ao Windows (user32/kernel32): features novas
// no crate windows recompilariam o Tauri inteiro.
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::{downloads, nativo};

/// Maior lado da imagem, em pixels da tela: o limite de textura do Chromium. Pagina mais alta
/// (rolagem infinita) sai cortada.
const MAX_PX: f64 = 16384.0;
/// Bitmap maior que isso nao vai para a area de transferencia (fica so o arquivo)
const MAX_COPIA: usize = 160 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Captura {
    caminho: String,
    largura: u32,
    altura: u32,
    /// Pagina inteira mais alta que o limite: so o comeco
    cortada: bool,
    copiada: bool,
}

#[tauri::command]
pub async fn capturar_pagina(app: AppHandle, id: String, inteira: bool, anonima: bool) -> Result<Captura, String> {
    let webview = crate::aba(&app, &id)?;
    let url = webview.url().map(|u| u.to_string()).unwrap_or_default();
    let (params, cortada) = if inteira {
        let m = json_de(nativo::devtools(&webview, "Page.getLayoutMetrics", "{}".into(), Duration::from_secs(10)).await?)?;
        recorte(&m)
    } else {
        (json!({ "format": "png" }), false)
    };
    let png = foto_png(&webview, params).await?;
    guardar(&app, &url, png, cortada, anonima).await
}

/// Captura de uma area: a barra mostra a parte visivel congelada (congelar_aba), a pessoa
/// arrasta o retangulo e capturar_area recorta essa mesma imagem. Fica so a ultima.
static CONGELADA: Mutex<Option<(String, Vec<u8>)>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Congelada {
    /// data:image/png;base64,...
    imagem: String,
    /// Onde a aba fica na janela (px logicos): a barra poe a imagem por cima dela
    x: f64,
    y: f64,
    largura: f64,
    altura: f64,
}

#[tauri::command]
pub async fn congelar_aba(app: AppHandle, id: String) -> Result<Congelada, String> {
    let webview = crate::aba(&app, &id)?;
    let (pos, tam) = crate::area_da_aba(&webview.window(), &id);
    let png = foto_png(&webview, json!({ "format": "png" })).await?;
    let imagem = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png));
    *CONGELADA.lock().unwrap() = Some((id, png));
    Ok(Congelada { imagem, x: pos.x, y: pos.y, largura: tam.width, altura: tam.height })
}

/// Recorta a imagem congelada. x, y, largura e altura vao de 0 a 1 (fracao da imagem): a barra
/// nao precisa saber a escala da tela. Sem area (Esc), so solta a imagem.
#[tauri::command]
pub async fn capturar_area(app: AppHandle, id: String, anonima: bool, area: Option<[f64; 4]>) -> Result<Option<Captura>, String> {
    let congelada = CONGELADA.lock().unwrap().take();
    let Some(area) = area else { return Ok(None) };
    let png = match congelada {
        Some((de, png)) if de == id => png,
        _ => return Err("a imagem da aba sumiu, tente de novo".into()),
    };
    let url = crate::aba(&app, &id)?.url().map(|u| u.to_string()).unwrap_or_default();
    let recortada = tauri::async_runtime::spawn_blocking(move || recortar(&png, area)).await.map_err(|e| e.to_string())?.ok_or("área inválida")?;
    guardar(&app, &url, recortada, false, anonima).await.map(Some)
}

async fn foto_png(webview: &tauri::Webview, params: Value) -> Result<Vec<u8>, String> {
    let r = json_de(nativo::devtools(webview, "Page.captureScreenshot", params.to_string(), Duration::from_secs(60)).await?)?;
    base64::engine::general_purpose::STANDARD
        .decode(r["data"].as_str().ok_or("a página não deixou capturar")?)
        .map_err(|e| e.to_string())
}

/// Salva em Downloads, copia e poe na lista de downloads da barra
async fn guardar(app: &AppHandle, url: &str, png: Vec<u8>, cortada: bool, anonima: bool) -> Result<Captura, String> {
    let (largura, altura) = tamanho_png(&png).ok_or("imagem inválida")?;
    let pasta = app.path().download_dir().map_err(|e| e.to_string())?;
    let caminho = livre(&pasta, &nome_do_arquivo(&url, agora()));
    std::fs::write(&caminho, &png).map_err(|e| e.to_string())?;
    let bytes = png.len() as i64;
    let copiada = tauri::async_runtime::spawn_blocking(move || copiar(&png)).await.unwrap_or(false);
    let caminho = caminho.to_string_lossy().into_owned();
    downloads::concluido(app, url, &caminho, bytes, anonima);
    Ok(Captura { caminho, largura, altura, cortada, copiada })
}

/// Pedaco do PNG: [x, y, largura, altura] em fracoes da imagem, arredondado para fora (o que a
/// pessoa viu dentro do retangulo sai inteiro). Pelo menos 1 pixel.
fn recortar(png: &[u8], [x, y, l, a]: [f64; 4]) -> Option<Vec<u8>> {
    if ![x, y, l, a].iter().all(|v| v.is_finite()) || l <= 0.0 || a <= 0.0 {
        return None;
    }
    let mut dec = png::Decoder::new_with_limits(png, png::Limits { bytes: MAX_COPIA + (64 << 20) });
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut leitor = dec.read_info().ok()?;
    let mut pixels = vec![0u8; leitor.output_buffer_size()];
    let info = leitor.next_frame(&mut pixels).ok()?;
    let (w, h) = (info.width as f64, info.height as f64);
    let canais = info.line_size / info.width as usize;
    let x0 = (x * w).floor().clamp(0.0, w - 1.0) as usize;
    let y0 = (y * h).floor().clamp(0.0, h - 1.0) as usize;
    let x1 = ((x + l) * w).ceil().clamp(x0 as f64 + 1.0, w) as usize;
    let y1 = ((y + a) * h).ceil().clamp(y0 as f64 + 1.0, h) as usize;
    let mut saida = Vec::new();
    let mut enc = png::Encoder::new(&mut saida, (x1 - x0) as u32, (y1 - y0) as u32);
    enc.set_color(info.color_type);
    enc.set_depth(png::BitDepth::Eight);
    let mut escritor = enc.write_header().ok()?;
    let mut dados = Vec::with_capacity((x1 - x0) * (y1 - y0) * canais);
    for linha in pixels[..info.buffer_size()].chunks_exact(info.line_size).skip(y0).take(y1 - y0) {
        dados.extend_from_slice(&linha[x0 * canais..x1 * canais]);
    }
    escritor.write_image_data(&dados).ok()?;
    escritor.finish().ok()?;
    Some(saida)
}

fn json_de(texto: String) -> Result<Value, String> {
    serde_json::from_str(&texto).map_err(|e| e.to_string())
}

/// Pagina inteira: o tamanho do conteudo (em pixels CSS) ate o limite. A escala da tela (DPI e
/// zoom) e a razao entre a area visivel em pixels da tela e em pixels CSS: a pagina nao mexe nela.
fn recorte(m: &Value) -> (Value, bool) {
    let largura = m["cssContentSize"]["width"].as_f64().unwrap_or(0.0);
    let altura = m["cssContentSize"]["height"].as_f64().unwrap_or(0.0);
    let tela = m["layoutViewport"]["clientWidth"].as_f64().unwrap_or(0.0);
    let css = m["cssLayoutViewport"]["clientWidth"].as_f64().unwrap_or(0.0);
    let escala = if tela > 0.0 && css > 0.0 { (tela / css).clamp(0.25, 5.0) } else { 1.0 };
    let max = (MAX_PX / escala).floor();
    let (l, a) = (largura.clamp(1.0, max), altura.clamp(1.0, max));
    let clip = json!({ "x": 0, "y": 0, "width": l, "height": a, "scale": 1 });
    (json!({ "format": "png", "captureBeyondViewport": true, "clip": clip }), largura > max || altura > max)
}

/// Largura e altura do cabecalho IHDR
fn tamanho_png(png: &[u8]) -> Option<(u32, u32)> {
    if png.len() < 24 || &png[..8] != b"\x89PNG\r\n\x1a\n" || &png[12..16] != b"IHDR" {
        return None;
    }
    let n = |i: usize| u32::from_be_bytes([png[i], png[i + 1], png[i + 2], png[i + 3]]);
    Some((n(16), n(20)))
}

/// "Captura example.com 2026-12-15 08-45-12.png". Do site so ficam letras, numeros, ponto e
/// hifen (nada que o Windows recuse num nome de arquivo); pagina do app: "Kestrel".
fn nome_do_arquivo(url: &str, [ano, mes, dia, hora, minuto, segundo]: [u16; 6]) -> String {
    let site = if crate::pagina_do_app(url) {
        "Kestrel".to_string()
    } else {
        tauri::Url::parse(url)
            .ok()
            .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
            .unwrap_or_default()
            .chars()
            .filter(|c| c.is_alphanumeric() || *c == '.' || *c == '-')
            .take(60)
            .collect()
    };
    let site = if site.is_empty() { String::new() } else { format!(" {site}") };
    format!("Captura{site} {ano:04}-{mes:02}-{dia:02} {hora:02}-{minuto:02}-{segundo:02}.png")
}

/// Nome que ainda nao existe na pasta: "x.png", "x (2).png"...
fn livre(pasta: &Path, nome: &str) -> PathBuf {
    let (base, ext) = nome.rsplit_once('.').unwrap_or((nome, "png"));
    (1..1000)
        .map(|n| pasta.join(if n == 1 { nome.to_string() } else { format!("{base} ({n}).{ext}") }))
        .find(|p| !p.exists())
        .unwrap_or_else(|| pasta.join(nome))
}

#[repr(C)]
#[derive(Default)]
struct HoraLocal {
    ano: u16,
    mes: u16,
    dia_da_semana: u16,
    dia: u16,
    hora: u16,
    minuto: u16,
    segundo: u16,
    milissegundo: u16,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetLocalTime(hora: *mut HoraLocal);
    fn GlobalAlloc(flags: u32, bytes: usize) -> isize;
    fn GlobalLock(memoria: isize) -> *mut u8;
    fn GlobalUnlock(memoria: isize) -> i32;
    fn GlobalFree(memoria: isize) -> isize;
}

#[link(name = "user32")]
unsafe extern "system" {
    fn OpenClipboard(dono: isize) -> i32;
    fn EmptyClipboard() -> i32;
    fn SetClipboardData(formato: u32, memoria: isize) -> isize;
    fn CloseClipboard() -> i32;
    fn RegisterClipboardFormatW(nome: *const u16) -> u32;
}

const CF_DIB: u32 = 8;
const GMEM_MOVEABLE: u32 = 0x0002;

fn agora() -> [u16; 6] {
    let mut h = HoraLocal::default();
    unsafe { GetLocalTime(&mut h) };
    [h.ano, h.mes, h.dia, h.hora, h.minuto, h.segundo]
}

/// PNG -> DIB (o bitmap que o Paint, o WhatsApp e o Word colam): cabecalho de 40 bytes e as
/// linhas de baixo para cima, em BGRA de 32 bits. None: imagem grande demais ou que nao abriu.
fn dib_de_png(png: &[u8]) -> Option<Vec<u8>> {
    let (l, a) = tamanho_png(png)?;
    let tamanho = (l as usize).checked_mul(a as usize)?.checked_mul(4)?;
    if tamanho == 0 || tamanho > MAX_COPIA {
        return None;
    }
    let mut dec = png::Decoder::new_with_limits(png, png::Limits { bytes: MAX_COPIA + (64 << 20) });
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut leitor = dec.read_info().ok()?;
    let mut pixels = vec![0u8; leitor.output_buffer_size()];
    let info = leitor.next_frame(&mut pixels).ok()?;
    let canais = match info.color_type {
        png::ColorType::Rgba => 4,
        png::ColorType::Rgb => 3,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Grayscale => 1,
        png::ColorType::Indexed => return None, // EXPAND ja tira
    };
    let mut dib = Vec::with_capacity(40 + tamanho);
    dib.extend_from_slice(&40u32.to_le_bytes()); // biSize
    dib.extend_from_slice(&(l as i32).to_le_bytes());
    dib.extend_from_slice(&(a as i32).to_le_bytes()); // positivo: de baixo para cima
    dib.extend_from_slice(&1u16.to_le_bytes()); // planos
    dib.extend_from_slice(&32u16.to_le_bytes()); // bits por pixel
    dib.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    dib.extend_from_slice(&(tamanho as u32).to_le_bytes());
    dib.extend_from_slice(&[0u8; 16]); // resolucao e paleta
    for linha in pixels[..info.buffer_size()].chunks_exact(info.line_size).rev() {
        for px in linha.chunks_exact(canais) {
            let (r, g, b, alfa) = match canais {
                4 => (px[0], px[1], px[2], px[3]),
                3 => (px[0], px[1], px[2], 255),
                2 => (px[0], px[0], px[0], px[1]),
                _ => (px[0], px[0], px[0], 255),
            };
            dib.extend_from_slice(&[b, g, r, alfa]);
        }
    }
    Some(dib)
}

/// Poe a imagem na area de transferencia: DIB (todo programa cola) e PNG (navegadores e Office
/// preferem). Outro programa pode estar com ela aberta: tenta por meio segundo.
fn copiar(png: &[u8]) -> bool {
    // So no build de teste: NAVEGADOR_SEM_COPIAR deixa a area de transferencia de quem testa em paz
    #[cfg(debug_assertions)]
    if std::env::var_os("NAVEGADOR_SEM_COPIAR").is_some() {
        return false;
    }
    let Some(dib) = dib_de_png(png) else { return false };
    let aberta = (0..25).any(|_| unsafe { OpenClipboard(0) } != 0 || {
        std::thread::sleep(Duration::from_millis(20));
        false
    });
    if !aberta {
        return false;
    }
    let nome_png: Vec<u16> = "PNG\0".encode_utf16().collect();
    let ok = unsafe {
        let ok = EmptyClipboard() != 0 && colocar(CF_DIB, &dib);
        let formato_png = RegisterClipboardFormatW(nome_png.as_ptr());
        if ok && formato_png != 0 {
            colocar(formato_png, png);
        }
        ok
    };
    unsafe { CloseClipboard() };
    ok
}

/// Copia para memoria do Windows e entrega a area de transferencia (que passa a ser a dona)
unsafe fn colocar(formato: u32, dados: &[u8]) -> bool {
    let memoria = GlobalAlloc(GMEM_MOVEABLE, dados.len());
    if memoria == 0 {
        return false;
    }
    let p = GlobalLock(memoria);
    if p.is_null() {
        GlobalFree(memoria);
        return false;
    }
    std::ptr::copy_nonoverlapping(dados.as_ptr(), p, dados.len());
    GlobalUnlock(memoria);
    if SetClipboardData(formato, memoria) == 0 {
        GlobalFree(memoria);
        return false;
    }
    true
}

#[cfg(test)]
mod testes {
    use super::*;

    fn png_de(l: u32, a: u32, cor: png::ColorType, pixels: &[u8]) -> Vec<u8> {
        let mut saida = Vec::new();
        let mut enc = png::Encoder::new(&mut saida, l, a);
        enc.set_color(cor);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().unwrap().write_image_data(pixels).unwrap();
        saida
    }

    #[test]
    fn bitmap_de_baixo_para_cima_em_bgra() {
        // 2x2: vermelho, verde / azul, branco meio transparente
        let png = png_de(2, 2, png::ColorType::Rgba, &[255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128]);
        assert_eq!(tamanho_png(&png), Some((2, 2)));
        let dib = dib_de_png(&png).unwrap();
        assert_eq!(dib.len(), 40 + 16);
        assert_eq!(&dib[4..12], &[2, 0, 0, 0, 2, 0, 0, 0]);
        // Primeira linha do DIB = ultima da imagem
        assert_eq!(&dib[40..56], &[255, 0, 0, 255, 255, 255, 255, 128, 0, 0, 255, 255, 0, 255, 0, 255]);
        // RGB sem alfa: opaco
        let rgb = dib_de_png(&png_de(1, 1, png::ColorType::Rgb, &[10, 20, 30])).unwrap();
        assert_eq!(&rgb[40..], &[30, 20, 10, 255]);
        assert_eq!(dib_de_png(b"nao e png"), None);
    }

    #[test]
    fn recorte_de_uma_area() {
        // 4x2 RGB: cada pixel com o numero dele
        let px: Vec<u8> = (0..8u8).flat_map(|i| [i, i, i]).collect();
        let png = png_de(4, 2, png::ColorType::Rgb, &px);
        // Metade da direita, linha de baixo
        let r = recortar(&png, [0.5, 0.5, 0.5, 0.5]).unwrap();
        assert_eq!(tamanho_png(&r), Some((2, 1)));
        let dib = dib_de_png(&r).unwrap();
        assert_eq!(&dib[40..], &[6, 6, 6, 255, 7, 7, 7, 255]);
        // Pedaco no meio de pixels: arredonda para fora
        assert_eq!(tamanho_png(&recortar(&png, [0.3, 0.1, 0.1, 0.1]).unwrap()), Some((1, 1)));
        assert_eq!(tamanho_png(&recortar(&png, [0.1, 0.0, 0.5, 1.0]).unwrap()), Some((3, 2)));
        // Fora da imagem: fica dentro dela
        assert_eq!(tamanho_png(&recortar(&png, [0.9, 0.9, 5.0, 5.0]).unwrap()), Some((1, 1)));
        assert_eq!(tamanho_png(&recortar(&png, [-1.0, -1.0, 0.1, 0.1]).unwrap()), Some((1, 1)));
        // RGBA tambem
        let rgba = png_de(2, 1, png::ColorType::Rgba, &[1, 2, 3, 4, 5, 6, 7, 8]);
        let r = recortar(&rgba, [0.5, 0.0, 0.5, 1.0]).unwrap();
        assert_eq!(&dib_de_png(&r).unwrap()[40..], &[7, 6, 5, 8]);
        assert_eq!(recortar(&png, [0.0, 0.0, 0.0, 1.0]), None);
        assert_eq!(recortar(&png, [f64::NAN, 0.0, 1.0, 1.0]), None);
        assert_eq!(recortar(b"x", [0.0, 0.0, 1.0, 1.0]), None);
    }

    #[test]
    fn pagina_inteira_ate_o_limite() {
        let m = |l: f64, a: f64, tela: f64| {
            json!({ "cssContentSize": { "width": l, "height": a }, "layoutViewport": { "clientWidth": tela }, "cssLayoutViewport": { "clientWidth": 1000 } })
        };
        let (p, cortada) = recorte(&m(1000.0, 5000.0, 1000.0));
        assert_eq!((p["clip"]["width"].as_f64(), p["clip"]["height"].as_f64(), cortada), (Some(1000.0), Some(5000.0), false));
        assert_eq!(p["captureBeyondViewport"], true);
        // Tela a 150%: 16384 px da tela = 10922 px CSS
        let (p, cortada) = recorte(&m(1000.0, 50000.0, 1500.0));
        assert_eq!((p["clip"]["height"].as_f64(), cortada), (Some(10922.0), true));
        // Sem metricas: pelo menos 1x1, escala 1
        let (p, _) = recorte(&json!({}));
        assert_eq!(p["clip"]["width"].as_f64(), Some(1.0));
    }

    #[test]
    fn nome_sem_caracteres_proibidos() {
        let quando = [2026, 12, 5, 8, 4, 9];
        assert_eq!(nome_do_arquivo("https://www.example.com/a?b", quando), "Captura example.com 2026-12-05 08-04-09.png");
        assert_eq!(nome_do_arquivo("http://tauri.localhost/novaaba.html", quando), "Captura Kestrel 2026-12-05 08-04-09.png");
        assert_eq!(nome_do_arquivo("about:blank", quando), "Captura 2026-12-05 08-04-09.png");
        assert_eq!(nome_do_arquivo("http://[::1]:8080/", quando), "Captura 1 2026-12-05 08-04-09.png");
        let pasta = std::env::temp_dir();
        assert_eq!(livre(&pasta, "nao-existe-kestrel-teste.png"), pasta.join("nao-existe-kestrel-teste.png"));
    }
}
