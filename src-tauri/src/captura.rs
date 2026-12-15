// Captura da pagina (menu ⋮, paleta, Ctrl+Shift+S): a parte visivel ou a pagina inteira, pelo
// DevTools da aba (Page.captureScreenshot). Como a Ferramenta de Captura do Windows: o PNG vai
// para a area de transferencia e para a pasta Downloads, e entra na lista de downloads da barra.
// Area de transferencia e hora sao chamadas diretas ao Windows (user32/kernel32): features novas
// no crate windows recompilariam o Tauri inteiro.
use std::{
    path::{Path, PathBuf},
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
    let r = json_de(nativo::devtools(&webview, "Page.captureScreenshot", params.to_string(), Duration::from_secs(60)).await?)?;
    let png = base64::engine::general_purpose::STANDARD
        .decode(r["data"].as_str().ok_or("a página não deixou capturar")?)
        .map_err(|e| e.to_string())?;
    let (largura, altura) = tamanho_png(&png).ok_or("imagem inválida")?;
    let pasta = app.path().download_dir().map_err(|e| e.to_string())?;
    let caminho = livre(&pasta, &nome_do_arquivo(&url, agora()));
    std::fs::write(&caminho, &png).map_err(|e| e.to_string())?;
    let bytes = png.len() as i64;
    let copiada = tauri::async_runtime::spawn_blocking(move || copiar(&png)).await.unwrap_or(false);
    let caminho = caminho.to_string_lossy().into_owned();
    downloads::concluido(&app, &url, &caminho, bytes, anonima);
    Ok(Captura { caminho, largura, altura, cortada, copiada })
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
