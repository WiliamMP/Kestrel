// Memoria apertada: com o Windows quase sem memoria livre, as abas escondidas liberam a memoria
// na hora, sem esperar o tempo das Configuracoes (nativo::aliviar): a com foto fecha a pagina
// (volta pela foto) e as outras dormem.
use std::time::Duration;

use tauri::AppHandle;

/// Memoria fisica em uso (%) a partir da qual alivia
const LIMITE: u32 = 85;
const INTERVALO: Duration = Duration::from_secs(15);

#[repr(C)]
#[derive(Default)]
struct EstadoMemoria {
    tamanho: u32,
    carga: u32,
    fisica_total: u64,
    fisica_livre: u64,
    paginacao_total: u64,
    paginacao_livre: u64,
    virtual_total: u64,
    virtual_livre: u64,
    virtual_estendida_livre: u64,
}

#[link(name = "kernel32")]
extern "system" {
    fn GlobalMemoryStatusEx(estado: *mut EstadoMemoria) -> i32;
}

/// Memoria fisica em uso no Windows, em %
fn carga() -> Option<u32> {
    let mut e = EstadoMemoria { tamanho: std::mem::size_of::<EstadoMemoria>() as u32, ..Default::default() };
    (unsafe { GlobalMemoryStatusEx(&mut e) } != 0).then_some(e.carga)
}

/// So no build de teste: NAVEGADOR_PRESSAO troca o limite (para testar sem encher a memoria)
fn limite() -> u32 {
    #[cfg(debug_assertions)]
    if let Some(l) = std::env::var("NAVEGADOR_PRESSAO").ok().and_then(|l| l.parse().ok()) {
        return l;
    }
    LIMITE
}

pub fn vigiar(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(INTERVALO).await;
            if carga().is_some_and(|c| c >= limite()) {
                crate::nativo::aliviar(&app);
            }
        }
    });
}

#[cfg(test)]
mod testes {
    #[test]
    fn le_a_memoria_do_windows() {
        let c = super::carga().expect("GlobalMemoryStatusEx");
        assert!((1..=100).contains(&c), "{c}");
    }
}
