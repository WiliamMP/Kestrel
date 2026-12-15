// Gerenciador de senhas. As contas ficam por origem (https://site:porta) num arquivo cifrado com
// DPAPI: so o mesmo usuario do Windows abre (a mesma protecao do Chrome no Windows).
// Quem ve o que:
// - a aba (site) so recebe a senha da propria origem, ao clicar em preencher;
// - a barra recebe usuario e site, nunca a senha;
// - a janela "Senhas" lista sem senha; mostrar/copiar pede o Windows Hello.
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{webview::WebviewBuilder, AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use webview2_com::ExecuteScriptCompletedHandler;
use windows::{
    core::{HSTRING, PCWSTR},
    core::PWSTR,
    Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability},
    Win32::{
        Foundation::{CloseHandle, GetLastError, LocalFree, ERROR_ACCOUNT_RESTRICTION, ERROR_CANCELLED, HANDLE, HLOCAL, HWND, NO_ERROR},
        Graphics::Gdi::HBITMAP,
        Security::{
            Credentials::{
                CredUIParseUserNameW, CredUIPromptForWindowsCredentialsW, CredUnPackAuthenticationBufferW,
                CREDUIWIN_ENUMERATE_CURRENT_USER, CREDUI_INFOW, CRED_PACK_PROTECTED_CREDENTIALS,
            },
            Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
            LogonUserW, LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT,
        },
        System::{Com::CoTaskMemFree, WinRT::IUserConsentVerifierInterop},
    },
};
use windows_future::IAsyncOperation;

use crate::{aba, area_da_aba, nativo, Estado, JANELA, TELA_CHEIA, UI};

const JANELA_SENHAS: &str = "senhas";
/// Lista de contas que aparece embaixo do campo de login (webview do navegador, por cima da aba)
pub const POPUP: &str = "senha-popup";
/// Depois de passar no Windows Hello, mostrar/copiar nao pergunta de novo por esse tempo
const VERIFICACAO_VALE: Duration = Duration::from_secs(5 * 60);
/// Preencher a senha no site pede o Windows Hello ou a senha do Windows (Configuracoes)
pub static CONFIRMAR_PREENCHER: AtomicBool = AtomicBool::new(true);
/// Campo maior que isso nao e usuario nem senha (pagina mandando lixo)
const TAMANHO_MAXIMO: usize = 1024;

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
pub struct Conta {
    pub id: String,
    pub origem: String,
    pub usuario: String,
    pub senha: String,
    pub alterada: u64,
}

/// O que sai do cofre para a barra e para a lista: nunca a senha.
#[derive(Serialize, Clone)]
pub struct Resumo {
    id: String,
    origem: String,
    usuario: String,
    alterada: u64,
}

impl From<&Conta> for Resumo {
    fn from(c: &Conta) -> Self {
        Resumo { id: c.id.clone(), origem: c.origem.clone(), usuario: c.usuario.clone(), alterada: c.alterada }
    }
}

/// Login enviado, esperando a pagina mostrar que deu certo para perguntar "Salvar?"
struct Pendente {
    origem: String,
    usuario: String,
    senha: String,
    atualizar: bool,
    quando: Instant,
    perguntou: bool,
}

#[derive(Default)]
pub struct Cofre {
    /// None = ainda nao lido do disco
    contas: Mutex<Option<Vec<Conta>>>,
    /// Aba -> senha digitada esperando o "Salvar?" da barra
    pendentes: Mutex<HashMap<String, Pendente>>,
    /// Aba -> (origem, usuario) do primeiro passo de um login em duas etapas (Google, Microsoft)
    usuarios: Mutex<HashMap<String, (String, String)>>,
    verificado: Mutex<Option<Instant>>,
    /// O que a lista embaixo do campo esta mostrando
    popup: Mutex<EstadoPopup>,
    /// Seta para baixo no campo: o foco foi para a lista (o campo da pagina perde o foco e
    /// pede para esconder; enquanto isso vale, o pedido e ignorado)
    lista_com_foco: AtomicBool,
}

#[derive(Clone, Serialize, Default)]
pub struct EstadoPopup {
    aba: String,
    contas: Vec<Resumo>,
}

/// Campo de login que a pagina avisou (px CSS da pagina, relativos a area visivel)
#[derive(Deserialize, Debug)]
pub struct Campo {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    dpr: f64,
}

#[derive(Debug, PartialEq)]
pub enum Acao {
    Nada,
    Salvar,
    Atualizar,
}

// ---------- regras (puras, testadas) ----------

/// "https://www.site.com/login?x" -> "https://www.site.com". So http e https.
pub fn origem_de(url: &str) -> Option<String> {
    let u = Url::parse(url).ok()?;
    matches!(u.scheme(), "http" | "https").then(|| u.origin().ascii_serialization())
}

/// Campo digitado na janela de senhas: aceita "site.com" sem esquema.
fn origem_digitada(texto: &str) -> Option<String> {
    let t = texto.trim();
    origem_de(t).or_else(|| (!t.contains("://")).then(|| origem_de(&format!("https://{t}"))).flatten())
}

/// CSV no formato do Chrome (RFC 4180: aspas, aspas dobradas, quebra de linha dentro de aspas).
pub fn ler_csv(texto: &str) -> Vec<Vec<String>> {
    let (mut linhas, mut linha, mut campo) = (Vec::new(), Vec::new(), String::new());
    let mut aspas = false;
    let mut cs = texto.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(c) = cs.next() {
        match (aspas, c) {
            (true, '"') if cs.peek() == Some(&'"') => {
                campo.push('"');
                cs.next();
            }
            (true, '"') => aspas = false,
            (true, c) => campo.push(c),
            (false, '"') => aspas = true,
            (false, ',') => linha.push(std::mem::take(&mut campo)),
            (false, '\r') => {}
            (false, '\n') => {
                linha.push(std::mem::take(&mut campo));
                linhas.push(std::mem::take(&mut linha));
            }
            (false, c) => campo.push(c),
        }
    }
    if !campo.is_empty() || !linha.is_empty() {
        linha.push(campo);
        linhas.push(linha);
    }
    linhas
}

/// Onde fica a lista: embaixo do campo, ou em cima se nao couber. Px logicos da janela:
/// (x, y, largura, altura). `area` = onde a aba esta na janela (x, y, largura, altura): a
/// janela menos a barra, ou uma metade na tela dividida.
pub fn posicao_popup(c: &Campo, escala: f64, area: (f64, f64, f64, f64), linhas: usize) -> Option<(f64, f64, f64, f64)> {
    if ![c.x, c.y, c.w, c.h, c.dpr, escala].iter().all(|v| v.is_finite()) || c.dpr <= 0.0 || escala <= 0.0 {
        return None; // a pagina manda o que quiser: numero estranho nao vira janela
    }
    let k = c.dpr / escala; // px CSS da pagina (com zoom) -> px logicos da janela
    let altura = 8.0 + 40.0 * linhas.clamp(1, 5) as f64 + 37.0;
    let (ax, topo, aw, ah) = area;
    let largura = (c.w * k).max(280.0).min(aw);
    let x = ax + (c.x * k).clamp(0.0, (aw - largura).max(0.0));
    let embaixo = topo + (c.y + c.h) * k + 2.0;
    let y = if embaixo + altura <= topo + ah { embaixo } else { (topo + c.y * k - altura - 2.0).max(topo) };
    Some((x, y, largura, altura))
}

fn novo_id() -> String {
    static N: AtomicU32 = AtomicU32::new(0);
    let ns = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{ns:x}{:x}", N.fetch_add(1, Ordering::Relaxed))
}

fn agora() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Mesma origem e usuario: troca a senha. Senao cria.
pub fn gravar_conta(contas: &mut Vec<Conta>, origem: &str, usuario: &str, senha: &str, quando: u64) {
    match contas.iter_mut().find(|c| c.origem == origem && c.usuario == usuario) {
        Some(c) => {
            if c.senha != senha {
                c.senha = senha.into();
                c.alterada = quando;
            }
        }
        None => contas.push(Conta {
            id: novo_id(),
            origem: origem.into(),
            usuario: usuario.into(),
            senha: senha.into(),
            alterada: quando,
        }),
    }
}

/// Exportacao do Chrome (Configuracoes > Senhas > Exportar): colunas name,url,username,password[,note].
/// Devolve (importadas, ignoradas).
pub fn importar_chrome(contas: &mut Vec<Conta>, csv: &str, quando: u64) -> Result<(usize, usize), String> {
    let linhas = ler_csv(csv);
    let cabecalho = linhas.first().ok_or("arquivo vazio")?;
    let coluna = |nome: &str| cabecalho.iter().position(|c| c.trim().eq_ignore_ascii_case(nome));
    let (Some(cu), Some(cl), Some(cs)) = (coluna("url"), coluna("username"), coluna("password")) else {
        return Err("nao parece a exportacao do Chrome (faltam as colunas url, username e password)".into());
    };
    let (mut ok, mut ignoradas) = (0, 0);
    for l in &linhas[1..] {
        let campo = |i: usize| l.get(i).map(String::as_str).unwrap_or("");
        // android://... e linha sem senha nao servem para um navegador
        match origem_de(campo(cu)) {
            Some(origem) if !campo(cs).is_empty() => {
                gravar_conta(contas, &origem, campo(cl), campo(cs), quando);
                ok += 1;
            }
            _ => ignoradas += 1,
        }
    }
    Ok((ok, ignoradas))
}

/// Contas lidas de outro navegador (importar.rs): (endereco, usuario, senha). Devolve quantas
/// entraram; endereco que nao e site (android://...) fica de fora.
pub fn importar_contas(app: &AppHandle, contas: &[(String, String, String)]) -> Result<usize, String> {
    if contas.is_empty() {
        return Ok(0);
    }
    let quando = agora();
    com_contas(app, true, |c| {
        let mut n = 0;
        for (url, usuario, senha) in contas {
            if let Some(origem) = origem_de(url) {
                gravar_conta(c, &origem, usuario, senha, quando);
                n += 1;
            }
        }
        n
    })
}

pub fn acao(contas: &[Conta], origem: &str, usuario: &str, senha: &str) -> Acao {
    match contas.iter().find(|c| c.origem == origem && c.usuario == usuario) {
        None => Acao::Salvar,
        Some(c) if c.senha != senha => Acao::Atualizar,
        Some(_) => Acao::Nada,
    }
}

/// Script que preenche usuario e senha na pagina. Os valores vao como literais JSON (escapados) e
/// o script confere a origem de novo: se a aba navegou entre o clique e a execucao, nao preenche.
pub fn script_preencher(origem: &str, usuario: &str, senha: &str) -> String {
    let j = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into());
    format!("({PREENCHER})({}, {}, {})", j(origem), j(usuario), j(senha))
}

const PREENCHER: &str = r#"(origem, usuario, senha) => {
  if (location.origin !== origem) return "outra origem";
  const visivel = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const por = (e, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    e.focus();
    set.call(e, v);
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const s = [...document.querySelectorAll("input[type=password]")].find(visivel);
  const raiz = (s && s.form) || document;
  const campos = [...raiz.querySelectorAll("input")].filter((e) => visivel(e) && /^(text|email|tel)$/.test(e.type));
  let u = null;
  if (s) { for (const c of campos) if (c.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) u = c; }
  else u = campos.find((e) => e.type === "email" || /user|email|login|ident/i.test(e.name + e.id + e.autocomplete)) || campos[0];
  if (u && usuario) por(u, usuario);
  if (s) por(s, senha);
  return s ? "ok" : u ? "so usuario" : "sem campos";
}"#;

/// Roda em toda pagina das abas (documento principal): ao enviar um login, manda usuario e senha
/// para o navegador perguntar se salva. Login em duas etapas manda primeiro so o usuario.
pub const SCRIPT_CAPTURA: &str = r#"(() => {
  if (window.top !== window || !window.chrome || !window.chrome.webview || location.protocol === "file:") return;
  const wv = window.chrome.webview;
  const enviar = (d) => wv.postMessage(JSON.stringify({ navegadorSenha: d }));
  let ultimo = "";
  const capturar = () => {
    const senhas = [...document.querySelectorAll("input[type=password]")].filter((e) => e.value);
    if (!senhas.length) {
      const u = [...document.querySelectorAll("input[type=email], input[autocomplete~=username], input[name*=user i], input[name*=login i], input[name*=email i], input[id*=identifier i]")].find((e) => e.value && e.type !== "hidden");
      if (u) enviar({ usuario: u.value });
      return;
    }
    const s = senhas[0];
    const raiz = s.form || document;
    let usuario = "";
    for (const c of raiz.querySelectorAll("input"))
      if (/^(text|email|tel)$/.test(c.type) && c.value && c.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) usuario = c.value;
    const chave = usuario + "\n" + s.value;
    if (chave === ultimo) return;
    ultimo = chave;
    enviar({ usuario, senha: s.value });
    esperarLogin(s);
  };
  // O navegador so pergunta "Salvar?" quando o login passa: o campo de senha some da tela.
  // Senha errada deixa o campo la e nao pergunta.
  const loginOk = () => wv.postMessage(JSON.stringify({ navegadorLoginOk: true }));
  const naTela = (e) => e.isConnected && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  // Pagina nova (o login navegou): sem campo de senha visivel, passou
  addEventListener("load", () => setTimeout(() => {
    if (![...document.querySelectorAll("input[type=password]")].some(naTela)) loginOk();
  }, 800));
  // Login sem navegar (SPA): o campo enviado tem de sumir. O proprio campo, e nao "algum campo de
  // senha": o botao de mostrar a senha troca o type para text e nao e login nenhum.
  let espera = 0;
  const esperarLogin = (s) => {
    clearInterval(espera);
    let n = 0;
    espera = setInterval(() => {
      if (!naTela(s)) loginOk();
      if (!naTela(s) || ++n >= 20) clearInterval(espera);
    }, 500);
  };
  // Clicou (ou chegou com Tab) num campo de login: o navegador mostra as contas embaixo dele.
  // A lista e desenhada fora da pagina; a pagina so diz onde o campo esta.
  const enviarCampo = (c) => wv.postMessage(JSON.stringify({ navegadorCampo: c }));
  const ehLogin = (e) => e instanceof HTMLInputElement && (e.type === "password" ||
    (/^(text|email|tel)$/.test(e.type) && (e.type === "email" || !!(e.form && e.form.querySelector("input[type=password]")) ||
      /user|email|login|ident|usuario|cpf/i.test(e.name + " " + e.id + " " + e.autocomplete))));
  let aberto = false, tab = 0;
  const mostrar = (e) => { const r = e.getBoundingClientRect(); aberto = true; enviarCampo({ x: r.left, y: r.top, w: r.width, h: r.height, dpr: devicePixelRatio }); };
  const fechar = () => { if (aberto) { aberto = false; enviarCampo(null); } };
  addEventListener("pointerdown", (e) => { if (ehLogin(e.target)) mostrar(e.target); else fechar(); }, true);
  addEventListener("keydown", (e) => { if (e.key === "Tab") tab = Date.now(); else if (e.key === "Escape" || e.key.length === 1) fechar(); }, true);
  // Seta para baixo com a lista aberta: o teclado vai para a lista (fora da pagina)
  addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && aberto && ehLogin(e.target)) { e.preventDefault(); wv.postMessage(JSON.stringify({ navegadorTecla: "baixo" })); }
  }, true);
  addEventListener("focusin", (e) => { if (!ehLogin(e.target)) fechar(); else if (Date.now() - tab < 500) mostrar(e.target); }, true);
  addEventListener("focusout", () => setTimeout(() => { if (!document.hasFocus() || !ehLogin(document.activeElement)) fechar(); }, 0), true);
  addEventListener("scroll", fechar, true);
  addEventListener("resize", fechar);
  addEventListener("pagehide", fechar);

  addEventListener("submit", capturar, true);
  addEventListener("click", (e) => { if (e.target.closest && e.target.closest("button, input[type=submit], input[type=button], [role=button]")) capturar(); }, true);
  addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) capturar(); }, true);
})();"#;

// ---------- cofre no disco (DPAPI) ----------

unsafe fn blob(dados: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB { cbData: dados.len() as u32, pbData: dados.as_ptr() as *mut u8 }
}

unsafe fn copiar_e_soltar(saida: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    let v = std::slice::from_raw_parts(saida.pbData, saida.cbData as usize).to_vec();
    LocalFree(Some(HLOCAL(saida.pbData as _)));
    v
}

pub fn proteger(dados: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let mut saida = CRYPT_INTEGER_BLOB::default();
        CryptProtectData(&blob(dados), PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut saida)
            .map_err(|e| e.to_string())?;
        Ok(copiar_e_soltar(saida))
    }
}

pub fn abrir(dados: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let mut saida = CRYPT_INTEGER_BLOB::default();
        CryptUnprotectData(&blob(dados), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut saida)
            .map_err(|e| e.to_string())?;
        Ok(copiar_e_soltar(saida))
    }
}

fn arquivo(app: &AppHandle) -> Result<PathBuf, String> {
    // So no build de teste: cofre separado, para testar sem tocar no cofre de verdade
    #[cfg(debug_assertions)]
    if let Some(p) = std::env::var_os("NAVEGADOR_COFRE") {
        return Ok(PathBuf::from(p));
    }
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("senhas.dat"))
}

/// Mexe nas contas com o cofre trancado. Se o arquivo existe e nao abre, devolve erro e nao
/// grava nada (nunca troca um cofre ilegivel por um vazio).
fn com_contas<R>(app: &AppHandle, gravar: bool, f: impl FnOnce(&mut Vec<Conta>) -> R) -> Result<R, String> {
    let cofre = app.state::<Cofre>();
    let mut guarda = cofre.contas.lock().unwrap();
    if guarda.is_none() {
        let caminho = arquivo(app)?;
        *guarda = Some(match std::fs::read(&caminho) {
            Ok(cifrado) => serde_json::from_slice(&abrir(&cifrado)?).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.to_string()),
        });
    }
    let contas = guarda.as_mut().unwrap();
    let r = f(contas);
    if gravar {
        let caminho = arquivo(app)?;
        std::fs::create_dir_all(caminho.parent().unwrap()).map_err(|e| e.to_string())?;
        let cifrado = proteger(&serde_json::to_vec(contas).map_err(|e| e.to_string())?)?;
        let temporario = caminho.with_extension("tmp");
        std::fs::write(&temporario, cifrado).map_err(|e| e.to_string())?;
        std::fs::rename(&temporario, &caminho).map_err(|e| e.to_string())?;
    }
    Ok(r)
}

// ---------- Windows Hello ----------

/// Confirma que e o dono do Windows antes de mostrar ou preencher uma senha, como o Chrome:
/// Windows Hello (PIN/digital) se estiver configurado, senao a senha do Windows. Vale por alguns
/// minutos. `para`: o que vai acontecer ("ver a senha salva").
async fn verificar(app: &AppHandle, janela: &tauri::Window, para: &'static str) -> Result<(), String> {
    if let Some(t) = *app.state::<Cofre>().verificado.lock().unwrap() {
        if t.elapsed() < VERIFICACAO_VALE {
            return Ok(());
        }
    }
    let hwnd = janela.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let tem_hello = tauri::async_runtime::spawn_blocking(|| {
        UserConsentVerifier::CheckAvailabilityAsync()
            .and_then(|op| op.get())
            .is_ok_and(|d| d == UserConsentVerifierAvailability::Available)
    })
    .await
    .unwrap_or(false);
    if !tem_hello {
        return match tauri::async_runtime::spawn_blocking(move || pedir_senha_windows(hwnd, para)).await.map_err(|e| e.to_string())?? {
            true => {
                *app.state::<Cofre>().verificado.lock().unwrap() = Some(Instant::now());
                Ok(())
            }
            false => Err("Cancelado".into()),
        };
    }
    let r = tauri::async_runtime::spawn_blocking(move || -> Result<UserConsentVerificationResult, String> {
        let interop = windows::core::factory::<UserConsentVerifier, IUserConsentVerifierInterop>().map_err(|e| e.to_string())?;
        let op: IAsyncOperation<UserConsentVerificationResult> = unsafe {
            interop.RequestVerificationForWindowAsync(HWND(hwnd as _), &HSTRING::from(format!("Confirme que é você para {para}")))
        }
        .map_err(|e| e.to_string())?;
        op.get().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    match r {
        UserConsentVerificationResult::Verified => {
            *app.state::<Cofre>().verificado.lock().unwrap() = Some(Instant::now());
            Ok(())
        }
        UserConsentVerificationResult::Canceled => Err("Cancelado".into()),
        UserConsentVerificationResult::DeviceNotPresent | UserConsentVerificationResult::NotConfiguredForUser => {
            Err("Configure o Windows Hello (PIN) em Configurações > Contas > Opções de entrada".into())
        }
        _ => Err("Não foi possível confirmar sua identidade".into()),
    }
}

/// Janela "Seguranca do Windows" com a conta atual; o proprio Windows confere a senha (LogonUser).
/// Senha errada pede de novo mostrando o erro. true = conferiu, false = cancelou.
fn pedir_senha_windows(hwnd: isize, para: &str) -> Result<bool, String> {
    let mensagem = HSTRING::from(format!("Digite a senha do Windows para {para}."));
    let titulo = HSTRING::from("Kestrel");
    let info = CREDUI_INFOW {
        cbSize: size_of::<CREDUI_INFOW>() as u32,
        hwndParent: HWND(hwnd as _),
        pszMessageText: PCWSTR(mensagem.as_ptr()),
        pszCaptionText: PCWSTR(titulo.as_ptr()),
        hbmBanner: HBITMAP::default(),
    };
    let mut erro = 0u32;
    for _ in 0..5 {
        let (mut pacote, mut buffer, mut tamanho) = (0u32, std::ptr::null_mut(), 0u32);
        let r = unsafe {
            CredUIPromptForWindowsCredentialsW(Some(&info), erro, &mut pacote, None, 0, &mut buffer, &mut tamanho, None, CREDUIWIN_ENUMERATE_CURRENT_USER)
        };
        if r == ERROR_CANCELLED.0 {
            return Ok(false);
        }
        if r != NO_ERROR.0 {
            return Err(format!("a janela de senha do Windows falhou (erro {r})"));
        }
        let conferiu = unsafe { conferir_credencial(buffer, tamanho) };
        unsafe {
            // O buffer tem a senha (cifrada pelo CredUI, mas zera assim mesmo)
            std::ptr::write_bytes(buffer as *mut u8, 0, tamanho as usize);
            CoTaskMemFree(Some(buffer));
        }
        match conferiu {
            Ok(()) => return Ok(true),
            Err(e) => erro = e,
        }
    }
    Ok(false)
}

/// Abre o pacote do CredUI e tenta o logon. Err = codigo para o CredUI mostrar (senha incorreta etc.).
unsafe fn conferir_credencial(buffer: *const std::ffi::c_void, tamanho: u32) -> Result<(), u32> {
    let (mut nome, mut dominio, mut senha) = ([0u16; 514], [0u16; 338], [0u16; 512]);
    let (mut n_nome, mut n_dominio, mut n_senha) = (nome.len() as u32, dominio.len() as u32, senha.len() as u32);
    let r = (|| unsafe {
        CredUnPackAuthenticationBufferW(
            CRED_PACK_PROTECTED_CREDENTIALS,
            buffer,
            tamanho,
            Some(PWSTR(nome.as_mut_ptr())),
            &mut n_nome,
            Some(PWSTR(dominio.as_mut_ptr())),
            Some(&mut n_dominio),
            Some(PWSTR(senha.as_mut_ptr())),
            &mut n_senha,
        )
        .map_err(|_| GetLastError().0)?;
        // "MicrosoftAccount\eu@x.com" ou "MAQUINA\eu" -> usuario e dominio separados
        let (mut usuario, mut dom) = ([0u16; 514], [0u16; 338]);
        if CredUIParseUserNameW(PCWSTR(nome.as_ptr()), &mut usuario, &mut dom) != NO_ERROR {
            usuario = nome;
            dom = dominio;
        }
        let mut token = HANDLE::default();
        match LogonUserW(
            PCWSTR(usuario.as_ptr()),
            PCWSTR(dom.as_ptr()),
            PCWSTR(senha.as_ptr()),
            LOGON32_LOGON_INTERACTIVE,
            LOGON32_PROVIDER_DEFAULT,
            &mut token,
        ) {
            Ok(()) => {
                let _ = CloseHandle(token);
                Ok(())
            }
            Err(_) => {
                let e = GetLastError().0;
                // Conta sem senha: o Windows recusa o logon assim, mas nao ha o que proteger
                if e == ERROR_ACCOUNT_RESTRICTION.0 && senha[0] == 0 { Ok(()) } else { Err(e) }
            }
        }
    })();
    for c in senha.iter_mut() {
        unsafe { std::ptr::write_volatile(c, 0) };
    }
    r
}

// ---------- captura (mensagem da pagina) ----------


#[derive(Deserialize)]
struct Captura {
    usuario: String,
    senha: Option<String>,
}

#[derive(Clone, Serialize)]
struct PedidoSalvar {
    id: String,
    origem: String,
    usuario: String,
    atualizar: bool,
}

/// Mensagem de uma aba. A origem vem do WebView2 (de onde a mensagem saiu), nunca do texto:
/// uma pagina so consegue propor senha para ela mesma. Mensagens do IPC do Tauri caem aqui
/// tambem e nao tem a chave "navegadorSenha".
pub fn mensagem(app: &AppHandle, aba_id: &str, fonte: &str, texto: &str) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(texto) else { return };
    if let Some(c) = v.get("navegadorCampo") {
        return campo(app, aba_id, fonte, serde_json::from_value(c.clone()).ok());
    }
    if v.get("navegadorTecla").and_then(|t| t.as_str()) == Some("baixo") {
        return entrar_na_lista(app, aba_id);
    }
    if v.get("navegadorLoginOk").is_some() {
        let pedido = confirmar_login(&mut app.state::<Cofre>().pendentes.lock().unwrap(), aba_id, Instant::now());
        if let Some(p) = pedido {
            let _ = app.emit_to(UI, "senha-capturada", p);
        }
        return;
    }
    let Some(Ok(captura)) = v.get("navegadorSenha").map(|c| serde_json::from_value::<Captura>(c.clone())) else { return };
    let Some(origem) = origem_de(fonte) else { return };
    if captura.usuario.len() > TAMANHO_MAXIMO || captura.senha.as_ref().is_some_and(|s| s.len() > TAMANHO_MAXIMO) {
        return;
    }
    let cofre = app.state::<Cofre>();
    let Some(senha) = captura.senha.filter(|s| !s.is_empty()) else {
        if !captura.usuario.is_empty() {
            cofre.usuarios.lock().unwrap().insert(aba_id.into(), (origem, captura.usuario));
        }
        return;
    };
    let usuario = if captura.usuario.is_empty() {
        let usuarios = cofre.usuarios.lock().unwrap();
        usuarios.get(aba_id).filter(|(o, _)| *o == origem).map(|(_, u)| u.clone()).unwrap_or_default()
    } else {
        captura.usuario
    };
    let Ok(a) = com_contas(app, false, |c| acao(c, &origem, &usuario, &senha)) else { return };
    if a == Acao::Nada {
        cofre.pendentes.lock().unwrap().remove(aba_id);
        return;
    }
    // So pergunta quando a pagina mostrar que o login passou (navegadorLoginOk): senha errada deixa
    // o campo de senha na tela e nao pergunta. Redigitou? a ultima senha substitui a pendente.
    let pendente = Pendente { origem, usuario, senha, atualizar: a == Acao::Atualizar, quando: Instant::now(), perguntou: false };
    cofre.pendentes.lock().unwrap().insert(aba_id.into(), pendente);
}

/// Login pendente vale por esse tempo: depois, sumir o campo de senha ja nao diz nada sobre ele
const LOGIN_VALE: Duration = Duration::from_secs(2 * 60);

/// A pagina nao tem mais campo de senha visivel depois do envio: o login passou. Vira o pedido
/// "Salvar?" uma vez so; a senha fica guardada ate a barra responder.
fn confirmar_login(pendentes: &mut HashMap<String, Pendente>, aba: &str, agora: Instant) -> Option<PedidoSalvar> {
    let p = pendentes.get_mut(aba)?;
    if agora.duration_since(p.quando) > LOGIN_VALE {
        pendentes.remove(aba);
        return None;
    }
    if p.perguntou {
        return None;
    }
    p.perguntou = true;
    Some(PedidoSalvar { id: aba.into(), origem: p.origem.clone(), usuario: p.usuario.clone(), atualizar: p.atualizar })
}

/// A pagina avisou que o usuario clicou num campo de login (Some) ou saiu dele (None).
fn campo(app: &AppHandle, aba_id: &str, fonte: &str, campo: Option<Campo>) {
    let Some(c) = campo else {
        if !app.state::<Cofre>().lista_com_foco.load(Ordering::Relaxed) {
            esconder_popup(app);
        }
        return;
    };
    // So a aba visivel, e nunca com video em tela cheia
    if TELA_CHEIA.load(Ordering::Relaxed) || app.state::<Estado>().escondidas.lock().unwrap().contains_key(aba_id) {
        return;
    }
    let Some(origem) = origem_de(fonte) else { return };
    let Ok(contas) = com_contas(app, false, |cs| cs.iter().filter(|x| x.origem == origem).map(Resumo::from).collect::<Vec<_>>()) else {
        return;
    };
    if contas.is_empty() {
        return esconder_popup(app);
    }
    let Some(janela) = app.get_window(JANELA) else { return };
    let (p, t) = area_da_aba(&janela, aba_id);
    let escala = janela.scale_factor().unwrap_or(1.0);
    let Some((x, y, l, h)) = posicao_popup(&c, escala, (p.x, p.y, t.width, t.height), contas.len()) else { return };
    let estado = EstadoPopup { aba: aba_id.into(), contas };
    *app.state::<Cofre>().popup.lock().unwrap() = estado.clone();
    // Criar webview dentro de um evento do WebView2 trava: vai para fora dele
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (pos, tam) = (LogicalPosition::new(x, y), LogicalSize::new(l, h));
        let popup = match app.get_webview(POPUP) {
            Some(p) => p,
            None => match janela.add_child(
                {
                    let b = WebviewBuilder::new(POPUP, WebviewUrl::App("popup-senha.html".into()))
                        .background_color(tauri::webview::Color(41, 42, 45, 255))
                        .browser_extensions_enabled(true); // igual as abas (mesma pasta do WebView2)
                    match crate::pasta_do_espaco(&app, crate::ESPACO_PADRAO) {
                        Ok(Some(p)) => b.data_directory(p), // so no teste (NAVEGADOR_PERFIL)
                        _ => b,
                    }
                },
                pos,
                tam,
            ) {
                Ok(p) => p,
                Err(_) => return,
            },
        };
        let _ = popup.set_position(pos);
        let _ = popup.set_size(tam);
        nativo::trazer_para_frente(&popup);
        let _ = popup.show();
        let _ = app.emit_to(POPUP, "popup-contas", estado);
    });
}

pub fn esconder_popup(app: &AppHandle) {
    let cofre = app.state::<Cofre>();
    cofre.lista_com_foco.store(false, Ordering::Relaxed);
    cofre.popup.lock().unwrap().aba.clear(); // nenhuma aba com a lista aberta
    if let Some(p) = app.get_webview(POPUP) {
        let _ = p.hide();
    }
}

/// Seta para baixo no campo de login com a lista aberta: o teclado passa para a lista
/// (setas escolhem, Enter preenche, Esc volta). A pagina nunca ve as contas.
fn entrar_na_lista(app: &AppHandle, aba_id: &str) {
    let cofre = app.state::<Cofre>();
    if cofre.popup.lock().unwrap().aba != aba_id {
        return; // lista fechada ou de outra aba
    }
    cofre.lista_com_foco.store(true, Ordering::Relaxed);
    // Mexer no foco dentro de um evento do WebView2 trava: vai para fora dele
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(p) = app.get_webview(POPUP) {
            let _ = p.set_focus();
            let _ = app.emit_to(POPUP, "popup-tecla", "baixo");
        }
    });
}

pub fn esquecer_aba(app: &AppHandle, aba_id: &str) {
    let cofre = app.state::<Cofre>();
    cofre.pendentes.lock().unwrap().remove(aba_id);
    cofre.usuarios.lock().unwrap().remove(aba_id);
}

fn origem_da_aba(app: &AppHandle, id: &str) -> Result<String, String> {
    let w = aba(app, id)?;
    origem_de(w.url().map_err(|e| e.to_string())?.as_str()).ok_or_else(|| "pagina sem senhas".into())
}

// ---------- comandos da barra ----------

#[tauri::command]
pub async fn contas_do_site(app: AppHandle, id: String) -> Result<Vec<Resumo>, String> {
    let Ok(origem) = origem_da_aba(&app, &id) else { return Ok(Vec::new()) };
    com_contas(&app, false, |c| c.iter().filter(|x| x.origem == origem).map(Resumo::from).collect())
}

#[tauri::command]
pub async fn preencher(app: AppHandle, id: String, conta: String) -> Result<(), String> {
    let origem = origem_da_aba(&app, &id)?;
    let script = com_contas(&app, false, |c| {
        c.iter().find(|x| x.id == conta && x.origem == origem).map(|x| script_preencher(&x.origem, &x.usuario, &x.senha))
    })?
    .ok_or("conta nao e deste site")?;
    let w = aba(&app, &id)?;
    if CONFIRMAR_PREENCHER.load(Ordering::Relaxed) {
        // A lista sai da frente da janela do Windows
        esconder_popup(&app);
        let janela = app.get_window(JANELA).ok_or("janela nao existe")?;
        if let Err(e) = verificar(&app, &janela, "preencher a senha").await {
            let _ = w.set_focus();
            return Err(e);
        }
        // A aba pode ter ido para outro site enquanto a janela do Windows estava aberta
        if origem_da_aba(&app, &id)? != origem {
            return Err("a página mudou".into());
        }
    }
    nativo::com_core(&w, move |core| unsafe {
        let _ = core.ExecuteScript(&HSTRING::from(script), &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))));
    });
    let _ = w.set_focus();
    esconder_popup(&app);
    Ok(())
}

/// Esc ou Tab na lista (voltar: o foco volta ao campo da pagina) ou clique fora dela.
#[tauri::command]
pub async fn sair_da_lista(app: AppHandle, id: String, voltar: bool) -> Result<(), String> {
    esconder_popup(&app);
    if voltar {
        aba(&app, &id)?.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A lista embaixo do campo pergunta o que mostrar quando acaba de carregar
#[tauri::command]
pub async fn popup_contas(app: AppHandle) -> EstadoPopup {
    app.state::<Cofre>().popup.lock().unwrap().clone()
}

#[tauri::command]
pub async fn salvar_pendente(app: AppHandle, id: String) -> Result<(), String> {
    let p = app.state::<Cofre>().pendentes.lock().unwrap().remove(&id).ok_or("nada para salvar")?;
    com_contas(&app, true, |c| gravar_conta(c, &p.origem, &p.usuario, &p.senha, agora()))
}

#[tauri::command]
pub async fn descartar_pendente(app: AppHandle, id: String) -> Result<(), String> {
    app.state::<Cofre>().pendentes.lock().unwrap().remove(&id);
    Ok(())
}

#[tauri::command]
pub async fn abrir_senhas(app: AppHandle) -> Result<(), String> {
    if let Some(j) = app.get_webview_window(JANELA_SENHAS) {
        let _ = j.unminimize();
        return j.set_focus().map_err(|e| e.to_string());
    }
    // Fundo antes da pagina pintar: o mesmo --fundo do pagina-historico.css em cada tema
    let claro = app.get_window(JANELA).and_then(|j| j.theme().ok()) == Some(tauri::Theme::Light);
    let mut janela = WebviewWindowBuilder::new(&app, JANELA_SENHAS, WebviewUrl::App("senhas.html".into()));
    if let Some(p) = crate::pasta_do_espaco(&app, crate::ESPACO_PADRAO)? {
        janela = janela.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    janela
        .browser_extensions_enabled(true) // igual as abas (mesma pasta do WebView2)
        .title("Senhas")
        .inner_size(860.0, 620.0)
        .min_inner_size(520.0, 360.0)
        .background_color(if claro {
            tauri::webview::Color(245, 245, 247, 255)
        } else {
            tauri::webview::Color(28, 28, 30, 255)
        })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

// ---------- comandos da janela Senhas ----------

#[tauri::command]
pub async fn listar_senhas(app: AppHandle) -> Result<Vec<Resumo>, String> {
    com_contas(&app, false, |c| {
        let mut v: Vec<Resumo> = c.iter().map(Resumo::from).collect();
        v.sort_by(|a, b| (&a.origem, &a.usuario).cmp(&(&b.origem, &b.usuario)));
        v
    })
}

#[tauri::command]
pub async fn revelar_senha(app: AppHandle, window: tauri::Window, id: String) -> Result<String, String> {
    verificar(&app, &window, "ver a senha salva").await?;
    com_contas(&app, false, |c| c.iter().find(|x| x.id == id).map(|x| x.senha.clone()))?.ok_or_else(|| "conta nao existe".into())
}

/// Sem id cria; com id altera (senha vazia mantem a atual).
#[tauri::command]
pub async fn salvar_conta(app: AppHandle, id: Option<String>, site: String, usuario: String, senha: String) -> Result<(), String> {
    let origem = origem_digitada(&site).ok_or("site invalido")?;
    com_contas(&app, true, |c| -> Result<(), String> {
        let Some(id) = id else {
            if senha.is_empty() {
                return Err("informe a senha".into());
            }
            gravar_conta(c, &origem, &usuario, &senha, agora());
            return Ok(());
        };
        let conta = c.iter_mut().find(|x| x.id == id).ok_or("conta nao existe")?;
        conta.origem = origem;
        conta.usuario = usuario;
        if !senha.is_empty() {
            conta.senha = senha;
        }
        conta.alterada = agora();
        Ok(())
    })?
}

#[tauri::command]
pub async fn excluir_conta(app: AppHandle, id: String) -> Result<(), String> {
    com_contas(&app, true, |c| c.retain(|x| x.id != id))
}

#[tauri::command]
pub async fn importar_csv(app: AppHandle, texto: String) -> Result<(usize, usize), String> {
    com_contas(&app, true, |c| importar_chrome(c, &texto, agora()))?
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn pergunta_so_quando_o_login_passa_e_uma_vez() {
        let t0 = Instant::now();
        let pendente = || Pendente {
            origem: "https://site.com".into(),
            usuario: "eu".into(),
            senha: "x".into(),
            atualizar: true,
            quando: t0,
            perguntou: false,
        };
        let mut p = HashMap::new();
        assert!(confirmar_login(&mut p, "aba-1", t0).is_none()); // nada enviado nessa aba

        p.insert("aba-1".to_string(), pendente());
        let pedido = confirmar_login(&mut p, "aba-1", t0 + Duration::from_secs(3)).expect("login passou");
        assert_eq!((pedido.id.as_str(), pedido.usuario.as_str(), pedido.atualizar), ("aba-1", "eu", true));
        assert!(confirmar_login(&mut p, "aba-1", t0 + Duration::from_secs(4)).is_none()); // outra pagina sem senha
        assert!(p.contains_key("aba-1"), "a senha fica ate a barra responder");
        assert!(confirmar_login(&mut p, "aba-2", t0).is_none());

        // Login enviado ha muito tempo: sumir o campo agora nao e esse login
        p.insert("aba-1".to_string(), pendente());
        assert!(confirmar_login(&mut p, "aba-1", t0 + LOGIN_VALE + Duration::from_secs(1)).is_none());
        assert!(!p.contains_key("aba-1"));
    }

    #[test]
    fn origem() {
        assert_eq!(origem_de("https://www.Site.com/login?x=1").as_deref(), Some("https://www.site.com"));
        assert_eq!(origem_de("http://intranet.exemplo:8088/app/").as_deref(), Some("http://intranet.exemplo:8088"));
        assert_eq!(origem_de("https://site.com:443/").as_deref(), Some("https://site.com"));
        assert_eq!(origem_de("android://abc@com.app/"), None);
        assert_eq!(origem_de("about:blank"), None);
        assert_eq!(origem_digitada("github.com").as_deref(), Some("https://github.com"));
        assert_eq!(origem_digitada("http://x.com/a").as_deref(), Some("http://x.com"));
    }

    #[test]
    fn csv() {
        let t = "\u{feff}name,url,username,password\r\na,\"https://x.com/\",\"o \"\"chefe\"\", 1\",\"sen,ha\nduas\"\r\nb,https://y.com,,p";
        assert_eq!(
            ler_csv(t),
            vec![
                vec!["name", "url", "username", "password"],
                vec!["a", "https://x.com/", "o \"chefe\", 1", "sen,ha\nduas"],
                vec!["b", "https://y.com", "", "p"],
            ]
        );
    }

    #[test]
    fn importar() {
        let mut c = Vec::new();
        gravar_conta(&mut c, "https://x.com", "eu", "velha", 1);
        let csv = "name,url,username,password,note\n\
                   x,https://x.com/login,eu,nova,\n\
                   y,https://y.com/,ele,s1,\n\
                   app,android://h@com.app/,ele,s2,\n\
                   z,https://z.com/,ele,,\n";
        assert_eq!(importar_chrome(&mut c, csv, 9), Ok((2, 2)));
        assert_eq!(c.len(), 2);
        assert_eq!((c[0].senha.as_str(), c[0].alterada), ("nova", 9));
        assert_eq!((c[1].origem.as_str(), c[1].usuario.as_str()), ("https://y.com", "ele"));
        assert!(importar_chrome(&mut c, "a,b\n1,2", 9).is_err());
    }

    #[test]
    fn decidir() {
        let mut c = Vec::new();
        gravar_conta(&mut c, "https://x.com", "eu", "s", 1);
        assert_eq!(acao(&c, "https://x.com", "eu", "s"), Acao::Nada);
        assert_eq!(acao(&c, "https://x.com", "eu", "t"), Acao::Atualizar);
        assert_eq!(acao(&c, "https://x.com", "ele", "s"), Acao::Salvar);
        assert_eq!(acao(&c, "http://x.com", "eu", "s"), Acao::Salvar);
    }

    #[test]
    fn script_escapa() {
        let s = script_preencher("https://x.com", "a\"b", "c\\d'</script>");
        assert!(s.ends_with(r#"("https://x.com", "a\"b", "c\\d'</script>")"#));
    }

    #[test]
    fn popup() {
        let c = |x, y, w, h, dpr| Campo { x, y, w, h, dpr };
        // embaixo do campo; zoom 125% na pagina com tela em 100% (px CSS * 1,25)
        assert_eq!(posicao_popup(&c(100.0, 200.0, 300.0, 30.0, 1.25), 1.0, (0.0, 82.0, 1280.0, 718.0), 1), Some((125.0, 371.5, 375.0, 85.0)));
        // campo estreito: a lista tem 280 de largura; encostado na direita nao sai da janela
        assert_eq!(posicao_popup(&c(1200.0, 10.0, 50.0, 20.0, 1.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 2).map(|p| (p.0, p.2)), Some((1000.0, 280.0)));
        // nao cabe embaixo: vai para cima do campo
        assert_eq!(posicao_popup(&c(0.0, 680.0, 300.0, 30.0, 1.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 1).map(|p| p.1), Some(675.0));
        // lixo da pagina
        // Na metade direita da tela dividida: a lista anda junto com a aba e nao passa dela
        assert_eq!(posicao_popup(&c(100.0, 200.0, 300.0, 30.0, 1.0), 1.0, (641.0, 82.0, 639.0, 718.0), 1).map(|p| (p.0, p.2)), Some((741.0, 300.0)));
        assert_eq!(posicao_popup(&c(600.0, 10.0, 50.0, 20.0, 1.0), 1.0, (641.0, 82.0, 639.0, 718.0), 1).map(|p| p.0), Some(1000.0));
        assert_eq!(posicao_popup(&c(f64::NAN, 0.0, 1.0, 1.0, 1.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 1), None);
        assert_eq!(posicao_popup(&c(0.0, 0.0, 1.0, 1.0, 0.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 1), None);
    }

    #[test]
    fn dpapi_ida_e_volta() {
        let cifrado = proteger(b"segredo").unwrap();
        assert!(!cifrado.windows(7).any(|j| j == b"segredo"));
        assert_eq!(abrir(&cifrado).unwrap(), b"segredo");
    }
}
