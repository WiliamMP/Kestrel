// Fachadas: o video do YouTube embutido numa pagina e o chat de atendimento do site so carregam
// ao clicar (fachada.js). No lugar fica uma imagem leve: a pagina nao abre o player (outro
// processo, ~100 MB) nem o chat ate a pessoa pedir.
// O chat: o script dele e segurado aqui (nativo.rs, WebResourceRequested) e a pagina recebe o
// aviso para mostrar o botao; o clique libera o chat daquele site ate o navegador fechar.
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};

pub const SCRIPT: &str = include_str!("fachada.js");
/// Configuracoes: "Videos e chats embutidos carregam ao clicar"
pub static LIGADO: AtomicBool = AtomicBool::new(true);
/// Sites em que a pessoa abriu o chat: nesta execucao, o chat deles carrega direto
static LIBERADOS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Script que carrega o chat de atendimento: (servidor, comeco do caminho)
const CHATS: &[(&str, &str)] = &[
    ("widget.intercom.io", "/widget/"),
    ("static.zdassets.com", "/ekr/snippet.js"),
    ("embed.tawk.to", "/"),
    ("client.crisp.chat", "/l.js"),
    ("code.jivosite.com", "/widget/"),
    ("js.driftt.com", "/include/"),
    ("cdn.livechatinc.com", "/tracking.js"),
    ("code.tidio.co", "/"),
    ("js.usemessages.com", "/conversations-embed.js"),
    ("wchat.freshchat.com", "/js/widget.js"),
];

fn host(url: &str) -> Option<String> {
    tauri::Url::parse(url).ok()?.host_str().map(str::to_ascii_lowercase)
}

/// O endereco e o script de um chat de atendimento
pub fn chat(url: &str) -> bool {
    let Ok(u) = tauri::Url::parse(url) else { return false };
    let Some(h) = u.host_str() else { return false };
    CHATS.iter().any(|(servidor, caminho)| h.eq_ignore_ascii_case(servidor) && u.path().starts_with(caminho))
}

/// Segura o chat nesta pagina? (ligado e a pessoa ainda nao abriu o chat do site)
pub fn segurar_chat(pagina: &str) -> bool {
    LIGADO.load(Ordering::Relaxed) && host(pagina).is_some_and(|h| !LIBERADOS.lock().unwrap().contains(&h))
}

/// Mensagens do fachada.js. Some(resposta) = era para ca.
/// {navegadorFachada:1}: a pagina pergunta se esta ligado. {navegadorChatLiberar:1}: clicou no chat.
pub fn responder(fonte: &str, texto: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Pedido {
        navegador_fachada: Option<serde_json::Value>,
        navegador_chat_liberar: Option<serde_json::Value>,
    }
    let p: Pedido = serde_json::from_str(texto).ok()?;
    if p.navegador_fachada.is_some() {
        return Some(serde_json::json!({ "navegadorFachada": { "ligado": LIGADO.load(Ordering::Relaxed) } }).to_string());
    }
    p.navegador_chat_liberar?;
    if let Some(h) = host(fonte) {
        let mut liberados = LIBERADOS.lock().unwrap();
        if !liberados.contains(&h) {
            liberados.push(h);
        }
    }
    Some(serde_json::json!({ "navegadorChatLiberado": 1 }).to_string())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn scripts_de_chat() {
        assert!(chat("https://widget.intercom.io/widget/abc123"));
        assert!(chat("https://static.zdassets.com/ekr/snippet.js?key=x"));
        assert!(chat("https://embed.tawk.to/5f1/default"));
        assert!(chat("https://client.crisp.chat/l.js"));
        assert!(chat("https://CODE.JIVOSITE.COM/widget/aBc"));
        assert!(!chat("https://static.zdassets.com/outra/coisa.js"));
        assert!(!chat("https://www.youtube.com/embed/abc"));
        assert!(!chat("https://widget.intercom.io.exemplo.com/widget/x"));
        assert!(!chat("lixo"));
    }

    #[test]
    fn liberar_o_chat_do_site() {
        assert!(segurar_chat("https://loja-teste.com.br/produto/1"));
        assert_eq!(responder("https://loja-teste.com.br/produto/1", "{\"navegadorChatLiberar\":1}").as_deref(), Some("{\"navegadorChatLiberado\":1}"));
        assert!(!segurar_chat("https://loja-teste.com.br/outra"));
        assert!(segurar_chat("https://outra-loja.com.br/"));
        assert_eq!(responder("https://a.com/", "{\"navegadorFachada\":1}").as_deref(), Some("{\"navegadorFachada\":{\"ligado\":true}}"));
        assert_eq!(responder("https://a.com/", "{\"outra\":1}"), None);
        assert_eq!(responder("https://a.com/", "texto"), None);
    }
}
