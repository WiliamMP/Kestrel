//! Opcoes do ambiente do WebView2, iguais em toda webview, e o "Escurecer os sites sem tema
//! escuro" (Configuracoes > Aparencia).
//!
//! O WebView2 so escurece as paginas pela opcao do Chromium (WebContentsForceDark), dada ao criar
//! o ambiente. Toda webview que divide a pasta de dados precisa nascer com as mesmas opcoes, senao
//! a criacao falha: por isso a escolha vale ao reabrir o Kestrel. Ela fica numa marca no disco,
//! lida antes da primeira janela (a barra so fala com o Rust depois de abrir).

use std::path::PathBuf;
use std::sync::OnceLock;

use tauri::{AppHandle, Manager, Runtime, WebviewBuilder, WebviewWindowBuilder};

/// O que o wry passa quando ninguem escolhe (sem o mini menu, o SmartScreen e com o autoplay)
const PADRAO_DO_WRY: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
const FORCAR_ESCURO: &str = "--enable-features=WebContentsForceDark";

/// Se as paginas estao sendo escurecidas nesta execucao (lido uma vez, ao abrir)
static NA_ABERTURA: OnceLock<bool> = OnceLock::new();

fn marca(app: &AppHandle) -> Option<PathBuf> {
    let raiz = crate::perfil_de_teste().or_else(|| app.path().app_local_data_dir().ok())?;
    Some(raiz.join("escurecer-sites"))
}

/// Antes de criar a primeira webview
pub fn iniciar(app: &AppHandle) {
    let ligado = marca(app).is_some_and(|m| m.exists());
    let _ = NA_ABERTURA.set(ligado);
}

fn ligado_agora() -> bool {
    NA_ABERTURA.get().copied().unwrap_or(false)
}

/// Opcoes do navegador desta execucao. None: as de sempre do wry (nada a trocar).
fn argumentos(escurecer: bool) -> Option<String> {
    escurecer.then(|| format!("{PADRAO_DO_WRY} {FORCAR_ESCURO}"))
}

/// Toda webview nasce com as mesmas opcoes: extensoes ligadas e o escurecer da abertura
pub trait Ambiente {
    fn ambiente(self) -> Self;
}

impl<R: Runtime> Ambiente for WebviewBuilder<R> {
    fn ambiente(self) -> Self {
        let b = self.browser_extensions_enabled(true);
        match argumentos(ligado_agora()) {
            Some(a) => b.additional_browser_args(&a),
            None => b,
        }
    }
}

impl<'a, R: Runtime, M: Manager<R>> Ambiente for WebviewWindowBuilder<'a, R, M> {
    fn ambiente(self) -> Self {
        let b = self.browser_extensions_enabled(true);
        match argumentos(ligado_agora()) {
            Some(a) => b.additional_browser_args(&a),
            None => b,
        }
    }
}

/// Guarda a escolha para a proxima abertura. Devolve se falta reabrir para valer.
#[tauri::command]
pub fn escurecer_sites(app: AppHandle, ligado: bool) -> Result<bool, String> {
    let m = marca(&app).ok_or("pasta de dados nao encontrada")?;
    if ligado {
        if let Some(p) = m.parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        std::fs::write(&m, b"").map_err(|e| e.to_string())?;
    } else if m.exists() {
        std::fs::remove_file(&m).map_err(|e| e.to_string())?;
    }
    Ok(ligado != ligado_agora())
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
        assert_eq!(argumentos(false), None, "desligado: as do wry, sem mexer");
        let a = argumentos(true).unwrap();
        // Repete as do wry (passar opcoes troca todas) e soma o escurecer
        assert!(a.starts_with(PADRAO_DO_WRY));
        assert!(a.ends_with("--enable-features=WebContentsForceDark"));
        assert_eq!(a.matches("--disable-features").count(), 1);
    }
}
