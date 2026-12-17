// Sites instalados como aplicativo: atalho na area de trabalho e no menu Iniciar que abre o site
// numa janela propria, sem abas nem barra (kestrel.exe --app=<endereco>). Cada aplicativo roda
// num processo do Kestrel so dele (como a janela anonima), com identidade propria no Windows
// (AppUserModelID): aparece como um programa separado na barra de tarefas e pode ser fixado. Usa
// o perfil padrao, entao o login do site e o mesmo das abas.
// No build de teste (NAVEGADOR_PERFIL) os atalhos vao para uma pasta do perfil de teste, nunca
// para a area de trabalho e o menu Iniciar de verdade.
use std::{
    io::Cursor,
    path::{Path, PathBuf},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{webview::NewWindowResponse, AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use windows::{
    core::{w, Interface, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, LPARAM, WPARAM},
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemAlloc, CoTaskMemFree, CoUninitialize, IPersistFile, StructuredStorage::{PropVariantClear, PROPVARIANT},
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            Threading::CreateMutexW,
            Variant::VT_LPWSTR,
        },
        UI::{
            Shell::{
                FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, PropertiesSystem::IPropertyStore, SHGetKnownFolderPath, SetCurrentProcessExplicitAppUserModelID,
                ShellLink, KF_FLAG_DEFAULT,
            },
            WindowsAndMessaging::{
                EnumWindows, GetPropW, IsIconic, LoadImageW, SendMessageW, SetForegroundWindow, SetPropW, ShowWindow, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_LOADFROMFILE,
                SW_RESTORE, WM_SETICON,
            },
        },
    },
};

use crate::escuro::Ambiente;
use crate::{aba, nativo};

pub const ARG_APP: &str = "--app=";
const JANELA: &str = "app";
/// Marca na janela do aplicativo (o segundo clique no atalho acha a janela aberta e traz para frente)
const MARCA: PCWSTR = w!("KestrelAplicativo");
/// Icone maior que isso nao e icone
const MAXIMO_ICONE: usize = 2 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
pub struct Aplicativo {
    pub id: String,
    pub url: String,
    pub titulo: String,
    /// Atalhos criados (area de trabalho e menu Iniciar)
    pub atalhos: Vec<PathBuf>,
    pub instalado: u64,
}

/// O que a barra mostra antes de instalar (o nome pode ser trocado)
#[derive(Serialize)]
pub struct Previa {
    url: String,
    titulo: String,
}

// ---------- regras (puras, testadas) ----------

/// Endereco do aplicativo na linha de comando ("--app=https://..."); so http e https
pub fn url_do_argumento(args: &[String]) -> Option<String> {
    let a = args.iter().find_map(|a| a.strip_prefix(ARG_APP))?;
    let u = Url::parse(a.trim_matches('"')).ok()?;
    matches!(u.scheme(), "http" | "https").then(|| u.to_string())
}

/// Id do aplicativo: o mesmo endereco da sempre o mesmo id
pub fn id_de(url: &str) -> String {
    Sha256::digest(url.as_bytes()).iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// Identidade no Windows (barra de tarefas, fixar, notificacoes)
fn aumid(id: &str) -> String {
    format!("Kestrel.App.{id}")
}

/// Nome que serve de arquivo: sem \ / : * ? " < > | e sem ponto ou espaco no fim
pub fn nome_de_arquivo(titulo: &str) -> String {
    let s: String = titulo.chars().filter(|c| !c.is_control() && !"\\/:*?\"<>|".contains(*c)).take(60).collect();
    let s = s.trim().trim_end_matches(['.', ' ']).to_string();
    if s.is_empty() { "Aplicativo".into() } else { s }
}

/// Imagem RGBA quadrada (completa com transparente em volta) e reduzida para `lado`, pela media
/// dos pixels de cada quadrado (imagem menor que `lado` fica do tamanho dela)
pub fn quadrada(largura: u32, altura: u32, rgba: &[u8], lado: u32) -> (u32, Vec<u8>) {
    let n = largura.max(altura);
    let (dx, dy) = ((n - largura) / 2, (n - altura) / 2);
    let lado = lado.min(n).max(1);
    let mut saida = vec![0u8; (lado * lado * 4) as usize];
    for y in 0..lado {
        for x in 0..lado {
            // Pedaco da origem (no quadrado de n x n) que vira este pixel
            let (x0, x1) = (x * n / lado, ((x + 1) * n / lado).max(x * n / lado + 1));
            let (y0, y1) = (y * n / lado, ((y + 1) * n / lado).max(y * n / lado + 1));
            let mut soma = [0u64; 4];
            let mut conta = 0u64;
            for sy in y0..y1 {
                for sx in x0..x1 {
                    conta += 1;
                    let (ox, oy) = (sx as i64 - dx as i64, sy as i64 - dy as i64);
                    if ox < 0 || oy < 0 || ox >= largura as i64 || oy >= altura as i64 {
                        continue; // fora da imagem: transparente
                    }
                    let i = ((oy as u32 * largura + ox as u32) * 4) as usize;
                    let a = rgba[i + 3] as u64;
                    // Cor pesada pela opacidade: borda transparente nao escurece o icone
                    soma[0] += rgba[i] as u64 * a;
                    soma[1] += rgba[i + 1] as u64 * a;
                    soma[2] += rgba[i + 2] as u64 * a;
                    soma[3] += a;
                }
            }
            let o = ((y * lado + x) * 4) as usize;
            if soma[3] > 0 {
                saida[o] = (soma[0] / soma[3]) as u8;
                saida[o + 1] = (soma[1] / soma[3]) as u8;
                saida[o + 2] = (soma[2] / soma[3]) as u8;
                saida[o + 3] = (soma[3] / conta.max(1)) as u8;
            }
        }
    }
    (lado, saida)
}

/// PNG -> RGBA 8 bits (largura, altura, pixels)
pub fn abrir_png(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    let mut d = png::Decoder::new(Cursor::new(bytes));
    d.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut leitor = d.read_info().ok()?;
    let mut buf = vec![0; leitor.output_buffer_size()];
    let info = leitor.next_frame(&mut buf).ok()?;
    let (l, a) = (info.width, info.height);
    if l == 0 || a == 0 || l > 4096 || a > 4096 {
        return None;
    }
    let px = buf[..info.buffer_size()].to_vec();
    let rgba = match info.color_type {
        png::ColorType::Rgba => px,
        png::ColorType::Rgb => px.chunks(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => px.chunks(2).flat_map(|c| [c[0], c[0], c[0], c[1]]).collect(),
        png::ColorType::Grayscale => px.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return None, // EXPAND ja tira a paleta
    };
    (rgba.len() == (l * a * 4) as usize).then_some((l, a, rgba))
}

fn gravar_png(lado: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut saida = Vec::new();
    {
        let mut e = png::Encoder::new(&mut saida, lado, lado);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        let mut w = e.write_header().ok()?;
        w.write_image_data(rgba).ok()?;
    }
    Some(saida)
}

/// Arquivo .ico com as imagens em PNG (o Windows aceita PNG dentro do .ico desde o Vista)
pub fn ico_de_pngs(imagens: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut ico = vec![0, 0, 1, 0];
    ico.extend_from_slice(&(imagens.len() as u16).to_le_bytes());
    let mut deslocamento = 6 + 16 * imagens.len() as u32;
    for (lado, png) in imagens {
        let l = if *lado >= 256 { 0 } else { *lado as u8 }; // 0 = 256
        ico.extend_from_slice(&[l, l, 0, 0]);
        ico.extend_from_slice(&1u16.to_le_bytes()); // planos
        ico.extend_from_slice(&32u16.to_le_bytes()); // bits por pixel
        ico.extend_from_slice(&(png.len() as u32).to_le_bytes());
        ico.extend_from_slice(&deslocamento.to_le_bytes());
        deslocamento += png.len() as u32;
    }
    for (_, png) in imagens {
        ico.extend_from_slice(png);
    }
    ico
}

/// Icone do aplicativo a partir de um PNG ou de um .ico baixado do site
pub fn ico_do_arquivo(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.starts_with(&[0, 0, 1, 0]) && bytes.len() > 22 {
        return Some(bytes.to_vec()); // ja e .ico
    }
    let (l, a, rgba) = abrir_png(bytes)?;
    // O tamanho original (ate 256) e os menores que o Windows usa com a tela ampliada (125%, 150%,
    // 200%): reduzido daqui fica nitido, aumentado pelo Windows fica borrado
    let maior = l.max(a).min(256);
    let mut lados = vec![maior];
    lados.extend([128, 96, 64, 48, 32, 24, 16].into_iter().filter(|&x| x < maior));
    let mut imagens = Vec::new();
    for lado in lados {
        let (lado, px) = quadrada(l, a, &rgba, lado);
        imagens.push((lado, gravar_png(lado, &px)?));
    }
    Some(ico_de_pngs(&imagens))
}

// ---------- pastas e lista ----------

fn raiz(app: &AppHandle) -> Result<PathBuf, String> {
    match crate::perfil_de_teste() {
        Some(p) => Ok(p),
        None => app.path().app_local_data_dir().map_err(|e| e.to_string()),
    }
}

fn pasta(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(raiz(app)?.join("aplicativos"))
}

pub fn ler_lista(app: &AppHandle) -> Vec<Aplicativo> {
    pasta(app)
        .ok()
        .and_then(|p| std::fs::read(p.join("aplicativos.json")).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn gravar_lista(app: &AppHandle, lista: &[Aplicativo]) -> Result<(), String> {
    let p = pasta(app)?;
    std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    std::fs::write(p.join("aplicativos.json"), serde_json::to_vec_pretty(lista).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Onde vao os atalhos: area de trabalho e menu Iniciar (no teste, pastas do perfil de teste)
fn pastas_dos_atalhos() -> Result<Vec<PathBuf>, String> {
    if let Some(p) = crate::perfil_de_teste() {
        return Ok(vec![p.join("atalhos").join("Area de Trabalho"), p.join("atalhos").join("Menu Iniciar")]);
    }
    let mut v = Vec::new();
    for id in [&FOLDERID_Desktop, &FOLDERID_Programs] {
        let p = unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.map_err(|e| e.to_string())?;
        let s = unsafe { p.to_string() }.map_err(|e| e.to_string());
        unsafe { CoTaskMemFree(Some(p.0 as _)) };
        v.push(PathBuf::from(s?));
    }
    Ok(v)
}

/// Cria o .lnk (roda numa thread com COM proprio)
fn criar_atalho(lnk: &Path, exe: &Path, argumentos: &str, icone: Option<&Path>, descricao: &str, id_windows: &str) -> Result<(), String> {
    let (lnk, exe, argumentos, icone, descricao, id_windows) =
        (lnk.to_path_buf(), exe.to_path_buf(), argumentos.to_string(), icone.map(Path::to_path_buf), descricao.to_string(), id_windows.to_string());
    std::thread::spawn(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let r = (|| -> windows::core::Result<()> {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&HSTRING::from(exe.as_os_str()))?;
            link.SetArguments(&HSTRING::from(argumentos.as_str()))?;
            if let Some(pasta) = exe.parent() {
                link.SetWorkingDirectory(&HSTRING::from(pasta.as_os_str()))?;
            }
            link.SetDescription(&HSTRING::from(descricao.as_str()))?;
            match &icone {
                Some(i) => link.SetIconLocation(&HSTRING::from(i.as_os_str()), 0)?,
                None => link.SetIconLocation(&HSTRING::from(exe.as_os_str()), 0)?,
            }
            // O mesmo AppUserModelID do processo do aplicativo: o Windows junta a janela ao atalho
            let loja: IPropertyStore = link.cast()?;
            let texto: Vec<u16> = id_windows.encode_utf16().chain(std::iter::once(0)).collect();
            let mem = CoTaskMemAlloc(texto.len() * 2) as *mut u16;
            if mem.is_null() {
                return Err(windows::core::Error::from_thread());
            }
            std::ptr::copy_nonoverlapping(texto.as_ptr(), mem, texto.len());
            let mut valor = PROPVARIANT::default();
            (*valor.Anonymous.Anonymous).vt = VT_LPWSTR;
            (*valor.Anonymous.Anonymous).Anonymous.pwszVal = PWSTR(mem);
            let r = loja.SetValue(&PKEY_AppUserModel_ID, &valor).and_then(|_| loja.Commit());
            let _ = PropVariantClear(&mut valor);
            r?;
            let arquivo: IPersistFile = link.cast()?;
            arquivo.Save(&HSTRING::from(lnk.as_os_str()), true)
        })();
        CoUninitialize();
        r.map_err(|e| e.to_string())
    })
    .join()
    .map_err(|_| "o atalho não foi criado".to_string())?
}

// ---------- icone ----------

/// Enderecos de icone da pagina, do maior para o menor (manifesto, apple-touch-icon, icon), e o
/// nome do aplicativo (manifesto, application-name ou titulo)
const PROCURAR: &str = r#"(async () => {
  const abs = (h, base) => { try { return new URL(h, base || location.href).href } catch { return null } };
  const lado = (s) => Math.max(0, ...String(s || "").split(/\s+/).map((x) => parseInt(x) || 0));
  const svg = (u, t) => /svg/.test(t || "") || /\.svg(\?|$)/i.test(u || "");
  const c = [];
  let nome = "";
  const m = document.querySelector('link[rel="manifest"]');
  if (m) {
    try {
      const j = await (await fetch(m.href, { credentials: "include" })).json();
      nome = j.short_name || j.name || "";
      for (const i of j.icons || []) if (!svg(i.src, i.type)) c.push([lado(i.sizes), abs(i.src, m.href)]);
    } catch {}
  }
  for (const l of document.querySelectorAll('link[rel~="apple-touch-icon"], link[rel~="apple-touch-icon-precomposed"]'))
    if (!svg(l.href, l.type)) c.push([lado(l.sizes && l.sizes.value) || 180, l.href]);
  for (const l of document.querySelectorAll('link[rel~="icon"]'))
    if (!svg(l.href, l.type)) c.push([lado(l.sizes && l.sizes.value) || 16, l.href]);
  c.push([1, abs("/favicon.ico")]);
  const app = document.querySelector('meta[name="application-name"], meta[name="apple-mobile-web-app-title"]');
  nome = nome || (app && app.content) || document.title || location.hostname;
  const vistos = new Set();
  const icones = c.filter(([, u]) => u && /^https?:/.test(u) && !vistos.has(u) && vistos.add(u)).sort((a, b) => b[0] - a[0]).map(([, u]) => u).slice(0, 6);
  return JSON.stringify({ nome: String(nome).trim().slice(0, 80), icones });
})()"#;

#[derive(Deserialize, Default)]
struct Achado {
    nome: String,
    icones: Vec<String>,
}

async fn procurar(webview: &tauri::Webview) -> Achado {
    let params = serde_json::json!({ "expression": PROCURAR, "awaitPromise": true, "returnByValue": true }).to_string();
    let Ok(r) = nativo::devtools(webview, "Runtime.evaluate", params, Duration::from_secs(8)).await else { return Achado::default() };
    serde_json::from_str::<serde_json::Value>(&r)
        .ok()
        .and_then(|v| v["result"]["value"].as_str().map(String::from))
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

async fn baixar_icone(url: &str) -> Option<Vec<u8>> {
    let (cliente, _) = crate::loja::cliente().ok()?;
    let mut r = cliente.get(url).timeout(Duration::from_secs(10)).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(parte) = r.chunk().await.ok()? {
        bytes.extend_from_slice(&parte);
        if bytes.len() > MAXIMO_ICONE {
            return None;
        }
    }
    Some(bytes)
}

/// Icone que a aba mostra, em PNG (quando o site nao tem um icone grande que de para usar)
async fn icone_da_aba(webview: &tauri::Webview) -> Option<Vec<u8>> {
    use webview2_com::{GetFaviconCompletedHandler, Microsoft::Web::WebView2::Win32::*};
    let (tx, rx) = std::sync::mpsc::channel();
    nativo::com_core(webview, move |core| unsafe {
        let Ok(c15) = core.cast::<ICoreWebView2_15>() else { return };
        let tx2 = tx.clone();
        let feito = GetFaviconCompletedHandler::create(Box::new(move |r, stream| {
            let mut bytes = Vec::new();
            if let (Ok(()), Some(s)) = (r, stream) {
                let mut buf = [0u8; 8192];
                loop {
                    let mut lidos = 0u32;
                    if s.Read(buf.as_mut_ptr() as _, buf.len() as u32, Some(&mut lidos)).is_err() || lidos == 0 {
                        break;
                    }
                    bytes.extend_from_slice(&buf[..lidos as usize]);
                }
            }
            let _ = tx2.send(bytes);
            Ok(())
        }));
        if c15.GetFavicon(COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG, &feito).is_err() {
            let _ = tx.send(Vec::new());
        }
    });
    let bytes = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(5)).ok()).await.ok().flatten()?;
    (!bytes.is_empty()).then_some(bytes)
}

// ---------- comandos da barra ----------

fn url_da_aba(webview: &tauri::Webview) -> Result<String, String> {
    let u = webview.url().map_err(|e| e.to_string())?;
    if !matches!(u.scheme(), "http" | "https") {
        return Err("só sites (http ou https) viram aplicativo".into());
    }
    Ok(u.to_string())
}

/// Nome sugerido e endereco da aba, para a barra perguntar antes de instalar
#[tauri::command]
pub async fn preparar_app(app: AppHandle, id: String) -> Result<Previa, String> {
    let w = aba(&app, &id)?;
    let url = url_da_aba(&w)?;
    let achado = procurar(&w).await;
    let titulo = if achado.nome.is_empty() { Url::parse(&url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default() } else { achado.nome };
    Ok(Previa { url, titulo })
}

/// Instala o site da aba: icone, atalhos na area de trabalho e no menu Iniciar, e a lista
#[tauri::command]
pub async fn instalar_app(app: AppHandle, id: String, titulo: String) -> Result<Aplicativo, String> {
    let w = aba(&app, &id)?;
    let url = url_da_aba(&w)?;
    let titulo = nome_de_arquivo(&titulo);
    let id_app = id_de(&url);
    let pasta_app = pasta(&app)?.join(&id_app);
    std::fs::create_dir_all(&pasta_app).map_err(|e| e.to_string())?;
    // Icone: o maior que o site oferece; senao o que a aba mostra
    let mut ico = None;
    for u in procurar(&w).await.icones {
        if let Some(i) = baixar_icone(&u).await.and_then(|b| ico_do_arquivo(&b)) {
            ico = Some(i);
            break;
        }
    }
    if ico.is_none() {
        ico = icone_da_aba(&w).await.and_then(|b| ico_do_arquivo(&b));
    }
    let icone = match ico {
        Some(i) => {
            let p = pasta_app.join("icone.ico");
            std::fs::write(&p, i).map_err(|e| e.to_string())?;
            Some(p)
        }
        None => None,
    };
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let argumentos = format!("{ARG_APP}\"{url}\"");
    // Instalado antes com outro nome: os atalhos velhos saem
    let mut lista = ler_lista(&app);
    if let Some(velho) = lista.iter().find(|a| a.id == id_app) {
        for l in &velho.atalhos {
            let _ = std::fs::remove_file(l);
        }
    }
    let mut atalhos = Vec::new();
    for p in pastas_dos_atalhos()? {
        std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
        let lnk = p.join(format!("{titulo}.lnk"));
        criar_atalho(&lnk, &exe, &argumentos, icone.as_deref(), &format!("{titulo} (Kestrel)"), &aumid(&id_app))?;
        atalhos.push(lnk);
    }
    let instalado = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let a = Aplicativo { id: id_app.clone(), url, titulo, atalhos, instalado };
    lista.retain(|x| x.id != id_app);
    lista.push(a.clone());
    gravar_lista(&app, &lista)?;
    Ok(a)
}

#[tauri::command]
pub async fn listar_apps(app: AppHandle) -> Vec<Aplicativo> {
    ler_lista(&app)
}

/// Tira os atalhos, o icone e o aplicativo da lista (o login do site continua nas abas)
#[tauri::command]
pub async fn remover_app(app: AppHandle, id: String) -> Result<Vec<Aplicativo>, String> {
    let mut lista = ler_lista(&app);
    if let Some(a) = lista.iter().find(|a| a.id == id) {
        for l in &a.atalhos {
            let _ = std::fs::remove_file(l);
        }
        if id.chars().all(|c| c.is_ascii_hexdigit()) && !id.is_empty() {
            let _ = std::fs::remove_dir_all(pasta(&app)?.join(&id));
        }
    }
    lista.retain(|a| a.id != id);
    gravar_lista(&app, &lista)?;
    Ok(lista)
}

/// Abre o aplicativo (o mesmo que clicar no atalho)
#[tauri::command]
pub async fn abrir_app(app: AppHandle, id: String) -> Result<(), String> {
    let a = ler_lista(&app).into_iter().find(|a| a.id == id).ok_or("aplicativo não instalado")?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::process::Command::new(exe).arg(format!("{ARG_APP}{}", a.url)).spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ---------- o processo do aplicativo ----------

/// Numero da marca da janela deste aplicativo (vai no SetPropW)
fn numero_da_marca(id: &str) -> usize {
    usize::from_str_radix(&id[..id.len().min(8)], 16).unwrap_or(1).max(1)
}

/// Antes de tudo no processo do aplicativo: a identidade no Windows e uma janela so por
/// aplicativo. false = ja tinha uma aberta (foi para a frente) e este processo sai.
pub fn comecar(url: &str) -> bool {
    let id = id_de(url);
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(aumid(&id)));
        // Fica com o processo ate ele sair (o Windows solta sozinho)
        let _ = CreateMutexW(None, false, &HSTRING::from(format!("Local\\Kestrel.App.{id}")));
        if GetLastError() != ERROR_ALREADY_EXISTS {
            return true;
        }
        let mut alvo = (numero_da_marca(&id), HWND::default());
        unsafe extern "system" fn achar(h: HWND, l: LPARAM) -> windows::core::BOOL {
            let alvo = &mut *(l.0 as *mut (usize, HWND));
            if GetPropW(h, MARCA).0 as usize == alvo.0 {
                alvo.1 = h;
                return false.into();
            }
            true.into()
        }
        let _ = EnumWindows(Some(achar), LPARAM(&mut alvo as *mut _ as isize));
        if !alvo.1.is_invalid() {
            if IsIconic(alvo.1).as_bool() {
                let _ = ShowWindow(alvo.1, SW_RESTORE);
            }
            let _ = SetForegroundWindow(alvo.1);
            return false;
        }
    }
    true // a outra ainda nao abriu a janela: abre esta tambem
}

/// A janela do aplicativo: so o site, com a barra de titulo do Windows
pub fn abrir_janela(app: &AppHandle, url: &str) -> Result<(), String> {
    let endereco = Url::parse(url).map_err(|e| e.to_string())?;
    let id = id_de(url);
    let instalado = ler_lista(app).into_iter().find(|a| a.id == id);
    let titulo = instalado.as_ref().map(|a| a.titulo.clone()).unwrap_or_else(|| endereco.host_str().unwrap_or("Kestrel").to_string());
    let pasta = crate::pasta_do_espaco(app, crate::ESPACO_PADRAO)?;
    let mut b = WebviewWindowBuilder::new(app, JANELA, WebviewUrl::External(endereco));
    if let Some(p) = pasta.clone() {
        b = b.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    let (a, t) = (app.clone(), titulo.clone());
    let janela = b
        .ambiente() // igual ao Kestrel aberto (mesma pasta do WebView2)
        .title(&titulo)
        .theme(crate::tema_da_janela())
        .inner_size(1100.0, 760.0)
        .min_inner_size(360.0, 300.0)
        .on_document_title_changed(move |w, pagina| {
            // "WhatsApp" e, se a pagina disser mais, o titulo dela ("(3) WhatsApp")
            let _ = w.set_title(if pagina.trim().is_empty() { &t } else { &pagina });
        })
        .on_new_window(move |url, features| {
            // Login com tamanho (OAuth): janela propria; link: abre no Kestrel, numa aba
            if features.size().is_some() {
                return crate::janela_nova(&a, JANELA, url, features, pasta.clone(), false, false);
            }
            if let Ok(exe) = std::env::current_exe() {
                let _ = std::process::Command::new(exe).arg(url.as_str()).spawn();
            }
            NewWindowResponse::Deny
        })
        .build()
        .map_err(|e| e.to_string())?;
    if let Ok(hwnd) = janela.hwnd() {
        unsafe {
            let _ = SetPropW(hwnd, MARCA, Some(HANDLE(numero_da_marca(&id) as *mut _)));
            // Icone da janela: o do aplicativo
            if let Some(ico) = Some(pasta_do_app(app, &id).join("icone.ico")).filter(|p| p.is_file()) {
                let caminho = HSTRING::from(ico.as_os_str());
                for (tipo, lado) in [(ICON_BIG, 32), (ICON_SMALL, 16)] {
                    if let Ok(h) = LoadImageW(None, &caminho, IMAGE_ICON, lado, lado, LR_LOADFROMFILE) {
                        SendMessageW(hwnd, WM_SETICON, Some(WPARAM(tipo as usize)), Some(LPARAM(h.0 as isize)));
                    }
                }
            }
        }
    }
    Ok(())
}

fn pasta_do_app(app: &AppHandle, id: &str) -> PathBuf {
    pasta(app).map(|p| p.join(id)).unwrap_or_default()
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn argumento_e_id() {
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(url_do_argumento(&args(&["kestrel.exe", "--app=https://web.whatsapp.com/"])), Some("https://web.whatsapp.com/".into()));
        assert_eq!(url_do_argumento(&args(&["kestrel.exe", "--app=\"https://x.com/a b\""])), Some("https://x.com/a%20b".into()));
        assert_eq!(url_do_argumento(&args(&["kestrel.exe", "--app=file:///C:/a.html"])), None);
        assert_eq!(url_do_argumento(&args(&["kestrel.exe", "https://x.com"])), None);
        assert_eq!(id_de("https://web.whatsapp.com/"), id_de("https://web.whatsapp.com/"));
        assert_ne!(id_de("https://web.whatsapp.com/"), id_de("https://music.youtube.com/"));
        assert_eq!(id_de("https://x.com/").len(), 12);
        assert!(numero_da_marca(&id_de("https://x.com/")) > 0);
    }

    #[test]
    fn nome_de_arquivo_sem_caracteres_proibidos() {
        assert_eq!(nome_de_arquivo("WhatsApp"), "WhatsApp");
        assert_eq!(nome_de_arquivo("Inbox: a/b \"c\" <d>?*|"), "Inbox ab c d");
        assert_eq!(nome_de_arquivo("  ...  "), "Aplicativo");
        assert_eq!(nome_de_arquivo("Nome."), "Nome");
        assert_eq!(nome_de_arquivo(&"x".repeat(100)).len(), 60);
    }

    #[test]
    fn ico_com_pngs() {
        // 3x2 vermelho opaco: vira quadrado 3x3 com uma linha transparente (a sobra de 1 px fica embaixo)
        let rgba: Vec<u8> = std::iter::repeat([255, 0, 0, 255]).take(6).flatten().collect();
        let (lado, q) = quadrada(3, 2, &rgba, 256);
        assert_eq!(lado, 3, "nao aumenta");
        assert_eq!(&q[0..4], &[255, 0, 0, 255]);
        assert_eq!(&q[24..28], &[0, 0, 0, 0], "linha de baixo transparente");
        // Reduzir 4x4 para 2x2: media dos quadrados
        let xadrez: Vec<u8> = (0..16).flat_map(|i| if (i % 4 + i / 4) % 2 == 0 { [0, 0, 0, 255] } else { [255, 255, 255, 255] }).collect();
        let (_, r) = quadrada(4, 4, &xadrez, 2);
        assert_eq!(&r[0..4], &[127, 127, 127, 255]);
        // PNG de volta e .ico
        let png = gravar_png(lado, &q).unwrap();
        let (l, a, px) = abrir_png(&png).unwrap();
        assert_eq!((l, a), (3, 3));
        assert_eq!(px, q);
        let ico = ico_do_arquivo(&png).unwrap();
        assert_eq!(&ico[0..6], &[0, 0, 1, 0, 1, 0], "um tamanho so (imagem de 3 px)");
        assert_eq!(ico[6], 3);
        let deslocamento = u32::from_le_bytes(ico[18..22].try_into().unwrap()) as usize;
        assert_eq!(&ico[deslocamento..deslocamento + 8], &png[..8], "o PNG vai dentro");
        // .ico baixado fica como veio; lixo nao vira icone
        assert_eq!(ico_do_arquivo(&ico).unwrap(), ico);
        assert!(ico_do_arquivo(b"<html>nao e imagem</html>").is_none());
    }

    #[test]
    fn ico_grande_tem_varios_tamanhos() {
        let rgba = vec![200u8; 300 * 300 * 4];
        let png = gravar_png(300, &rgba).unwrap();
        let ico = ico_do_arquivo(&png).unwrap();
        let lados = |ico: &[u8]| (0..u16::from_le_bytes([ico[4], ico[5]]) as usize).map(|i| ico[6 + i * 16]).collect::<Vec<_>>();
        assert_eq!(lados(&ico), [0, 128, 96, 64, 48, 32, 24, 16], "256 (0) e os menores");
        // Icone de 192 (manifesto): fica o 192 e os menores
        let png = gravar_png(192, &vec![200u8; 192 * 192 * 4]).unwrap();
        assert_eq!(lados(&ico_do_arquivo(&png).unwrap()), [192, 128, 96, 64, 48, 32, 24, 16]);
    }
}
