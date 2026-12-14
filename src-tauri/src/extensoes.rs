// Extensoes do Chrome descompactadas em <dados do app>/extensoes (uma pasta cada). sincronizar()
// deixa o perfil de cada aba normal igual a pasta (main.rs: criar_aba); aqui a barra e as
// Configuracoes ficam sabendo quais sao, para abrir o painel de cada uma e remover. O WebView2 nao tem barra de extensoes: o painel (action.default_popup)
// abre pelo endereco chrome-extension://<id>/<painel>.
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use webview2_com::{
    take_pwstr, BrowserExtensionRemoveCompletedHandler, Microsoft::Web::WebView2::Win32::*,
    ProfileAddBrowserExtensionCompletedHandler,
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

/// Pastas de extensao (com manifest.json) dentro de `raiz`
fn pastas(raiz: &Path) -> Vec<PathBuf> {
    let itens = fs::read_dir(raiz).into_iter().flatten().flatten().map(|e| e.path());
    itens.filter(|p| p.join("manifest.json").is_file()).collect()
}

/// Deixa o perfil da aba igual a pasta de extensoes: tira as que sairam da pasta e, com
/// `adicionar`, poe as que faltam. A pasta manda: cada espaco tem um perfil, e e assim que uma
/// extensao removida nas Configuracoes sai de todos. So adiciona as que faltam porque adicionar
/// de novo (o que o wry faz com extensions_path a cada webview) recarrega a extensao, e o
/// recarregamento derruba as paginas dela que estao abertas (vao para a NTP), inclusive o painel
/// que a aba nova esta abrindo.
pub fn sincronizar(core: &ICoreWebView2, raiz: PathBuf, adicionar: bool) {
    let Ok(perfil) = (unsafe { core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()) })
        .and_then(|p| p.cast::<ICoreWebView2Profile7>())
    else {
        return;
    };
    let mut caminho = PWSTR::null();
    if unsafe { perfil.ProfilePath(&mut caminho) }.is_err() {
        return;
    }
    let caminho = take_pwstr(caminho);
    let p = perfil.clone();
    let terminou = ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |_, lista| {
        let pastas = pastas(&raiz);
        let ids: Vec<String> = pastas.iter().map(|p| id_da_pasta(p)).collect();
        let mut instaladas = Vec::new();
        if let Some(l) = lista {
            let mut n = 0;
            unsafe { l.Count(&mut n)? };
            for i in 0..n {
                let extensao = unsafe { l.GetValueAtIndex(i)? };
                let mut id = PWSTR::null();
                unsafe { extensao.Id(&mut id)? };
                let id = take_pwstr(id);
                if !ids.contains(&id) && mudar(&caminho, &id, false) {
                    let (c, i) = (caminho.clone(), id.clone());
                    let feito = BrowserExtensionRemoveCompletedHandler::create(Box::new(move |r| {
                        if r.is_err() {
                            esquecer(&c, &i);
                        }
                        Ok(())
                    }));
                    if unsafe { extensao.Remove(&feito) }.is_err() {
                        esquecer(&caminho, &id);
                    }
                }
                instaladas.push(id);
            }
        }
        if !adicionar {
            return Ok(());
        }
        for (pasta, id) in pastas.iter().zip(&ids) {
            if instaladas.contains(id) || !mudar(&caminho, id, true) {
                continue;
            }
            let (c, i) = (caminho.clone(), id.clone());
            let feito = ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |r, _| {
                if r.is_err() {
                    esquecer(&c, &i);
                }
                Ok(())
            }));
            if unsafe { p.AddBrowserExtension(&HSTRING::from(pasta.as_path()), &feito) }.is_err() {
                esquecer(&caminho, id);
            }
        }
        Ok(())
    }));
    let _ = unsafe { perfil.GetBrowserExtensions(&terminou) };
}

/// O que ja foi pedido ao WebView2 para cada extensao em cada perfil (true = posta). Varias
/// webviews dividem o perfil e sincronizam juntas, algumas com a lista de antes da mudanca: sem
/// isto, o mesmo perfil recebe a extensao duas vezes (recarrega) ou a remocao duas vezes (o
/// processo do WebView2 cai). Esquece quando o WebView2 diz que falhou.
static PEDIDOS: Mutex<Vec<(String, bool)>> = Mutex::new(Vec::new());

/// Marca que a extensao vai ficar `posta` (ou nao) no perfil; false se ja foi pedido isso
fn mudar(perfil: &str, id: &str, posta: bool) -> bool {
    let chave = format!("{perfil}|{id}");
    let mut pedidos = PEDIDOS.lock().unwrap_or_else(|e| e.into_inner());
    match pedidos.iter_mut().find(|(c, _)| *c == chave) {
        Some((_, atual)) if *atual == posta => false,
        Some((_, atual)) => {
            *atual = posta;
            true
        }
        None => {
            pedidos.push((chave, posta));
            true
        }
    }
}

fn esquecer(perfil: &str, id: &str) {
    let chave = format!("{perfil}|{id}");
    PEDIDOS.lock().unwrap_or_else(|e| e.into_inner()).retain(|(c, _)| *c != chave);
}

/// Remove a extensao: apaga a pasta dela e tira dos perfis das webviews abertas (os espacos sem
/// aba aberta tiram na proxima aba, pelo sincronizar).
#[tauri::command]
pub fn remover_extensao(app: AppHandle, id: String) -> Result<(), String> {
    let raiz = crate::raiz_extensoes(&app).ok_or("sem pasta de dados")?;
    let pasta = pastas(&raiz).into_iter().find(|p| id_da_pasta(p) == id).ok_or("extensao nao encontrada")?;
    fs::remove_dir_all(&pasta).map_err(|e| format!("nao deu para apagar {}: {e}", pasta.display()))?;
    for webview in app.webviews().into_values() {
        let raiz = raiz.clone();
        crate::nativo::com_core(&webview, move |core| sincronizar(&core, raiz, false));
    }
    Ok(())
}

/// Abre a pasta de extensoes no Explorer (cria se ainda nao existir)
#[tauri::command]
pub fn abrir_pasta_extensoes(app: AppHandle) -> Result<(), String> {
    let raiz = crate::raiz_extensoes(&app).ok_or("sem pasta de dados")?;
    fs::create_dir_all(&raiz).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer").arg(&raiz).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn extensoes(app: AppHandle) -> Vec<Extensao> {
    let Some(raiz) = crate::raiz_extensoes(&app) else { return vec![] };
    let mut lista: Vec<Extensao> = pastas(&raiz).iter().filter_map(|p| ler(p)).collect();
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
    fn pede_cada_mudanca_uma_vez_por_perfil() {
        assert!(mudar("perfil-1", "abc", false));
        assert!(!mudar("perfil-1", "abc", false), "remocao repetida no mesmo perfil");
        assert!(mudar("perfil-2", "abc", false), "outro perfil remove tambem");
        assert!(mudar("perfil-1", "abc", true), "voltou para a pasta: adiciona");
        assert!(!mudar("perfil-1", "abc", true));
        esquecer("perfil-1", "abc");
        assert!(mudar("perfil-1", "abc", true), "falhou: pode tentar de novo");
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
