//! Opcoes do ambiente do WebView2, iguais em toda webview: "Escurecer os sites sem tema escuro" e
//! "Barra de rolagem fina" (Configuracoes > Aparencia), "Video com som so depois de um clique" e
//! "Avisar sobre sites perigosos" (o SmartScreen; Configuracoes > Privacidade).
//!
//! Essas opcoes so valem ao criar o ambiente (opcoes do Chromium). Toda webview que divide a pasta
//! de dados precisa nascer com as mesmas opcoes, senao a criacao falha: por isso a escolha vale ao
//! reabrir o Kestrel. Cada opcao fica numa marca no disco, lida antes da primeira janela (a barra
//! so fala com o Rust depois de abrir). No padrao, as opcoes sao as do wry mais a barra de rolagem
//! fina.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use tauri::{AppHandle, Manager, Runtime, WebviewBuilder, WebviewWindowBuilder};

/// O que o wry passa quando ninguem escolhe (sem o mini menu, sem o SmartScreen e com o autoplay)
const PADRAO_DO_WRY: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
const FORCAR_ESCURO: &str = "WebContentsForceDark";
/// Barra de rolagem fina e por cima da pagina, que aparece ao rolar (como no Mac), nos sites e
/// nas paginas do Kestrel. A do Windows tem trilho e setas e come 15 px da pagina.
const ROLAGEM_FINA: &str = "OverlayScrollbar";
/// Video ou audio com som so toca sozinho depois de a pessoa clicar ou teclar na pagina, como no
/// Chrome. Sem som, toca. No WebView2 a pagina nova ja nasce "ativada" (testado: ate a que navega
/// sozinha por timer), e a regra do Chromium deixaria tudo tocar: quem segura de verdade e o som.js
/// que a aba ganha (`bloquear_autoplay`). A regra fica junto para o que o script nao ve.
const AUTOPLAY_COM_CLIQUE: &str = "--autoplay-policy=document-user-activation-required";
const AUTOPLAY_LIVRE: &str = "--autoplay-policy=no-user-gesture-required";

/// Marcas no disco (existir = ligada)
const MARCA_ESCURECER: &str = "escurecer-sites";
const MARCA_AUTOPLAY: &str = "bloquear-autoplay";
const MARCA_SMARTSCREEN: &str = "smartscreen";
/// Existir = a barra de rolagem do Windows (sem a marca, a fina)
const MARCA_ROLAGEM_CLASSICA: &str = "rolagem-classica";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Opcoes {
    pub escurecer: bool,
    pub bloquear_autoplay: bool,
    pub smartscreen: bool,
    pub rolagem_classica: bool,
}

/// As opcoes desta execucao (lidas uma vez, ao abrir)
static NA_ABERTURA: OnceLock<Opcoes> = OnceLock::new();

fn raiz(app: &AppHandle) -> Option<PathBuf> {
    crate::perfil_de_teste().or_else(|| app.path().app_local_data_dir().ok())
}

fn ler(raiz: &Path) -> Opcoes {
    Opcoes {
        escurecer: raiz.join(MARCA_ESCURECER).exists(),
        bloquear_autoplay: raiz.join(MARCA_AUTOPLAY).exists(),
        smartscreen: raiz.join(MARCA_SMARTSCREEN).exists(),
        rolagem_classica: raiz.join(MARCA_ROLAGEM_CLASSICA).exists(),
    }
}

fn gravar(raiz: &Path, o: Opcoes) -> std::io::Result<()> {
    std::fs::create_dir_all(raiz)?;
    for (nome, ligada) in [
        (MARCA_ESCURECER, o.escurecer),
        (MARCA_AUTOPLAY, o.bloquear_autoplay),
        (MARCA_SMARTSCREEN, o.smartscreen),
        (MARCA_ROLAGEM_CLASSICA, o.rolagem_classica),
    ] {
        let m = raiz.join(nome);
        if ligada {
            std::fs::write(&m, b"")?;
        } else if m.exists() {
            std::fs::remove_file(&m)?;
        }
    }
    Ok(())
}

/// Antes de criar a primeira webview
pub fn iniciar(app: &AppHandle) {
    let o = raiz(app).map(|r| ler(&r)).unwrap_or_default();
    let _ = NA_ABERTURA.set(o);
}

fn agora() -> Opcoes {
    NA_ABERTURA.get().copied().unwrap_or_default()
}

/// A aba nasce com o som.js? (vale ao reabrir, como as opcoes do Chromium: todas as abas iguais)
pub fn bloquear_autoplay() -> bool {
    agora().bloquear_autoplay
}

/// So no build de teste: NAVEGADOR_ARGS soma opcoes do Chromium (porta do DevTools nos testes).
/// A variavel do proprio WebView2 (WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS) troca todas as opcoes,
/// e assim o teste nao veria as do Kestrel.
fn extra() -> Option<String> {
    #[cfg(debug_assertions)]
    if let Ok(x) = std::env::var("NAVEGADOR_ARGS") {
        return Some(x).filter(|x| !x.trim().is_empty());
    }
    None
}

/// Opcoes do navegador desta execucao. None: as de sempre do wry (nada a trocar).
fn argumentos(o: Opcoes, extra: Option<&str>) -> Option<String> {
    let mut a = String::from("--disable-features=msWebOOUI,msPdfOOUI");
    if !o.smartscreen {
        a.push_str(",msSmartScreenProtection");
    }
    a.push(' ');
    a.push_str(if o.bloquear_autoplay { AUTOPLAY_COM_CLIQUE } else { AUTOPLAY_LIVRE });
    // Um --enable-features so, com tudo o que liga (dois, o segundo apagaria o primeiro)
    let ligar: Vec<&str> = [(o.escurecer, FORCAR_ESCURO), (!o.rolagem_classica, ROLAGEM_FINA)].into_iter().filter(|(sim, _)| *sim).map(|(_, f)| f).collect();
    if !ligar.is_empty() {
        a.push_str(" --enable-features=");
        a.push_str(&ligar.join(","));
    }
    if let Some(x) = extra {
        a.push(' ');
        a.push_str(x.trim());
    }
    (a != PADRAO_DO_WRY).then_some(a)
}

/// Toda webview nasce com as mesmas opcoes: extensoes ligadas e as opcoes da abertura
pub trait Ambiente {
    fn ambiente(self) -> Self;
}

impl<R: Runtime> Ambiente for WebviewBuilder<R> {
    fn ambiente(self) -> Self {
        let b = self.browser_extensions_enabled(true);
        match argumentos(agora(), extra().as_deref()) {
            Some(a) => b.additional_browser_args(&a),
            None => b,
        }
    }
}

impl<'a, R: Runtime, M: Manager<R>> Ambiente for WebviewWindowBuilder<'a, R, M> {
    fn ambiente(self) -> Self {
        let b = self.browser_extensions_enabled(true);
        match argumentos(agora(), extra().as_deref()) {
            Some(a) => b.additional_browser_args(&a),
            None => b,
        }
    }
}

/// Guarda as escolhas para a proxima abertura. Devolve se falta reabrir para valerem.
#[tauri::command]
pub fn opcoes_do_navegador(app: AppHandle, escurecer: bool, bloquear_autoplay: bool, smartscreen: bool, rolagem_fina: Option<bool>) -> Result<bool, String> {
    let r = raiz(&app).ok_or("pasta de dados nao encontrada")?;
    let o = Opcoes { escurecer, bloquear_autoplay, smartscreen, rolagem_classica: !rolagem_fina.unwrap_or(true) };
    gravar(&r, o).map_err(|e| e.to_string())?;
    Ok(o != agora())
}

/// Fecha e abre o Kestrel de novo (a sessao volta como ao reabrir)
#[tauri::command]
pub fn reiniciar_kestrel(app: AppHandle) {
    app.request_restart();
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn opcoes_do_navegador() {
        let classica = Opcoes { rolagem_classica: true, ..Default::default() };
        assert_eq!(argumentos(classica, None), None, "tudo como o wry: sem mexer");
        assert_eq!(argumentos(Opcoes::default(), None).unwrap(), format!("{PADRAO_DO_WRY} --enable-features=OverlayScrollbar"), "padrao: a rolagem fina");
        let a = argumentos(Opcoes { escurecer: true, ..classica }, None).unwrap();
        // Repete as do wry (passar opcoes troca todas) e soma o escurecer
        assert!(a.starts_with(PADRAO_DO_WRY));
        assert!(a.ends_with("--enable-features=WebContentsForceDark"));
        assert_eq!(a.matches("--disable-features").count(), 1);
        let a = argumentos(Opcoes { escurecer: true, ..Default::default() }, None).unwrap();
        assert!(a.ends_with("--enable-features=WebContentsForceDark,OverlayScrollbar"));
        assert_eq!(a.matches("--enable-features").count(), 1, "um so: o segundo apagaria o primeiro");

        let a = argumentos(Opcoes { bloquear_autoplay: true, ..Default::default() }, None).unwrap();
        assert!(a.contains("--autoplay-policy=document-user-activation-required"));
        assert!(!a.contains("no-user-gesture-required"));
        assert!(a.contains("msSmartScreenProtection"), "o SmartScreen segue desligado");

        let a = argumentos(Opcoes { smartscreen: true, ..Default::default() }, None).unwrap();
        assert!(!a.contains("msSmartScreenProtection"), "SmartScreen ligado: sai da lista do que fica desligado");
        assert!(a.starts_with("--disable-features=msWebOOUI,msPdfOOUI "));
        assert!(a.contains("--autoplay-policy=no-user-gesture-required"));

        let a = argumentos(classica, Some(" --remote-debugging-port=9333 ")).unwrap();
        assert_eq!(a, format!("{PADRAO_DO_WRY} --remote-debugging-port=9333"));
    }

    #[test]
    fn marcas_no_disco() {
        let pasta = std::env::temp_dir().join(format!("kestrel-teste-opcoes-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&pasta);
        assert_eq!(ler(&pasta), Opcoes::default(), "sem pasta: tudo desligado");
        let o = Opcoes { escurecer: false, bloquear_autoplay: true, smartscreen: true, rolagem_classica: true };
        gravar(&pasta, o).unwrap();
        assert_eq!(ler(&pasta), o);
        gravar(&pasta, Opcoes::default()).unwrap();
        assert_eq!(ler(&pasta), Opcoes::default());
        let _ = std::fs::remove_dir_all(&pasta);
    }
}
