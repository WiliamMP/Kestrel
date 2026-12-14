// Kestrel como navegador padrao do Windows. Desde o Windows 10 um programa nao pode se colocar
// como padrao sozinho: ele se registra como navegador (chaves em HKCU, por usuario, como a
// instalacao) e abre a tela "Aplicativos padrao" das Configuracoes do Windows, onde a pessoa
// escolhe. Os links de outros programas chegam como argumento (`kestrel.exe https://...`); com
// o Kestrel ja aberto, o plugin single-instance passa o argumento para ele (main.rs).
// O desinstalador apaga as chaves (windows/hooks.nsh).
use std::path::Path;

use windows::{
    core::{HSTRING, PCWSTR},
    Win32::{
        System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegGetValueW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
            KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ, RRF_RT_REG_SZ,
        },
        UI::{
            Shell::{SHChangeNotify, ShellExecuteW, SHCNE_ASSOCCHANGED, SHCNF_IDLIST},
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
};

/// Nome do navegador nas Configuracoes do Windows
const NOME: &str = "Kestrel";
const PROGID: &str = "KestrelHTML";
const CLIENTE: &str = r"Software\Clients\StartMenuInternet\Kestrel";
const PROTOCOLOS: [&str; 2] = ["http", "https"];
const ARQUIVOS: [&str; 6] = [".htm", ".html", ".shtml", ".xht", ".xhtml", ".svg"];

fn gravar(chave: &str, nome: Option<&str>, valor: &str) -> Result<(), String> {
    unsafe {
        let mut h = HKEY::default();
        RegCreateKeyExW(HKEY_CURRENT_USER, &HSTRING::from(chave), None, None, REG_OPTION_NON_VOLATILE, KEY_WRITE, None, &mut h, None)
            .ok()
            .map_err(|e| format!("{chave}: {e}"))?;
        let texto: Vec<u16> = valor.encode_utf16().chain([0]).collect();
        let bytes = std::slice::from_raw_parts(texto.as_ptr().cast::<u8>(), texto.len() * 2);
        let nome = nome.map(HSTRING::from);
        let r = RegSetValueExW(h, nome.as_ref().map_or(PCWSTR::null(), |n| PCWSTR(n.as_ptr())), None, REG_SZ, Some(bytes));
        let _ = RegCloseKey(h);
        r.ok().map_err(|e| format!("{chave}: {e}"))
    }
}

fn ler(chave: &str, nome: Option<&str>) -> Option<String> {
    unsafe {
        let nome = nome.map(HSTRING::from);
        let nome = nome.as_ref().map_or(PCWSTR::null(), |n| PCWSTR(n.as_ptr()));
        let mut tamanho = 0u32;
        RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(chave), nome, RRF_RT_REG_SZ, None, None, Some(&mut tamanho)).ok().ok()?;
        let mut buf = vec![0u16; (tamanho as usize).div_ceil(2)];
        RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(chave), nome, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut tamanho))
            .ok()
            .ok()?;
        let fim = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..fim]))
    }
}

/// Chaves que registram o Kestrel como navegador: (chave, nome do valor, valor)
fn chaves(exe: &Path) -> Vec<(String, Option<&'static str>, String)> {
    let exe = exe.display().to_string();
    let abrir = format!("\"{exe}\" \"%1\"");
    let icone = format!("\"{exe}\",0");
    let classe = format!(r"Software\Classes\{PROGID}");
    let cap = format!(r"{CLIENTE}\Capabilities");
    let mut v = vec![
        (classe.clone(), None, format!("{NOME} HTML Document")),
        (format!(r"{classe}\DefaultIcon"), None, icone.clone()),
        (format!(r"{classe}\shell\open\command"), None, abrir),
        (CLIENTE.to_string(), None, NOME.to_string()),
        (format!(r"{CLIENTE}\DefaultIcon"), None, icone.clone()),
        (format!(r"{CLIENTE}\shell\open\command"), None, format!("\"{exe}\"")),
        (cap.clone(), Some("ApplicationName"), NOME.to_string()),
        (cap.clone(), Some("ApplicationDescription"), "Navegador Kestrel".to_string()),
        (cap.clone(), Some("ApplicationIcon"), icone),
        (format!(r"{cap}\StartMenu"), Some("StartMenuInternet"), NOME.to_string()),
        (r"Software\RegisteredApplications".to_string(), Some("Kestrel"), cap.clone()),
    ];
    for p in PROTOCOLOS {
        v.push((format!(r"{cap}\URLAssociations"), Some(p), PROGID.to_string()));
    }
    for a in ARQUIVOS {
        v.push((format!(r"{cap}\FileAssociations"), Some(a), PROGID.to_string()));
    }
    v
}

/// Registra (ou atualiza o caminho do) Kestrel como navegador no Windows
pub fn registrar() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    for (chave, nome, valor) in chaves(&exe) {
        gravar(&chave, nome, &valor)?;
    }
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
    Ok(())
}

/// Tira o registro (o desinstalador faz o mesmo pelo hooks.nsh)
#[allow(dead_code)]
pub fn desregistrar() {
    unsafe {
        let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(CLIENTE));
        let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(format!(r"Software\Classes\{PROGID}")));
        let _ = windows::Win32::System::Registry::RegDeleteKeyValueW(
            HKEY_CURRENT_USER,
            &HSTRING::from(r"Software\RegisteredApplications"),
            &HSTRING::from("Kestrel"),
        );
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
}

#[derive(serde::Serialize)]
pub struct EstadoPadrao {
    /// O Windows esta abrindo http e https no Kestrel
    pub padrao: bool,
}

/// O Kestrel e o navegador padrao (escolha do usuario para https e http)
pub fn e_padrao() -> bool {
    PROTOCOLOS.iter().all(|p| {
        let chave = format!(r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\{p}\UserChoice");
        ler(&chave, Some("ProgId")).as_deref() == Some(PROGID)
    })
}

#[tauri::command]
pub fn estado_padrao() -> EstadoPadrao {
    EstadoPadrao { padrao: e_padrao() }
}

/// Registra e abre a tela de aplicativos padrao do Windows ja no Kestrel
#[tauri::command]
pub fn tornar_padrao() -> Result<(), String> {
    registrar()?;
    let destino = HSTRING::from(format!("ms-settings:defaultapps?registeredAppUser={NOME}"));
    let r = unsafe { ShellExecuteW(None, &HSTRING::from("open"), &destino, None, None, SW_SHOWNORMAL) };
    // ShellExecute devolve > 32 quando deu certo
    if r.0 as isize <= 32 {
        return Err("não deu para abrir as Configurações do Windows".into());
    }
    Ok(())
}

/// Enderecos para abrir que vieram na linha de comando (link de outro programa, arquivo .html
/// aberto pelo Explorer). `pasta`: de onde o programa foi chamado, para caminho relativo.
pub fn enderecos_dos_argumentos(args: &[String], pasta: &Path) -> Vec<String> {
    args.iter()
        .skip(1) // o proprio exe
        .filter(|a| !a.starts_with("--"))
        .filter_map(|a| {
            if let Ok(u) = tauri::Url::parse(a) {
                if matches!(u.scheme(), "http" | "https" | "file") {
                    return Some(u.to_string());
                }
                if u.scheme().len() > 1 {
                    return None; // outro esquema (mailto:, javascript:...) nao abre
                }
            }
            // Caminho de arquivo (C:\pasta\pagina.html, ou relativo a pasta de onde chamaram)
            let caminho = pasta.join(a);
            caminho.is_file().then(|| tauri::Url::from_file_path(&caminho).ok()).flatten().map(|u| u.to_string())
        })
        .collect()
}

#[cfg(test)]
mod testes {
    use super::*;

    fn args(v: &[&str]) -> Vec<String> {
        std::iter::once("kestrel.exe").chain(v.iter().copied()).map(String::from).collect()
    }

    #[test]
    fn enderecos_da_linha_de_comando() {
        let pasta = std::env::temp_dir();
        assert_eq!(enderecos_dos_argumentos(&args(&["https://exemplo.com/a b"]), &pasta), vec!["https://exemplo.com/a%20b"]);
        assert_eq!(enderecos_dos_argumentos(&args(&["--anonima"]), &pasta), Vec::<String>::new());
        assert_eq!(enderecos_dos_argumentos(&args(&["javascript:alert(1)", "mailto:x@y"]), &pasta), Vec::<String>::new());
        assert_eq!(enderecos_dos_argumentos(&args(&["nao-existe.html"]), &pasta), Vec::<String>::new());
        let arquivo = pasta.join(format!("kestrel-teste-{}.html", std::process::id()));
        std::fs::write(&arquivo, "<p>x</p>").unwrap();
        let nome = arquivo.file_name().unwrap().to_str().unwrap();
        let r = enderecos_dos_argumentos(&args(&[nome]), &pasta);
        let _ = std::fs::remove_file(&arquivo);
        assert_eq!(r.len(), 1);
        assert!(r[0].starts_with("file:///") && r[0].ends_with(".html"), "{r:?}");
    }

    #[test]
    fn grava_e_le_no_registro() {
        // Chave so do teste, apagada no fim
        let chave = format!(r"Software\KestrelTeste-{}", std::process::id());
        gravar(&chave, None, "padrao com acentuação").unwrap();
        gravar(&format!(r"{chave}\sub"), Some("nome"), r#""C:\x y\k.exe" "%1""#).unwrap();
        assert_eq!(ler(&chave, None).as_deref(), Some("padrao com acentuação"));
        assert_eq!(ler(&format!(r"{chave}\sub"), Some("nome")).as_deref(), Some(r#""C:\x y\k.exe" "%1""#));
        assert_eq!(ler(&chave, Some("nao-existe")), None);
        unsafe {
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(chave.as_str()));
        }
        assert_eq!(ler(&chave, None), None);
    }

    #[test]
    fn chaves_apontam_para_o_exe() {
        let v = chaves(Path::new(r"C:\Users\Exemplo\AppData\Local\Kestrel\kestrel.exe"));
        let abrir = v.iter().find(|(c, _, _)| c.ends_with(r"KestrelHTML\shell\open\command")).unwrap();
        assert_eq!(abrir.2, r#""C:\Users\Exemplo\AppData\Local\Kestrel\kestrel.exe" "%1""#);
        assert!(v.iter().any(|(c, n, val)| c.ends_with("URLAssociations") && *n == Some("https") && val == PROGID));
        assert!(v.iter().any(|(c, n, _)| c == r"Software\RegisteredApplications" && *n == Some("Kestrel")));
    }
}
