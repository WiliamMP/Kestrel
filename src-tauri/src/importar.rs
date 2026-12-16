// Importar direto do perfil do Chrome, do Edge e do Firefox (Configuracoes). So le os arquivos do
// outro navegador (copia para uma pasta temporaria antes, porque ele pode estar aberto):
// - Firefox: favoritos e historico do SQLite "places.sqlite"; os perfis vem do "profiles.ini". As
//   senhas dele ficam presas a ele (chave propria, as vezes com senha mestra): para elas, o CSV.
// - favoritos: o JSON "Bookmarks";
// - historico: o SQLite "History", pela winsqlite3.dll que vem no Windows (sem compilar SQLite);
// - senhas, so do Edge: o SQLite "Login Data", com a chave do "Local State" aberta pela protecao
//   do Windows (DPAPI) da conta do usuario, como os navegadores fazem entre si. As do Chrome
//   novo (v20) sao presas ao proprio Chrome e nao se tentam abrir: para elas, a exportacao CSV.
// Favoritos e historico voltam para a barra, que junta no localStorage; as senhas vao direto
// para o cofre (senhas.rs) e nunca passam pelo JavaScript.
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::{Path, PathBuf},
};

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use tauri::AppHandle;
use windows::{
    core::{s, w},
    Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW},
};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Navegador {
    Chrome,
    Edge,
    Firefox,
}

impl Navegador {
    fn de(nome: &str) -> Option<Self> {
        match nome {
            "chrome" => Some(Self::Chrome),
            "edge" => Some(Self::Edge),
            "firefox" => Some(Self::Firefox),
            _ => None,
        }
    }
    fn id(self) -> &'static str {
        match self {
            Self::Chrome => "chrome",
            Self::Edge => "edge",
            Self::Firefox => "firefox",
        }
    }
    fn nome(self) -> &'static str {
        match self {
            Self::Chrome => "Google Chrome",
            Self::Edge => "Microsoft Edge",
            Self::Firefox => "Mozilla Firefox",
        }
    }
    /// Pasta "User Data" do navegador (no Firefox, a que tem o profiles.ini)
    fn raiz(self) -> Option<PathBuf> {
        if self == Self::Firefox {
            return Some(PathBuf::from(std::env::var_os("APPDATA")?).join(r"Mozilla\Firefox"));
        }
        let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
        Some(match self {
            Self::Chrome => local.join(r"Google\Chrome\User Data"),
            _ => local.join(r"Microsoft\Edge\User Data"),
        })
    }
    /// So o Edge: as senhas do Chrome novo sao presas a ele
    fn importa_senhas(self) -> bool {
        self == Self::Edge
    }
}

#[derive(Serialize, Debug)]
pub struct PerfilExterno {
    pub navegador: &'static str,
    pub nome_navegador: &'static str,
    /// Pasta do perfil dentro de "User Data" (Default, Profile 1...)
    pub pasta: String,
    /// Nome que a pessoa deu ao perfil
    pub nome: String,
    pub senhas: bool,
}

fn ler_json(p: &Path) -> Option<Value> {
    let b = std::fs::read(p).ok()?;
    serde_json::from_slice(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)).ok()
}

/// Perfis do "Local State" que existem no disco (so os nomes de pasta que ele lista)
fn perfis_de(nav: Navegador, raiz: &Path) -> Vec<PerfilExterno> {
    if nav == Navegador::Firefox {
        return perfis_do_firefox(raiz).into_iter().map(|(p, _)| p).collect();
    }
    let Some(estado) = ler_json(&raiz.join("Local State")) else { return vec![] };
    let mut v: Vec<PerfilExterno> = estado["profile"]["info_cache"]
        .as_object()
        .map(|m| {
            m.iter()
                .filter(|(pasta, _)| !pasta.contains(['/', '\\']) && pasta.as_str() != ".." && raiz.join(pasta).is_dir())
                .map(|(pasta, info)| PerfilExterno {
                    navegador: nav.id(),
                    nome_navegador: nav.nome(),
                    pasta: pasta.clone(),
                    nome: info["name"].as_str().filter(|n| !n.trim().is_empty()).unwrap_or(pasta).to_string(),
                    senhas: nav.importa_senhas(),
                })
                .collect()
        })
        .unwrap_or_default();
    v.sort_by(|a, b| (a.pasta != "Default", &a.nome).cmp(&(b.pasta != "Default", &b.nome)));
    v
}

/// Secoes de um .ini: [Nome] e chave=valor
fn ler_ini(texto: &str) -> Vec<(String, Vec<(String, String)>)> {
    let mut secoes: Vec<(String, Vec<(String, String)>)> = Vec::new();
    for linha in texto.lines().map(str::trim) {
        if let Some(nome) = linha.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            secoes.push((nome.to_string(), Vec::new()));
        } else if let (Some((k, v)), Some(s)) = (linha.split_once('='), secoes.last_mut()) {
            s.1.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    secoes
}

/// Perfis do profiles.ini do Firefox com o places.sqlite no disco, com a pasta de cada um. O
/// perfil em uso (o "Default" da instalacao, ou o marcado Default=1) vem primeiro.
fn perfis_do_firefox(raiz: &Path) -> Vec<(PerfilExterno, PathBuf)> {
    let Ok(texto) = std::fs::read_to_string(raiz.join("profiles.ini")) else { return vec![] };
    let secoes = ler_ini(texto.trim_start_matches('\u{feff}'));
    let valor = |s: &[(String, String)], k: &str| s.iter().find(|(c, _)| c.eq_ignore_ascii_case(k)).map(|(_, v)| v.clone());
    let em_uso: Vec<String> = secoes.iter().filter(|(n, _)| n.starts_with("Install")).filter_map(|(_, s)| valor(s, "Default")).collect();
    let mut v: Vec<(bool, PerfilExterno, PathBuf)> = secoes
        .iter()
        .filter(|(n, _)| n.starts_with("Profile"))
        .filter_map(|(_, s)| {
            let caminho = valor(s, "Path").filter(|p| !p.is_empty())?;
            let pasta = if valor(s, "IsRelative").as_deref() == Some("0") {
                PathBuf::from(&caminho)
            } else {
                raiz.join(caminho.replace('/', "\\"))
            };
            if !pasta.join("places.sqlite").is_file() {
                return None;
            }
            let principal = em_uso.contains(&caminho) || valor(s, "Default").as_deref() == Some("1");
            let nome = valor(s, "Name").filter(|n| !n.trim().is_empty()).unwrap_or_else(|| caminho.clone());
            let perfil = PerfilExterno { navegador: "firefox", nome_navegador: "Mozilla Firefox", pasta: caminho, nome, senhas: false };
            Some((principal, perfil, pasta))
        })
        .collect();
    v.sort_by(|a, b| (!a.0, &a.1.nome).cmp(&(!b.0, &b.1.nome)));
    v.into_iter().map(|(_, p, d)| (p, d)).collect()
}

#[tauri::command]
pub fn perfis_de_outros_navegadores() -> Vec<PerfilExterno> {
    [Navegador::Chrome, Navegador::Edge, Navegador::Firefox]
        .into_iter()
        .filter_map(|n| Some(perfis_de(n, &n.raiz()?)))
        .flatten()
        .collect()
}

// ---------- favoritos ----------

#[derive(Serialize, Debug, PartialEq)]
pub struct Favorito {
    pub url: String,
    pub titulo: String,
    pub pasta: String,
}

fn http(url: &str) -> bool {
    tauri::Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https"))
}

fn juntar_favoritos(no: &Value, pasta: &[String], saida: &mut Vec<Favorito>) {
    match no["type"].as_str() {
        Some("url") => {
            let url = no["url"].as_str().unwrap_or("");
            // javascript: (bookmarklet) e afins rodariam dentro da pagina: fica de fora
            if http(url) {
                let titulo = no["name"].as_str().filter(|t| !t.trim().is_empty()).unwrap_or(url);
                saida.push(Favorito { url: url.into(), titulo: titulo.into(), pasta: pasta.join(" / ") });
            }
        }
        Some("folder") => {
            let mut dentro = pasta.to_vec();
            dentro.push(no["name"].as_str().unwrap_or("").to_string());
            for f in no["children"].as_array().into_iter().flatten() {
                juntar_favoritos(f, &dentro, saida);
            }
        }
        _ => {}
    }
}

/// Arquivo Bookmarks: a barra de favoritos fica sem pasta (como na exportacao HTML); "Outros
/// favoritos" e "Favoritos do celular" viram pasta com o nome que o navegador deu
pub fn ler_favoritos(json: &Value) -> Vec<Favorito> {
    let mut saida = Vec::new();
    let raizes = &json["roots"];
    for f in raizes["bookmark_bar"]["children"].as_array().into_iter().flatten() {
        juntar_favoritos(f, &[], &mut saida);
    }
    for r in ["other", "synced"] {
        let no = &raizes[r];
        let nome = no["name"].as_str().unwrap_or(if r == "other" { "Outros favoritos" } else { "Favoritos do celular" });
        for f in no["children"].as_array().into_iter().flatten() {
            juntar_favoritos(f, &[nome.to_string()], &mut saida);
        }
    }
    saida
}

/// Favoritos do places.sqlite: linhas (id, tipo, pai, posicao, titulo, url, guid). Como no
/// Chrome, a barra de favoritos fica sem pasta; o menu, os "Outros" e os do celular viram pasta.
/// Tipo 1 e favorito, 2 e pasta (3, separador, fica de fora). "place:" (pesquisas salvas) nao entra.
pub fn favoritos_do_firefox(linhas: &[(i64, i64, i64, i64, String, String, String)]) -> Vec<Favorito> {
    use std::collections::HashMap;
    let mut filhos: HashMap<i64, Vec<&(i64, i64, i64, i64, String, String, String)>> = HashMap::new();
    for l in linhas {
        filhos.entry(l.2).or_default().push(l);
    }
    for f in filhos.values_mut() {
        f.sort_by_key(|l| l.3);
    }
    fn descer(
        id: i64,
        pasta: &mut Vec<String>,
        filhos: &std::collections::HashMap<i64, Vec<&(i64, i64, i64, i64, String, String, String)>>,
        saida: &mut Vec<Favorito>,
    ) {
        if pasta.len() > 30 {
            return; // banco estragado (pasta dentro dela mesma)
        }
        for l in filhos.get(&id).into_iter().flatten() {
            match l.1 {
                1 if http(&l.5) => {
                    let titulo = if l.4.trim().is_empty() { l.5.clone() } else { l.4.clone() };
                    saida.push(Favorito { url: l.5.clone(), titulo, pasta: pasta.join(" / ") });
                }
                2 => {
                    pasta.push(l.4.clone());
                    descer(l.0, pasta, filhos, saida);
                    pasta.pop();
                }
                _ => {}
            }
        }
    }
    let mut saida = Vec::new();
    for (guid, nome) in [("toolbar_____", None), ("menu________", Some("Menu de favoritos")), ("unfiled_____", Some("Outros favoritos")), ("mobile______", Some("Favoritos do celular"))] {
        if let Some(raiz) = linhas.iter().find(|l| l.6 == guid) {
            let mut pasta: Vec<String> = nome.map(|n| vec![n.to_string()]).unwrap_or_default();
            descer(raiz.0, &mut pasta, &filhos, &mut saida);
        }
    }
    saida
}

fn ler_favoritos_firefox(perfil: &Path) -> Result<Vec<Favorito>, String> {
    let linhas = consultar(
        &perfil.join("places.sqlite"),
        "SELECT b.id, b.type, b.parent, b.position, COALESCE(b.title, ''), COALESCE(p.url, ''), COALESCE(b.guid, '') \
         FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk",
    )?;
    let linhas: Vec<_> = linhas
        .iter()
        .filter(|l| l.len() == 7)
        .map(|l| (l[0].int(), l[1].int(), l[2].int(), l[3].int(), l[4].texto().to_string(), l[5].texto().to_string(), l[6].texto().to_string()))
        .collect();
    Ok(favoritos_do_firefox(&linhas))
}

/// Historico do Firefox: a hora ja vem em microssegundos desde 1970
fn ler_historico_firefox(perfil: &Path) -> Result<Vec<Visita>, String> {
    let linhas = consultar(
        &perfil.join("places.sqlite"),
        "SELECT url, COALESCE(title, ''), visit_count, last_visit_date FROM moz_places \
         WHERE hidden = 0 AND last_visit_date IS NOT NULL ORDER BY last_visit_date DESC LIMIT 3000",
    )?;
    Ok(linhas
        .into_iter()
        .filter(|l| l.len() == 4 && http(l[0].texto()))
        .map(|l| Visita { url: l[0].texto().to_string(), titulo: l[1].texto().to_string(), visitas: l[2].int().max(1), ultima: (l[3].int() / 1000).max(0) })
        .collect())
}

// ---------- SQLite (winsqlite3.dll do Windows) ----------

enum Valor {
    Int(i64),
    Texto(String),
    Blob(Vec<u8>),
    Nulo,
}

impl Valor {
    fn texto(&self) -> &str {
        match self {
            Valor::Texto(t) => t,
            _ => "",
        }
    }
    fn int(&self) -> i64 {
        match self {
            Valor::Int(i) => *i,
            _ => 0,
        }
    }
    fn bytes(&self) -> &[u8] {
        match self {
            Valor::Blob(b) => b,
            Valor::Texto(t) => t.as_bytes(),
            _ => &[],
        }
    }
}

type Abrir = unsafe extern "system" fn(*const c_char, *mut *mut c_void, c_int, *const c_char) -> c_int;
type Preparar = unsafe extern "system" fn(*mut c_void, *const c_char, c_int, *mut *mut c_void, *mut *const c_char) -> c_int;
type UmPonteiro = unsafe extern "system" fn(*mut c_void) -> c_int;
type Coluna = unsafe extern "system" fn(*mut c_void, c_int) -> c_int;
type ColunaInt = unsafe extern "system" fn(*mut c_void, c_int) -> i64;
type ColunaPtr = unsafe extern "system" fn(*mut c_void, c_int) -> *const c_void;

struct Sqlite {
    abrir: Abrir,
    preparar: Preparar,
    passo: UmPonteiro,
    finalizar: UmPonteiro,
    fechar: UmPonteiro,
    contar: UmPonteiro,
    tipo: Coluna,
    bytes: Coluna,
    int: ColunaInt,
    texto: ColunaPtr,
    blob: ColunaPtr,
}

fn sqlite() -> Result<Sqlite, String> {
    unsafe {
        let dll = LoadLibraryW(w!("winsqlite3.dll")).map_err(|e| format!("winsqlite3.dll: {e}"))?;
        macro_rules! f {
            ($nome:literal) => {
                std::mem::transmute(GetProcAddress(dll, s!($nome)).ok_or(concat!("winsqlite3.dll sem ", $nome))?)
            };
        }
        Ok(Sqlite {
            abrir: f!("sqlite3_open_v2"),
            preparar: f!("sqlite3_prepare_v2"),
            passo: f!("sqlite3_step"),
            finalizar: f!("sqlite3_finalize"),
            fechar: f!("sqlite3_close"),
            contar: f!("sqlite3_column_count"),
            tipo: f!("sqlite3_column_type"),
            bytes: f!("sqlite3_column_bytes"),
            int: f!("sqlite3_column_int64"),
            texto: f!("sqlite3_column_text"),
            blob: f!("sqlite3_column_blob"),
        })
    }
}

/// Le linhas de um banco do outro navegador. Copia o arquivo antes: com o navegador aberto o
/// original pode estar em uso, e a copia nao tem trava nenhuma.
fn consultar(arquivo: &Path, sql: &str) -> Result<Vec<Vec<Valor>>, String> {
    // A copia e nossa: abre para gravar, para o SQLite juntar o -wal (Firefox) ao banco
    const LER_E_GRAVAR: c_int = 2;
    const LINHA: c_int = 100;
    const FIM: c_int = 101;
    let lib = sqlite()?;
    let pasta = std::env::temp_dir().join(format!("kestrel-importar-{}", std::process::id()));
    std::fs::create_dir_all(&pasta).map_err(|e| e.to_string())?;
    let copia = pasta.join("banco.sqlite");
    let r = (|| {
        std::fs::copy(arquivo, &copia).map_err(|e| format!("não deu para ler {}: {e}. Feche o navegador e tente de novo.", arquivo.display()))?;
        // O que o navegador aberto ainda nao passou para o banco fica no -wal
        let mut wal = arquivo.as_os_str().to_owned();
        wal.push("-wal");
        if Path::new(&wal).is_file() {
            let _ = std::fs::copy(&wal, pasta.join("banco.sqlite-wal"));
        }
        let nome = CString::new(copia.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
        let sql = CString::new(sql).map_err(|e| e.to_string())?;
        let mut linhas = Vec::new();
        unsafe {
            let mut db = std::ptr::null_mut();
            if (lib.abrir)(nome.as_ptr(), &mut db, LER_E_GRAVAR, std::ptr::null()) != 0 {
                (lib.fechar)(db);
                return Err("banco do navegador não abriu".into());
            }
            let mut st = std::ptr::null_mut();
            if (lib.preparar)(db, sql.as_ptr(), -1, &mut st, std::ptr::null_mut()) != 0 {
                (lib.fechar)(db);
                return Err("o banco do navegador mudou de formato".into());
            }
            let n = (lib.contar)(st);
            let mut r = LINHA;
            while r == LINHA {
                r = (lib.passo)(st);
                if r != LINHA {
                    break;
                }
                let mut linha = Vec::with_capacity(n as usize);
                for i in 0..n {
                    linha.push(match (lib.tipo)(st, i) {
                        1 => Valor::Int((lib.int)(st, i)),
                        3 => {
                            let p = (lib.texto)(st, i) as *const c_char;
                            Valor::Texto(if p.is_null() { String::new() } else { CStr::from_ptr(p).to_string_lossy().into_owned() })
                        }
                        4 => {
                            let p = (lib.blob)(st, i) as *const u8;
                            let t = (lib.bytes)(st, i).max(0) as usize;
                            Valor::Blob(if p.is_null() { vec![] } else { std::slice::from_raw_parts(p, t).to_vec() })
                        }
                        _ => Valor::Nulo,
                    });
                }
                linhas.push(linha);
            }
            (lib.finalizar)(st);
            (lib.fechar)(db);
            if r != FIM {
                return Err(format!("erro {r} lendo o banco do navegador"));
            }
        }
        Ok(linhas)
    })();
    let _ = std::fs::remove_dir_all(&pasta);
    r
}

// ---------- historico ----------

#[derive(Serialize, Debug)]
pub struct Visita {
    pub url: String,
    pub titulo: String,
    pub visitas: i64,
    /// ms desde 1970
    pub ultima: i64,
}

/// Hora do Chromium (microssegundos desde 1601) -> ms desde 1970
pub fn hora_do_chromium(us: i64) -> i64 {
    (us / 1000 - 11_644_473_600_000).max(0)
}

/// O Kestrel guarda ate 3000 enderecos (historico.ts): os mais recentes
fn ler_historico(perfil: &Path) -> Result<Vec<Visita>, String> {
    let linhas = consultar(
        &perfil.join("History"),
        "SELECT url, title, visit_count, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT 3000",
    )?;
    Ok(linhas
        .into_iter()
        .filter(|l| l.len() == 4 && http(l[0].texto()))
        .map(|l| Visita {
            url: l[0].texto().to_string(),
            titulo: l[1].texto().to_string(),
            visitas: l[2].int().max(1),
            ultima: hora_do_chromium(l[3].int()),
        })
        .collect())
}

// ---------- senhas (Edge) ----------

/// Chave das senhas: "os_crypt.encrypted_key" do Local State, "DPAPI" + chave protegida pela
/// conta do Windows
fn chave_das_senhas(raiz: &Path) -> Result<Vec<u8>, String> {
    let estado = ler_json(&raiz.join("Local State")).ok_or("Local State não abriu")?;
    let b64 = estado["os_crypt"]["encrypted_key"].as_str().ok_or("sem chave de senhas")?;
    let cifrada = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    let protegida = cifrada.strip_prefix(b"DPAPI").ok_or("chave em formato desconhecido")?;
    let chave = crate::senhas::abrir(protegida)?;
    if chave.len() != 32 {
        return Err("chave em formato desconhecido".into());
    }
    Ok(chave)
}

/// Senha guardada: "v10"/"v11" + 12 bytes de nonce + AES-256-GCM. None: outro formato (v20 e
/// presa ao navegador) ou nao abriu
pub fn abrir_senha(chave: &[u8], dados: &[u8]) -> Option<String> {
    use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
    let resto = dados.strip_prefix(b"v10").or_else(|| dados.strip_prefix(b"v11"))?;
    if resto.len() < 12 + 16 {
        return None;
    }
    let (nonce, cifrado) = resto.split_at(12);
    let k = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, chave).ok()?);
    let mut buf = cifrado.to_vec();
    let texto = k.open_in_place(Nonce::try_assume_unique_for_key(nonce).ok()?, Aad::empty(), &mut buf).ok()?;
    String::from_utf8(texto.to_vec()).ok()
}

pub struct Senhas {
    pub contas: Vec<(String, String, String)>,
    /// Nao abriram (formato preso ao navegador ou chave diferente)
    pub presas: usize,
}

fn ler_senhas(raiz: &Path, perfil: &Path) -> Result<Senhas, String> {
    let chave = chave_das_senhas(raiz)?;
    let linhas = consultar(
        &perfil.join("Login Data"),
        "SELECT origin_url, username_value, password_value FROM logins WHERE blacklisted_by_user = 0",
    )?;
    let mut s = Senhas { contas: vec![], presas: 0 };
    for l in linhas.iter().filter(|l| l.len() == 3) {
        let cifrada = l[2].bytes();
        if cifrada.is_empty() {
            continue;
        }
        match abrir_senha(&chave, cifrada) {
            Some(senha) if !senha.is_empty() => s.contas.push((l[0].texto().into(), l[1].texto().into(), senha)),
            Some(_) => {}
            None => s.presas += 1,
        }
    }
    Ok(s)
}

// ---------- comando ----------

#[derive(Serialize, Default)]
pub struct Importacao {
    pub favoritos: Vec<Favorito>,
    pub historico: Vec<Visita>,
    /// Senhas que entraram no cofre (novas ou atualizadas)
    pub senhas: usize,
    /// Senhas que nao deu para abrir
    pub senhas_presas: usize,
    /// O que deu errado, por parte (as outras partes seguem)
    pub erros: Vec<String>,
}

/// Perfil escolhido, so se estiver na lista do Local State (nada de caminho vindo de fora)
fn perfil_valido(nav: Navegador, pasta: &str) -> Result<(PathBuf, PathBuf), String> {
    let raiz = nav.raiz().ok_or("sem pasta do usuário")?;
    if nav == Navegador::Firefox {
        let (_, dir) = perfis_do_firefox(&raiz).into_iter().find(|(p, _)| p.pasta == pasta).ok_or("perfil não encontrado")?;
        return Ok((raiz, dir));
    }
    if !perfis_de(nav, &raiz).iter().any(|p| p.pasta == pasta) {
        return Err("perfil não encontrado".into());
    }
    let perfil = raiz.join(pasta);
    Ok((raiz, perfil))
}

#[tauri::command]
pub async fn importar_de_navegador(
    app: AppHandle,
    navegador: String,
    pasta: String,
    favoritos: bool,
    historico: bool,
    senhas: bool,
) -> Result<Importacao, String> {
    let nav = Navegador::de(&navegador).ok_or("navegador desconhecido")?;
    let (raiz, perfil) = perfil_valido(nav, &pasta)?;
    let mut r = Importacao::default();
    if favoritos && nav == Navegador::Firefox {
        let p = perfil.clone();
        match tauri::async_runtime::spawn_blocking(move || ler_favoritos_firefox(&p)).await.map_err(|e| e.to_string())? {
            Ok(f) => r.favoritos = f,
            Err(e) => r.erros.push(format!("favoritos: {e}")),
        }
    } else if favoritos {
        match ler_json(&perfil.join("Bookmarks")) {
            Some(j) => r.favoritos = ler_favoritos(&j),
            None if !perfil.join("Bookmarks").exists() => {} // perfil sem favoritos
            None => r.erros.push("favoritos: o arquivo não abriu".into()),
        }
    }
    if historico {
        let p = perfil.clone();
        let ler = if nav == Navegador::Firefox { ler_historico_firefox } else { ler_historico };
        match tauri::async_runtime::spawn_blocking(move || ler(&p)).await.map_err(|e| e.to_string())? {
            Ok(h) => r.historico = h,
            Err(e) => r.erros.push(format!("histórico: {e}")),
        }
    }
    if senhas && nav.importa_senhas() {
        let (rz, p) = (raiz.clone(), perfil.clone());
        match tauri::async_runtime::spawn_blocking(move || ler_senhas(&rz, &p)).await.map_err(|e| e.to_string())? {
            Ok(s) => {
                r.senhas_presas = s.presas;
                match crate::senhas::importar_contas(&app, &s.contas) {
                    Ok(n) => r.senhas = n,
                    Err(e) => r.erros.push(format!("senhas: {e}")),
                }
            }
            Err(e) => r.erros.push(format!("senhas: {e}")),
        }
    }
    Ok(r)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn favoritos_do_bookmarks() {
        let j: Value = serde_json::from_str(
            r#"{"roots":{
              "bookmark_bar":{"type":"folder","name":"Barra de favoritos","children":[
                {"type":"url","name":"GitHub","url":"https://github.com/"},
                {"type":"url","name":"marcar","url":"javascript:alert(1)"},
                {"type":"folder","name":"Trabalho","children":[
                  {"type":"folder","name":"Docs","children":[{"type":"url","name":"","url":"https://docs.exemplo.com/a"}]}]}]},
              "other":{"type":"folder","name":"Outros favoritos","children":[{"type":"url","name":"X","url":"http://x.com/"}]},
              "synced":{"type":"folder","name":"Favoritos do celular","children":[]}}}"#,
        )
        .unwrap();
        let f = ler_favoritos(&j);
        let v: Vec<(&str, &str, &str)> = f.iter().map(|f| (f.url.as_str(), f.titulo.as_str(), f.pasta.as_str())).collect();
        assert_eq!(
            v,
            vec![
                ("https://github.com/", "GitHub", ""),
                ("https://docs.exemplo.com/a", "https://docs.exemplo.com/a", "Trabalho / Docs"),
                ("http://x.com/", "X", "Outros favoritos"),
            ]
        );
    }

    #[test]
    fn hora_do_chromium_para_ms() {
        // 2024-01-01T00:00:00Z
        assert_eq!(hora_do_chromium(13_348_540_800_000_000), 1_704_067_200_000);
        assert_eq!(hora_do_chromium(0), 0);
    }

    #[test]
    fn senha_v10_abre_e_v20_nao() {
        use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
        let chave = [7u8; 32];
        let nonce = [3u8; 12];
        let k = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &chave).unwrap());
        let mut buf = b"segredo".to_vec();
        k.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut buf).unwrap();
        let mut v10 = b"v10".to_vec();
        v10.extend_from_slice(&nonce);
        v10.extend_from_slice(&buf);
        assert_eq!(abrir_senha(&chave, &v10).as_deref(), Some("segredo"));
        assert_eq!(abrir_senha(&[8u8; 32], &v10), None); // outra chave
        let mut v20 = v10.clone();
        v20[..3].copy_from_slice(b"v20");
        assert_eq!(abrir_senha(&chave, &v20), None);
        assert_eq!(abrir_senha(&chave, b"v10curto"), None);
    }

    #[test]
    fn perfis_do_local_state() {
        let raiz = std::env::temp_dir().join(format!("kestrel-perfis-{}", std::process::id()));
        for p in ["Default", "Profile 2"] {
            std::fs::create_dir_all(raiz.join(p)).unwrap();
        }
        std::fs::write(
            raiz.join("Local State"),
            r#"{"profile":{"info_cache":{"Profile 2":{"name":"Trabalho"},"Default":{"name":"Pessoa 1"},"Sumiu":{"name":"x"},"..\\fora":{"name":"y"}}}}"#,
        )
        .unwrap();
        let v = perfis_de(Navegador::Edge, &raiz);
        let _ = std::fs::remove_dir_all(&raiz);
        let nomes: Vec<(&str, &str)> = v.iter().map(|p| (p.pasta.as_str(), p.nome.as_str())).collect();
        assert_eq!(nomes, vec![("Default", "Pessoa 1"), ("Profile 2", "Trabalho")]);
        assert!(v.iter().all(|p| p.senhas));
        assert!(perfis_de(Navegador::Chrome, Path::new(r"C:\nao\existe")).is_empty());
    }

    /// Cria um banco de teste com a mesma winsqlite3 (leitura e escrita)
    fn criar_banco(caminho: &Path, comandos: &[&str]) {
        let lib = sqlite().unwrap();
        let nome = CString::new(caminho.to_string_lossy().as_bytes()).unwrap();
        unsafe {
            let mut db = std::ptr::null_mut();
            assert_eq!((lib.abrir)(nome.as_ptr(), &mut db, 6, std::ptr::null()), 0); // ler, gravar, criar
            for c in comandos {
                let sql = CString::new(*c).unwrap();
                let mut st = std::ptr::null_mut();
                assert_eq!((lib.preparar)(db, sql.as_ptr(), -1, &mut st, std::ptr::null_mut()), 0, "{c}");
                assert_eq!((lib.passo)(st), 101, "{c}");
                (lib.finalizar)(st);
            }
            (lib.fechar)(db);
        }
    }

    #[test]
    fn historico_e_senhas_pelo_sqlite_do_windows() {
        let pasta = std::env::temp_dir().join(format!("kestrel-banco-{}", std::process::id()));
        std::fs::create_dir_all(&pasta).unwrap();
        criar_banco(
            &pasta.join("History"),
            &[
                "CREATE TABLE urls (url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER, hidden INTEGER)",
                "INSERT INTO urls VALUES ('https://a.com/', 'Á com acento', 3, 13348540800000000, 0)",
                "INSERT INTO urls VALUES ('https://b.com/', NULL, 0, 13348540900000000, 0)",
                "INSERT INTO urls VALUES ('https://escondida.com/', 'x', 1, 13348541000000000, 1)",
                "INSERT INTO urls VALUES ('chrome://settings/', 'x', 1, 13348541000000000, 0)",
            ],
        );
        let h = ler_historico(&pasta).unwrap();
        let v: Vec<(&str, &str, i64, i64)> = h.iter().map(|x| (x.url.as_str(), x.titulo.as_str(), x.visitas, x.ultima)).collect();
        assert_eq!(v, vec![("https://b.com/", "", 1, 1_704_067_300_000), ("https://a.com/", "Á com acento", 3, 1_704_067_200_000)]);

        criar_banco(
            &pasta.join("Login Data"),
            &[
                "CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)",
                "INSERT INTO logins VALUES ('https://a.com/login', 'eu', X'763130', 0)",
            ],
        );
        let l = consultar(&pasta.join("Login Data"), "SELECT origin_url, username_value, password_value FROM logins").unwrap();
        assert_eq!((l[0][0].texto(), l[0][1].texto(), l[0][2].bytes()), ("https://a.com/login", "eu", &b"v10"[..]));
        // Arquivo que nao e banco: erro, sem travar
        std::fs::write(pasta.join("Bookmarks"), b"isto nao e um banco sqlite").unwrap();
        assert!(consultar(&pasta.join("Bookmarks"), "SELECT 1").is_err());
        let _ = std::fs::remove_dir_all(&pasta);
    }

    /// Um places.sqlite com o formato do Firefox: barra, menu, outros e uma pasta dentro
    fn criar_places(caminho: &Path) {
        criar_banco(
            caminho,
            &[
                "CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, hidden INTEGER, last_visit_date INTEGER)",
                "CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, position INTEGER, title TEXT, guid TEXT)",
                "INSERT INTO moz_places VALUES (1, 'https://a.com/', 'Site A', 4, 0, 1704067200000000)",
                "INSERT INTO moz_places VALUES (2, 'https://b.com/', NULL, 0, 0, 1704067300000000)",
                "INSERT INTO moz_places VALUES (3, 'place:sort=8', 'Mais visitados', 0, 0, NULL)",
                "INSERT INTO moz_places VALUES (4, 'https://escondida.com/', 'x', 1, 1, 1704067400000000)",
                "INSERT INTO moz_places VALUES (5, 'https://nunca.com/', 'Nunca visitada', 0, 0, NULL)",
                "INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, 0, '', 'root________')",
                "INSERT INTO moz_bookmarks VALUES (2, 2, NULL, 1, 0, 'menu', 'menu________')",
                "INSERT INTO moz_bookmarks VALUES (3, 2, NULL, 1, 1, 'toolbar', 'toolbar_____')",
                "INSERT INTO moz_bookmarks VALUES (4, 2, NULL, 1, 2, 'tags', 'tags________')",
                "INSERT INTO moz_bookmarks VALUES (5, 2, NULL, 1, 3, 'unfiled', 'unfiled_____')",
                "INSERT INTO moz_bookmarks VALUES (10, 1, 3, 3, 1, 'Mais visitados', 'g10')",
                "INSERT INTO moz_bookmarks VALUES (11, 1, 1, 3, 0, 'A na barra', 'g11')",
                "INSERT INTO moz_bookmarks VALUES (12, 2, NULL, 3, 2, 'Trabalho', 'g12')",
                "INSERT INTO moz_bookmarks VALUES (13, 1, 2, 12, 0, '', 'g13')",
                "INSERT INTO moz_bookmarks VALUES (14, 3, NULL, 3, 3, '', 'g14')",
                "INSERT INTO moz_bookmarks VALUES (15, 1, 5, 5, 0, 'Nunca', 'g15')",
                "INSERT INTO moz_bookmarks VALUES (16, 1, 1, 4, 0, 'tag', 'g16')",
                "INSERT INTO moz_bookmarks VALUES (17, 1, 1, 2, 0, 'A no menu', 'g17')",
            ],
        );
    }

    #[test]
    fn firefox_perfis_favoritos_e_historico() {
        let raiz = std::env::temp_dir().join(format!("kestrel-firefox-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&raiz);
        for p in ["Profiles/aaa.default", "Profiles/bbb.default-release", "Profiles/ccc.vazio"] {
            std::fs::create_dir_all(raiz.join(p)).unwrap();
        }
        std::fs::write(
            raiz.join("profiles.ini"),
            "\u{feff}[Install308046B0AF4A39CB]\r\nDefault=Profiles/bbb.default-release\r\n\r\n[Profile1]\r\nName=default\r\nIsRelative=1\r\nPath=Profiles/aaa.default\r\nDefault=1\r\n\r\n[Profile0]\r\nName=default-release\r\nIsRelative=1\r\nPath=Profiles/bbb.default-release\r\n\r\n[Profile2]\r\nName=sem banco\r\nIsRelative=1\r\nPath=Profiles/ccc.vazio\r\n\r\n[General]\r\nStartWithLastProfile=1\r\n",
        )
        .unwrap();
        criar_places(&raiz.join("Profiles/aaa.default/places.sqlite"));
        criar_places(&raiz.join("Profiles/bbb.default-release/places.sqlite"));
        let perfis = perfis_do_firefox(&raiz);
        // So os com places.sqlite; o em uso (Install) e o Default=1 primeiro, pelo nome
        let nomes: Vec<&str> = perfis.iter().map(|(p, _)| p.nome.as_str()).collect();
        assert_eq!(nomes, ["default", "default-release"]);
        assert!(perfis.iter().all(|(p, _)| p.navegador == "firefox" && !p.senhas));
        assert_eq!(perfis[1].1, raiz.join(r"Profiles\bbb.default-release"));

        let dir = &perfis[1].1;
        let f = ler_favoritos_firefox(dir).unwrap();
        let v: Vec<(&str, &str, &str)> = f.iter().map(|f| (f.url.as_str(), f.titulo.as_str(), f.pasta.as_str())).collect();
        assert_eq!(
            v,
            vec![
                ("https://a.com/", "A na barra", ""),
                ("https://b.com/", "https://b.com/", "Trabalho"),
                ("https://a.com/", "A no menu", "Menu de favoritos"),
                ("https://nunca.com/", "Nunca", "Outros favoritos"),
            ]
        );
        let h = ler_historico_firefox(dir).unwrap();
        let v: Vec<(&str, &str, i64, i64)> = h.iter().map(|x| (x.url.as_str(), x.titulo.as_str(), x.visitas, x.ultima)).collect();
        assert_eq!(v, vec![("https://b.com/", "", 1, 1_704_067_300_000), ("https://a.com/", "Site A", 4, 1_704_067_200_000)]);
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Monta um Firefox falso em KESTREL_FALSO_FIREFOX (a pasta "Mozilla\Firefox" de um APPDATA
    /// de teste): cargo test firefox_falso -- --ignored
    #[test]
    #[ignore]
    fn firefox_falso() {
        let raiz = PathBuf::from(std::env::var_os("KESTREL_FALSO_FIREFOX").expect("defina KESTREL_FALSO_FIREFOX"));
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(raiz.join("Profiles/teste.default-release")).unwrap();
        std::fs::write(raiz.join("profiles.ini"), "[Profile0]\r\nName=default-release\r\nIsRelative=1\r\nPath=Profiles/teste.default-release\r\nDefault=1\r\n").unwrap();
        criar_places(&raiz.join("Profiles/teste.default-release/places.sqlite"));
    }

    /// Monta um Chrome e um Edge falsos em KESTREL_FALSO (uma pasta "Local AppData") para testar a
    /// importacao no app: cargo test perfil_falso -- --ignored
    #[test]
    #[ignore]
    fn perfil_falso() {
        use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
        let base = PathBuf::from(std::env::var_os("KESTREL_FALSO").expect("defina KESTREL_FALSO"));
        let chave = [9u8; 32];
        let protegida = crate::senhas::proteger(&chave).unwrap();
        let mut com_prefixo = b"DPAPI".to_vec();
        com_prefixo.extend_from_slice(&protegida);
        let b64 = base64::engine::general_purpose::STANDARD.encode(com_prefixo);
        let cifrar = |senha: &str, prefixo: &[u8]| {
            let nonce = [5u8; 12];
            let mut buf = senha.as_bytes().to_vec();
            LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &chave).unwrap())
                .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut buf)
                .unwrap();
            let hex: String = [prefixo, &nonce, &buf].concat().iter().map(|b| format!("{b:02X}")).collect();
            format!("X'{hex}'")
        };
        for (pasta, nome) in [(r"Google\Chrome\User Data", "Pessoal"), (r"Microsoft\Edge\User Data", "Trabalho")] {
            let raiz = base.join(pasta);
            std::fs::create_dir_all(raiz.join("Default")).unwrap();
            std::fs::write(
                raiz.join("Local State"),
                format!(r#"{{"profile":{{"info_cache":{{"Default":{{"name":"{nome}"}}}}}},"os_crypt":{{"encrypted_key":"{b64}"}}}}"#),
            )
            .unwrap();
            std::fs::write(
                raiz.join(r"Default\Bookmarks"),
                format!(
                    r#"{{"roots":{{"bookmark_bar":{{"type":"folder","children":[{{"type":"url","name":"Favorito {nome}","url":"https://example.com/fav-{nome}"}}]}},"other":{{"type":"folder","name":"Outros favoritos","children":[{{"type":"url","name":"Outro","url":"https://example.org/outro"}}]}}}}}}"#
                ),
            )
            .unwrap();
            criar_banco(
                &raiz.join(r"Default\History"),
                &[
                    "CREATE TABLE urls (url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER, hidden INTEGER)",
                    &format!("INSERT INTO urls VALUES ('https://example.com/hist-{nome}', 'Visitado no {nome}', 4, 13348540800000000, 0)"),
                    "INSERT INTO urls VALUES ('https://example.net/', 'Example net', 1, 13348540900000000, 0)",
                ],
            );
            criar_banco(
                &raiz.join(r"Default\Login Data"),
                &[
                    "CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)",
                    &format!("INSERT INTO logins VALUES ('https://example.com/login', 'teste', {}, 0)", cifrar("senha-de-teste", b"v10")),
                    &format!("INSERT INTO logins VALUES ('https://example.org/login', 'preso', {}, 0)", cifrar("x", b"v20")),
                ],
            );
        }
    }

    /// Le os perfis de verdade do Chrome e do Edge desta maquina e so conta (nao grava nada):
    /// cargo test importacao_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn importacao_real() {
        for p in perfis_de_outros_navegadores() {
            let nav = Navegador::de(p.navegador).unwrap();
            let (raiz, perfil) = perfil_valido(nav, &p.pasta).unwrap();
            let fav = ler_json(&perfil.join("Bookmarks")).map(|j| ler_favoritos(&j).len());
            let hist = ler_historico(&perfil).map(|h| h.len());
            let senhas = if nav.importa_senhas() {
                ler_senhas(&raiz, &perfil).map(|s| format!("{} abriram, {} presas", s.contas.len(), s.presas))
            } else {
                Ok("-".into())
            };
            println!("{} / {}: favoritos {:?}, historico {:?}, senhas {:?}", p.navegador, p.pasta, fav, hist, senhas);
        }
    }
}
