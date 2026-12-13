// Bloqueio de anuncios e rastreadores por dominio (lista em listas/anuncios.txt).
use std::{collections::HashSet, sync::LazyLock};

static LISTA: &str = include_str!("../listas/anuncios.txt");

static DOMINIOS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    LISTA
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect()
});

/// O host ou algum dominio pai dele esta na lista (ad.doubleclick.net cai por doubleclick.net).
pub fn host_bloqueado(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let mut h = host.as_str();
    loop {
        if DOMINIOS.contains(h) {
            return true;
        }
        match h.find('.') {
            Some(i) => h = &h[i + 1..],
            None => return false,
        }
    }
}

pub fn url_bloqueada(url: &str) -> bool {
    tauri::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(host_bloqueado))
        .unwrap_or(false)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn bloqueio() {
        assert!(DOMINIOS.len() > 1000);
        assert!(host_bloqueado("doubleclick.net"));
        assert!(host_bloqueado("stats.g.doubleclick.net"));
        assert!(host_bloqueado("DoubleClick.NET."));
        assert!(!host_bloqueado("notdoubleclick.net"));
        assert!(!host_bloqueado("google.com"));
        assert!(!host_bloqueado("github.com"));
        assert!(url_bloqueada("https://ad.doubleclick.net/x?y=1"));
        assert!(!url_bloqueada("https://www.youtube.com/watch?v=1"));
        assert!(!url_bloqueada("data:text/plain,oi"));
    }
}
