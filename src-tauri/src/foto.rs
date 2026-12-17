// Abas em foto: ao sair de uma aba, o Kestrel tira uma foto dela e guarda onde ela estava
// rolada. Escondida ha um tempo (Configuracoes), a aba fecha a pagina e devolve toda a memoria;
// ao voltar, a barra mostra a foto na hora enquanto a pagina reabre por baixo, a rolagem volta
// ao lugar e a foto some. Aba com algo digitado ou tocando som nao fecha (so dorme).
// A foto sai enquanto a aba ainda esta na tela (escondido, o WebView2 nao desenha): a aba nova
// fica por cima e a velha so se esconde depois da foto (nativo::esconder).
// A foto tambem vai para o disco (menos das abas anonimas): ao abrir o navegador, as abas da
// sessao anterior aparecem na hora pela foto. Ficam so as das abas da sessao, por ate 7 dias;
// "Limpar dados" com o cache apaga todas.
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Webview};
use webview2_com::ExecuteScriptCompletedHandler;
use windows::core::HSTRING;

use crate::{janelas, nativo};

pub const SCRIPT: &str = include_str!("foto.js");
const ESTADO_JS: &str = "JSON.stringify({ x: scrollX, y: scrollY, digitou: window.__kestrelDigitou === true })";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Foto {
    /// data:image/jpeg;base64,...
    pub imagem: String,
    pub url: String,
    #[serde(skip)]
    x: f64,
    #[serde(skip)]
    y: f64,
    /// A pessoa digitou algo na pagina: a aba nao fecha sozinha
    #[serde(skip)]
    digitou: bool,
}

#[derive(Default)]
pub struct Fotos {
    fotos: Mutex<HashMap<String, Foto>>,
    /// Abas que estao na tela (so essas tem o que fotografar)
    na_tela: Mutex<HashSet<String>>,
    /// Aba reaberta da foto -> rolagem a devolver quando a pagina carregar
    restaurar: Mutex<HashMap<String, (f64, f64)>>,
    /// Pasta das fotos guardadas (None = janela anonima: so na memoria)
    pasta: Mutex<Option<PathBuf>>,
    /// Abas anonimas: a foto nao vai para o disco
    anonimas: Mutex<HashSet<String>>,
    /// Aba da sessao anterior -> arquivo da foto dela (lido quando ela for aberta)
    no_disco: Mutex<HashMap<String, PathBuf>>,
    /// Aba -> arquivo que ela gravou por ultimo
    gravadas: Mutex<HashMap<String, PathBuf>>,
}

/// Foto no disco: um JSON por endereco
#[derive(Serialize, Deserialize)]
struct Guardada {
    url: String,
    x: f64,
    y: f64,
    imagem: String,
}

/// Foto guardada mais velha que isso nao aparece (a pagina ja deve ter mudado)
const VALIDADE_NO_DISCO: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// Nome do arquivo da foto de um endereco. FNV-1a: o mesmo em toda versao do navegador.
fn arquivo_do_endereco(url: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in url.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}.json")
}

/// main.rs: a janela normal guarda as fotos nesta pasta
pub fn iniciar(app: &AppHandle, pasta: PathBuf) {
    *app.state::<Fotos>().pasta.lock().unwrap() = Some(pasta);
}

/// criar_aba: aba anonima nao grava foto no disco
pub fn anonima(app: &AppHandle, id: &str, anonima: bool) {
    let estado = app.state::<Fotos>();
    let mut lista = estado.anonimas.lock().unwrap();
    if anonima {
        lista.insert(id.to_owned());
    } else {
        lista.remove(id);
    }
}

/// Outra aba ainda usa o arquivo (duas abas no mesmo endereco dividem a foto)
fn em_uso(estado: &Fotos, arquivo: &Path) -> bool {
    let gravada = estado.gravadas.lock().unwrap().values().any(|a| a == arquivo);
    gravada || estado.no_disco.lock().unwrap().values().any(|a| a == arquivo)
}

fn gravar(app: &AppHandle, id: &str, foto: &Foto) {
    let estado = app.state::<Fotos>();
    let Some(pasta) = estado.pasta.lock().unwrap().clone() else { return };
    if estado.anonimas.lock().unwrap().contains(id) || !foto.url.starts_with("http") {
        return;
    }
    let arquivo = pasta.join(arquivo_do_endereco(&foto.url));
    let anterior = estado.gravadas.lock().unwrap().insert(id.to_owned(), arquivo.clone());
    let sobra = anterior.filter(|a| *a != arquivo && !em_uso(&estado, a));
    let Ok(json) = serde_json::to_vec(&Guardada { url: foto.url.clone(), x: foto.x, y: foto.y, imagem: foto.imagem.clone() }) else {
        return;
    };
    let temporario = pasta.join(format!("{id}.tmp"));
    tauri::async_runtime::spawn_blocking(move || {
        let _ = std::fs::create_dir_all(&pasta);
        // Grava ao lado e troca: nunca fica um arquivo pela metade
        if std::fs::write(&temporario, json).is_ok() && std::fs::rename(&temporario, &arquivo).is_err() {
            let _ = std::fs::remove_file(&temporario);
        }
        if let Some(s) = sobra {
            let _ = std::fs::remove_file(s);
        }
    });
}

fn ler_do_disco(arquivo: &Path) -> Option<Foto> {
    let g: Guardada = serde_json::from_slice(&std::fs::read(arquivo).ok()?).ok()?;
    g.imagem.starts_with("data:image/jpeg;base64,").then_some(Foto { imagem: g.imagem, url: g.url, x: g.x, y: g.y, digitou: false })
}

/// A foto da aba: a da memoria ou, de aba da sessao anterior, a do disco
fn foto(app: &AppHandle, id: &str) -> Option<Foto> {
    let estado = app.state::<Fotos>();
    if let Some(f) = estado.fotos.lock().unwrap().get(id) {
        return Some(f.clone());
    }
    let arquivo = estado.no_disco.lock().unwrap().get(id).cloned()?;
    let f = ler_do_disco(&arquivo)?;
    estado.fotos.lock().unwrap().insert(id.to_owned(), f.clone());
    Some(f)
}

#[derive(Deserialize)]
pub struct AbaDaSessao {
    id: String,
    url: String,
}

/// A barra restaurou a sessao: cada aba fica com a foto do endereco dela; o resto da pasta
/// (abas fechadas, fotos velhas) e apagado, menos as fotos dos enderecos em `manter` (as abas
/// das outras janelas, que reabrem logo depois). `juntar`: janela reaberta depois da primeira,
/// so acrescenta as abas dela.
#[tauri::command]
pub async fn fotos_da_sessao(app: AppHandle, abas: Vec<AbaDaSessao>, manter: Option<Vec<String>>, juntar: Option<bool>) {
    let estado = app.state::<Fotos>();
    let Some(pasta) = estado.pasta.lock().unwrap().clone() else { return };
    let mut no_disco: HashMap<String, PathBuf> =
        abas.into_iter().map(|a| (a.id, pasta.join(arquivo_do_endereco(&a.url)))).collect();
    if juntar == Some(true) {
        no_disco.retain(|_, a| a.exists());
        estado.no_disco.lock().unwrap().extend(no_disco);
        return;
    }
    let outras = manter.unwrap_or_default().into_iter().map(|u| pasta.join(arquivo_do_endereco(&u)));
    let manter: HashSet<PathBuf> = no_disco.values().cloned().chain(outras).collect();
    for e in std::fs::read_dir(&pasta).into_iter().flatten().flatten() {
        let p = e.path();
        let velha = e.metadata().and_then(|m| m.modified()).map_or(true, |t| t.elapsed().unwrap_or_default() > VALIDADE_NO_DISCO);
        if velha || !manter.contains(&p) {
            let _ = std::fs::remove_file(&p);
        }
    }
    no_disco.retain(|_, a| a.exists());
    *estado.no_disco.lock().unwrap() = no_disco;
}

/// Limpar dados (cache): apaga as fotos guardadas
pub fn apagar_guardadas(app: &AppHandle) {
    let estado = app.state::<Fotos>();
    estado.no_disco.lock().unwrap().clear();
    estado.gravadas.lock().unwrap().clear();
    let pasta = estado.pasta.lock().unwrap().clone();
    if let Some(p) = pasta {
        let _ = std::fs::remove_dir_all(p);
    }
}

/// Estado que a pagina devolve: rolagem e se a pessoa digitou algo
fn ler_estado(json: &str) -> Option<(f64, f64, bool)> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let texto = v.pointer("/result/value")?.as_str()?;
    let e: serde_json::Value = serde_json::from_str(texto).ok()?;
    Some((e["x"].as_f64().unwrap_or(0.0), e["y"].as_f64().unwrap_or(0.0), e["digitou"].as_bool().unwrap_or(false)))
}

fn ler_imagem(json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let dados = v.get("data")?.as_str()?;
    (!dados.is_empty()).then(|| format!("data:image/jpeg;base64,{dados}"))
}

/// A aba esta na tela (folha.rs: o vidro do painel mostra a que esta atras dele)
pub fn na_tela(app: &AppHandle, id: &str) -> bool {
    app.state::<Fotos>().na_tela.lock().unwrap().contains(id)
}

pub fn apareceu(app: &AppHandle, id: &str) {
    app.state::<Fotos>().na_tela.lock().unwrap().insert(id.to_owned());
}

/// A aba sai da tela. true = estava na tela (vale tirar a foto antes de esconder).
pub fn saiu(app: &AppHandle, id: &str) -> bool {
    app.state::<Fotos>().na_tela.lock().unwrap().remove(id)
}

/// Foto da aba que esta saindo de vista (ainda desenhada, por baixo da aba nova)
pub async fn tirar(app: &AppHandle, w: &Webview) {
    let params = serde_json::json!({ "format": "jpeg", "quality": 80 }).to_string();
    let Ok(Some(imagem)) = nativo::devtools(w, "Page.captureScreenshot", params, Duration::from_millis(1500)).await.map(|j| ler_imagem(&j))
    else {
        return;
    };
    let params = serde_json::json!({ "expression": ESTADO_JS, "returnByValue": true }).to_string();
    let (x, y, digitou) = nativo::devtools(w, "Runtime.evaluate", params, Duration::from_millis(800))
        .await
        .ok()
        .and_then(|j| ler_estado(&j))
        .unwrap_or((0.0, 0.0, true)); // sem resposta: na duvida, nao fecha
    let url = w.url().map(|u| u.to_string()).unwrap_or_default();
    let foto = Foto { imagem, url, x, y, digitou };
    gravar(app, w.label(), &foto);
    app.state::<Fotos>().fotos.lock().unwrap().insert(w.label().to_owned(), foto);
}

/// Pode fechar a pagina sem perder nada? None = sem foto (fica como antes: dorme e so fecha
/// bem depois).
pub fn pode_fechar(app: &AppHandle, id: &str) -> Option<bool> {
    app.state::<Fotos>().fotos.lock().unwrap().get(id).map(|f| !f.digitou)
}

/// A barra vai reabrir a aba (ou mostra a previa dela): com foto do mesmo endereco, ela mostra
/// a foto. Assincrono: fora da thread principal, a resposta nao espera a janela.
#[tauri::command]
pub async fn foto_da_aba(app: AppHandle, id: String) -> Option<Foto> {
    foto(&app, &id)
}

/// nova_aba: a pagina recriada no endereco da foto volta para a mesma rolagem quando carregar
pub fn reabrindo(app: &AppHandle, id: &str, url: &str) {
    if let Some(f) = foto(app, id).filter(|f| f.url == url) {
        app.state::<Fotos>().restaurar.lock().unwrap().insert(id.to_owned(), (f.x, f.y));
    }
}

fn rolar(w: &Webview, x: f64, y: f64) {
    if x == 0.0 && y == 0.0 {
        return;
    }
    let js = HSTRING::from(format!("scrollTo({x}, {y})"));
    nativo::com_core(w, move |core| unsafe {
        let _ = core.ExecuteScript(&js, &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))));
    });
}

/// DOMContentLoaded da aba reaberta: ja rola (a foto ainda cobre a pagina)
pub fn estrutura_pronta(app: &AppHandle, w: &Webview) {
    if let Some(&(x, y)) = app.state::<Fotos>().restaurar.lock().unwrap().get(w.label()) {
        rolar(w, x, y);
    }
}

/// Pagina da aba reaberta carregou: rola de novo (a pagina cresceu com as imagens) e avisa a
/// barra para tirar a foto
pub fn carregou(app: &AppHandle, w: &Webview) {
    let Some((x, y)) = app.state::<Fotos>().restaurar.lock().unwrap().remove(w.label()) else { return };
    rolar(w, x, y);
    let (a, id) = (app.clone(), w.label().to_owned());
    tauri::async_runtime::spawn(async move {
        // Um quadro para a rolagem aparecer antes da foto sair
        tokio::time::sleep(Duration::from_millis(120)).await;
        janelas::emitir_na_aba(&a, &id.clone(), "foto-pronta", id);
    });
}

/// Aba fechada de vez (nao descartada): a foto vai junto, tambem a do disco
pub fn esquecer(app: &AppHandle, id: &str) {
    let estado = app.state::<Fotos>();
    estado.fotos.lock().unwrap().remove(id);
    estado.na_tela.lock().unwrap().remove(id);
    estado.restaurar.lock().unwrap().remove(id);
    estado.anonimas.lock().unwrap().remove(id);
    let arquivos = [estado.gravadas.lock().unwrap().remove(id), estado.no_disco.lock().unwrap().remove(id)];
    for a in arquivos.into_iter().flatten() {
        if !em_uso(&estado, &a) {
            let _ = std::fs::remove_file(a);
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn respostas_do_devtools() {
        assert_eq!(
            ler_estado(r#"{"result":{"type":"string","value":"{\"x\":0,\"y\":1520.5,\"digitou\":false}"}}"#),
            Some((0.0, 1520.5, false))
        );
        assert_eq!(ler_estado(r#"{"result":{"type":"string","value":"{\"x\":3,\"y\":4,\"digitou\":true}"}}"#), Some((3.0, 4.0, true)));
        assert_eq!(ler_estado("lixo"), None);
        assert_eq!(ler_imagem(r#"{"data":"/9j/4AAQ"}"#).as_deref(), Some("data:image/jpeg;base64,/9j/4AAQ"));
        assert_eq!(ler_imagem(r#"{"data":""}"#), None);
        assert_eq!(ler_imagem("{}"), None);
    }

    #[test]
    fn nome_do_arquivo_estavel() {
        // Se mudar, as fotos guardadas de quem atualizar o navegador somem uma vez
        assert_eq!(arquivo_do_endereco(""), "cbf29ce484222325.json");
        assert_eq!(arquivo_do_endereco("https://pt.wikipedia.org/wiki/Brasil"), arquivo_do_endereco("https://pt.wikipedia.org/wiki/Brasil"));
        assert_ne!(arquivo_do_endereco("https://a.com/1"), arquivo_do_endereco("https://a.com/2"));
    }
}
