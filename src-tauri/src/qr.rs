// QR code do endereco da pagina (painel do site e paleta), para abrir no celular. Gerado aqui
// mesmo, sem servico de fora (crate qrcodegen, do Nayuki, MIT).
use qrcodegen::{QrCode, QrCodeEcc};

/// SVG do QR code (preto no branco, com a margem de 4 modulos que os leitores pedem)
pub fn svg(texto: &str) -> Option<String> {
    let qr = QrCode::encode_text(texto, QrCodeEcc::Medium).ok()?;
    let lado = qr.size();
    let total = lado + 8;
    let mut caminho = String::new();
    for y in 0..lado {
        for x in 0..lado {
            if qr.get_module(x, y) {
                caminho.push_str(&format!("M{},{}h1v1h-1z", x + 4, y + 4));
            }
        }
    }
    Some(format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" shape-rendering="crispEdges"><rect width="{total}" height="{total}" fill="#fff"/><path d="{caminho}" fill="#000"/></svg>"##
    ))
}

#[tauri::command]
pub fn qr_code(texto: String) -> Result<String, String> {
    if texto.is_empty() || texto.len() > 2000 {
        return Err("endereço grande demais para o QR code".into());
    }
    svg(&texto).ok_or_else(|| "não deu para gerar o QR code".into())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn qr_do_endereco() {
        let s = svg("https://example.com/").unwrap();
        assert!(s.starts_with("<svg") && s.contains("viewBox=\"0 0 33 33\"") && s.contains("h1v1h-1z"), "{}", &s[..120]);
        assert!(qr_code(String::new()).is_err());
        assert!(qr_code("a".repeat(3000)).is_err());
    }
}
