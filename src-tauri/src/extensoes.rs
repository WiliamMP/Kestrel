// Extensoes do Chrome descompactadas em <dados do app>/extensoes (uma pasta cada). sincronizar()
// deixa o perfil de cada aba normal igual a pasta (main.rs: criar_aba); aqui a barra e as
// Configuracoes ficam sabendo quais sao, para abrir o painel de cada uma e remover. O WebView2
// nao tem barra de extensoes: o painel (action.default_popup) abre pelo endereco
// chrome-extension://<id>/<painel> (painel.rs). As da Chrome Web Store chegam por loja.rs.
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

/// Id de extensao como o Chromium calcula: SHA-256, 32 primeiros digitos hexadecimais
/// trocados por a-p.
pub fn para_id(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().flat_map(|b| [b >> 4, b & 0xf]).take(32).map(|n| (b'a' + n) as char).collect()
}

/// Id de extensao carregada de uma pasta sem "key" no manifesto: vem do caminho (UTF-16 no Windows)
fn id_da_pasta(pasta: &Path) -> String {
    let bytes: Vec<u8> = pasta.as_os_str().to_string_lossy().encode_utf16().flat_map(u16::to_le_bytes).collect();
    para_id(&bytes)
}

/// Id que o WebView2 da a extensao da pasta: com "key" no manifesto (as da loja), o da chave
/// publica, igual ao da Chrome Web Store; sem, o do caminho
fn id_de(pasta: &Path, manifesto: Option<&Value>) -> String {
    let chave = manifesto
        .and_then(|m| m.get("key"))
        .and_then(Value::as_str)
        .and_then(|k| base64::engine::general_purpose::STANDARD.decode(k.trim()).ok());
    match chave {
        Some(k) => para_id(&k),
        None => id_da_pasta(pasta),
    }
}

/// manifest.json da extensao (alguns vem com BOM)
pub fn manifesto(pasta: &Path) -> Option<Value> {
    let texto = fs::read_to_string(pasta.join("manifest.json")).ok()?;
    serde_json::from_str(texto.trim_start_matches('\u{feff}')).ok()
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
    let lista = ["/action/default_icon", "/browser_action/default_icon"]
        .iter()
        .find_map(|c| manifesto.pointer(c).filter(|v| v.is_object()))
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

pub fn ler(pasta: &Path) -> Option<Extensao> {
    let manifesto = manifesto(pasta)?;
    let id = id_de(pasta, Some(&manifesto));
    let nome = traduzir(pasta, &manifesto, manifesto.get("name")?.as_str()?);
    // action no Manifest V3; browser_action/page_action nas antigas (V2)
    let painel = ["/action/default_popup", "/browser_action/default_popup", "/page_action/default_popup"]
        .iter()
        .find_map(|c| manifesto.pointer(c).and_then(Value::as_str).filter(|p| !p.is_empty()))
        .filter(|p| dentro(pasta, p).is_some())
        .map(|p| format!("chrome-extension://{id}/{}", p.trim_start_matches('/')));
    Some(Extensao { nome, painel, icone: icone(pasta, &manifesto), id })
}

/// Pastas de extensao (com manifest.json) dentro de `raiz`, com o id de cada uma. Pasta com
/// nome comecando por ponto e de trabalho (loja.rs baixando), nao extensao.
fn pastas(raiz: &Path) -> Vec<(PathBuf, String)> {
    let itens = fs::read_dir(raiz).into_iter().flatten().flatten().map(|e| e.path());
    itens
        .filter(|p| !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .filter(|p| p.join("manifest.json").is_file())
        .map(|p| {
            let id = id_de(&p, manifesto(&p).as_ref());
            (p, id)
        })
        .collect()
}

/// A extensao `id` esta na pasta
pub fn instalada(raiz: &Path, id: &str) -> bool {
    pastas(raiz).iter().any(|(_, i)| i == id)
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
    // Anonima (InPrivate) nunca recebe extensao
    let mut privado = windows::core::BOOL::default();
    if unsafe { perfil.IsInPrivateModeEnabled(&mut privado) }.is_err() || privado.as_bool() {
        return;
    }
    let mut caminho = PWSTR::null();
    if unsafe { perfil.ProfilePath(&mut caminho) }.is_err() {
        return;
    }
    let caminho = take_pwstr(caminho);
    let p = perfil.clone();
    let terminou = ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |_, lista| {
        let pastas = pastas(&raiz);
        let ids: Vec<String> = pastas.iter().map(|(_, id)| id.clone()).collect();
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
        for (pasta, id) in &pastas {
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

/// Recarrega a extensao da `pasta` no perfil da webview (versao nova na mesma pasta: adicionar
/// de novo recarrega). `feitos`: perfis ja recarregados nesta rodada (varias webviews dividem
/// o perfil).
pub fn recarregar(core: &ICoreWebView2, pasta: PathBuf, feitos: std::sync::Arc<Mutex<Vec<String>>>) {
    let Ok(perfil) = (unsafe { core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()) })
        .and_then(|p| p.cast::<ICoreWebView2Profile7>())
    else {
        return;
    };
    let mut privado = windows::core::BOOL::default();
    if unsafe { perfil.IsInPrivateModeEnabled(&mut privado) }.is_err() || privado.as_bool() {
        return;
    }
    let mut caminho = PWSTR::null();
    if unsafe { perfil.ProfilePath(&mut caminho) }.is_err() {
        return;
    }
    let caminho = take_pwstr(caminho);
    {
        let mut f = feitos.lock().unwrap_or_else(|e| e.into_inner());
        if f.contains(&caminho) {
            return;
        }
        f.push(caminho);
    }
    let feito = ProfileAddBrowserExtensionCompletedHandler::create(Box::new(|_, _| Ok(())));
    let _ = unsafe { perfil.AddBrowserExtension(&HSTRING::from(pasta.as_path()), &feito) };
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
    let (pasta, _) = pastas(&raiz).into_iter().find(|(_, i)| *i == id).ok_or("extensao nao encontrada")?;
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
    let mut lista: Vec<Extensao> = pastas(&raiz).iter().filter_map(|(p, _)| ler(p)).collect();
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
    fn id_da_chave_igual_ao_da_loja() {
        // "key" = chave publica em base64; o id e o SHA-256 dela (aqui a chave "abc":
        // SHA-256 ba7816bf8f01cfea414140de5dae2223... -> a-p)
        let pasta = Path::new(r"C:\qualquer");
        let m = serde_json::json!({ "key": "YWJj" });
        assert_eq!(id_de(pasta, Some(&m)), "lkhibglpipabmpokebebeanofnkocccd");
        assert_eq!(id_de(pasta, None), id_da_pasta(pasta));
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
