// Gerenciador de senhas. As contas ficam por origem (https://site:porta) num arquivo cifrado com
// DPAPI: so o mesmo usuario do Windows abre (a mesma protecao do Chrome no Windows).
// Quem ve o que:
// - a aba (site) so recebe a senha da propria origem, ao clicar em preencher;
// - a barra recebe usuario e site, nunca a senha;
// - a janela "Senhas" lista sem senha; mostrar/copiar pede o Windows Hello.
use crate::escuro::Ambiente;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use ring::rand::{SecureRandom, SystemRandom};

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

use crate::{aba, area_da_aba, janelas, nativo, Estado};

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

/// O cofre na memoria. `apagadas`: chave da conta (origem e usuario, `chave_da_conta`) -> quando
/// foi apagada (segundos), para a sincronizacao nao trazer de volta do outro computador uma conta
/// apagada aqui (sincronia.rs). No disco ficam em arquivos separados: senhas.dat continua so a
/// lista de contas, e uma versao anterior do Kestrel ainda abre o cofre.
#[derive(Clone, PartialEq, Debug, Default)]
pub struct Dados {
    pub contas: Vec<Conta>,
    pub apagadas: HashMap<String, u64>,
}

/// Apagada ha mais tempo que isso sai da lista: um computador parado esse tempo todo pode trazer
/// a conta de volta (o mesmo risco do Chrome)
const APAGADA_VALE: u64 = 180 * 24 * 3600;

pub fn chave_da_conta(origem: &str, usuario: &str) -> String {
    format!("{origem}\n{usuario}")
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
    contas: Mutex<Option<Dados>>,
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
    /// Aba -> senha forte oferecida no campo de cadastro (a mesma enquanto a aba nao usar)
    sugestoes: Mutex<HashMap<String, String>>,
    /// Aba -> senha forte que a pessoa usou (ja salva); o envio do cadastro so acerta o usuario
    geradas: Mutex<HashMap<String, Gerada>>,
    /// SHA-1 da senha -> quantas vezes apareceu em vazamentos (0 = nenhuma), desde que abriu
    vazamentos: Mutex<HashMap<String, u64>>,
}

struct Gerada {
    origem: String,
    senha: String,
    /// id da conta salva na hora em que a senha foi usada
    conta: String,
}

#[derive(Clone, Serialize, Default)]
pub struct EstadoPopup {
    aba: String,
    contas: Vec<Resumo>,
    /// Campo de cadastro (senha nova): a senha forte que a lista oferece
    sugestao: Option<String>,
    /// Campo de endereco (enderecos.rs): a lista mostra os enderecos salvos em vez das contas
    enderecos: Vec<crate::enderecos::Resumo>,
}

impl EstadoPopup {
    pub fn de_enderecos(aba: &str, enderecos: Vec<crate::enderecos::Resumo>) -> Self {
        EstadoPopup { aba: aba.into(), enderecos, ..Default::default() }
    }
}

/// Campo de login que a pagina avisou (px CSS da pagina, relativos a area visivel)
#[derive(Deserialize, Debug)]
pub struct Campo {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    dpr: f64,
    /// Campo de senha de cadastro ou de troca de senha: a lista oferece uma senha forte
    #[serde(default)]
    novo: bool,
    /// maxlength do campo (0 = sem limite)
    #[serde(default)]
    max: u32,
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
    // Lista (4 + 40 por linha + 4), botao (36 + 1 da linha) e a borda da janela (1 em cima e 1 embaixo)
    let altura = 8.0 + 40.0 * linhas.clamp(1, 5) as f64 + 37.0 + 2.0;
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

// ---------- senha forte (campo de cadastro) ----------

const MINUSCULAS: &[u8] = b"abcdefghijkmnopqrstuvwxyz"; // sem l
const MAIUSCULAS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ"; // sem I e O
const DIGITOS: &[u8] = b"23456789"; // sem 0 e 1
/// Um simbolo so: muitos sites pedem um, poucos recusam estes
const SIMBOLOS: &[u8] = b"-_.!@#";
const TAMANHO_SENHA: usize = 16;

/// Tamanho da senha para um campo com esse maxlength (0 = sem limite)
pub fn tamanho_para(max: u32) -> usize {
    if max == 0 { TAMANHO_SENHA } else { (max as usize).min(TAMANHO_SENHA) }
}

/// Uma letra minuscula, uma maiuscula, um digito e um simbolo (o que couber), o resto letras e
/// digitos, embaralhados. `sorteio(n)` devolve um numero de 0 a n-1.
fn gerar_com(tamanho: usize, sorteio: &mut impl FnMut(usize) -> usize) -> String {
    let alfanumericos = [MINUSCULAS, MAIUSCULAS, DIGITOS].concat();
    let mut s = Vec::with_capacity(tamanho);
    for classe in [MINUSCULAS, MAIUSCULAS, DIGITOS, SIMBOLOS] {
        if s.len() < tamanho {
            s.push(classe[sorteio(classe.len())]);
        }
    }
    while s.len() < tamanho {
        s.push(alfanumericos[sorteio(alfanumericos.len())]);
    }
    for i in (1..s.len()).rev() {
        s.swap(i, sorteio(i + 1));
    }
    String::from_utf8(s).unwrap_or_default()
}

/// Senha forte com o gerador de numeros do sistema (sem vies: sorteio por rejeicao)
pub fn gerar_senha(tamanho: usize) -> String {
    let rng = SystemRandom::new();
    let mut sorteio = |n: usize| loop {
        let mut b = [0u8; 4];
        if rng.fill(&mut b).is_err() {
            continue;
        }
        let v = u32::from_le_bytes(b);
        if v < u32::MAX - u32::MAX % n as u32 {
            return (v % n as u32) as usize;
        }
    };
    gerar_com(tamanho, &mut sorteio)
}

// ---------- saude das senhas ----------

/// Senhas (e bases de senha: "Flamengo@123" -> "flamengo") que todo ataque tenta primeiro
const COMUNS: &[&str] = &[
    "password", "senha", "qwerty", "abc", "abc123", "iloveyou", "admin", "welcome", "brasil", "flamengo", "corinthians",
    "palmeiras", "saopaulo", "vasco", "gremio", "mudar", "changeme", "letmein", "monkey", "dragon", "princess",
    "football", "futebol", "master", "sunshine", "teste", "test", "usuario", "user", "login", "mudar123", "123mudar",
    "senha123", "password123", "minhasenha", "jesus", "deus", "amor", "familia", "batman", "superman",
];

/// Curta, de um tipo de caractere so, sequencia de teclado ou senha comum
pub fn fraca(senha: &str) -> bool {
    let n = senha.chars().count();
    if n < 8 {
        return true;
    }
    let tipos = [
        senha.chars().any(|c| c.is_lowercase()),
        senha.chars().any(|c| c.is_uppercase()),
        senha.chars().any(|c| c.is_numeric()),
        senha.chars().any(|c| !c.is_alphanumeric()),
    ];
    if n < 12 && tipos.iter().filter(|t| **t).count() <= 1 {
        return true;
    }
    let m = senha.to_lowercase();
    let primeira = m.chars().next();
    if m.chars().all(|c| Some(c) == primeira) {
        return true;
    }
    for seq in ["01234567890", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl", "zxcvbnm"] {
        let ao_contrario: String = seq.chars().rev().collect();
        if seq.contains(&m) || ao_contrario.contains(&m) {
            return true;
        }
    }
    let sem_enfeite = |c: char| c.is_numeric() || !c.is_alphanumeric();
    let base = m.trim_end_matches(sem_enfeite).trim_start_matches(sem_enfeite);
    COMUNS.contains(&base) || COMUNS.contains(&m.as_str())
}

/// "https://www.site.com:8080" -> "site.com:8080": a mesma senha em www e sem www e um site so
fn site_da_origem(origem: &str) -> &str {
    let h = origem.split_once("://").map(|(_, r)| r).unwrap_or(origem);
    h.strip_prefix("www.").unwrap_or(h)
}

/// Conta (id) -> em quantos outros sites a mesma senha esta (so as que repetem)
pub fn repetidas(contas: &[Conta]) -> HashMap<String, usize> {
    let mut sites: HashMap<&str, HashSet<&str>> = HashMap::new();
    for c in contas {
        sites.entry(c.senha.as_str()).or_default().insert(site_da_origem(&c.origem));
    }
    contas
        .iter()
        .filter_map(|c| {
            let n = sites.get(c.senha.as_str()).map_or(0, |s| s.len());
            (n > 1).then(|| (c.id.clone(), n - 1))
        })
        .collect()
}

/// SHA-1 em hexadecimal maiusculo, como o Have I Been Pwned usa
pub fn sha1_hex(senha: &str) -> String {
    let d = ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, senha.as_bytes());
    d.as_ref().iter().map(|b| format!("{b:02X}")).collect()
}

/// Resposta do /range do Have I Been Pwned: "SUFIXO:VEZES" por linha. As linhas de enchimento
/// (Add-Padding) vem com 0 e ficam de fora.
pub fn ler_resposta_hibp(texto: &str) -> Vec<(String, u64)> {
    texto
        .lines()
        .filter_map(|l| {
            let (sufixo, vezes) = l.trim().split_once(':')?;
            let vezes = vezes.trim().parse::<u64>().ok()?;
            (vezes > 0 && sufixo.len() == 35).then(|| (sufixo.to_ascii_uppercase(), vezes))
        })
        .collect()
}

// ---------- exportar (CSV do Chrome) ----------

fn campo_csv(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) || s.starts_with(' ') || s.ends_with(' ') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.into()
    }
}

/// O mesmo formato do "Exportar senhas" do Chrome: Chrome, Edge, Firefox, Bitwarden e o proprio
/// Kestrel importam (name,url,username,password,note)
pub fn exportar_csv(contas: &[Conta]) -> String {
    let mut ordem: Vec<&Conta> = contas.iter().collect();
    ordem.sort_by(|a, b| (&a.origem, &a.usuario).cmp(&(&b.origem, &b.usuario)));
    let mut s = String::from("name,url,username,password,note\n");
    for c in ordem {
        let nome = c.origem.split_once("://").map(|(_, r)| r).unwrap_or(&c.origem);
        s += &format!("{},{},{},{},\n", campo_csv(nome), campo_csv(&format!("{}/", c.origem)), campo_csv(&c.usuario), campo_csv(&c.senha));
    }
    s
}

// ---------- sincronizacao (sincronia.rs) ----------

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct ContaSync {
    pub origem: String,
    pub usuario: String,
    pub senha: String,
    pub alterada: u64,
}

/// As senhas no arquivo de um computador na pasta de sincronizacao (BTreeMap: o mesmo conteudo
/// da sempre o mesmo JSON, e o arquivo so e gravado de novo quando muda)
#[derive(Clone, Serialize, Deserialize, Debug, Default, PartialEq)]
pub struct SenhasSync {
    pub contas: Vec<ContaSync>,
    #[serde(default)]
    pub apagadas: BTreeMap<String, u64>,
}

/// Conta apagada que voltou a existir depois (mesmo site e usuario) nao conta mais como apagada;
/// apagada velha sai
fn arrumar_apagadas(d: &mut Dados, agora: u64) {
    let vivas: HashMap<String, u64> = d.contas.iter().map(|c| (chave_da_conta(&c.origem, &c.usuario), c.alterada)).collect();
    d.apagadas.retain(|k, t| vivas.get(k).is_none_or(|a| *a < *t) && agora.saturating_sub(*t) < APAGADA_VALE);
}

/// Junta as senhas de outro computador: por site e usuario vale a mudanca mais nova (a conta ou
/// a exclusao). Devolve se mudou algo aqui.
pub fn juntar_senhas(d: &mut Dados, r: &SenhasSync, agora: u64) -> bool {
    let antes = d.clone();
    for (k, t) in &r.apagadas {
        if agora.saturating_sub(*t) >= APAGADA_VALE {
            continue;
        }
        let tinha = d.contas.len();
        d.contas.retain(|c| !(chave_da_conta(&c.origem, &c.usuario) == *k && c.alterada < *t));
        let removeu = d.contas.len() < tinha;
        let vale = d.contas.iter().all(|c| chave_da_conta(&c.origem, &c.usuario) != *k);
        if removeu || vale {
            let e = d.apagadas.entry(k.clone()).or_insert(0);
            *e = (*e).max(*t);
        }
    }
    for rc in &r.contas {
        let k = chave_da_conta(&rc.origem, &rc.usuario);
        if d.apagadas.get(&k).is_some_and(|t| *t > rc.alterada) || origem_de(&rc.origem).as_deref() != Some(rc.origem.as_str()) {
            continue;
        }
        match d.contas.iter_mut().find(|c| c.origem == rc.origem && c.usuario == rc.usuario) {
            Some(c) => {
                if rc.alterada > c.alterada {
                    c.senha = rc.senha.clone();
                    c.alterada = rc.alterada;
                }
            }
            None => d.contas.push(Conta {
                id: novo_id(),
                origem: rc.origem.clone(),
                usuario: rc.usuario.clone(),
                senha: rc.senha.clone(),
                alterada: rc.alterada,
            }),
        }
    }
    arrumar_apagadas(d, agora);
    *d != antes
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
  // Campo de senha de cadastro ou de senha nova (vazio): o navegador oferece uma senha forte
  const cadastro = (e) => {
    if (e.type !== "password" || e.value || e.readOnly || e.disabled) return false;
    const ac = String(e.autocomplete || "").toLowerCase();
    if (ac.includes("current-password")) return false;
    if (ac.includes("new-password")) return true;
    const senhas = [...(e.form || document).querySelectorAll("input[type=password]")].filter(naTela);
    if (senhas.length === 2) return true; // senha e confirmar
    if (senhas.length === 3) return e !== senhas[0]; // atual, nova e confirmar
    const texto = (e.name + " " + e.id + " " + (e.placeholder || "") + " " + (e.getAttribute("aria-label") || "")).toLowerCase();
    if (/new|nova|novo|confirm|repe|cadastr|regist|signup|sign_up|criar|create/.test(texto)) return true;
    const onde = (e.form ? (e.form.getAttribute("action") || "") + " " + e.form.id + " " + e.form.className : "") + " " + location.pathname + location.search;
    return /sign.?up|regist|cadastr|criar.?conta|create.?account|join|nova.?conta|new.?account|novo.?usuario|inscri/i.test(onde);
  };
  let aberto = false, tab = 0;
  const mostrar = (e) => {
    const r = e.getBoundingClientRect();
    aberto = true;
    enviarCampo({ x: r.left, y: r.top, w: r.width, h: r.height, dpr: devicePixelRatio, novo: cadastro(e), max: e.maxLength > 0 ? e.maxLength : 0 });
  };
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

pub(crate) fn arquivo(app: &AppHandle) -> Result<PathBuf, String> {
    // So no build de teste: cofre separado, para testar sem tocar no cofre de verdade
    #[cfg(debug_assertions)]
    if let Some(p) = std::env::var_os("NAVEGADOR_COFRE") {
        return Ok(PathBuf::from(p));
    }
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("senhas.dat"))
}

/// As contas apagadas (sincronizacao), ao lado do cofre, tambem com DPAPI (tem site e usuario)
fn arquivo_apagadas(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(arquivo(app)?.with_extension("apagadas"))
}

pub(crate) fn gravar_cifrado(caminho: &std::path::Path, json: &[u8]) -> Result<(), String> {
    let cifrado = proteger(json)?;
    let temporario = caminho.with_extension("tmp");
    std::fs::write(&temporario, cifrado).map_err(|e| e.to_string())?;
    std::fs::rename(&temporario, caminho).map_err(|e| e.to_string())
}

/// Mexe nas contas com o cofre trancado. Se o arquivo existe e nao abre, devolve erro e nao
/// grava nada (nunca troca um cofre ilegivel por um vazio).
fn com_contas<R>(app: &AppHandle, gravar: bool, f: impl FnOnce(&mut Vec<Conta>) -> R) -> Result<R, String> {
    com_cofre(app, |d| (f(&mut d.contas), gravar))
}

/// Mexe no cofre inteiro (contas e apagadas). `f` devolve o resultado e se grava.
pub fn com_cofre<R>(app: &AppHandle, f: impl FnOnce(&mut Dados) -> (R, bool)) -> Result<R, String> {
    let cofre = app.state::<Cofre>();
    let mut guarda = cofre.contas.lock().unwrap();
    if guarda.is_none() {
        let caminho = arquivo(app)?;
        let contas = match std::fs::read(&caminho) {
            Ok(cifrado) => serde_json::from_slice(&abrir(&cifrado)?).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.to_string()),
        };
        // Sem o arquivo das apagadas (ou ilegivel): so a sincronizacao perde a memoria delas
        let apagadas = std::fs::read(arquivo_apagadas(app)?)
            .ok()
            .and_then(|c| abrir(&c).ok())
            .and_then(|j| serde_json::from_slice(&j).ok())
            .unwrap_or_default();
        *guarda = Some(Dados { contas, apagadas });
    }
    let dados = guarda.as_mut().unwrap();
    let (r, gravar) = f(dados);
    if gravar {
        arrumar_apagadas(dados, agora());
        let caminho = arquivo(app)?;
        std::fs::create_dir_all(caminho.parent().unwrap()).map_err(|e| e.to_string())?;
        gravar_cifrado(&caminho, &serde_json::to_vec(&dados.contas).map_err(|e| e.to_string())?)?;
        let caminho_apagadas = arquivo_apagadas(app)?;
        if dados.apagadas.is_empty() {
            let _ = std::fs::remove_file(&caminho_apagadas);
        } else {
            gravar_cifrado(&caminho_apagadas, &serde_json::to_vec(&dados.apagadas).map_err(|e| e.to_string())?)?;
        }
        drop(guarda);
        crate::sincronia::senhas_mudaram(app);
    }
    Ok(r)
}

/// As senhas para o arquivo deste computador na pasta de sincronizacao
pub fn para_sincronia(app: &AppHandle) -> Result<SenhasSync, String> {
    com_cofre(app, |d| {
        let contas = d
            .contas
            .iter()
            .map(|c| ContaSync { origem: c.origem.clone(), usuario: c.usuario.clone(), senha: c.senha.clone(), alterada: c.alterada })
            .collect();
        (SenhasSync { contas, apagadas: d.apagadas.iter().map(|(k, t)| (k.clone(), *t)).collect() }, false)
    })
}

/// Senhas de outro computador: junta e grava se mudou algo
pub fn juntar_da_sincronia(app: &AppHandle, r: &SenhasSync) -> Result<bool, String> {
    com_cofre(app, |d| {
        let mudou = juntar_senhas(d, r, agora());
        (mudou, mudou)
    })
}

// ---------- Windows Hello ----------

/// Confirma que e o dono do Windows antes de mostrar ou preencher uma senha, como o Chrome:
/// Windows Hello (PIN/digital) se estiver configurado, senao a senha do Windows. Vale por alguns
/// minutos. `para`: o que vai acontecer ("ver a senha salva").
pub async fn verificar(app: &AppHandle, janela: &tauri::Window, para: &'static str) -> Result<(), String> {
    // So no build de teste (com o cofre de teste): sem a janela do Windows, para testar sozinho
    #[cfg(debug_assertions)]
    if std::env::var_os("NAVEGADOR_COFRE").is_some() && std::env::var_os("NAVEGADOR_SEM_VERIFICAR").is_some() {
        return Ok(());
    }
    if let Some(t) = *app.state::<Cofre>().verificado.lock().unwrap() {
        if t.elapsed() < VERIFICACAO_VALE {
            return Ok(());
        }
    }
    let hwnd = janela.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let tem_hello = tauri::async_runtime::spawn_blocking(|| {
        UserConsentVerifier::CheckAvailabilityAsync()
            .and_then(|op| op.join())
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
        op.join().map_err(|e| e.to_string())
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
    /// Senha forte usada no cadastro: ja foi salva, a barra so avisa
    salva: bool,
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
            janelas::emitir_na_aba(app, aba_id, "senha-capturada", p);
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
    // Senha forte que a pessoa usou no cadastro: ja esta salva, o envio so acerta o usuario
    if acertar_gerada(app, aba_id, &origem, &usuario, &senha) {
        cofre.pendentes.lock().unwrap().remove(aba_id);
        return;
    }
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

/// O cadastro com a senha forte foi enviado: a conta salva na hora de usar a senha fica com o
/// usuario enviado (o campo pode ter sido preenchido depois da senha). false = nao e a senha gerada.
fn acertar_gerada(app: &AppHandle, aba_id: &str, origem: &str, usuario: &str, senha: &str) -> bool {
    let cofre = app.state::<Cofre>();
    let conta = match cofre.geradas.lock().unwrap().get(aba_id) {
        Some(g) if g.origem == origem && g.senha == senha => g.conta.clone(),
        _ => return false,
    };
    let nova = com_cofre(app, |d| {
        let Some(i) = d.contas.iter().position(|c| c.id == conta) else {
            // A pessoa apagou a conta nas Senhas entre usar a senha e enviar: salva de novo
            gravar_conta(&mut d.contas, origem, usuario, senha, agora());
            return (None, true);
        };
        if usuario.is_empty() || d.contas[i].usuario == usuario {
            return (None, false);
        }
        let antiga = chave_da_conta(&d.contas[i].origem, &d.contas[i].usuario);
        let quando = agora();
        let nova = match d.contas.iter().position(|c| c.origem == origem && c.usuario == usuario) {
            Some(j) => {
                d.contas[j].senha = senha.into();
                d.contas[j].alterada = quando;
                let id = d.contas[j].id.clone();
                d.contas.remove(i);
                id
            }
            None => {
                d.contas[i].usuario = usuario.into();
                d.contas[i].alterada = quando;
                conta.clone()
            }
        };
        d.apagadas.insert(antiga, quando);
        (Some(nova), true)
    });
    if let Ok(Some(id)) = nova {
        if let Some(g) = cofre.geradas.lock().unwrap().get_mut(aba_id) {
            g.conta = id;
        }
    }
    true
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
    Some(PedidoSalvar { id: aba.into(), origem: p.origem.clone(), usuario: p.usuario.clone(), atualizar: p.atualizar, salva: false })
}

/// A pagina avisou que o usuario clicou num campo de login (Some) ou saiu dele (None).
/// O campo da pagina perdeu o foco: a lista some, menos se o foco foi para ela (seta para baixo)
pub fn campo_saiu(app: &AppHandle) {
    if !app.state::<Cofre>().lista_com_foco.load(Ordering::Relaxed) {
        esconder_popup(app);
    }
}

fn campo(app: &AppHandle, aba_id: &str, fonte: &str, campo: Option<Campo>) {
    let Some(c) = campo else { return campo_saiu(app) };
    let Some(origem) = origem_de(fonte) else { return };
    // Campo de senha de cadastro: a lista oferece uma senha forte (a mesma ate a aba usar)
    let (contas, sugestao) = if c.novo {
        let tamanho = tamanho_para(c.max);
        let cofre = app.state::<Cofre>();
        let mut sugestoes = cofre.sugestoes.lock().unwrap();
        let s = sugestoes.entry(aba_id.into()).or_insert_with(|| gerar_senha(tamanho));
        if s.chars().count() != tamanho {
            *s = gerar_senha(tamanho);
        }
        (Vec::new(), Some(s.clone()))
    } else {
        let Ok(contas) = com_contas(app, false, |cs| cs.iter().filter(|x| x.origem == origem).map(Resumo::from).collect::<Vec<_>>()) else {
            return;
        };
        if contas.is_empty() {
            return esconder_popup(app);
        }
        (contas, None)
    };
    mostrar_lista(app, aba_id, &c, EstadoPopup { aba: aba_id.into(), contas, sugestao, enderecos: Vec::new() });
}

/// Mostra a lista embaixo do campo (contas, senha sugerida ou enderecos)
pub fn mostrar_lista(app: &AppHandle, aba_id: &str, c: &Campo, estado: EstadoPopup) {
    // So a aba visivel, e nunca com video em tela cheia
    if janelas::em_tela_cheia(app, aba_id) || app.state::<Estado>().escondidas.lock().unwrap().contains_key(aba_id) {
        return;
    }
    let Some(janela) = janelas::janela_da_aba(app, aba_id) else { return };
    let (p, t) = area_da_aba(&janela, aba_id);
    let escala = janela.scale_factor().unwrap_or(1.0);
    let linhas = if estado.sugestao.is_some() { 1 } else { estado.contas.len() + estado.enderecos.len() };
    let Some((x, y, l, h)) = posicao_popup(c, escala, (p.x, p.y, t.width, t.height), linhas.max(1)) else { return };
    // Endereco e mais largo: o detalhe tem rua, bairro, cidade e CEP
    let l = if estado.enderecos.is_empty() { l } else { l.max(360.0).min(t.width) };
    let x = x.min(p.x + (t.width - l).max(0.0));
    *app.state::<Cofre>().popup.lock().unwrap() = estado.clone();
    // Criar webview dentro de um evento do WebView2 trava: vai para fora dele
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (pos, tam) = (LogicalPosition::new(x, y), LogicalSize::new(l, h));
        let popup = match app.get_webview(POPUP) {
            // Aberta antes noutra janela: vem para a da aba
            Some(p) if p.window().label() != janela.label() => match p.reparent(&janela) {
                Ok(()) => p,
                Err(_) => return,
            },
            Some(p) => p,
            None => match janela.add_child(
                {
                    let b = WebviewBuilder::new(POPUP, WebviewUrl::App("popup-senha.html".into()))
                        .background_color(tauri::webview::Color(41, 42, 45, 255))
                        // Sem foco: criada com foco, o campo da pagina perdia o foco e pedia para
                        // fechar a lista na primeira vez que ela aparecia
                        .focused(false)
                        .ambiente(); // igual as abas (mesma pasta do WebView2)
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
        crate::por_em(&popup, pos, tam);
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
    cofre.sugestoes.lock().unwrap().remove(aba_id);
    cofre.geradas.lock().unwrap().remove(aba_id);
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
        let janela = w.window();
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

/// Poe a senha forte no campo de cadastro (e no "confirmar senha") e devolve o usuario que ja
/// esta no formulario. null = a aba mudou de site ou nao tem mais campo de senha.
const USAR_GERADA: &str = r#"(origem, senha) => {
  if (location.origin !== origem) return null;
  const visivel = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const por = (e, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    e.focus();
    set.call(e, v);
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const a = document.activeElement;
  const s = a instanceof HTMLInputElement && a.type === "password" ? a : [...document.querySelectorAll("input[type=password]")].find((e) => visivel(e) && !e.value);
  if (!s) return null;
  const raiz = s.form || document;
  const todas = [...raiz.querySelectorAll("input[type=password]")].filter(visivel);
  const atual = (e) => /current-password/i.test(e.autocomplete) || (todas.length >= 3 && e === todas[0]);
  for (const e of todas) if (e !== s && !atual(e) && !e.value) por(e, senha);
  por(s, senha);
  let usuario = "";
  for (const c of raiz.querySelectorAll("input"))
    if (/^(text|email|tel)$/.test(c.type) && c.value && visivel(c) && c.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) usuario = c.value;
  return usuario;
}"#;

/// Clicou em "Usar senha forte" na lista embaixo do campo de cadastro. A senha vai para a pagina
/// e ja fica salva (como no Chrome: a pessoa nao precisa decorar nem lembrar de salvar). Se o
/// site ja tem essa conta salva (troca de senha), so salva depois que o site aceitar, pelo
/// "Atualizar a senha?" de sempre: se a troca falhar, a senha antiga continua la.
#[tauri::command]
pub async fn usar_senha_forte(app: AppHandle, id: String) -> Result<(), String> {
    let senha = {
        let cofre = app.state::<Cofre>();
        let p = cofre.popup.lock().unwrap();
        if p.aba != id {
            return Err("a lista é de outra aba".into());
        }
        p.sugestao.clone().ok_or("sem senha sugerida")?
    };
    let origem = origem_da_aba(&app, &id)?;
    let w = aba(&app, &id)?;
    let j = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into());
    let js = HSTRING::from(format!("({USAR_GERADA})({}, {})", j(&origem), j(&senha)));
    let (tx, rx) = std::sync::mpsc::channel();
    nativo::com_core(&w, move |core| {
        let tx2 = tx.clone();
        let feito = ExecuteScriptCompletedHandler::create(Box::new(move |_, json| {
            let _ = tx2.send(json);
            Ok(())
        }));
        if unsafe { core.ExecuteScript(&js, &feito) }.is_err() {
            let _ = tx.send(String::new());
        }
    });
    let _ = w.set_focus();
    esconder_popup(&app);
    let json = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "a página não respondeu".to_string())?;
    let Some(usuario) = serde_json::from_str::<Option<String>>(&json).ok().flatten() else { return Ok(()) };
    let cofre = app.state::<Cofre>();
    cofre.sugestoes.lock().unwrap().remove(&id);
    let conta = com_cofre(&app, |d| {
        if d.contas.iter().any(|c| c.origem == origem && c.usuario == usuario) {
            return (None, false);
        }
        gravar_conta(&mut d.contas, &origem, &usuario, &senha, agora());
        (d.contas.last().map(|c| c.id.clone()), true)
    })?;
    let Some(conta) = conta else { return Ok(()) };
    cofre.geradas.lock().unwrap().insert(id.clone(), Gerada { origem: origem.clone(), senha, conta });
    janelas::emitir_na_aba(&app, &id.clone(), "senha-capturada", PedidoSalvar { id, origem, usuario, atualizar: false, salva: true });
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
    let claro = janelas::principal(&app).and_then(|j| j.theme().ok()) == Some(tauri::Theme::Light);
    let mut janela = WebviewWindowBuilder::new(&app, JANELA_SENHAS, WebviewUrl::App("senhas.html".into()));
    if let Some(p) = crate::pasta_do_espaco(&app, crate::ESPACO_PADRAO)? {
        janela = janela.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    janela
        .ambiente() // igual as abas (mesma pasta do WebView2)
        .title("Senhas")
        .theme(crate::tema_da_janela())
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
    // Mudou o site ou o usuario: a conta antiga conta como apagada (sincronizacao)
    let mut antiga = None;
    com_contas(&app, true, |c| -> Result<(), String> {
        let Some(id) = id else {
            if senha.is_empty() {
                return Err("informe a senha".into());
            }
            gravar_conta(c, &origem, &usuario, &senha, agora());
            return Ok(());
        };
        let conta = c.iter_mut().find(|x| x.id == id).ok_or("conta nao existe")?;
        if conta.origem != origem || conta.usuario != usuario {
            antiga = Some(chave_da_conta(&conta.origem, &conta.usuario));
        }
        conta.origem = origem;
        conta.usuario = usuario;
        if !senha.is_empty() {
            conta.senha = senha;
        }
        conta.alterada = agora();
        Ok(())
    })??;
    if let Some(k) = antiga {
        com_cofre(&app, |d| {
            d.apagadas.insert(k, agora());
            ((), true)
        })?;
    }
    Ok(())
}

#[tauri::command]
pub async fn excluir_conta(app: AppHandle, id: String) -> Result<(), String> {
    com_cofre(&app, |d| {
        if let Some(c) = d.contas.iter().find(|x| x.id == id) {
            d.apagadas.insert(chave_da_conta(&c.origem, &c.usuario), agora());
        }
        d.contas.retain(|x| x.id != id);
        ((), true)
    })
}

#[tauri::command]
pub async fn importar_csv(app: AppHandle, texto: String) -> Result<(usize, usize), String> {
    com_contas(&app, true, |c| importar_chrome(c, &texto, agora()))?
}

/// O que a janela Senhas mostra de cada conta na verificacao (nunca a senha)
#[derive(Serialize)]
pub struct Saude {
    id: String,
    fraca: bool,
    /// Em quantos outros sites a mesma senha esta
    repetida: usize,
    /// Vezes que a senha apareceu em vazamentos; None = ainda nao verificada desde que abriu
    vazada: Option<u64>,
}

fn saude(app: &AppHandle) -> Result<Vec<Saude>, String> {
    let vazamentos = app.state::<Cofre>().vazamentos.lock().unwrap().clone();
    com_contas(app, false, |c| {
        let rep = repetidas(c);
        c.iter()
            .map(|x| Saude {
                id: x.id.clone(),
                fraca: fraca(&x.senha),
                repetida: rep.get(&x.id).copied().unwrap_or(0),
                vazada: vazamentos.get(&sha1_hex(&x.senha)).copied(),
            })
            .collect()
    })
}

/// Fracas e repetidas: so conta, aqui mesmo
#[tauri::command]
pub async fn saude_das_senhas(app: AppHandle) -> Result<Vec<Saude>, String> {
    saude(&app)
}

const HIBP: &str = "https://api.pwnedpasswords.com/range/";

/// Procura as senhas nos vazamentos conhecidos (Have I Been Pwned). A senha nunca sai do
/// computador: vai so o comeco (5 de 40 caracteres) do SHA-1 dela, e o servico devolve todos os
/// resumos que comecam assim, com enchimento para o tamanho da resposta nao dizer nada. A
/// comparacao e feita aqui.
#[tauri::command]
pub async fn verificar_vazamentos(app: AppHandle) -> Result<Vec<Saude>, String> {
    let resumos: HashSet<String> = com_contas(&app, false, |c| c.iter().map(|x| sha1_hex(&x.senha)).collect())?;
    let prefixos: HashSet<String> = resumos.iter().map(|h| h[..5].to_string()).collect();
    let (cliente, _) = crate::loja::cliente()?;
    let vez = Arc::new(tokio::sync::Semaphore::new(6));
    let mut tarefas = Vec::new();
    for p in prefixos {
        let (cliente, vez) = (cliente.clone(), vez.clone());
        tarefas.push(tauri::async_runtime::spawn(async move {
            let _vez = vez.acquire_owned().await;
            let r = cliente
                .get(format!("{HIBP}{p}"))
                .header("Add-Padding", "true")
                .send()
                .await
                .map_err(|e| format!("não deu para falar com o Have I Been Pwned: {e}"))?;
            if !r.status().is_success() {
                return Err(format!("o Have I Been Pwned respondeu {}", r.status()));
            }
            let texto = r.text().await.map_err(|e| e.to_string())?;
            Ok::<_, String>((p, texto))
        }));
    }
    let mut achados = HashMap::new();
    for t in tarefas {
        let (p, texto) = t.await.map_err(|e| e.to_string())??;
        for (sufixo, vezes) in ler_resposta_hibp(&texto) {
            achados.insert(format!("{p}{sufixo}"), vezes);
        }
    }
    {
        let cofre = app.state::<Cofre>();
        let mut v = cofre.vazamentos.lock().unwrap();
        for h in &resumos {
            v.insert(h.clone(), achados.get(h).copied().unwrap_or(0));
        }
    }
    saude(&app)
}

/// Exporta todas as senhas para um CSV nos Downloads (para levar a outro navegador). Pede o
/// Windows Hello como mostrar e copiar. `dia`: a data de hoje no relogio da pessoa (AAAA-MM-DD),
/// para o nome do arquivo. Devolve quantas e onde ficou.
#[tauri::command]
pub async fn exportar_senhas(app: AppHandle, window: tauri::Window, dia: String) -> Result<(usize, String), String> {
    if dia.len() != 10 || !dia.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("data inválida".into());
    }
    if com_contas(&app, false, |c| c.is_empty())? {
        return Err("Não há senhas para exportar.".into());
    }
    verificar(&app, &window, "exportar as senhas").await?;
    let (n, csv) = com_contas(&app, false, |c| (c.len(), exportar_csv(c)))?;
    let pasta = app.path().download_dir().map_err(|e| e.to_string())?;
    let mut caminho = pasta.join(format!("Senhas do Kestrel {dia}.csv"));
    let mut i = 2;
    while caminho.exists() {
        caminho = pasta.join(format!("Senhas do Kestrel {dia} ({i}).csv"));
        i += 1;
    }
    std::fs::write(&caminho, csv).map_err(|e| format!("não deu para gravar o arquivo: {e}"))?;
    Ok((n, caminho.display().to_string()))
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
        let c = |x, y, w, h, dpr| Campo { x, y, w, h, dpr, novo: false, max: 0 };
        // embaixo do campo; zoom 125% na pagina com tela em 100% (px CSS * 1,25)
        assert_eq!(posicao_popup(&c(100.0, 200.0, 300.0, 30.0, 1.25), 1.0, (0.0, 82.0, 1280.0, 718.0), 1), Some((125.0, 371.5, 375.0, 87.0)));
        // campo estreito: a lista tem 280 de largura; encostado na direita nao sai da janela
        assert_eq!(posicao_popup(&c(1200.0, 10.0, 50.0, 20.0, 1.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 2).map(|p| (p.0, p.2)), Some((1000.0, 280.0)));
        // nao cabe embaixo: vai para cima do campo
        assert_eq!(posicao_popup(&c(0.0, 680.0, 300.0, 30.0, 1.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 1).map(|p| p.1), Some(673.0));
        // lixo da pagina
        // Na metade direita da tela dividida: a lista anda junto com a aba e nao passa dela
        assert_eq!(posicao_popup(&c(100.0, 200.0, 300.0, 30.0, 1.0), 1.0, (641.0, 82.0, 639.0, 718.0), 1).map(|p| (p.0, p.2)), Some((741.0, 300.0)));
        assert_eq!(posicao_popup(&c(600.0, 10.0, 50.0, 20.0, 1.0), 1.0, (641.0, 82.0, 639.0, 718.0), 1).map(|p| p.0), Some(1000.0));
        assert_eq!(posicao_popup(&c(f64::NAN, 0.0, 1.0, 1.0, 1.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 1), None);
        assert_eq!(posicao_popup(&c(0.0, 0.0, 1.0, 1.0, 0.0), 1.0, (0.0, 82.0, 1280.0, 718.0), 1), None);
    }

    #[test]
    fn senha_forte() {
        let tipos = |s: &str| {
            (
                s.bytes().any(|b| MINUSCULAS.contains(&b)),
                s.bytes().any(|b| MAIUSCULAS.contains(&b)),
                s.bytes().any(|b| DIGITOS.contains(&b)),
                s.bytes().filter(|b| SIMBOLOS.contains(b)).count(),
            )
        };
        for _ in 0..200 {
            let s = gerar_senha(16);
            assert_eq!(s.len(), 16);
            assert_eq!(tipos(&s), (true, true, true, 1), "{s}");
            assert!(!s.contains(['l', 'I', 'O', '0', '1']));
            assert!(!fraca(&s));
        }
        assert_ne!(gerar_senha(16), gerar_senha(16));
        // Sempre o primeiro: o resultado e previsivel e tem um de cada
        let s = gerar_com(6, &mut |_| 0);
        assert_eq!(s.len(), 6);
        assert_eq!(gerar_com(3, &mut |_| 0).len(), 3);
        assert_eq!((tamanho_para(0), tamanho_para(12), tamanho_para(64)), (16, 12, 16));
    }

    #[test]
    fn senha_fraca() {
        for s in ["123456", "12345678901", "abcdefghij", "senha123", "Flamengo@123", "aaaaaaaaaaaa", "qwertyuiop", "9876543210", "PASSWORD", "Brasil2024"] {
            assert!(fraca(s), "{s} devia ser fraca");
        }
        for s in ["cavalo-correto-bateria", "mK7q-Xr2pTzw9Ln4", "Uva8!Pera", "minha casa amarela 77"] {
            assert!(!fraca(s), "{s} nao devia ser fraca");
        }
    }

    #[test]
    fn senha_repetida() {
        let mut c = Vec::new();
        gravar_conta(&mut c, "https://a.com", "eu", "igual", 1);
        gravar_conta(&mut c, "https://www.a.com", "eu", "igual", 1); // o mesmo site
        gravar_conta(&mut c, "https://b.com", "eu", "igual", 1);
        gravar_conta(&mut c, "https://c.com", "eu", "igual", 1);
        gravar_conta(&mut c, "https://d.com", "eu", "unica", 1);
        let r = repetidas(&c);
        assert_eq!(r.get(&c[0].id), Some(&2)); // b.com e c.com
        assert_eq!(r.get(&c[2].id), Some(&2));
        assert_eq!(r.get(&c[4].id), None);
    }

    #[test]
    fn vazamentos() {
        assert_eq!(sha1_hex("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
        let resposta = "1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\n0018A45C4D1DEF81644B54AB7F969B88D65:0\r\nlixo\r\n00D4F6E8FA6EECAD2A3AA415EEC418D38EC:2\r\n";
        assert_eq!(
            ler_resposta_hibp(resposta),
            vec![("1E4C9B93F3F0682250B6CF8331B7EE68FD8".to_string(), 9545824), ("00D4F6E8FA6EECAD2A3AA415EEC418D38EC".to_string(), 2)]
        );
    }

    #[test]
    fn exportar_e_importar_de_volta() {
        let mut c = Vec::new();
        gravar_conta(&mut c, "https://x.com", "o \"chefe\", 1", "sen,ha\nduas", 1);
        gravar_conta(&mut c, "http://intranet:8080", "", " espaco ", 1);
        let csv = exportar_csv(&c);
        assert!(csv.starts_with("name,url,username,password,note\n"));
        assert!(csv.contains("intranet:8080,http://intranet:8080/,,\" espaco \",\n"));
        let mut de_volta = Vec::new();
        assert_eq!(importar_chrome(&mut de_volta, &csv, 1), Ok((2, 0)));
        de_volta.sort_by(|a, b| a.origem.cmp(&b.origem));
        c.sort_by(|a, b| a.origem.cmp(&b.origem));
        let sem_id = |v: &[Conta]| v.iter().map(|x| (x.origem.clone(), x.usuario.clone(), x.senha.clone())).collect::<Vec<_>>();
        assert_eq!(sem_id(&de_volta), sem_id(&c));
    }

    #[test]
    fn juntar_da_sincronia() {
        let conta = |origem: &str, usuario: &str, senha: &str, alterada| ContaSync { origem: origem.into(), usuario: usuario.into(), senha: senha.into(), alterada };
        let agora = 1_000_000;
        let mut d = Dados::default();
        gravar_conta(&mut d.contas, "https://a.com", "eu", "velha", 100);
        gravar_conta(&mut d.contas, "https://b.com", "eu", "nova-aqui", 300);
        gravar_conta(&mut d.contas, "https://c.com", "eu", "x", 100);
        let mut r = SenhasSync {
            contas: vec![
                conta("https://a.com", "eu", "nova-la", 200),   // mais nova la: vem
                conta("https://b.com", "eu", "velha-la", 200),  // mais velha la: fica a daqui
                conta("https://d.com", "ele", "d", 50),         // so la: entra
                conta("javascript:alert(1)", "x", "y", 50),     // nao e site: fica de fora
            ],
            apagadas: BTreeMap::new(),
        };
        r.apagadas.insert(chave_da_conta("https://c.com", "eu"), 150); // apagada la depois de mudar aqui
        r.apagadas.insert(chave_da_conta("https://e.com", "eu"), 150); // nunca existiu aqui: guarda
        assert!(juntar_senhas(&mut d, &r, agora));
        let senha = |o: &str| d.contas.iter().find(|c| c.origem == o).map(|c| c.senha.clone());
        assert_eq!(senha("https://a.com").as_deref(), Some("nova-la"));
        assert_eq!(senha("https://b.com").as_deref(), Some("nova-aqui"));
        assert_eq!(senha("https://d.com").as_deref(), Some("d"));
        assert_eq!(senha("https://c.com"), None);
        assert_eq!(d.contas.len(), 3);
        assert_eq!(d.apagadas.len(), 2);
        // De novo: nada muda (o outro computador le o nosso e para)
        assert!(!juntar_senhas(&mut d, &r, agora));

        // Apagada aqui, mas mudada la depois: volta
        let mut d2 = Dados::default();
        d2.apagadas.insert(chave_da_conta("https://a.com", "eu"), 100);
        let r2 = SenhasSync { contas: vec![conta("https://a.com", "eu", "s", 120)], apagadas: BTreeMap::new() };
        assert!(juntar_senhas(&mut d2, &r2, agora));
        assert_eq!(d2.contas.len(), 1);
        assert!(d2.apagadas.is_empty());
        // Apagada aqui depois: nao volta
        let mut d3 = Dados::default();
        d3.apagadas.insert(chave_da_conta("https://a.com", "eu"), 130);
        assert!(!juntar_senhas(&mut d3, &r2, agora));
        assert!(d3.contas.is_empty());
        // Apagada velha demais sai
        let mut d4 = Dados::default();
        d4.apagadas.insert("x".into(), 1);
        arrumar_apagadas(&mut d4, APAGADA_VALE + 10);
        assert!(d4.apagadas.is_empty());
    }

    #[test]
    fn dpapi_ida_e_volta() {
        let cifrado = proteger(b"segredo").unwrap();
        assert!(!cifrado.windows(7).any(|j| j == b"segredo"));
        assert_eq!(abrir(&cifrado).unwrap(), b"segredo");
    }
}
