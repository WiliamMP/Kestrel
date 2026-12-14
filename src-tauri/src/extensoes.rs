// Extensoes do Chrome descompactadas em <dados do app>/extensoes (uma pasta cada). instalar() poe
// no perfil de cada aba normal as que faltam (main.rs: criar_aba); aqui a barra tambem fica
// sabendo quais sao, para abrir o painel de cada uma. O WebView2 nao tem barra de extensoes: o painel (action.default_popup)
// abre pelo endereco chrome-extension://<id>/<painel>.
use std::{
    fs,
    path::{Path, PathBuf},
};

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use webview2_com::{
    take_pwstr, Microsoft::Web::WebView2::Win32::*, ProfileAddBrowserExtensionCompletedHandler,
    ProfileGetBrowserExtensionsCompletedHandler,
};
use windows::core::{Interface, HSTRING, PWSTR};

#[derive(Serialize)]
pub struct Extensao {
    pub nome: String,
    pub id: String,
    /// Endereco do painel (chrome-extension://...), se a extensao tiver um
    pub painel: Option<String>,
    /// Icone como data: URL (a barra nao pode carregar chrome-extension://)
    pub icone: Option<String>,
}

/// Id de extensao carregada de uma pasta, como o Chromium calcula: SHA-256 do caminho
/// (UTF-16 no Windows), 32 primeiros digitos hexadecimais trocados por a-p.
fn id_da_pasta(pasta: &Path) -> String {
    let bytes: Vec<u8> = pasta.as_os_str().to_string_lossy().encode_utf16().flat_map(u16::to_le_bytes).collect();
    Sha256::digest(&bytes)
        .iter()
        .flat_map(|b| [b >> 4, b & 0xf])
        .take(32)
        .map(|n| (b'a' + n) as char)
        .collect()
}

/// "__MSG_extName__" -> texto do _locales da extensao (idioma padrao dela)
fn traduzir(pasta: &Path, manifesto: &Value, texto: &str) -> String {
    let Some(chave) = texto.strip_prefix("__MSG_").and_then(|s| s.strip_suffix("__")) else { return texto.into() };
    let idioma = manifesto.get("default_locale").and_then(Value::as_str).unwrap_or("en");
    let mensagens: Option<Value> = fs::read_to_string(pasta.join("_locales").join(idioma).join("messages.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());
    mensagens
        .as_ref()
        .and_then(Value::as_object)
        .and_then(|m| m.iter().find(|(k, _)| k.eq_ignore_ascii_case(chave)))
        .and_then(|(_, v)| v.get("message")?.as_str().map(String::from))
        .unwrap_or_else(|| texto.into())
}

/// Caminho dentro da extensao, sem sair dela ("../" ou absoluto nao valem)
fn dentro(pasta: &Path, relativo: &str) -> Option<std::path::PathBuf> {
    let rel = Path::new(relativo.trim_start_matches('/'));
    rel.components().all(|c| matches!(c, std::path::Component::Normal(_))).then(|| pasta.join(rel))
}

/// Maior icone da acao (ou da extensao) como data: URL
fn icone(pasta: &Path, manifesto: &Value) -> Option<String> {
    let lista = manifesto
        .pointer("/action/default_icon")
        .filter(|v| v.is_object())
        .or_else(|| manifesto.get("icons"))?
        .as_object()?;
    let (_, arquivo) = lista.iter().max_by_key(|(tamanho, _)| tamanho.parse::<u32>().unwrap_or(0))?;
    let caminho = dentro(pasta, arquivo.as_str()?)?;
    let tipo = match caminho.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "jpg" | "jpeg" => "image/jpeg",
        _ => return None,
    };
    let bytes = fs::read(&caminho).ok().filter(|b| b.len() < 512 * 1024)?;
    Some(format!("data:{tipo};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

fn ler(pasta: &Path) -> Option<Extensao> {
    let manifesto: Value = serde_json::from_str(&fs::read_to_string(pasta.join("manifest.json")).ok()?).ok()?;
    let id = id_da_pasta(pasta);
    let nome = traduzir(pasta, &manifesto, manifesto.get("name")?.as_str()?);
    let painel = manifesto
        .pointer("/action/default_popup")
        .and_then(Value::as_str)
        .filter(|p| dentro(pasta, p).is_some())
        .map(|p| format!("chrome-extension://{id}/{}", p.trim_start_matches('/')));
    Some(Extensao { nome, painel, icone: icone(pasta, &manifesto), id })
}

/// Instala no perfil da aba as extensoes da pasta que ainda nao estao nele. O perfil guarda as
/// instaladas; adicionar de novo (o que o wry faz com extensions_path a cada webview) recarrega a
/// extensao, e o recarregamento derruba as paginas dela que estao abertas (vao para a NTP),
/// inclusive o painel que a aba nova esta abrindo.
pub fn instalar(core: &ICoreWebView2, raiz: PathBuf) {
    let Ok(perfil) = (unsafe { core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()) })
        .and_then(|p| p.cast::<ICoreWebView2Profile7>())
    else {
        return;
    };
    let p = perfil.clone();
    let terminou = ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |_, lista| {
        let mut instaladas = Vec::new();
        if let Some(l) = lista {
            let mut n = 0;
            unsafe { l.Count(&mut n)? };
            for i in 0..n {
                let mut id = PWSTR::null();
                unsafe { l.GetValueAtIndex(i)?.Id(&mut id)? };
                instaladas.push(take_pwstr(id));
            }
        }
        let pastas = fs::read_dir(&raiz).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir());
        // ponytail: duas abas criadas antes da primeira instalacao terminar adicionam duas vezes
        // (um recarregamento so na primeira vez); trava por perfil se incomodar
        for pasta in pastas.filter(|p| !instaladas.contains(&id_da_pasta(p))) {
            let feito = ProfileAddBrowserExtensionCompletedHandler::create(Box::new(|_, _| Ok(())));
            unsafe { p.AddBrowserExtension(&HSTRING::from(pasta.as_path()), &feito)? };
        }
        Ok(())
    }));
    let _ = unsafe { perfil.GetBrowserExtensions(&terminou) };
}

#[tauri::command]
pub async fn extensoes(app: AppHandle) -> Vec<Extensao> {
    let Some(raiz) = crate::pasta_extensoes(&app) else { return vec![] };
    let Ok(itens) = fs::read_dir(raiz) else { return vec![] };
    let mut lista: Vec<Extensao> = itens.flatten().filter(|e| e.path().is_dir()).filter_map(|e| ler(&e.path())).collect();
    lista.sort_by(|a, b| a.nome.to_lowercase().cmp(&b.nome.to_lowercase()));
    lista
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn id_igual_ao_do_chromium() {
        // Mesmo calculo que deu o id real do WebView2 numa maquina de teste
        let pasta = Path::new(r"C:\Users\Exemplo\AppData\Local\io.github.wiliammp.kestrel\extensoes\bitwarden");
        assert_eq!(id_da_pasta(pasta), "dmaebdleficnannjpoieaggoeakajihn");
    }

    #[test]
    fn caminho_nao_sai_da_extensao() {
        let p = Path::new(r"C:\ext");
        assert!(dentro(p, "popup/index.html").is_some());
        assert!(dentro(p, "/popup/index.html").is_some());
        assert!(dentro(p, "../segredo.txt").is_none());
        assert!(dentro(p, r"C:\Windows\win.ini").is_none());
    }
}
