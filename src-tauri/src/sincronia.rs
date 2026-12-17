// Sincronizacao entre os computadores da pessoa por uma pasta que ela ja sincroniza (OneDrive,
// Google Drive, Dropbox, pasta de rede). Sem servidor do Kestrel: cada computador grava so o
// proprio arquivo (<id>.kestrel) e le os dos outros. Os arquivos vao cifrados com AES-256-GCM e
// uma chave tirada da senha de sincronizacao (PBKDF2-SHA256): o servico da pasta so ve bytes.
//
// Quem junta o que: favoritos, historico e abas ficam no localStorage da barra, entao a barra
// manda os dela (`sincronizar`) e junta os dos outros (src/sincronia.ts); as senhas ficam aqui
// (senhas.rs), e o Rust junta. Cada lado guarda quando cada coisa mudou e o que foi apagado: em
// cada item vale a mudanca mais nova.
use crate::escuro::Ambiente;
use std::{
    collections::HashMap,
    hash::{Hash, Hasher},
    io::{Read, Write},
    num::NonZeroU32,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use base64::Engine;
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::{janelas, senhas};

pub const JANELA: &str = "sincronia";
/// Na pasta: o sal e a prova da senha de sincronizacao (igual para todos os computadores)
const ARQUIVO_CHAVE: &str = "chave.kestrel";
const EXTENSAO: &str = "kestrel";
const CABECALHO: &[u8] = b"KESTREL1";
const PROVA: &[u8] = b"kestrel-sincronia";
/// PBKDF2-SHA256: o minimo que a OWASP recomenda (2023). So roda ao ligar.
const VOLTAS: u32 = 600_000;
const SENHA_MINIMA: usize = 8;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
pub struct Tipos {
    pub favoritos: bool,
    pub historico: bool,
    pub senhas: bool,
    pub abas: bool,
}

/// O que fica guardado neste computador (cifrado com DPAPI: tem a chave)
#[derive(Clone, Serialize, Deserialize)]
struct Config {
    pasta: PathBuf,
    chave: String,
    id: String,
    nome: String,
    tipos: Tipos,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct Outro {
    id: String,
    nome: String,
    /// Ultima vez que o arquivo dele mudou (ms)
    quando: u64,
}

#[derive(Clone, Serialize, Default)]
pub struct Estado {
    ligada: bool,
    pasta: String,
    nome: String,
    tipos: Option<Tipos>,
    /// Ultima sincronizacao que deu certo (ms)
    ultima: Option<u64>,
    erro: Option<String>,
    outros: Vec<Outro>,
}

#[derive(Default)]
pub struct Sincronia {
    /// None = desligada (ou ainda nao lida do disco: `lida`)
    config: Mutex<Option<Config>>,
    lida: AtomicBool,
    /// Arquivo de outro computador -> (modificado, tamanho) da ultima leitura e o id dele
    lidos: Mutex<HashMap<PathBuf, ((SystemTime, u64), String)>>,
    /// O ultimo pacote da barra (favoritos, historico, visitas, abas)
    dados: Mutex<Option<Value>>,
    /// Resumo do que foi gravado por ultimo no arquivo deste computador
    gravado: Mutex<Option<u64>>,
    estado: Mutex<Estado>,
    outros: Mutex<HashMap<String, Outro>>,
    /// Uma sincronizacao por vez
    rodando: tokio::sync::Mutex<()>,
}

/// O arquivo de um computador, por dentro
#[derive(Serialize, Deserialize)]
struct Pacote {
    v: u32,
    id: String,
    nome: String,
    quando: u64,
    #[serde(default)]
    dados: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    senhas: Option<senhas::SenhasSync>,
}

/// O que volta para a barra de cada outro computador
#[derive(Serialize, Clone)]
pub struct Remoto {
    id: String,
    nome: String,
    quando: u64,
    dados: Value,
}

#[derive(Serialize)]
pub struct Resposta {
    ligada: bool,
    tipos: Option<Tipos>,
    remotos: Vec<Remoto>,
    /// Os computadores com arquivo na pasta agora (quem saiu some da lista de abas)
    presentes: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct ArquivoChave {
    kestrel: String,
    v: u32,
    sal: String,
    voltas: u32,
    prova: String,
}

fn agora_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

// ---------- cifra (puras, testadas) ----------

pub fn derivar(senha: &str, sal: &[u8], voltas: u32) -> [u8; 32] {
    let mut chave = [0u8; 32];
    let voltas = NonZeroU32::new(voltas.max(1)).unwrap();
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, voltas, sal, senha.as_bytes(), &mut chave);
    chave
}

fn aleatorio<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    SystemRandom::new().fill(&mut b).map_err(|_| "sem gerador de números aleatórios".to_string())?;
    Ok(b)
}

/// CABECALHO + nonce (12) + AES-256-GCM(dados), com o cabecalho autenticado junto
pub fn cifrar(chave: &[u8], dados: &[u8]) -> Result<Vec<u8>, String> {
    let k = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, chave).map_err(|_| "chave inválida")?);
    let nonce = aleatorio::<12>()?;
    let mut corpo = dados.to_vec();
    k.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::from(CABECALHO), &mut corpo)
        .map_err(|_| "não deu para cifrar")?;
    Ok([CABECALHO, &nonce, &corpo].concat())
}

pub fn decifrar(chave: &[u8], arquivo: &[u8]) -> Result<Vec<u8>, String> {
    let resto = arquivo.strip_prefix(CABECALHO).ok_or("não é um arquivo do Kestrel")?;
    if resto.len() < 12 + 16 {
        return Err("arquivo incompleto".into());
    }
    let (nonce, corpo) = resto.split_at(12);
    let k = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, chave).map_err(|_| "chave inválida")?);
    let mut corpo = corpo.to_vec();
    let nonce = aead::Nonce::try_assume_unique_for_key(nonce).map_err(|_| "arquivo inválido")?;
    let aberto = k
        .open_in_place(nonce, aead::Aad::from(CABECALHO), &mut corpo)
        .map_err(|_| "não abriu com esta senha de sincronização")?;
    Ok(aberto.to_vec())
}

fn comprimir(dados: &[u8]) -> Result<Vec<u8>, String> {
    let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    z.write_all(dados).map_err(|e| e.to_string())?;
    z.finish().map_err(|e| e.to_string())
}

/// Ate 256 MB descomprimidos: arquivo maior que isso nao e nosso
fn descomprimir(dados: &[u8]) -> Result<Vec<u8>, String> {
    let mut saida = Vec::new();
    flate2::read::DeflateDecoder::new(dados).take(256 << 20).read_to_end(&mut saida).map_err(|e| e.to_string())?;
    Ok(saida)
}

/// O pacote cifrado (para a pasta) e de volta
pub fn fechar_pacote(chave: &[u8], json: &[u8]) -> Result<Vec<u8>, String> {
    cifrar(chave, &comprimir(json)?)
}

pub fn abrir_pacote(chave: &[u8], arquivo: &[u8]) -> Result<Vec<u8>, String> {
    descomprimir(&decifrar(chave, arquivo)?)
}

/// So os tipos ligados vao para o arquivo e voltam para a barra
fn filtrar(dados: &Value, tipos: Tipos) -> Value {
    let mut saida = serde_json::Map::new();
    if let Some(o) = dados.as_object() {
        for (k, v) in o {
            let vale = match k.as_str() {
                // A lista de leitura e os grupos salvos vao com os favoritos
                "favoritos" | "paraLer" | "salvos" => tipos.favoritos,
                "historico" | "visitas" => tipos.historico,
                "abas" => tipos.abas,
                _ => false,
            };
            if vale {
                saida.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(saida)
}

/// O nome que os outros computadores mostram (o do Windows)
fn nome_do_computador() -> String {
    // So no build de teste: dois Kestrel de teste no mesmo computador, com nomes diferentes
    #[cfg(debug_assertions)]
    if let Ok(n) = std::env::var("NAVEGADOR_NOME_PC") {
        return n;
    }
    std::env::var("COMPUTERNAME").ok().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "Computador".into())
}

// ---------- configuracao neste computador ----------

fn arquivo_config(app: &AppHandle) -> Result<PathBuf, String> {
    // So no build de teste: junto do perfil de teste, sem tocar na sincronizacao de verdade
    #[cfg(debug_assertions)]
    if let Some(p) = std::env::var_os("NAVEGADOR_PERFIL") {
        return Ok(PathBuf::from(p).join("sincronia.dat"));
    }
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("sincronia.dat"))
}

fn config(app: &AppHandle) -> Option<Config> {
    let s = app.state::<Sincronia>();
    if !s.lida.swap(true, Ordering::SeqCst) {
        let lida = arquivo_config(app)
            .ok()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|c| senhas::abrir(&c).ok())
            .and_then(|j| serde_json::from_slice::<Config>(&j).ok());
        *s.config.lock().unwrap() = lida;
    }
    let c = s.config.lock().unwrap().clone();
    c
}

fn gravar_config(app: &AppHandle, c: Option<Config>) -> Result<(), String> {
    let caminho = arquivo_config(app)?;
    match &c {
        Some(c) => {
            std::fs::create_dir_all(caminho.parent().unwrap()).map_err(|e| e.to_string())?;
            let cifrado = senhas::proteger(&serde_json::to_vec(c).map_err(|e| e.to_string())?)?;
            std::fs::write(&caminho, cifrado).map_err(|e| e.to_string())?;
        }
        None => {
            let _ = std::fs::remove_file(&caminho);
        }
    }
    let s = app.state::<Sincronia>();
    s.lida.store(true, Ordering::SeqCst);
    *s.config.lock().unwrap() = c;
    Ok(())
}

fn chave_de(c: &Config) -> Result<Vec<u8>, String> {
    b64().decode(&c.chave).map_err(|e| e.to_string())
}

fn estado_atual(app: &AppHandle) -> Estado {
    let s = app.state::<Sincronia>();
    let mut e = s.estado.lock().unwrap().clone();
    match config(app) {
        Some(c) => {
            e.ligada = true;
            e.pasta = c.pasta.display().to_string();
            e.nome = c.nome.clone();
            e.tipos = Some(c.tipos);
        }
        None => e = Estado::default(),
    }
    let mut outros: Vec<Outro> = s.outros.lock().unwrap().values().cloned().collect();
    outros.sort_by(|a, b| b.quando.cmp(&a.quando));
    e.outros = outros;
    e
}

fn avisar(app: &AppHandle) {
    let e = estado_atual(app);
    janelas::emitir_na_principal(&app, "sincronia-estado", e.clone());
    let _ = app.emit_to(JANELA, "sincronia-estado", e);
}

/// As senhas mudaram (senhas.rs): a barra faz uma rodada logo (nao espera os 2 minutos). Senha
/// que veio de outro computador tambem passa aqui: a rodada seguinte nao acha nada novo e para.
pub fn senhas_mudaram(app: &AppHandle) {
    if app.try_state::<Sincronia>().is_some_and(|s| s.config.lock().unwrap().is_some()) {
        janelas::emitir_na_principal(&app, "sincronia-mudou", ());
    }
}

// ---------- a pasta ----------

fn ler_chave(pasta: &Path) -> Result<Option<ArquivoChave>, String> {
    match std::fs::read(pasta.join(ARQUIVO_CHAVE)) {
        Ok(b) => serde_json::from_slice(&b).map(Some).map_err(|_| "o arquivo chave.kestrel da pasta está estragado".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Grava sem deixar arquivo pela metade para o OneDrive subir
fn gravar_inteiro(caminho: &Path, dados: &[u8]) -> Result<(), String> {
    let temporario = caminho.with_extension("tmp");
    std::fs::write(&temporario, dados).map_err(|e| e.to_string())?;
    std::fs::rename(&temporario, caminho).map_err(|e| e.to_string())
}

fn arquivo_do_computador(c: &Config) -> PathBuf {
    c.pasta.join(format!("{}.{EXTENSAO}", c.id))
}

/// Le os arquivos dos outros computadores que mudaram desde a ultima vez (todos se `tudo`).
/// Devolve os pacotes, os erros e os ids de todos os computadores com arquivo na pasta.
fn ler_outros(app: &AppHandle, c: &Config, chave: &[u8], tudo: bool) -> (Vec<Pacote>, Vec<String>, Vec<String>) {
    let s = app.state::<Sincronia>();
    let meu = arquivo_do_computador(c);
    let (mut pacotes, mut erros, mut presentes) = (Vec::new(), Vec::new(), Vec::new());
    let Ok(entradas) = std::fs::read_dir(&c.pasta) else {
        erros.push("a pasta de sincronização não abre".into());
        return (pacotes, erros, presentes);
    };
    for e in entradas.flatten() {
        let p = e.path();
        let nome = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if p == meu || nome == ARQUIVO_CHAVE || p.extension().and_then(|x| x.to_str()) != Some(EXTENSAO) {
            continue;
        }
        let Ok(m) = e.metadata() else { continue };
        let marca = (m.modified().unwrap_or(UNIX_EPOCH), m.len());
        if !tudo {
            if let Some((_, id)) = s.lidos.lock().unwrap().get(&p).filter(|(x, _)| *x == marca) {
                presentes.push(id.clone());
                continue;
            }
        }
        let lido = std::fs::read(&p)
            .map_err(|e| e.to_string())
            .and_then(|b| abrir_pacote(chave, &b))
            .and_then(|j| serde_json::from_slice::<Pacote>(&j).map_err(|e| e.to_string()));
        match lido {
            Ok(pacote) if pacote.id != c.id => {
                s.lidos.lock().unwrap().insert(p, (marca, pacote.id.clone()));
                presentes.push(pacote.id.clone());
                pacotes.push(pacote);
            }
            Ok(pacote) => {
                s.lidos.lock().unwrap().insert(p, (marca, pacote.id));
            }
            // Arquivo que o servico ainda esta baixando: tenta de novo na proxima vez
            Err(e) => erros.push(format!("{nome}: {e}")),
        }
    }
    // Copia de conflito do OneDrive ("id-PC.kestrel"): fica a mais nova de cada computador
    pacotes.sort_by(|a, b| b.quando.cmp(&a.quando));
    let mut vistos = std::collections::HashSet::new();
    pacotes.retain(|p| vistos.insert(p.id.clone()));
    presentes.sort();
    presentes.dedup();
    (pacotes, erros, presentes)
}

/// Uma rodada: le o que mudou nos outros computadores (junta as senhas aqui; o resto volta para a
/// barra juntar) e grava o arquivo deste computador se algo mudou. `dados`: o pacote da barra, ou
/// null quando nada mudou nela desde a ultima rodada.
#[tauri::command]
pub async fn sincronizar(app: AppHandle, dados: Option<Value>, tudo: Option<bool>) -> Result<Resposta, String> {
    let Some(c) = config(&app) else { return Ok(Resposta { ligada: false, tipos: None, remotos: Vec::new(), presentes: Vec::new() }) };
    let s = app.state::<Sincronia>();
    let _vez = s.rodando.lock().await;
    if let Some(d) = dados {
        *s.dados.lock().unwrap() = Some(d);
    }
    let app2 = app.clone();
    let r = tauri::async_runtime::spawn_blocking(move || rodada(&app2, &c, tudo.unwrap_or(false)))
        .await
        .map_err(|e| e.to_string())?;
    {
        let mut e = s.estado.lock().unwrap();
        match &r {
            Ok((_, erros, _)) => {
                e.ultima = Some(agora_ms());
                e.erro = (!erros.is_empty()).then(|| erros.join("; "));
            }
            Err(erro) => e.erro = Some(erro.clone()),
        }
    }
    avisar(&app);
    let (remotos, _, presentes) = r?;
    Ok(Resposta { ligada: true, tipos: config(&app).map(|c| c.tipos), remotos, presentes })
}

fn rodada(app: &AppHandle, c: &Config, tudo: bool) -> Result<(Vec<Remoto>, Vec<String>, Vec<String>), String> {
    let s = app.state::<Sincronia>();
    let chave = chave_de(c)?;
    if !c.pasta.is_dir() {
        return Err(format!("a pasta {} não existe mais", c.pasta.display()));
    }
    let (pacotes, erros, presentes) = ler_outros(app, c, &chave, tudo);
    s.outros.lock().unwrap().retain(|id, _| presentes.contains(id));
    let mut remotos = Vec::new();
    for p in pacotes {
        if c.tipos.senhas {
            if let Some(r) = &p.senhas {
                senhas::juntar_da_sincronia(app, r)?;
            }
        }
        s.outros.lock().unwrap().insert(p.id.clone(), Outro { id: p.id.clone(), nome: p.nome.clone(), quando: p.quando });
        remotos.push(Remoto { id: p.id, nome: p.nome, quando: p.quando, dados: filtrar(&p.dados, c.tipos) });
    }
    // O arquivo deste computador: so quando a barra ja mandou o pacote dela
    let Some(dados) = s.dados.lock().unwrap().clone() else { return Ok((remotos, erros, presentes)) };
    let senhas = if c.tipos.senhas { Some(senhas::para_sincronia(app)?) } else { None };
    let mut pacote = Pacote { v: 1, id: c.id.clone(), nome: c.nome.clone(), quando: 0, dados: filtrar(&dados, c.tipos), senhas };
    let resumo = {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        serde_json::to_vec(&pacote).map_err(|e| e.to_string())?.hash(&mut h);
        h.finish()
    };
    let meu = arquivo_do_computador(c);
    if *s.gravado.lock().unwrap() != Some(resumo) || !meu.exists() {
        pacote.quando = agora_ms();
        let json = serde_json::to_vec(&pacote).map_err(|e| e.to_string())?;
        gravar_inteiro(&meu, &fechar_pacote(&chave, &json)?)?;
        *s.gravado.lock().unwrap() = Some(resumo);
    }
    Ok((remotos, erros, presentes))
}

// ---------- comandos da janela Sincronizacao ----------

#[tauri::command]
pub async fn sincronia_estado(app: AppHandle) -> Estado {
    estado_atual(&app)
}

/// Pastas que ja sincronizam sozinhas neste computador, com a subpasta Kestrel
#[tauri::command]
pub async fn sincronia_pastas() -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = Vec::new();
    let mut por = |nome: &str, p: PathBuf| {
        let k = p.join("Kestrel").display().to_string();
        if p.is_dir() && !v.iter().any(|(_, x)| x.eq_ignore_ascii_case(&k)) {
            v.push((nome.into(), k));
        }
    };
    for var in ["OneDriveConsumer", "OneDrive", "OneDriveCommercial"] {
        if let Some(p) = std::env::var_os(var) {
            por("OneDrive", PathBuf::from(p));
        }
    }
    // Google Drive para computador: unidade G: por padrao
    for nome in ["Meu Drive", "My Drive"] {
        por("Google Drive", PathBuf::from(format!("G:\\{nome}")));
    }
    if let Some(casa) = std::env::var_os("USERPROFILE") {
        por("Dropbox", PathBuf::from(casa).join("Dropbox"));
    }
    v
}

/// A pasta ja tem a sincronizacao de outro computador (a senha tem de ser a mesma)?
#[tauri::command]
pub async fn sincronia_pasta_usada(pasta: String) -> Result<bool, String> {
    Ok(ler_chave(Path::new(pasta.trim()))?.is_some())
}

#[tauri::command]
pub async fn sincronia_escolher(window: tauri::Window, inicial: Option<String>) -> Result<Option<String>, String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    tauri::async_runtime::spawn_blocking(move || escolher_pasta(hwnd, inicial))
        .await
        .map_err(|e| e.to_string())?
}

fn escolher_pasta(hwnd: isize, inicial: Option<String>) -> Result<Option<String>, String> {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
            UI::Shell::{FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH},
        },
    };
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let d: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
        let o = d.GetOptions().map_err(|e| e.to_string())?;
        d.SetOptions(o | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM).map_err(|e| e.to_string())?;
        let _ = d.SetTitle(&HSTRING::from("Pasta para sincronizar o Kestrel"));
        if let Some(i) = inicial.filter(|i| Path::new(i).is_dir()) {
            if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(i), None) {
                let _ = d.SetFolder(&item);
            }
        }
        if let Err(e) = d.Show(Some(HWND(hwnd as _))) {
            return if e.code() == ERROR_CANCELLED.to_hresult() { Ok(None) } else { Err(e.to_string()) };
        }
        let item = d.GetResult().map_err(|e| e.to_string())?;
        let nome = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|e| e.to_string())?;
        let caminho = nome.to_string().map_err(|e| e.to_string());
        CoTaskMemFree(Some(nome.0 as _));
        caminho.map(Some)
    }
}

/// Liga a sincronizacao nesta pasta. Pasta nova: a senha vira a senha de sincronizacao (os outros
/// computadores usam a mesma). Pasta ja usada: confere a senha pela prova do chave.kestrel.
/// Sincronizar as senhas pede o Windows Hello, como exportar.
#[tauri::command]
pub async fn sincronia_ligar(app: AppHandle, window: tauri::Window, pasta: String, senha: String, tipos: Tipos) -> Result<Estado, String> {
    let pasta = PathBuf::from(pasta.trim());
    if !pasta.is_absolute() {
        return Err("Escolha uma pasta do computador (ex.: C:\\Users\\voce\\OneDrive\\Kestrel).".into());
    }
    if senha.chars().count() < SENHA_MINIMA {
        return Err(format!("A senha de sincronização precisa de pelo menos {SENHA_MINIMA} caracteres."));
    }
    if tipos.senhas {
        senhas::verificar(&app, &window, "sincronizar as senhas").await?;
    }
    let p2 = pasta.clone();
    let chave = tauri::async_runtime::spawn_blocking(move || -> Result<[u8; 32], String> {
        std::fs::create_dir_all(&p2).map_err(|e| format!("não deu para criar a pasta: {e}"))?;
        match ler_chave(&p2)? {
            Some(a) => {
                let sal = b64().decode(&a.sal).map_err(|_| "chave.kestrel estragado")?;
                let chave = derivar(&senha, &sal, a.voltas);
                let prova = b64().decode(&a.prova).map_err(|_| "chave.kestrel estragado")?;
                match decifrar(&chave, &prova) {
                    Ok(p) if p == PROVA => Ok(chave),
                    _ => Err("Essa não é a senha de sincronização usada nesta pasta. Use a mesma do outro computador.".into()),
                }
            }
            None => {
                let sal = aleatorio::<16>()?;
                let chave = derivar(&senha, &sal, VOLTAS);
                let a = ArquivoChave {
                    kestrel: "sincronia".into(),
                    v: 1,
                    sal: b64().encode(sal),
                    voltas: VOLTAS,
                    prova: b64().encode(cifrar(&chave, PROVA)?),
                };
                gravar_inteiro(&p2.join(ARQUIVO_CHAVE), &serde_json::to_vec_pretty(&a).map_err(|e| e.to_string())?)?;
                Ok(chave)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    let id: String = aleatorio::<8>()?.iter().map(|b| format!("{b:02x}")).collect();
    let c = Config { pasta, chave: b64().encode(chave), id, nome: nome_do_computador(), tipos };
    reiniciar(&app);
    gravar_config(&app, Some(c))?;
    avisar(&app);
    janelas::emitir_na_principal(&app, "sincronia-agora", ());
    Ok(estado_atual(&app))
}

fn reiniciar(app: &AppHandle) {
    let s = app.state::<Sincronia>();
    s.lidos.lock().unwrap().clear();
    *s.gravado.lock().unwrap() = None;
    s.outros.lock().unwrap().clear();
    *s.estado.lock().unwrap() = Estado::default();
}

/// Liga ou desliga o que sincroniza. Ligar as senhas pede o Windows Hello.
#[tauri::command]
pub async fn sincronia_tipos(app: AppHandle, window: tauri::Window, tipos: Tipos) -> Result<Estado, String> {
    let mut c = config(&app).ok_or("a sincronização está desligada")?;
    if tipos.senhas && !c.tipos.senhas {
        senhas::verificar(&app, &window, "sincronizar as senhas").await?;
    }
    c.tipos = tipos;
    gravar_config(&app, Some(c))?;
    // Os outros computadores voltam inteiros (um tipo religado precisa de tudo de novo)
    reiniciar(&app);
    avisar(&app);
    janelas::emitir_na_principal(&app, "sincronia-agora", ());
    Ok(estado_atual(&app))
}

/// Desliga neste computador e tira o arquivo dele da pasta (os outros param de ver as abas
/// dele). O que ja veio dos outros fica.
#[tauri::command]
pub async fn sincronia_desligar(app: AppHandle) -> Result<Estado, String> {
    if let Some(c) = config(&app) {
        let _ = std::fs::remove_file(arquivo_do_computador(&c));
    }
    gravar_config(&app, None)?;
    reiniciar(&app);
    *app.state::<Sincronia>().dados.lock().unwrap() = None;
    avisar(&app);
    Ok(estado_atual(&app))
}

/// "Sincronizar agora" na janela: a barra faz a rodada (ela tem os favoritos e o historico)
#[tauri::command]
pub async fn sincronia_agora(app: AppHandle) {
    janelas::emitir_na_principal(&app, "sincronia-agora", ());
}

#[tauri::command]
pub async fn sincronia_abrir_pasta(app: AppHandle) -> Result<(), String> {
    let c = config(&app).ok_or("a sincronização está desligada")?;
    std::process::Command::new("explorer").arg(&c.pasta).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn abrir_sincronia(app: AppHandle) -> Result<(), String> {
    if let Some(j) = app.get_webview_window(JANELA) {
        let _ = j.unminimize();
        return j.set_focus().map_err(|e| e.to_string());
    }
    let claro = janelas::principal(&app).and_then(|j| j.theme().ok()) == Some(tauri::Theme::Light);
    let mut janela = WebviewWindowBuilder::new(&app, JANELA, WebviewUrl::App("sincronia.html".into()));
    if let Some(p) = crate::pasta_do_espaco(&app, crate::ESPACO_PADRAO)? {
        janela = janela.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    janela
        .ambiente() // igual as abas (mesma pasta do WebView2)
        .title("Sincronização")
        .theme(crate::tema_da_janela())
        .inner_size(640.0, 680.0)
        .min_inner_size(480.0, 420.0)
        .background_color(if claro { tauri::webview::Color(245, 245, 247, 255) } else { tauri::webview::Color(28, 28, 30, 255) })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn cifra_ida_e_volta() {
        let chave = derivar("senha de teste", b"sal-de-16-bytes!", 1000);
        assert_eq!(chave, derivar("senha de teste", b"sal-de-16-bytes!", 1000));
        assert_ne!(chave, derivar("outra senha", b"sal-de-16-bytes!", 1000));
        let json = br#"{"favoritos":{"itens":[{"url":"https://exemplo.com/"}]}}"#;
        let arquivo = fechar_pacote(&chave, json).unwrap();
        assert!(arquivo.starts_with(CABECALHO));
        assert!(!arquivo.windows(7).any(|j| j == b"exemplo"));
        assert_eq!(abrir_pacote(&chave, &arquivo).unwrap(), json);
        // Outra chave ou um byte trocado: nao abre
        assert!(abrir_pacote(&derivar("outra senha", b"sal-de-16-bytes!", 1000), &arquivo).is_err());
        let mut estragado = arquivo.clone();
        *estragado.last_mut().unwrap() ^= 1;
        assert!(abrir_pacote(&chave, &estragado).is_err());
        assert!(abrir_pacote(&chave, b"KESTREL1curto").is_err());
        // Cada gravacao com nonce novo
        assert_ne!(fechar_pacote(&chave, json).unwrap(), arquivo);
    }

    #[test]
    fn so_os_tipos_ligados() {
        let d = serde_json::json!({ "favoritos": 1, "historico": 2, "visitas": 3, "abas": 4, "outra": 5, "paraLer": 6, "salvos": 7 });
        let t = Tipos { favoritos: true, historico: false, senhas: true, abas: true };
        assert_eq!(filtrar(&d, t), serde_json::json!({ "favoritos": 1, "abas": 4, "paraLer": 6, "salvos": 7 }));
        let t = Tipos { favoritos: false, historico: true, senhas: false, abas: false };
        assert_eq!(filtrar(&d, t), serde_json::json!({ "historico": 2, "visitas": 3 }));
    }
}
