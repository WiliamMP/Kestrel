// Instalar extensao da Chrome Web Store: baixa o pacote (CRX) do mesmo endereco que o Chrome
// usa, confere que a chave dentro dele da o id pedido, descompacta em <extensoes>/<id> e poe a
// chave no manifest.json. Com a chave, o WebView2 da a extensao o mesmo id da loja (o painel,
// os dados guardados e os logins por OAuth de algumas dependem dele).
use std::{
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
};

use base64::Engine;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::extensoes::{self, Extensao};

/// Pacote maior que isso nao e extensao normal (o Bitwarden tem uns 30 MB descompactado)
const MAX_BAIXADO: usize = 200 * 1024 * 1024;
const MAX_DESCOMPACTADO: u64 = 500 * 1024 * 1024;

fn id_valido(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

fn u32_em(b: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?) as usize)
}

/// Le um varint do protobuf e anda o cursor
fn varint(b: &mut &[u8]) -> Option<u64> {
    let mut v = 0u64;
    for i in 0..10 {
        let (&byte, resto) = b.split_first()?;
        *b = resto;
        v |= u64::from(byte & 0x7f) << (7 * i);
        if byte & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

/// Campos de tamanho variavel (tipo 2) de uma mensagem protobuf: (numero, bytes). Os outros
/// tipos sao pulados; mensagem quebrada para no ponto da quebra.
fn campos(mut b: &[u8]) -> Vec<(u64, &[u8])> {
    let mut lista = Vec::new();
    while !b.is_empty() {
        let Some(chave) = varint(&mut b) else { break };
        let (numero, tipo) = (chave >> 3, chave & 7);
        match tipo {
            0 => {
                if varint(&mut b).is_none() {
                    break;
                }
            }
            1 | 5 => {
                let n = if tipo == 1 { 8 } else { 4 };
                let Some(resto) = b.get(n..) else { break };
                b = resto;
            }
            2 => {
                let Some(n) = varint(&mut b).map(|n| n as usize) else { break };
                let (Some(valor), Some(resto)) = (b.get(..n), b.get(n..)) else { break };
                lista.push((numero, valor));
                b = resto;
            }
            _ => break,
        }
    }
    lista
}

/// Separa o zip e a chave publica do pacote CRX (versao 2 ou 3). So aceita se uma das chaves
/// do pacote der o id pedido: o pacote e mesmo daquela extensao.
fn abrir_crx<'a>(b: &'a [u8], id: &str) -> Result<(&'a [u8], Vec<u8>), String> {
    if b.get(..4) != Some(b"Cr24") {
        return Err("a loja não mandou um pacote de extensão".into());
    }
    let quebrado = || "pacote da extensão quebrado".to_string();
    let (chaves, zip): (Vec<&[u8]>, &[u8]) = match u32_em(b, 4) {
        Some(3) => {
            // Cabecalho protobuf: campos 2 e 3 = provas de chave (1 = chave publica)
            let n = u32_em(b, 8).ok_or_else(quebrado)?;
            let cabecalho = b.get(12..12 + n).ok_or_else(quebrado)?;
            let chaves = campos(cabecalho)
                .into_iter()
                .filter(|(numero, _)| *numero == 2 || *numero == 3)
                .flat_map(|(_, prova)| campos(prova).into_iter().filter(|(n, _)| *n == 1).map(|(_, k)| k))
                .collect();
            (chaves, &b[12 + n..])
        }
        Some(2) => {
            let (nc, na) = (u32_em(b, 8).ok_or_else(quebrado)?, u32_em(b, 12).ok_or_else(quebrado)?);
            let chave = b.get(16..16 + nc).ok_or_else(quebrado)?;
            (vec![chave], b.get(16 + nc + na..).ok_or_else(quebrado)?)
        }
        _ => return Err("versão de pacote de extensão desconhecida".into()),
    };
    let chave = chaves.into_iter().find(|k| extensoes::para_id(k) == id).ok_or("o pacote não é da extensão pedida")?;
    Ok((zip, chave.to_vec()))
}

/// Descompacta o zip em `destino`, sem deixar arquivo sair dele
fn extrair(zip: &[u8], destino: &Path) -> Result<(), String> {
    let mut arquivo = zip::ZipArchive::new(Cursor::new(zip)).map_err(|e| format!("pacote da extensão quebrado: {e}"))?;
    let mut total = 0u64;
    for i in 0..arquivo.len() {
        let mut item = arquivo.by_index(i).map_err(|e| e.to_string())?;
        let Some(relativo) = item.enclosed_name() else { return Err("pacote com caminho inválido".into()) };
        let caminho = destino.join(relativo);
        if item.is_dir() {
            fs::create_dir_all(&caminho).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(pai) = caminho.parent() {
            fs::create_dir_all(pai).map_err(|e| e.to_string())?;
        }
        let mut bytes = Vec::new();
        // +1: passou do limite em vez de cortar calado
        (&mut item).take(MAX_DESCOMPACTADO - total + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        total += bytes.len() as u64;
        if total > MAX_DESCOMPACTADO {
            return Err("extensão grande demais".into());
        }
        fs::write(&caminho, bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Poe a chave publica no manifest.json (o id da extensao passa a ser o da loja)
fn por_chave(pasta: &Path, chave: &[u8]) -> Result<(), String> {
    let mut m = extensoes::manifesto(pasta).ok_or("a extensão não tem manifest.json")?;
    let obj = m.as_object_mut().ok_or("manifest.json inválido")?;
    obj.insert("key".into(), Value::String(base64::engine::general_purpose::STANDARD.encode(chave)));
    fs::write(pasta.join("manifest.json"), serde_json::to_vec_pretty(&m).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

/// Cliente HTTP com a versao do navegador (a loja so manda versoes que rodam nela)
pub(crate) fn cliente() -> Result<(reqwest::Client, String), String> {
    // Mesmo provedor de criptografia do atualizador (o reqwest vem sem um)
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let versao = tauri::webview_version().unwrap_or_else(|_| "140.0.0.0".into());
    let cliente = reqwest::Client::builder()
        .user_agent(format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{versao} Safari/537.36"))
        .build()
        .map_err(|e| e.to_string())?;
    Ok((cliente, versao))
}

const LOJA: &str = "https://clients2.google.com/service/update2/crx";

async fn baixar(id: &str) -> Result<Vec<u8>, String> {
    let (cliente, versao) = cliente()?;
    let url = format!("{LOJA}?response=redirect&prodversion={versao}&acceptformat=crx2,crx3&x=id%3D{id}%26uc");
    let mut resposta = cliente.get(url).send().await.map_err(|e| format!("não deu para falar com a loja: {e}"))?;
    if !resposta.status().is_success() {
        return Err(format!("a loja respondeu {}", resposta.status()));
    }
    let mut bytes = Vec::new();
    while let Some(parte) = resposta.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&parte);
        if bytes.len() > MAX_BAIXADO {
            return Err("extensão grande demais".into());
        }
    }
    if bytes.is_empty() {
        return Err("a loja não mandou a extensão (ela pode não funcionar nesta versão do navegador)".into());
    }
    Ok(bytes)
}

/// Baixa a extensao e deixa pronta numa pasta de trabalho (com ponto: sincronizar ignora)
async fn preparar(raiz: &Path, id: &str) -> Result<PathBuf, String> {
    let bytes = baixar(id).await?;
    let (zip, chave) = abrir_crx(&bytes, id)?;
    let trabalho = raiz.join(format!(".baixando-{id}"));
    let _ = fs::remove_dir_all(&trabalho);
    fs::create_dir_all(&trabalho).map_err(|e| e.to_string())?;
    if let Err(e) = extrair(zip, &trabalho).and_then(|_| por_chave(&trabalho, &chave)) {
        let _ = fs::remove_dir_all(&trabalho);
        return Err(e);
    }
    Ok(trabalho)
}

/// Baixa e instala a extensao `id` da Chrome Web Store. `aba`: a aba da loja, que recebe a
/// extensao na hora (as outras abas e espacos recebem quando abrirem uma aba nova).
#[tauri::command]
pub async fn instalar_da_loja(app: AppHandle, id: String, aba: Option<String>) -> Result<Extensao, String> {
    if !id_valido(&id) {
        return Err("id de extensão inválido".into());
    }
    let raiz = crate::raiz_extensoes(&app).ok_or("sem pasta de dados")?;
    if extensoes::instalada(&raiz, &id) {
        return Err("a extensão já está instalada".into());
    }
    let trabalho = preparar(&raiz, &id).await?;
    let pasta = raiz.join(&id);
    let _ = fs::remove_dir_all(&pasta); // sobra de uma instalacao que nao terminou
    fs::rename(&trabalho, &pasta).map_err(|e| e.to_string())?;
    let extensao = extensoes::ler(&pasta).ok_or("a extensão baixada não tem manifest.json válido")?;
    let barra = crate::janelas::barra_principal(&app).map(|b| b.label().to_string());
    let webviews = [barra, aba].into_iter().flatten().filter_map(|l| app.get_webview(&l));
    for w in webviews {
        let raiz = raiz.clone();
        crate::nativo::com_core(&w, move |core| extensoes::sincronizar(&core, raiz, true));
    }
    Ok(extensao)
}

// ---------- atualizacao das extensoes da loja ----------

/// Extensao instalada pela loja (tem "key" e vem da Chrome Web Store): (id, versao)
fn da_loja(pasta: &Path) -> Option<(String, String)> {
    let m = extensoes::manifesto(pasta)?;
    let chave = m.get("key")?.as_str()?;
    let chave = base64::engine::general_purpose::STANDARD.decode(chave.trim()).ok()?;
    let atualiza = m.get("update_url").and_then(Value::as_str).unwrap_or("");
    if !atualiza.starts_with("https://clients2.google.com/") {
        return None;
    }
    let id = extensoes::para_id(&chave);
    // A pasta tem o nome do id (instalar_da_loja): outra pasta com a mesma chave fica de fora
    let versao = m.get("version")?.as_str()?.to_string();
    (pasta.file_name()?.to_str()? == id).then_some((id, versao))
}

/// Versao nova que a loja oferece na resposta do updatecheck (XML), se houver
fn versao_oferecida(xml: &str) -> Option<String> {
    let inicio = xml.find("<updatecheck")?;
    let tag = &xml[inicio..inicio + xml[inicio..].find('>')?];
    let atributo = |nome: &str| {
        let i = tag.find(&format!(" {nome}=\""))? + nome.len() + 3;
        Some(tag[i..i + tag[i..].find('"')?].to_string())
    };
    (atributo("status")? == "ok").then_some(())?;
    atributo("version")
}

/// "1.10.2" > "1.9.9" (numero a numero)
fn mais_nova(oferecida: &str, atual: &str) -> bool {
    let numeros = |v: &str| v.split('.').map(|n| n.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    numeros(oferecida) > numeros(atual)
}

/// Pergunta a loja se ha versao nova da extensao
async fn tem_versao_nova(id: &str, atual: &str) -> Result<bool, String> {
    let (cliente, versao) = cliente()?;
    let url = format!("{LOJA}?response=updatecheck&prodversion={versao}&acceptformat=crx2,crx3&x=id%3D{id}%26v%3D{atual}%26uc");
    let xml = cliente.get(url).send().await.map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
    Ok(versao_oferecida(&xml).is_some_and(|v| mais_nova(&v, atual)))
}

/// Troca a pasta da extensao pela versao nova e recarrega ela nos perfis abertos (os outros
/// carregam a pasta nova quando abrirem)
async fn atualizar_uma(app: &AppHandle, raiz: &Path, id: &str) -> Result<(), String> {
    let trabalho = preparar(raiz, id).await?;
    let (pasta, velha) = (raiz.join(id), raiz.join(format!(".velha-{id}")));
    let _ = fs::remove_dir_all(&velha);
    fs::rename(&pasta, &velha).map_err(|e| e.to_string())?;
    if let Err(e) = fs::rename(&trabalho, &pasta) {
        let _ = fs::rename(&velha, &pasta); // volta a que estava
        return Err(e.to_string());
    }
    let _ = fs::remove_dir_all(&velha);
    let feitos = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    for w in app.webviews().into_values() {
        let (p, f) = (pasta.clone(), feitos.clone());
        crate::nativo::com_core(&w, move |core| extensoes::recarregar(&core, p, f));
    }
    Ok(())
}

/// Procura e instala versao nova de todas as extensoes da loja
pub async fn atualizar_todas(app: &AppHandle) {
    let Some(raiz) = crate::raiz_extensoes(app) else { return };
    let pastas = fs::read_dir(&raiz).into_iter().flatten().flatten().map(|e| e.path());
    let da_loja: Vec<(String, String)> = pastas.filter_map(|p| da_loja(&p)).collect();
    for (id, versao) in da_loja {
        if tem_versao_nova(&id, &versao).await.unwrap_or(false) {
            let _ = atualizar_uma(app, &raiz, &id).await;
        }
    }
}

/// Ao abrir o navegador (depois de um minuto, para nao pesar na abertura) e a cada 6 horas
pub fn agendar_atualizacoes(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        loop {
            atualizar_todas(&app).await;
            tokio::time::sleep(std::time::Duration::from_secs(6 * 60 * 60)).await;
        }
    });
}

#[cfg(test)]
mod testes {
    use super::*;

    fn protobuf_len(numero: u64, valor: &[u8]) -> Vec<u8> {
        let mut v = vec![((numero << 3) | 2) as u8];
        v.push(valor.len() as u8);
        v.extend_from_slice(valor);
        v
    }

    /// Monta um CRX3 com as chaves dadas e um zip com manifest.json
    fn crx3(chaves: &[&[u8]], zip: &[u8]) -> Vec<u8> {
        let mut cabecalho = Vec::new();
        for k in chaves {
            let prova = [protobuf_len(1, k), protobuf_len(2, b"assinatura")].concat();
            cabecalho.extend(protobuf_len(2, &prova));
        }
        let mut b = b"Cr24".to_vec();
        b.extend(3u32.to_le_bytes());
        b.extend((cabecalho.len() as u32).to_le_bytes());
        b.extend(cabecalho);
        b.extend_from_slice(zip);
        b
    }

    #[test]
    fn crx3_so_com_a_chave_do_id() {
        let id = extensoes::para_id(b"chave-certa");
        let b = crx3(&[b"outra", b"chave-certa"], b"PK-zip");
        let (zip, chave) = abrir_crx(&b, &id).unwrap();
        assert_eq!(zip, b"PK-zip");
        assert_eq!(chave, b"chave-certa");
        assert!(abrir_crx(&crx3(&[b"outra"], b"PK"), &id).is_err(), "pacote de outra extensao");
    }

    #[test]
    fn crx_quebrado_nao_passa() {
        let id = extensoes::para_id(b"k");
        assert!(abrir_crx(b"", &id).is_err());
        assert!(abrir_crx(b"PK\x03\x04", &id).is_err());
        assert!(abrir_crx(b"Cr24\x03\x00\x00\x00\xff\xff\x00\x00", &id).is_err());
        assert!(abrir_crx(b"Cr24\x09\x00\x00\x00\x00\x00\x00\x00", &id).is_err());
    }

    #[test]
    fn extrai_sem_sair_da_pasta() {
        use std::io::Write;
        let mut zip = Vec::new();
        {
            let mut z = zip::ZipWriter::new(Cursor::new(&mut zip));
            let opcoes = zip::write::SimpleFileOptions::default();
            z.start_file("manifest.json", opcoes).unwrap();
            z.write_all(br#"{"name":"x"}"#).unwrap();
            z.start_file("../fora.txt", opcoes).unwrap();
            z.write_all(b"x").unwrap();
            z.finish().unwrap();
        }
        let destino = std::env::temp_dir().join(format!("kestrel-teste-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&destino);
        assert!(extrair(&zip, &destino).is_err(), "caminho com .. recusa o pacote");
        assert!(!destino.parent().unwrap().join("fora.txt").exists());
        let _ = fs::remove_dir_all(&destino);
    }

    #[test]
    fn versao_da_resposta_da_loja() {
        let ok = r#"<?xml version="1.0"?><gupdate protocol="2.0"><app appid="x" status="ok"><updatecheck codebase="https://x/y.crx" fp="1" hash_sha256="ab" size="9" status="ok" version="2026.12.1"/></app></gupdate>"#;
        assert_eq!(versao_oferecida(ok).as_deref(), Some("2026.12.1"));
        let nada = r#"<gupdate><app appid="x" status="ok"><updatecheck status="noupdate"/></app></gupdate>"#;
        assert_eq!(versao_oferecida(nada), None);
        assert_eq!(versao_oferecida("<html>erro</html>"), None);
        assert_eq!(versao_oferecida("<updatecheck status=\"ok\""), None);
    }

    #[test]
    fn compara_versoes_numero_a_numero() {
        assert!(mais_nova("1.10.0", "1.9.9"));
        assert!(mais_nova("2026.12.1", "2026.11.1"));
        assert!(mais_nova("1.0.1", "1.0"));
        assert!(!mais_nova("1.0", "1.0"));
        assert!(!mais_nova("1.9", "1.10"));
    }

    #[test]
    fn ids_validos() {
        assert!(id_valido("mimajllkabjcophlbbbmhjailbbaepgb"));
        assert!(!id_valido("mimajllkabjcophlbbbmhjailbbaepgz"));
        assert!(!id_valido("../../x"));
    }
}
