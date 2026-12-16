// Traducao da aba. A pagina (traduzir.js) junta os textos e manda para ca; daqui vao para a
// barra, que pede ao tradutor e devolve pelo comando `traducao`. A aba nao tem permissao de
// rede nenhuma a mais: so a barra fala com o tradutor (connect-src no tauri.conf.json).
// "Sempre traduzir <idioma>" e "Nunca traduzir este site" (painel da traducao, Configuracoes)
// valem aqui, quando a pagina avisa o idioma: a traducao comeca sem esperar a barra.
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex, RwLock},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{aba, emitir, janelas, EstadoAba};

const SCRIPT: &str = include_str!("traduzir.js");
/// Limites de um lote (traduzir.js manda bem menos): a pagina escreve o que quiser na mensagem
const MAX_TEXTOS: usize = 100;
const MAX_LETRAS: usize = 20_000;

/// Abas traduzindo -> idioma de destino ("pt"). Vale ate "Mostrar original": a pagina seguinte
/// da aba tambem e traduzida, se nao estiver ja nesse idioma.
#[derive(Default)]
pub struct Traducoes(Mutex<HashMap<String, String>>);

#[derive(Clone, Serialize)]
struct Lote {
    id: String,
    lote: u64,
    textos: Vec<String>,
}

/// Traducao sozinha: idiomas que sempre traduzem ("en"), sites que nunca ("exemplo.com", vale
/// para os subdominios) e o idioma de destino (o do Windows, que a barra sabe)
#[derive(Default)]
struct Automatica {
    sempre: Vec<String>,
    nunca: Vec<String>,
    alvo: String,
}

static AUTOMATICA: RwLock<Automatica> = RwLock::new(Automatica { sempre: Vec::new(), nunca: Vec::new(), alvo: String::new() });
/// Aba -> site em que a pessoa voltou ao original: ali nao traduz sozinha ate a aba sair dele
static RECUSAS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);

fn base(idioma: &str) -> String {
    idioma.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase()
}

/// Configuracoes da barra (configurar)
pub fn definir(sempre: &[String], nunca: &[String], alvo: &str) {
    let sempre = sempre.iter().filter(|s| idioma_valido(s)).map(|s| base(s)).filter(|s| !s.is_empty()).take(200).collect();
    let nunca = nunca
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 253 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b)))
        .take(2000)
        .collect();
    let alvo = if idioma_valido(alvo) { base(alvo) } else { String::new() };
    *AUTOMATICA.write().unwrap() = Automatica { sempre, nunca, alvo };
}

/// Host da pagina sem o "www." (o mesmo jeito da barra, site.ts)
fn site(url: &str) -> Option<String> {
    let u = tauri::Url::parse(url).ok()?;
    if !matches!(u.scheme(), "http" | "https") {
        return None;
    }
    let h = u.host_str()?.to_ascii_lowercase();
    Some(h.strip_prefix("www.").map(String::from).unwrap_or(h))
}

fn nunca_traduz(a: &Automatica, host: &str) -> bool {
    a.nunca.iter().any(|s| host == s || host.ends_with(&format!(".{s}")))
}

/// Idioma de destino se a pagina deve ser traduzida sem a pessoa pedir
fn sozinha(a: &Automatica, idioma: &str, host: &str, recusado: Option<&str>) -> Option<String> {
    let traduz = !a.alvo.is_empty()
        && !idioma.is_empty()
        && !mesmo_idioma(idioma, &a.alvo)
        && a.sempre.contains(&base(idioma))
        && !nunca_traduz(a, host)
        && recusado != Some(host);
    traduz.then(|| a.alvo.clone())
}

fn site_da_aba(app: &AppHandle, id: &str) -> Option<String> {
    site(aba(app, id).ok()?.url().ok()?.as_str())
}

fn destino(app: &AppHandle, id: &str) -> Option<String> {
    app.state::<Traducoes>().0.lock().unwrap().get(id).cloned()
}

/// Idioma da pagina ja e o de destino? ("pt-BR" e "pt" para "pt"); sem idioma, nao se sabe.
fn mesmo_idioma(pagina: &str, alvo: &str) -> bool {
    !pagina.is_empty() && base(pagina) == base(alvo)
}

/// Codigo de idioma que se aceita da pagina ("en", "pt-BR", "zh-Hant"); vazio = nao declarado.
fn idioma_valido(s: &str) -> bool {
    s.len() <= 20 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn iniciar(app: &AppHandle, id: &str) {
    if let Ok(w) = aba(app, id) {
        let _ = w.eval(format!("{SCRIPT}\n;window.__navegadorTraducao && window.__navegadorTraducao.iniciar();"));
    }
}

fn avisar(app: &AppHandle, id: &str, traduzida: bool) {
    emitir(app, EstadoAba { id: id.into(), traduzida: Some(traduzida), ..Default::default() });
}

/// `alvo` vazio volta ao original.
#[tauri::command]
pub async fn traduzir(app: AppHandle, id: String, alvo: String) -> Result<(), String> {
    let w = aba(&app, &id)?;
    if alvo.is_empty() {
        app.state::<Traducoes>().0.lock().unwrap().remove(&id);
        if let Some(h) = site_da_aba(&app, &id) {
            RECUSAS.lock().unwrap().insert(id.clone(), h);
        }
        w.eval("window.__navegadorTraducao && window.__navegadorTraducao.restaurar();").map_err(|e| e.to_string())?;
        avisar(&app, &id, false);
        return Ok(());
    }
    if !idioma_valido(&alvo) {
        return Err("idioma invalido".into());
    }
    app.state::<Traducoes>().0.lock().unwrap().insert(id.clone(), alvo);
    RECUSAS.lock().unwrap().remove(&id);
    iniciar(&app, &id);
    avisar(&app, &id, true);
    Ok(())
}

/// Traducao de um lote, vinda da barra, na mesma ordem dos textos.
#[tauri::command]
pub async fn traducao(app: AppHandle, id: String, lote: u64, textos: Vec<String>) -> Result<(), String> {
    if destino(&app, &id).is_none() {
        return Ok(()); // voltou ao original enquanto o tradutor respondia
    }
    let textos = serde_json::to_string(&textos).map_err(|e| e.to_string())?;
    aba(&app, &id)?
        .eval(format!("window.__navegadorTraducao && window.__navegadorTraducao.aplicar({lote}, {textos});"))
        .map_err(|e| e.to_string())
}

pub fn esquecer_aba(app: &AppHandle, id: &str) {
    app.state::<Traducoes>().0.lock().unwrap().remove(id);
    RECUSAS.lock().unwrap().remove(id);
}

/// Pagina nova na aba: o que estava traduzido sumiu junto com a pagina anterior.
pub fn pagina_nova(app: &AppHandle, id: &str) {
    if destino(app, id).is_some() {
        avisar(app, id, false);
    }
}

/// Mensagem da pagina sobre traducao. Devolve false se nao era (segue para o proximo dono).
pub fn mensagem(app: &AppHandle, id: &str, texto: &str) -> bool {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(texto) else { return false };
    if let Some(idioma) = v.get("navegadorIdioma") {
        let Some(idioma) = idioma.as_str().filter(|s| idioma_valido(s)) else { return true };
        emitir(app, EstadoAba { id: id.into(), idioma: Some(idioma.into()), ..Default::default() });
        let host = site_da_aba(app, id).unwrap_or_default();
        let recusado = RECUSAS.lock().unwrap().get(id).cloned();
        let (nunca, sozinha) = {
            let a = AUTOMATICA.read().unwrap();
            (nunca_traduz(&a, &host), sozinha(&a, idioma, &host, recusado.as_deref()))
        };
        if nunca {
            return true;
        }
        match destino(app, id) {
            // Aba traduzindo abriu outra pagina: traduz essa tambem
            Some(alvo) if !mesmo_idioma(idioma, &alvo) => {}
            Some(_) => return true,
            // "Sempre traduzir" o idioma desta pagina
            None => match sozinha {
                Some(alvo) => {
                    app.state::<Traducoes>().0.lock().unwrap().insert(id.into(), alvo);
                }
                None => return true,
            },
        }
        iniciar(app, id);
        avisar(app, id, true);
        return true;
    }
    let Some(pedido) = v.get("navegadorTraduzir") else { return false };
    // Pagina pedindo traducao sem o usuario ter ligado: ignora
    if destino(app, id).is_none() {
        return true;
    }
    if let Some((lote, textos)) = lote_valido(pedido) {
        janelas::emitir_na_aba(app, id, "traduzir", Lote { id: id.into(), lote, textos });
    }
    true
}

fn lote_valido(pedido: &serde_json::Value) -> Option<(u64, Vec<String>)> {
    let lote = pedido.get("lote")?.as_u64()?;
    let textos: Vec<String> = pedido
        .get("textos")?
        .as_array()?
        .iter()
        .map(|t| t.as_str().map(String::from))
        .collect::<Option<_>>()?;
    let letras: usize = textos.iter().map(|t| t.chars().count()).sum();
    (!textos.is_empty() && textos.len() <= MAX_TEXTOS && letras <= MAX_LETRAS).then_some((lote, textos))
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn idioma_da_pagina() {
        assert!(mesmo_idioma("pt-BR", "pt"));
        assert!(mesmo_idioma("PT", "pt"));
        assert!(mesmo_idioma("pt_PT", "pt"));
        assert!(!mesmo_idioma("en", "pt"));
        assert!(!mesmo_idioma("", "pt")); // sem lang: traduz
        assert!(idioma_valido("zh-Hant"));
        assert!(idioma_valido(""));
        assert!(!idioma_valido("en\"><script>"));
        assert!(!idioma_valido(&"a".repeat(21)));
    }

    #[test]
    fn traduz_sozinha() {
        let a = Automatica { sempre: vec!["en".into()], nunca: vec!["exemplo.com".into()], alvo: "pt".into() };
        assert_eq!(sozinha(&a, "en-US", "noticias.org", None).as_deref(), Some("pt"));
        assert_eq!(sozinha(&a, "fr", "noticias.org", None), None, "idioma fora da lista");
        assert_eq!(sozinha(&a, "", "noticias.org", None), None, "pagina sem idioma");
        assert_eq!(sozinha(&a, "en", "blog.exemplo.com", None), None, "site que nunca traduz");
        assert_eq!(sozinha(&a, "en", "noticias.org", Some("noticias.org")), None, "voltou ao original ali");
        assert_eq!(sozinha(&a, "en", "outro.org", Some("noticias.org")).as_deref(), Some("pt"));
        let sem_alvo = Automatica { alvo: String::new(), ..a };
        assert_eq!(sozinha(&sem_alvo, "en", "noticias.org", None), None);
        assert_eq!(site("https://www.Exemplo.com/a").as_deref(), Some("exemplo.com"));
        assert_eq!(site("about:blank"), None);
    }

    #[test]
    fn lote_da_pagina() {
        assert_eq!(lote_valido(&json!({"lote": 3, "textos": ["Hello", "World"]})), Some((3, vec!["Hello".into(), "World".into()])));
        assert_eq!(lote_valido(&json!({"lote": 1, "textos": []})), None);
        assert_eq!(lote_valido(&json!({"lote": 1, "textos": ["a", 5]})), None);
        assert_eq!(lote_valido(&json!({"lote": -1, "textos": ["a"]})), None);
        assert_eq!(lote_valido(&json!({"lote": 1, "textos": vec!["a"; MAX_TEXTOS + 1]})), None);
        assert_eq!(lote_valido(&json!({"lote": 1, "textos": ["x".repeat(MAX_LETRAS + 1)]})), None);
    }
}
