// Picture-in-picture: toda aba carrega o video.js, que avisa a barra quando um video toca (o
// botao aparece); o pip.js leva o maior video para a janelinha flutuante do navegador. O pedido
// de PiP exige um clique da pessoa: vai pelo DevTools (Runtime.evaluate com userGesture), que conta
// como clique, ao contrario do ExecuteScript.
use std::time::Duration;

use tauri::AppHandle;

use crate::nativo;

pub const SCRIPT_VIDEO: &str = include_str!("pip/video.js");
const PIP: &str = include_str!("pip/pip.js");

/// Abre ou fecha o PiP na aba. Devolve "abriu", "fechou", "sem-video", "sem-suporte" ou "erro: ..."
#[tauri::command]
pub async fn picture_in_picture(app: AppHandle, id: String) -> Result<String, String> {
    let webview = crate::aba(&app, &id)?;
    let params = serde_json::json!({ "expression": PIP, "userGesture": true, "awaitPromise": true, "returnByValue": true }).to_string();
    let json = nativo::devtools(&webview, "Runtime.evaluate", params, Duration::from_secs(10)).await?;
    Ok(resultado(&json))
}

/// Resposta do Runtime.evaluate -> o texto que o pip.js devolveu
fn resultado(json: &str) -> String {
    let v: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    match v["result"]["value"].as_str() {
        Some(s) => s.to_string(),
        None => format!("erro: {}", v["exceptionDetails"]["exception"]["description"].as_str().unwrap_or("sem resposta")),
    }
}

/// Mensagem do video.js: (tem video tocando ou em PiP, esta em PiP). A pagina escreve o que
/// quiser: so passa o formato certo.
pub fn ler(texto: &str) -> Option<(bool, bool)> {
    let v: serde_json::Value = serde_json::from_str(texto).ok()?;
    Some((v.get("navegadorVideo")?.as_bool()?, v.get("navegadorPip")?.as_bool()?))
}

/// Trata a mensagem se for do video.js (nativo.rs: WebMessageReceived)
pub fn mensagem(app: &AppHandle, id: &str, texto: &str) -> bool {
    let Some((video, pip)) = ler(texto) else { return false };
    nativo::emitir_parcial(app, id, |e| {
        e.video = Some(video);
        e.pip = Some(pip);
    });
    true
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn mensagem_do_video() {
        assert_eq!(ler(r#"{"navegadorVideo":true,"navegadorPip":false}"#), Some((true, false)));
        assert_eq!(ler(r#"{"navegadorVideo":true}"#), None);
        assert_eq!(ler(r#"{"navegadorVideo":"sim","navegadorPip":false}"#), None);
        assert_eq!(ler(r#"{"navegadorLegivel":true}"#), None);
    }

    #[test]
    fn resposta_do_devtools() {
        assert_eq!(resultado(r#"{"result":{"type":"string","value":"abriu"}}"#), "abriu");
        assert_eq!(
            resultado(r#"{"result":{"type":"object"},"exceptionDetails":{"exception":{"description":"TypeError: x"}}}"#),
            "erro: TypeError: x"
        );
        assert_eq!(resultado("lixo"), "erro: sem resposta");
    }
}
