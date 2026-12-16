//! Sugestoes do buscador na barra de endereco (Configuracoes > Geral > Pesquisa, ligado por
//! padrao): o Google, o DuckDuckGo ou o Bing completam o que a pessoa esta digitando, como no
//! Chrome. Quem pede e o Rust (as tres respostas vem sem cabecalho CORS, a barra nao le), sem
//! cookie nenhum: o buscador recebe so o texto digitado. A barra nao pede na janela anonima nem
//! quando o texto e um endereco.

use std::time::Duration;

use serde_json::Value;
use tauri::Url;

/// Sugestoes devolvidas no maximo
const MAX: usize = 8;
/// Texto digitado mandado no maximo (caracteres)
const MAX_TEXTO: usize = 120;

/// Endereco do pedido de sugestoes do buscador (com o texto ja posto)
fn endereco(motor: &str, texto: &str, idioma: &str) -> Option<Url> {
    #[cfg(debug_assertions)]
    if let Ok(modelo) = std::env::var("NAVEGADOR_SUGESTOES") {
        // So nos testes: um servidor local no lugar do buscador ({motor} e o q)
        let mut u = Url::parse(&modelo.replace("{motor}", motor)).ok()?;
        u.query_pairs_mut().append_pair("q", texto);
        return Some(u);
    }
    let (base, pares): (&str, Vec<(&str, &str)>) = match motor {
        "google" => ("https://suggestqueries.google.com/complete/search", vec![("client", "firefox"), ("ie", "utf-8"), ("oe", "utf-8"), ("hl", idioma)]),
        "duckduckgo" => ("https://duckduckgo.com/ac/", vec![("type", "list")]),
        "bing" => ("https://api.bing.com/qsonhs.aspx", vec![("mkt", idioma)]),
        _ => return None,
    };
    let mut u = Url::parse(base).ok()?;
    {
        let mut q = u.query_pairs_mut();
        for (k, v) in pares.into_iter().filter(|(_, v)| !v.is_empty()) {
            q.append_pair(k, v);
        }
        q.append_pair("q", texto);
    }
    Some(u)
}

/// Sugestoes da resposta: Google e DuckDuckGo mandam ["texto", ["s1", "s2"...]]; o Bing manda
/// {"AS": {"Results": [{"Suggests": [{"Txt": "s1"}...]}]}}
fn analisar(corpo: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<Value>(corpo) else { return vec![] };
    let brutas: Vec<&str> = match &v {
        Value::Array(a) => a.get(1).and_then(Value::as_array).map(|l| l.iter().filter_map(Value::as_str).collect()).unwrap_or_default(),
        Value::Object(_) => v["AS"]["Results"]
            .as_array()
            .map(|rs| {
                rs.iter()
                    .filter_map(|r| r["Suggests"].as_array())
                    .flatten()
                    .filter_map(|s| s["Txt"].as_str())
                    .collect()
            })
            .unwrap_or_default(),
        _ => vec![],
    };
    let mut lista: Vec<String> = Vec::new();
    for s in brutas {
        let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
        if !s.is_empty() && s.chars().count() <= 150 && !lista.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
            lista.push(s);
        }
        if lista.len() >= MAX {
            break;
        }
    }
    lista
}

/// Idioma do sistema que o buscador entende ("pt-BR"); estranho vira vazio
fn idioma_valido(idioma: &str) -> &str {
    if idioma.len() <= 12 && idioma.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        idioma
    } else {
        ""
    }
}

#[tauri::command]
pub async fn sugestoes_da_busca(motor: String, texto: String, idioma: Option<String>) -> Result<Vec<String>, String> {
    let texto: String = texto.trim().chars().take(MAX_TEXTO).collect();
    if texto.is_empty() {
        return Ok(vec![]);
    }
    let idioma = idioma.unwrap_or_default();
    let url = endereco(&motor, &texto, idioma_valido(&idioma)).ok_or("buscador desconhecido")?;
    let (cliente, _) = crate::loja::cliente()?;
    let r = cliente.get(url).timeout(Duration::from_secs(3)).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Ok(vec![]); // o Bing responde 204 quando nao tem o que sugerir
    }
    let corpo = r.text().await.map_err(|e| e.to_string())?;
    Ok(analisar(&corpo))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn respostas_dos_buscadores() {
        let google = r#"["café com",["café com deus pai","café com leite","Café com leite"],[],{"google:suggestsubtypes":[[512]]}]"#;
        assert_eq!(analisar(google), ["café com deus pai", "café com leite"], "repetida (sem diferenca de maiuscula) sai");
        let ddg = r#"["gato",["gato","gatorade","gato  persa"]]"#;
        assert_eq!(analisar(ddg), ["gato", "gatorade", "gato persa"]);
        let bing = r#"{"AS":{"Query":"gato","FullResults":1,"Results":[{"Type":"AS","Suggests":[{"Txt":"gato","Type":"AS"},{"Txt":"gatorade","Type":"AS"}]},{"Type":"LS","Suggests":[{"Txt":"gato preto"}]}]}}"#;
        assert_eq!(analisar(bing), ["gato", "gatorade", "gato preto"]);
        assert!(analisar("").is_empty());
        assert!(analisar("<html>").is_empty());
        assert!(analisar(r#"{"AS":{}}"#).is_empty());
        let muitas = format!(r#"["a",[{}]]"#, (0..20).map(|i| format!("\"a{i}\"")).collect::<Vec<_>>().join(","));
        assert_eq!(analisar(&muitas).len(), MAX);
    }

    #[test]
    fn enderecos_dos_buscadores() {
        if std::env::var("NAVEGADOR_SUGESTOES").is_ok() {
            return;
        }
        assert_eq!(
            endereco("google", "café com & leite", "pt-BR").unwrap().as_str(),
            "https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&hl=pt-BR&q=caf%C3%A9+com+%26+leite"
        );
        assert_eq!(endereco("duckduckgo", "gato", "").unwrap().as_str(), "https://duckduckgo.com/ac/?type=list&q=gato");
        assert_eq!(endereco("bing", "gato", "pt-BR").unwrap().as_str(), "https://api.bing.com/qsonhs.aspx?mkt=pt-BR&q=gato");
        assert!(endereco("yahoo", "gato", "").is_none());
        assert_eq!(idioma_valido("pt-BR"), "pt-BR");
        assert_eq!(idioma_valido("x&y=1"), "");
    }
}
