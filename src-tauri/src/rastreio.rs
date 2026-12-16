// Links sem rastreio, como no Brave: utm_*, fbclid, gclid e parecidos saem do endereco antes de
// a pagina abrir (nativo.rs: NavigationStarting) e ao copiar um link. Esses parametros so servem
// para o site e as redes de anuncio saberem de onde a pessoa veio. A barra tem a mesma lista
// (site.ts).
use std::sync::atomic::AtomicBool;

/// Configuracoes > Privacidade ("Tirar o rastreio dos links"), ligado por padrao
pub static LIGADO: AtomicBool = AtomicBool::new(true);

const PARAMETROS: &[&str] = &[
    "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "igshid", "twclid", "ttclid",
    "li_fat_id", "mc_eid", "_hsenc", "_hsmi", "__hssc", "__hstc", "__hsfp", "hsctatracking", "mkt_tok", "oly_anon_id",
    "oly_enc_id", "vero_id", "vero_conv", "wickedid", "rb_clickid", "s_cid", "_openstat", "ml_subscriber",
    "ml_subscriber_hash", "epik",
];

/// Parametro de rastreio? (sem diferenca de maiusculas; utm_ e qualquer um que comece assim)
fn de_rastreio(nome: &str) -> bool {
    let n = nome.to_ascii_lowercase();
    n.starts_with("utm_") || PARAMETROS.contains(&n.as_str())
}

/// Endereco sem os parametros de rastreio; None se nao tinha nenhum (ou nao e http/https). O
/// resto fica como estava, letra por letra (alguns sites assinam os parametros).
pub fn limpar(url: &str) -> Option<String> {
    let minusculo = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    if !(minusculo.starts_with("https://") || minusculo.starts_with("http://")) {
        return None;
    }
    let (antes, fragmento) = match url.find('#') {
        Some(i) => url.split_at(i),
        None => (url, ""),
    };
    let (base, busca) = antes.split_once('?')?;
    let partes: Vec<&str> = busca.split('&').collect();
    let ficam: Vec<&str> = partes
        .iter()
        .copied()
        .filter(|p| !p.is_empty() && !de_rastreio(p.split('=').next().unwrap_or("")))
        .collect();
    if ficam.len() == partes.iter().filter(|p| !p.is_empty()).count() {
        return None;
    }
    Some(if ficam.is_empty() { format!("{base}{fragmento}") } else { format!("{base}?{}{fragmento}", ficam.join("&")) })
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn tira_so_o_rastreio() {
        assert_eq!(limpar("https://a.com/p?utm_source=x&utm_medium=y").as_deref(), Some("https://a.com/p"));
        assert_eq!(limpar("https://a.com/p?id=7&fbclid=abc&b=%20x#topo").as_deref(), Some("https://a.com/p?id=7&b=%20x#topo"));
        assert_eq!(limpar("https://a.com/?UTM_Campaign=1&q=gato").as_deref(), Some("https://a.com/?q=gato"));
        assert_eq!(limpar("http://a.com/?gclid=1#x").as_deref(), Some("http://a.com/#x"));
        // Nada para tirar
        assert_eq!(limpar("https://a.com/p?id=7&utm=1"), None);
        assert_eq!(limpar("https://a.com/p"), None);
        assert_eq!(limpar("https://a.com/p#?utm_source=x"), None);
        assert_eq!(limpar("file:///c:/x.html?utm_source=x"), None);
        assert_eq!(limpar("https://a.com/?utm_source"), Some("https://a.com/".into()));
    }
}
