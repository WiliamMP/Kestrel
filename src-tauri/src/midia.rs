// Controle de midia da barra: cada aba conta o que esta tocando (midia.js) e a barra mostra um
// botao com tocar/pausar, proxima e anterior, como os controles de midia do Chrome. Aba com
// midia tocando nao dorme nem fecha para liberar memoria (a leitura em voz alta tambem conta:
// ela avisa pela Media Session, mas o WebView2 nao acha que e som da pagina).
use std::{collections::HashSet, sync::Mutex};

use serde::Serialize;
use tauri::AppHandle;
use windows::core::HSTRING;

use crate::{janelas, nativo};

pub const SCRIPT: &str = include_str!("midia.js");

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Midia {
    titulo: String,
    artista: String,
    tocando: bool,
    proxima: bool,
    anterior: bool,
}

#[derive(Clone, Serialize)]
struct Aviso {
    id: String,
    /// None: a pagina nao tem mais midia (saiu da pagina, acabou)
    midia: Option<Midia>,
}

/// Abas tocando agora, pelo que a pagina contou
static TOCANDO: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// A aba esta tocando midia (ou lendo em voz alta): nao dorme
pub fn tocando(id: &str) -> bool {
    TOCANDO.lock().unwrap().as_ref().is_some_and(|s| s.contains(id))
}

fn marcar(id: &str, sim: bool) {
    let mut g = TOCANDO.lock().unwrap();
    let s = g.get_or_insert_with(HashSet::new);
    if sim {
        s.insert(id.to_string());
    } else {
        s.remove(id);
    }
}

/// Mensagem da pagina: Some(None) = sem midia; Some(Some(..)) = o que toca; None = nao e daqui.
/// A pagina escreve o que quiser: texto cortado em 200 letras, o resto tem de ter o tipo certo.
pub fn ler(texto: &str) -> Option<Option<Midia>> {
    let v: serde_json::Value = serde_json::from_str(texto).ok()?;
    let m = v.get("navegadorMidia")?;
    if m.is_null() {
        return Some(None);
    }
    let texto = |k: &str| m.get(k).and_then(|x| x.as_str()).map(|s| s.chars().take(200).collect::<String>()).unwrap_or_default();
    let sim = |k: &str| m.get(k).and_then(|x| x.as_bool());
    Some(Some(Midia {
        titulo: texto("titulo"),
        artista: texto("artista"),
        tocando: sim("tocando")?,
        proxima: sim("proxima").unwrap_or(false),
        anterior: sim("anterior").unwrap_or(false),
    }))
}

/// Trata a mensagem se for do midia.js (nativo.rs: WebMessageReceived)
pub fn mensagem(app: &AppHandle, id: &str, texto: &str) -> bool {
    let Some(midia) = ler(texto) else { return false };
    marcar(id, midia.as_ref().is_some_and(|m| m.tocando));
    janelas::emitir_na_aba(app, id, "midia", Aviso { id: id.into(), midia });
    true
}

/// Aba fechou ou a pagina caiu: deixa de contar como tocando
pub fn esquecer(id: &str) {
    marcar(id, false);
}

/// Botao do controle de midia: "alternar" (tocar ou pausar), "proxima" ou "anterior"
#[tauri::command]
pub fn midia(app: AppHandle, id: String, acao: String) -> Result<(), String> {
    if !["alternar", "proxima", "anterior"].contains(&acao.as_str()) {
        return Err("acao de midia desconhecida".into());
    }
    let webview = crate::aba(&app, &id)?;
    let json = HSTRING::from(serde_json::json!({ "navegadorMidiaAcao": acao }).to_string());
    nativo::com_core(&webview, move |c| unsafe {
        let _ = c.PostWebMessageAsJson(&json);
    });
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn mensagens_da_pagina() {
        assert_eq!(ler(r#"{"navegadorMidia":null}"#), Some(None));
        let m = ler(r#"{"navegadorMidia":{"titulo":"Musica","artista":"Banda","tocando":true,"proxima":true,"anterior":false}}"#);
        assert_eq!(m, Some(Some(Midia { titulo: "Musica".into(), artista: "Banda".into(), tocando: true, proxima: true, anterior: false })));
        // Sem dizer se toca: nao vale
        assert_eq!(ler(r#"{"navegadorMidia":{"titulo":"x"}}"#), None);
        assert_eq!(ler(r#"{"navegadorMidia":{"titulo":1,"tocando":false}}"#).unwrap().unwrap().titulo, "");
        let longo = format!(r#"{{"navegadorMidia":{{"titulo":"{}","tocando":false}}}}"#, "a".repeat(500));
        assert_eq!(ler(&longo).unwrap().unwrap().titulo.len(), 200);
        assert_eq!(ler(r##"{"navegadorCor":"#000"}"##), None);
    }

    #[test]
    fn aba_tocando_nao_dorme() {
        marcar("aba-midia-1", true);
        assert!(tocando("aba-midia-1") && !tocando("aba-midia-2"));
        esquecer("aba-midia-1");
        assert!(!tocando("aba-midia-1"));
    }
}
