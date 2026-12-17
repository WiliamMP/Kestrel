//! Historico da aba no botao Voltar e no Avancar (botao direito ou segurar o botao, como no
//! Chrome) e "Recarregar a cada..." (menu da aba, como no Opera e no Vivaldi).
//!
//! O WebView2 nao lista o historico da aba; o DevTools da aba lista (Page.getNavigationHistory)
//! e vai direto para uma entrada (Page.navigateToHistoryEntry).
//!
//! Arquivar aba parada: a barra escolhe as abas (arquivadas.ts) e pergunta aqui se a pagina tem
//! algo escrito.
//!
//! Recarregar a cada: o relogio fica na barra (a aba muda de janela junto com ele); aqui fica a
//! lista das abas que recarregam, que nao dormem nem fecham para liberar memoria, e a recarga em
//! si, que pula a vez quando a pessoa esta escrevendo na pagina.

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::nativo;

/// Abas com "Recarregar a cada" ligado
static RECARREGAM: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// A aba recarrega sozinha: nao dorme nem fecha para liberar memoria
pub fn recarrega(id: &str) -> bool {
    RECARREGAM.lock().unwrap().as_ref().is_some_and(|s| s.contains(id))
}

pub fn esquecer_aba(id: &str) {
    if let Some(s) = RECARREGAM.lock().unwrap().as_mut() {
        s.remove(id);
    }
}

#[tauri::command]
pub fn recarga_automatica(id: String, ligada: bool) -> Result<(), String> {
    if !id.starts_with("aba-") {
        return Err("id de aba invalido".into());
    }
    let mut s = RECARREGAM.lock().unwrap();
    let s = s.get_or_insert_with(HashSet::new);
    if ligada {
        s.insert(id);
    } else {
        s.remove(&id);
    }
    Ok(())
}

/// A pessoa esta escrevendo na pagina: digitou (foto.js) e ainda ha campo diferente do que a
/// pagina trouxe, ou o foco esta num texto editavel. Recarregar apagaria o que ela escreveu.
const ESCREVENDO_JS: &str = r#"(() => {
  if (window.__kestrelDigitou !== true) return false;
  const a = document.activeElement;
  if (a && a.isContentEditable) return true;
  const fora = ["hidden", "submit", "button", "reset", "image", "file", "range", "color", "checkbox", "radio"];
  return [...document.querySelectorAll("input, textarea")].some((e) => !fora.includes(e.type) && e.value !== e.defaultValue);
})()"#;

/// Resposta do Runtime.evaluate: true so se a pagina disse true
fn disse_sim(resposta: &str) -> bool {
    serde_json::from_str::<Value>(resposta).is_ok_and(|v| v["result"]["value"] == json!(true))
}

/// Uma volta do "Recarregar a cada": "recarregou", "escrevendo" (pulou a vez) ou "sem-pagina" (a
/// pagina da aba nao existe; a barra recria escondida)
#[tauri::command]
pub async fn recarregar_se_parada(app: AppHandle, id: String) -> Result<&'static str, String> {
    if !id.starts_with("aba-") {
        return Err("id de aba invalido".into());
    }
    let Some(w) = app.get_webview(&id) else { return Ok("sem-pagina") };
    let params = json!({ "expression": ESCREVENDO_JS, "returnByValue": true }).to_string();
    // Pagina que nao responde: recarrega (e o que a pessoa faria)
    let escrevendo = nativo::devtools(&w, "Runtime.evaluate", params, Duration::from_secs(2)).await.is_ok_and(|r| disse_sim(&r));
    if escrevendo {
        return Ok("escrevendo");
    }
    w.reload().map_err(|e| e.to_string())?;
    Ok("recarregou")
}

/// A aba parada pode ir para as arquivadas (arquivadas.ts) sem perder nada? Nao com algo
/// escrito na pagina, tocando ou recarregando sozinha. Sem pagina (restaurada e nao aberta,
/// memoria liberada): pode.
#[tauri::command]
pub async fn pode_arquivar(app: AppHandle, id: String) -> Result<bool, String> {
    if !id.starts_with("aba-") {
        return Err("id de aba invalido".into());
    }
    if recarrega(&id) || crate::midia::tocando(&id) {
        return Ok(false);
    }
    let Some(w) = app.get_webview(&id) else { return Ok(true) };
    let params = json!({ "expression": ESCREVENDO_JS, "returnByValue": true }).to_string();
    match nativo::devtools(&w, "Runtime.evaluate", params, Duration::from_secs(2)).await {
        Ok(r) => Ok(!disse_sim(&r)),
        // Dormindo ou sem resposta: vale o que a foto viu (foto.js marca quando a pessoa digita)
        Err(_) => Ok(crate::foto::pode_fechar(&app, &id) != Some(false)),
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entrada {
    id: i64,
    url: String,
    titulo: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Historico {
    /// Indice da pagina aberta em `entradas`
    atual: usize,
    entradas: Vec<Entrada>,
}

fn ler_historico(json: &str) -> Option<Historico> {
    let v: Value = serde_json::from_str(json).ok()?;
    let entradas: Vec<Entrada> = v["entries"]
        .as_array()?
        .iter()
        .map(|e| Entrada {
            id: e["id"].as_i64().unwrap_or(-1),
            url: e["url"].as_str().unwrap_or_default().to_string(),
            titulo: e["title"].as_str().unwrap_or_default().to_string(),
        })
        .collect();
    let atual = usize::try_from(v["currentIndex"].as_i64()?).ok()?;
    (atual < entradas.len()).then_some(Historico { atual, entradas })
}

/// As paginas da aba, da primeira a ultima, e qual esta aberta
#[tauri::command]
pub async fn historico_da_aba(app: AppHandle, id: String) -> Result<Historico, String> {
    let w = crate::aba(&app, &id)?;
    let r = nativo::devtools(&w, "Page.getNavigationHistory", "{}".into(), Duration::from_secs(3)).await?;
    ler_historico(&r).ok_or_else(|| "a página não mandou o histórico".to_string())
}

/// Vai para uma entrada do historico da aba (o `id` que historico_da_aba deu)
#[tauri::command]
pub async fn ir_no_historico(app: AppHandle, id: String, entrada: i64) -> Result<(), String> {
    let w = crate::aba(&app, &id)?;
    nativo::devtools(&w, "Page.navigateToHistoryEntry", json!({ "entryId": entrada }).to_string(), Duration::from_secs(3)).await?;
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn historico_do_devtools() {
        let r = r#"{"currentIndex":1,"entries":[{"id":3,"url":"https://a.com/","userTypedURL":"https://a.com/","title":"A","transitionType":"typed"},{"id":5,"url":"https://b.com/x","title":"","transitionType":"link"}]}"#;
        assert_eq!(
            ler_historico(r),
            Some(Historico {
                atual: 1,
                entradas: vec![
                    Entrada { id: 3, url: "https://a.com/".into(), titulo: "A".into() },
                    Entrada { id: 5, url: "https://b.com/x".into(), titulo: "".into() },
                ]
            })
        );
        assert_eq!(ler_historico(r#"{"currentIndex":2,"entries":[]}"#), None, "indice fora da lista");
        assert_eq!(ler_historico("lixo"), None);
    }

    #[test]
    fn escrevendo_so_com_sim() {
        assert!(disse_sim(r#"{"result":{"type":"boolean","value":true}}"#));
        assert!(!disse_sim(r#"{"result":{"type":"boolean","value":false}}"#));
        assert!(!disse_sim(r#"{"exceptionDetails":{}}"#));
        assert!(!disse_sim(""));
    }

    #[test]
    fn lista_das_que_recarregam() {
        recarga_automatica("aba-teste-r".into(), true).unwrap();
        assert!(recarrega("aba-teste-r"));
        recarga_automatica("aba-teste-r".into(), false).unwrap();
        assert!(!recarrega("aba-teste-r"));
        recarga_automatica("aba-teste-r".into(), true).unwrap();
        esquecer_aba("aba-teste-r");
        assert!(!recarrega("aba-teste-r"));
        assert!(recarga_automatica("ui".into(), true).is_err());
    }
}
