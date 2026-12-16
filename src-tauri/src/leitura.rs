// Modo leitura, com o Readability da Mozilla (leitura/, Apache 2.0). Toda aba carrega o
// legivel.js, que avisa a barra se a pagina parece um artigo (o botao do livro aparece); o
// leitura.js so roda quando a pessoa pede (botao, menu, F9) e abre o texto por cima da pagina.
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;
use webview2_com::ExecuteScriptCompletedHandler;
use windows::core::HSTRING;

use crate::{janelas, nativo};

/// Script de inicio das abas: o isProbablyReaderable fica dentro da funcao, fora do escopo da pagina
pub const SCRIPT_LEGIVEL: &str = concat!(
    "(function () {\n",
    include_str!("leitura/Readability-readerable.js"),
    "\n",
    include_str!("leitura/legivel.js"),
    "\n})();"
);
const READABILITY: &str = include_str!("leitura/Readability.js");
const LEITURA: &str = include_str!("leitura/leitura.js");

/// Velocidade da leitura em voz alta: de 0,5x a 3x
const VELOCIDADES: std::ops::RangeInclusive<f64> = 0.5..=3.0;
/// Nome da voz do Windows (ex.: "Microsoft Maria - Portuguese (Brazil)")
const MAX_VOZ: usize = 120;

fn velocidade(v: f64) -> f64 {
    if v.is_finite() { v.clamp(*VELOCIDADES.start(), *VELOCIDADES.end()) } else { 1.0 }
}

/// Tema, tamanho de letra, velocidade e voz da leitura em voz alta que a pessoa escolheu (a
/// barra guarda); tema desconhecido = do sistema, voz vazia = a do idioma do texto
pub fn script(tema: &str, tamanho: u32, vel: f64, voz: &str) -> String {
    let tema = if ["claro", "sepia", "escuro"].contains(&tema) { tema } else { "auto" };
    let voz: String = voz.chars().take(MAX_VOZ).collect();
    let pref = serde_json::json!({ "tema": tema, "tamanho": tamanho.clamp(14, 30), "velocidade": velocidade(vel), "voz": voz });
    format!("(function () {{\nconst PREF = {pref};\n{READABILITY}\n{LEITURA}\n}})()")
}

/// Abre ou fecha o modo leitura na aba. Devolve "abriu", "fechou" ou "sem-artigo".
#[tauri::command]
pub async fn modo_leitura(app: AppHandle, id: String, tema: String, tamanho: u32, velocidade: Option<f64>, voz: Option<String>) -> Result<String, String> {
    let webview = crate::aba(&app, &id)?;
    let (tx, rx) = std::sync::mpsc::channel();
    let js = HSTRING::from(script(&tema, tamanho, velocidade.unwrap_or(1.0), voz.as_deref().unwrap_or("")));
    nativo::com_core(&webview, move |core| {
        let tx2 = tx.clone();
        let feito = ExecuteScriptCompletedHandler::create(Box::new(move |_, json| {
            let _ = tx2.send(json);
            Ok(())
        }));
        if unsafe { core.ExecuteScript(&js, &feito) }.is_err() {
            let _ = tx.send(String::new());
        }
    });
    let json = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(15)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "a página não respondeu".to_string())?;
    Ok(serde_json::from_str::<String>(&json).unwrap_or_default())
}

#[derive(Debug, PartialEq)]
pub enum Mensagem {
    /// A pagina parece um artigo (legivel.js)
    Legivel(bool),
    /// O modo leitura abriu ou fechou (leitura.js)
    Lendo(bool),
    /// Mudou o tema, a letra, a velocidade ou a voz no modo leitura: a barra guarda
    Preferencia { tema: String, tamanho: u32, velocidade: f64, voz: String },
}

/// Mensagem da pagina; ela escreve o que quiser, entao so passa o que tem o formato certo
pub fn ler(texto: &str) -> Option<Mensagem> {
    let v: serde_json::Value = serde_json::from_str(texto).ok()?;
    if let Some(b) = v.get("navegadorLegivel") {
        return b.as_bool().map(Mensagem::Legivel);
    }
    if let Some(b) = v.get("navegadorLendo") {
        return b.as_bool().map(Mensagem::Lendo);
    }
    let p = v.get("navegadorLeituraPref")?;
    let tema = p.get("tema")?.as_str().filter(|t| ["claro", "sepia", "escuro"].contains(t))?;
    let tamanho = p.get("tamanho")?.as_u64().filter(|t| (14..=30).contains(t))?;
    let velocidade = match p.get("velocidade") {
        None => 1.0,
        Some(v) => v.as_f64().filter(|v| VELOCIDADES.contains(v))?,
    };
    let voz = match p.get("voz") {
        None => "",
        Some(v) => v.as_str().filter(|v| v.chars().count() <= MAX_VOZ)?,
    };
    Some(Mensagem::Preferencia { tema: tema.into(), tamanho: tamanho as u32, velocidade, voz: voz.into() })
}

#[derive(Clone, Serialize)]
struct Preferencia {
    tema: String,
    tamanho: u32,
    velocidade: f64,
    voz: String,
}

/// Trata a mensagem se for do modo leitura (nativo.rs: WebMessageReceived)
pub fn mensagem(app: &AppHandle, id: &str, texto: &str) -> bool {
    match ler(texto) {
        Some(Mensagem::Legivel(b)) => nativo::emitir_parcial(app, id, |e| e.legivel = Some(b)),
        Some(Mensagem::Lendo(b)) => nativo::emitir_parcial(app, id, |e| e.lendo = Some(b)),
        Some(Mensagem::Preferencia { tema, tamanho, velocidade, voz }) => {
            janelas::emitir_na_aba(app, id, "leitura-pref", Preferencia { tema, tamanho, velocidade, voz });
        }
        None => return false,
    }
    true
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn mensagens_da_pagina() {
        assert_eq!(ler(r#"{"navegadorLegivel":true}"#), Some(Mensagem::Legivel(true)));
        assert_eq!(ler(r#"{"navegadorLendo":false,"semArtigo":true}"#), Some(Mensagem::Lendo(false)));
        assert_eq!(
            ler(r#"{"navegadorLeituraPref":{"tema":"sepia","tamanho":21}}"#),
            Some(Mensagem::Preferencia { tema: "sepia".into(), tamanho: 21, velocidade: 1.0, voz: "".into() })
        );
        assert_eq!(
            ler(r#"{"navegadorLeituraPref":{"tema":"claro","tamanho":19,"velocidade":1.5,"voz":"Microsoft Maria - Portuguese (Brazil)"}}"#),
            Some(Mensagem::Preferencia { tema: "claro".into(), tamanho: 19, velocidade: 1.5, voz: "Microsoft Maria - Portuguese (Brazil)".into() })
        );
        assert_eq!(ler(r#"{"navegadorLeituraPref":{"tema":"claro","tamanho":19,"velocidade":9}}"#), None);
        assert_eq!(ler(r#"{"navegadorLeituraPref":{"tema":"claro","tamanho":19,"velocidade":"2"}}"#), None);
        assert_eq!(ler(&format!(r#"{{"navegadorLeituraPref":{{"tema":"claro","tamanho":19,"voz":"{}"}}}}"#, "v".repeat(121))), None);
        assert_eq!(ler(r#"{"navegadorLeituraPref":{"tema":"rosa","tamanho":21}}"#), None);
        assert_eq!(ler(r#"{"navegadorLeituraPref":{"tema":"claro","tamanho":99}}"#), None);
        assert_eq!(ler(r#"{"navegadorLegivel":"sim"}"#), None);
        assert_eq!(ler(r##"{"navegadorCor":"#000000"}"##), None);
    }

    #[test]
    fn script_com_preferencia() {
        let s = script("sepia", 99, 1.25, "Voz \"x\"");
        assert!(s.contains(r#""tamanho":30"#) && s.contains(r#""tema":"sepia""#) && s.contains(r#""velocidade":1.25"#), "{}", &s[..120]);
        assert!(s.contains(r#""voz":"Voz \"x\"""#), "{}", &s[..120]);
        assert!(script("</script><b>", 10, f64::NAN, "").contains(r#""tema":"auto""#));
        assert!(script("claro", 19, f64::NAN, "").contains(r#""velocidade":1.0"#));
        assert!(script("claro", 19, 7.0, "").contains(r#""velocidade":3.0"#));
        assert!(SCRIPT_LEGIVEL.starts_with("(function () {") && SCRIPT_LEGIVEL.contains("function isProbablyReaderable"));
    }
}
