// Memoria por aba: cada processo do WebView2 entra no total; os renderers sao
// atribuidos as abas pelos frames que eles hospedam.
use std::collections::{HashMap, HashSet};

use serde::Serialize;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use windows::{
    core::{Interface, BOOL},
    Win32::{
        Foundation::CloseHandle,
        System::{
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX},
            Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        },
    },
};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Memoria {
    pub total_mb: f64,
    /// Processo do navegador, GPU, utilitarios e a propria barra
    pub navegador_mb: f64,
    pub abas: HashMap<String, f64>,
}

/// Memoria privada (commit) do processo, em MB.
pub fn privada_mb(pid: u32) -> f64 {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return 0.0;
        };
        let mut c = PROCESS_MEMORY_COUNTERS_EX {
            cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
            ..Default::default()
        };
        let ok = GetProcessMemoryInfo(h, &mut c as *mut _ as *mut PROCESS_MEMORY_COUNTERS, c.cb).is_ok();
        let _ = CloseHandle(h);
        if ok {
            c.PrivateUsage as f64 / 1_048_576.0
        } else {
            0.0
        }
    }
}

/// Id do frame raiz (a aba) de um frame qualquer, subindo pelos pais.
unsafe fn frame_raiz(frame: ICoreWebView2FrameInfo) -> Option<u32> {
    let mut atual = frame.cast::<ICoreWebView2FrameInfo2>().ok()?;
    while let Ok(pai) = atual.ParentFrameInfo() {
        atual = pai.cast().ok()?;
    }
    let mut id = 0u32;
    atual.FrameId(&mut id).ok()?;
    Some(id)
}

/// frames: id do frame principal de cada aba -> id da aba.
pub unsafe fn somar(
    lista: &ICoreWebView2ProcessExtendedInfoCollection,
    frames: &HashMap<u32, String>,
) -> windows::core::Result<Memoria> {
    let mut m = Memoria::default();
    let mut n = 0u32;
    lista.Count(&mut n)?;
    for i in 0..n {
        let info = lista.GetValueAtIndex(i)?;
        let processo = info.ProcessInfo()?;
        let (mut pid, mut tipo) = (0i32, COREWEBVIEW2_PROCESS_KIND::default());
        processo.ProcessId(&mut pid)?;
        processo.Kind(&mut tipo)?;
        let mb = privada_mb(pid as u32);
        m.total_mb += mb;

        let mut abas = HashSet::new();
        if tipo == COREWEBVIEW2_PROCESS_KIND_RENDERER {
            // A colecao tem de viver enquanto o iterador e usado: o iterador nao a segura
            // (soltar antes derruba o processo dentro do EmbeddedBrowserWebView.dll)
            let colecao = info.AssociatedFrameInfos()?;
            let it = colecao.GetIterator()?;
            let mut tem = BOOL::default();
            it.HasCurrent(&mut tem)?;
            while tem.as_bool() {
                if let Some(aba) = frame_raiz(it.GetCurrent()?).and_then(|id| frames.get(&id)) {
                    abas.insert(aba.clone());
                }
                it.MoveNext(&mut tem)?;
            }
        }
        if abas.is_empty() {
            m.navegador_mb += mb;
        } else {
            // ponytail: renderer dividido igualmente entre as abas do mesmo site que ele hospeda
            let parte = mb / abas.len() as f64;
            for aba in abas {
                *m.abas.entry(aba).or_default() += parte;
            }
        }
    }
    let proprio = privada_mb(std::process::id());
    m.total_mb += proprio;
    m.navegador_mb += proprio;
    Ok(m)
}
