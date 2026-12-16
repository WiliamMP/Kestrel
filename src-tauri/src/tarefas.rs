// Gerenciador de tarefas (Shift+Esc), numa janela propria como no Chrome: cada processo do
// WebView2 de todos os espacos, com a memoria, o processador e o que roda nele. Os processos de
// pagina sao ligados as abas pelo frame principal de cada aba (o mesmo jeito do painel de
// memoria). Encerrar so vale para processo de pagina ou de extensao: a aba mostra "A pagina
// parou de funcionar" com o botao de recarregar.
use crate::escuro::Ambiente;
use std::{
    collections::{HashMap, HashSet},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use webview2_com::{take_pwstr, GetProcessExtendedInfosCompletedHandler, Microsoft::Web::WebView2::Win32::*};
use windows::{
    core::{Interface, BOOL, PWSTR},
    Win32::{
        Foundation::{CloseHandle, FILETIME},
        System::Threading::{GetProcessTimes, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE},
    },
};

use crate::{janelas, memoria::privada_mb};

pub const JANELA: &str = "tarefas";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tarefa {
    pub pid: u32,
    /// kestrel, navegador, gpu, utilitario, abas, app, extensao, segundo-plano
    pub tipo: &'static str,
    /// Abas que o processo hospeda (ids)
    pub abas: Vec<String>,
    /// Titulos das abas, nomes das extensoes ou das janelas do Kestrel
    pub nomes: Vec<String>,
    pub memoria_mb: f64,
    /// Porcentagem do processador (todos os nucleos = 100)
    pub cpu: f64,
    pub encerravel: bool,
    /// Processo do espaco padrao (os outros espacos tem um navegador cada)
    pub padrao: bool,
}

/// Processo como o WebView2 devolveu, sem COM (para sair da thread da janela)
struct Bruto {
    pid: u32,
    tipo: COREWEBVIEW2_PROCESS_KIND,
    /// Frame raiz de cada frame hospedado e o endereco dele
    frames: Vec<(u32, String)>,
}

enum Recado {
    /// Uma webview: o navegador dela, o frame principal e o titulo
    Webview { rotulo: String, navegador: u32, frame: u32, titulo: String },
    /// Os processos de um navegador (um por espaco)
    Processos { navegador: u32, lista: Vec<Bruto> },
    Nada,
}

/// Amostra anterior do processador de cada processo
static AMOSTRAS: LazyLock<Mutex<HashMap<u32, (u64, Instant)>>> = LazyLock::new(Default::default);
/// Processos que a ultima lista deixou encerrar
static ENCERRAVEIS: LazyLock<Mutex<HashSet<u32>>> = LazyLock::new(Default::default);

/// Tempo de processador ja usado (100 ns)
fn tempo_de_cpu(pid: u32) -> Option<u64> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut c, mut s, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let ok = GetProcessTimes(h, &mut c, &mut s, &mut k, &mut u).is_ok();
        let _ = CloseHandle(h);
        let v = |f: FILETIME| ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64;
        ok.then(|| v(k) + v(u))
    }
}

/// Uso desde a amostra anterior, em % de todos os nucleos
pub fn porcentagem(antes: (u64, Instant), agora: (u64, Instant), nucleos: usize) -> f64 {
    let decorrido = agora.1.saturating_duration_since(antes.1).as_secs_f64();
    if decorrido <= 0.0 || nucleos == 0 {
        return 0.0;
    }
    let usado = agora.0.saturating_sub(antes.0) as f64 / 10_000_000.0;
    (usado / decorrido / nucleos as f64 * 100.0).clamp(0.0, 100.0)
}

fn medir_cpu(pids: &[u32]) -> HashMap<u32, f64> {
    let nucleos = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let agora = Instant::now();
    let mut amostras = AMOSTRAS.lock().unwrap();
    let mut r = HashMap::new();
    for &pid in pids {
        let Some(t) = tempo_de_cpu(pid) else { continue };
        let cpu = amostras.get(&pid).map_or(0.0, |&a| porcentagem(a, (t, agora), nucleos));
        amostras.insert(pid, (t, agora));
        r.insert(pid, cpu);
    }
    amostras.retain(|pid, _| r.contains_key(pid));
    r
}

/// Id do frame raiz (a aba ou a barra) de um frame qualquer, subindo pelos pais
unsafe fn frame_raiz(frame: &ICoreWebView2FrameInfo) -> Option<u32> {
    let mut atual = frame.cast::<ICoreWebView2FrameInfo2>().ok()?;
    while let Ok(pai) = atual.ParentFrameInfo() {
        atual = pai.cast().ok()?;
    }
    let mut id = 0u32;
    atual.FrameId(&mut id).ok()?;
    Some(id)
}

unsafe fn ler_processos(lista: &ICoreWebView2ProcessExtendedInfoCollection) -> windows::core::Result<Vec<Bruto>> {
    let mut v = Vec::new();
    let mut n = 0u32;
    lista.Count(&mut n)?;
    for i in 0..n {
        let info = lista.GetValueAtIndex(i)?;
        let processo = info.ProcessInfo()?;
        let (mut pid, mut tipo) = (0i32, COREWEBVIEW2_PROCESS_KIND::default());
        processo.ProcessId(&mut pid)?;
        processo.Kind(&mut tipo)?;
        let mut frames = Vec::new();
        if tipo == COREWEBVIEW2_PROCESS_KIND_RENDERER {
            // A colecao tem de viver enquanto o iterador e usado (memoria.rs)
            let colecao = info.AssociatedFrameInfos()?;
            let it = colecao.GetIterator()?;
            let mut tem = BOOL::default();
            it.HasCurrent(&mut tem)?;
            while tem.as_bool() {
                let f = it.GetCurrent()?;
                let mut fonte = PWSTR::null();
                let fonte = if f.Source(&mut fonte).is_ok() { take_pwstr(fonte) } else { String::new() };
                if let Some(raiz) = frame_raiz(&f) {
                    frames.push((raiz, fonte));
                }
                it.MoveNext(&mut tem)?;
            }
        }
        v.push(Bruto { pid: pid as u32, tipo, frames });
    }
    Ok(v)
}

/// Id da extensao num endereco chrome-extension://<id>/...
fn extensao_do_endereco(url: &str) -> Option<&str> {
    let resto = url.strip_prefix("chrome-extension://")?;
    let id = resto.split('/').next()?;
    (id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))).then_some(id)
}

/// Junta o que as webviews e os navegadores contaram numa lista de tarefas
fn montar(
    webviews: &[(String, u32, u32, String)],
    navegadores: &HashMap<u32, Vec<Bruto>>,
    padrao: u32,
    nomes_extensoes: &HashMap<String, String>,
) -> Vec<Tarefa> {
    // (navegador, frame principal) -> webview
    let por_frame: HashMap<(u32, u32), &(String, u32, u32, String)> = webviews.iter().map(|w| ((w.1, w.2), w)).collect();
    let mut v = Vec::new();
    for (&navegador, lista) in navegadores {
        for b in lista {
            let mut t = Tarefa {
                pid: b.pid,
                tipo: "utilitario",
                abas: vec![],
                nomes: vec![],
                memoria_mb: 0.0,
                cpu: 0.0,
                encerravel: false,
                padrao: navegador == padrao,
            };
            match b.tipo {
                COREWEBVIEW2_PROCESS_KIND_BROWSER => t.tipo = "navegador",
                COREWEBVIEW2_PROCESS_KIND_GPU => t.tipo = "gpu",
                COREWEBVIEW2_PROCESS_KIND_RENDERER => {
                    let mut app = Vec::new();
                    for (raiz, fonte) in &b.frames {
                        match por_frame.get(&(navegador, *raiz)) {
                            Some((rotulo, _, _, titulo)) if rotulo.starts_with("aba-") => {
                                if !t.abas.contains(rotulo) {
                                    t.abas.push(rotulo.clone());
                                    t.nomes.push(titulo.clone());
                                }
                            }
                            // Barra ou janela do Kestrel (Senhas, Sincronizacao, esta)
                            Some((rotulo, _, _, titulo)) => {
                                let nome = if janelas::eh_barra(rotulo) { "Barra".to_string() } else { titulo.clone() };
                                if !app.contains(&nome) {
                                    app.push(nome);
                                }
                            }
                            None => {
                                if let Some(id) = extensao_do_endereco(fonte) {
                                    let nome = nomes_extensoes.get(id).cloned().unwrap_or_else(|| id.to_string());
                                    if !t.nomes.contains(&nome) {
                                        t.nomes.push(nome);
                                    }
                                }
                            }
                        }
                    }
                    t.tipo = if !t.abas.is_empty() {
                        "abas"
                    } else if !app.is_empty() {
                        t.nomes = app;
                        "app"
                    } else if !t.nomes.is_empty() {
                        "extensao"
                    } else {
                        "segundo-plano"
                    };
                    // A barra e as janelas do Kestrel nao se encerram
                    t.encerravel = t.tipo != "app";
                }
                _ => {}
            }
            v.push(t);
        }
    }
    v
}

/// Lista as tarefas: pergunta a cada webview e a cada navegador (um por espaco)
#[tauri::command]
pub async fn tarefas(app: AppHandle) -> Result<Vec<Tarefa>, String> {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Recado>();
    let pedidos: std::sync::Arc<Mutex<HashSet<u32>>> = Default::default();
    let barra = janelas::barra_principal(&app).map(|b| b.label().to_string());
    let webviews: Vec<_> = app.webviews().into_values().collect();
    let n = webviews.len();
    for w in webviews {
        let (tx, pedidos, rotulo) = (tx.clone(), pedidos.clone(), w.label().to_string());
        let tx2 = tx.clone();
        let falhou = w
            .with_webview(move |pw| unsafe {
                let Ok(core) = pw.controller().CoreWebView2() else {
                    let _ = tx.send(Recado::Nada);
                    return;
                };
                let mut navegador = 0u32;
                let _ = core.BrowserProcessId(&mut navegador);
                let mut frame = 0u32;
                if let Ok(c20) = core.cast::<ICoreWebView2_20>() {
                    let _ = c20.FrameId(&mut frame);
                }
                let mut titulo = PWSTR::null();
                let titulo = if core.DocumentTitle(&mut titulo).is_ok() { take_pwstr(titulo) } else { String::new() };
                let _ = tx.send(Recado::Webview { rotulo, navegador, frame, titulo });
                // Os processos de cada navegador, uma vez so
                if navegador == 0 || !pedidos.lock().unwrap().insert(navegador) {
                    return;
                }
                let Ok(env) = pw.environment().cast::<ICoreWebView2Environment13>() else {
                    let _ = tx.send(Recado::Processos { navegador, lista: vec![] });
                    return;
                };
                let tx3 = tx.clone();
                let pedido = env.GetProcessExtendedInfos(&GetProcessExtendedInfosCompletedHandler::create(Box::new(move |_, lista| {
                    let lista = lista.and_then(|l| ler_processos(&l).ok()).unwrap_or_default();
                    let _ = tx3.send(Recado::Processos { navegador, lista });
                    Ok(())
                })));
                if pedido.is_err() {
                    let _ = tx.send(Recado::Processos { navegador, lista: vec![] });
                }
            })
            .is_err();
        if falhou {
            let _ = tx2.send(Recado::Nada);
        }
    }
    drop(tx);
    let mut vistas = Vec::new();
    let mut respostas = 0;
    let mut navegadores: HashMap<u32, Vec<Bruto>> = HashMap::new();
    let fim = tokio::time::Instant::now() + Duration::from_secs(3);
    loop {
        let esperados: HashSet<u32> = vistas.iter().map(|w: &(String, u32, u32, String)| w.1).filter(|&p| p != 0).collect();
        if respostas >= n && esperados.iter().all(|p| navegadores.contains_key(p)) {
            break;
        }
        match tokio::time::timeout_at(fim, rx.recv()).await {
            Ok(Some(Recado::Webview { rotulo, navegador, frame, titulo })) => {
                respostas += 1;
                vistas.push((rotulo, navegador, frame, titulo));
            }
            Ok(Some(Recado::Processos { navegador, lista })) => {
                navegadores.insert(navegador, lista);
            }
            Ok(Some(Recado::Nada)) => respostas += 1,
            Ok(None) | Err(_) => break,
        }
    }
    let padrao = barra.and_then(|b| vistas.iter().find(|w| w.0 == b).map(|w| w.1)).unwrap_or(0);
    let nomes: HashMap<String, String> = crate::extensoes::extensoes(app.clone()).await.into_iter().map(|e| (e.id, e.nome)).collect();
    let mut lista = montar(&vistas, &navegadores, padrao, &nomes);
    lista.push(Tarefa {
        pid: std::process::id(),
        tipo: "kestrel",
        abas: vec![],
        nomes: vec![],
        memoria_mb: 0.0,
        cpu: 0.0,
        encerravel: false,
        padrao: true,
    });
    let pids: Vec<u32> = lista.iter().map(|t| t.pid).collect();
    let cpu = medir_cpu(&pids);
    for t in &mut lista {
        t.memoria_mb = privada_mb(t.pid);
        t.cpu = cpu.get(&t.pid).copied().unwrap_or(0.0);
    }
    *ENCERRAVEIS.lock().unwrap() = lista.iter().filter(|t| t.encerravel).map(|t| t.pid).collect();
    Ok(lista)
}

/// Encerra um processo de pagina ou de extensao da ultima lista
#[tauri::command]
pub fn encerrar_tarefa(pid: u32) -> Result<(), String> {
    if !ENCERRAVEIS.lock().unwrap().contains(&pid) {
        return Err("esse processo nao pode ser encerrado".into());
    }
    unsafe {
        let h = OpenProcess(PROCESS_TERMINATE, false, pid).map_err(|e| e.to_string())?;
        let r = TerminateProcess(h, 1).map_err(|e| e.to_string());
        let _ = CloseHandle(h);
        r
    }
}

/// Clique duplo numa aba da lista: a janela dela vem para a frente, ja nela
#[tauri::command]
pub async fn ir_para_tarefa(app: AppHandle, aba: String) -> Result<(), String> {
    let janela = janelas::janela_da_aba(&app, &aba).ok_or("a aba fechou")?;
    janelas::ir_para_aba(app, janela.label().to_string(), aba).await
}

#[tauri::command]
pub async fn abrir_tarefas(app: AppHandle) -> Result<(), String> {
    if let Some(j) = app.get_webview_window(JANELA) {
        let _ = j.unminimize();
        return j.set_focus().map_err(|e| e.to_string());
    }
    let claro = janelas::principal(&app).and_then(|j| j.theme().ok()) == Some(tauri::Theme::Light);
    let mut janela = WebviewWindowBuilder::new(&app, JANELA, WebviewUrl::App("tarefas.html".into()));
    if let Some(p) = crate::pasta_do_espaco(&app, crate::ESPACO_PADRAO)? {
        janela = janela.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    janela
        .ambiente() // igual as abas (mesma pasta do WebView2)
        .title("Gerenciador de tarefas")
        .theme(crate::tema_da_janela())
        .inner_size(640.0, 520.0)
        .min_inner_size(460.0, 300.0)
        .background_color(if claro { tauri::webview::Color(245, 245, 247, 255) } else { tauri::webview::Color(28, 28, 30, 255) })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn processador() {
        let t0 = Instant::now();
        let t1 = t0 + Duration::from_secs(2);
        // 1 s de processador em 2 s, com 4 nucleos: 12,5%
        assert!((porcentagem((0, t0), (10_000_000, t1), 4) - 12.5).abs() < 1e-9);
        assert_eq!(porcentagem((5, t0), (5, t1), 4), 0.0);
        assert_eq!(porcentagem((0, t1), (10, t0), 4), 0.0, "relogio andou para tras");
        assert_eq!(porcentagem((0, t0), (u64::MAX, t1), 1), 100.0);
    }

    #[test]
    fn extensao_pelo_endereco() {
        assert_eq!(extensao_do_endereco("chrome-extension://dmaebdleficnannjpoieaggoeakajihn/popup.html"), Some("dmaebdleficnannjpoieaggoeakajihn"));
        assert_eq!(extensao_do_endereco("https://exemplo.com/"), None);
        assert_eq!(extensao_do_endereco("chrome-extension://curto/"), None);
    }

    #[test]
    fn cada_processo_no_seu_lugar() {
        let webviews = vec![
            ("ui".to_string(), 10, 1, "Kestrel".to_string()),
            ("aba-1".to_string(), 10, 2, "Exemplo".to_string()),
            ("aba-2".to_string(), 10, 3, "Outro".to_string()),
            ("aba-3".to_string(), 20, 2, "Do outro espaço".to_string()),
        ];
        let ext = "dmaebdleficnannjpoieaggoeakajihn";
        let mut navegadores = HashMap::new();
        navegadores.insert(
            10,
            vec![
                Bruto { pid: 10, tipo: COREWEBVIEW2_PROCESS_KIND_BROWSER, frames: vec![] },
                Bruto { pid: 11, tipo: COREWEBVIEW2_PROCESS_KIND_GPU, frames: vec![] },
                Bruto { pid: 12, tipo: COREWEBVIEW2_PROCESS_KIND_RENDERER, frames: vec![(1, "http://tauri.localhost/".into())] },
                // Duas abas do mesmo site no mesmo processo, com um iframe
                Bruto { pid: 13, tipo: COREWEBVIEW2_PROCESS_KIND_RENDERER, frames: vec![(2, "https://a/".into()), (3, "https://a/".into()), (2, "https://a/x".into())] },
                Bruto { pid: 14, tipo: COREWEBVIEW2_PROCESS_KIND_RENDERER, frames: vec![(99, format!("chrome-extension://{ext}/popup.html"))] },
                Bruto { pid: 15, tipo: COREWEBVIEW2_PROCESS_KIND_RENDERER, frames: vec![] },
                Bruto { pid: 16, tipo: COREWEBVIEW2_PROCESS_KIND_UTILITY, frames: vec![] },
            ],
        );
        // O outro espaco tem frames com os mesmos numeros: nao se misturam
        navegadores.insert(20, vec![Bruto { pid: 21, tipo: COREWEBVIEW2_PROCESS_KIND_RENDERER, frames: vec![(2, "https://b/".into())] }]);
        let nomes = HashMap::from([(ext.to_string(), "Bitwarden".to_string())]);
        let mut l = montar(&webviews, &navegadores, 10, &nomes);
        l.sort_by_key(|t| t.pid);
        let tipo = |pid| l.iter().find(|t| t.pid == pid).unwrap();
        assert_eq!(tipo(10).tipo, "navegador");
        assert!(tipo(10).padrao && !tipo(10).encerravel);
        assert_eq!(tipo(11).tipo, "gpu");
        assert_eq!(tipo(12).tipo, "app");
        assert_eq!(tipo(12).nomes, vec!["Barra"]);
        assert!(!tipo(12).encerravel, "a barra nao se encerra");
        assert_eq!(tipo(13).tipo, "abas");
        assert_eq!(tipo(13).abas, vec!["aba-1", "aba-2"]);
        assert_eq!(tipo(13).nomes, vec!["Exemplo", "Outro"]);
        assert!(tipo(13).encerravel);
        assert_eq!(tipo(14).tipo, "extensao");
        assert_eq!(tipo(14).nomes, vec!["Bitwarden"]);
        assert_eq!(tipo(15).tipo, "segundo-plano");
        assert_eq!(tipo(16).tipo, "utilitario");
        assert_eq!(tipo(21).abas, vec!["aba-3"]);
        assert!(!tipo(21).padrao);
    }
}
