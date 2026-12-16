// Menu do botao direito na pagina com a cara do Kestrel: o WebView2 avisa (ContextMenuRequested)
// com os itens que ele mostraria (Voltar, Copiar, Colar, Inspecionar...), a barra desenha o menu
// e devolve o item escolhido, que o proprio WebView2 executa. Sem barra para mostrar (janela sem
// barra, video em tela cheia), fica o menu nativo.
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use webview2_com::{take_pwstr, ContextMenuRequestedEventHandler, Microsoft::Web::WebView2::Win32::*};
use windows::{
    core::{Interface, BOOL, PWSTR},
    Win32::Foundation::POINT,
};

use crate::janelas;

/// Menu aberto em cada aba, esperando a barra: os argumentos do evento, o adiamento e os
/// comandos que valem. So na thread principal (objetos COM do WebView2).
struct Pendente {
    /// Numero do menu: a resposta de um menu que ja fechou nao vale para o seguinte
    vez: u64,
    args: ICoreWebView2ContextMenuRequestedEventArgs,
    adiamento: ICoreWebView2Deferral,
    comandos: Vec<i32>,
}

thread_local! {
    static PENDENTES: RefCell<HashMap<String, Pendente>> = RefCell::new(HashMap::new());
    static VEZ: Cell<u64> = const { Cell::new(0) };
}

/// Texto do item sem o "&" das teclas de acesso do Windows ("&&" e um "&" de verdade)
fn sem_acesso(rotulo: &str) -> String {
    rotulo.replace("&&", "\u{0}").replace('&', "").replace('\u{0}', "&")
}

fn texto(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    if f(&mut p).is_err() {
        return String::new();
    }
    take_pwstr(p)
}

fn sim(f: impl FnOnce(*mut BOOL) -> windows::core::Result<()>) -> bool {
    let mut b = BOOL::default();
    f(&mut b).is_ok() && b.as_bool()
}

/// Itens do menu (submenu: um nivel so dentro)
unsafe fn itens(lista: &ICoreWebView2ContextMenuItemCollection, comandos: &mut Vec<i32>, nivel: u32) -> Vec<Value> {
    let mut n = 0u32;
    if lista.Count(&mut n).is_err() {
        return vec![];
    }
    let mut saida = Vec::new();
    for i in 0..n.min(80) {
        let Ok(item) = lista.GetValueAtIndex(i) else { continue };
        let mut tipo = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
        let _ = item.Kind(&mut tipo);
        let mut id = 0i32;
        let _ = item.CommandId(&mut id);
        let tipo = match tipo {
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR => "separador",
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU => "sub",
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_CHECK_BOX | COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_RADIO => "marcar",
            _ => "comando",
        };
        let filhos = match (tipo, item.Children()) {
            ("sub", Ok(f)) if nivel < 1 => itens(&f, comandos, nivel + 1),
            _ => vec![],
        };
        if tipo == "comando" || tipo == "marcar" {
            comandos.push(id);
        }
        saida.push(json!({
            "id": id,
            "nome": texto(|p| item.Name(p)),
            "rotulo": sem_acesso(&texto(|p| item.Label(p))),
            "atalho": texto(|p| item.ShortcutKeyDescription(p)),
            "tipo": tipo,
            "ativo": sim(|b| item.IsEnabled(b)),
            "marcado": sim(|b| item.IsChecked(b)),
            "filhos": filhos,
        }));
    }
    saida
}

/// O que esta sob o mouse: link, imagem, texto selecionado, campo de texto
unsafe fn alvo(a: &ICoreWebView2ContextMenuTarget) -> Value {
    let mut tipo = COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND::default();
    let _ = a.Kind(&mut tipo);
    let tipo = match tipo {
        COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_IMAGE => "imagem",
        COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_SELECTED_TEXT => "texto",
        COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_AUDIO => "audio",
        COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_VIDEO => "video",
        _ => "pagina",
    };
    let talvez = |tem: bool, valor: String| if tem && !valor.is_empty() { Some(valor) } else { None };
    let selecao: String = texto(|p| a.SelectionText(p)).chars().take(500).collect();
    json!({
        "tipo": tipo,
        "editavel": sim(|b| a.IsEditable(b)),
        "link": talvez(sim(|b| a.HasLinkUri(b)), texto(|p| a.LinkUri(p))),
        // HasSourceUri vem falso mesmo com o endereco da imagem preenchido: vale o endereco
        "fonte": talvez(true, texto(|p| a.SourceUri(p))),
        "selecao": talvez(sim(|b| a.HasSelection(b)), selecao),
    })
}

/// Liga o menu da barra numa aba (nativo.rs: ligar_eventos)
pub fn ligar(app: &AppHandle, id: &str, core: &ICoreWebView2) {
    let Ok(core11) = core.cast::<ICoreWebView2_11>() else { return };
    let (app, id) = (app.clone(), id.to_string());
    let mut token = 0i64;
    let _ = unsafe {
        core11.add_ContextMenuRequested(
            &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let Some(barra) = janelas::barra_da_aba(&app, &id) else { return Ok(()) };
                let Some(webview) = app.get_webview(&id) else { return Ok(()) };
                let janela = webview.window();
                if janelas::layout(janela.label()).tela_cheia {
                    return Ok(()); // a barra esta escondida
                }
                let mut comandos = Vec::new();
                let lista = itens(&args.MenuItems()?, &mut comandos, 0);
                let alvo = alvo(&args.ContextMenuTarget()?);
                // Onde: px da tela a partir do canto da aba -> px logicos da janela
                let mut p = POINT::default();
                args.Location(&mut p)?;
                let escala = janela.scale_factor().unwrap_or(1.0);
                let (pos, _) = crate::area_da_aba(&janela, &id);
                let adiamento = args.GetDeferral()?;
                args.SetHandled(true)?;
                let vez = VEZ.with(|v| {
                    v.set(v.get() + 1);
                    v.get()
                });
                // Menu anterior ainda aberto nesta aba: fecha sem escolher
                if let Some(velho) = PENDENTES.with(|m| m.borrow_mut().insert(id.clone(), Pendente { vez, args, adiamento, comandos })) {
                    let _ = velho.adiamento.Complete();
                }
                // Com o foco na barra, setas e Esc andam no menu
                if let Some(ui) = app.get_webview(&barra) {
                    let _ = ui.set_focus();
                }
                let dados = json!({
                    "id": id,
                    "vez": vez,
                    "x": pos.x + p.x as f64 / escala,
                    "y": pos.y + p.y as f64 / escala,
                    "itens": lista,
                    "alvo": alvo,
                });
                let _ = tauri::Emitter::emit_to(&app, barra.as_str(), "menu-pagina", dados);
                Ok(())
            })),
            &mut token,
        )
    };
}

/// Resposta da barra: o comando do WebView2 escolhido (None: fechou sem escolher). `focar`: o
/// foco volta para a pagina (escolheu, ou Esc).
#[tauri::command]
pub fn escolher_no_menu(app: AppHandle, id: String, vez: u64, comando: Option<i32>, focar: bool) -> Result<(), String> {
    let webview = app.get_webview(&id);
    app.run_on_main_thread(move || {
        let Some(p) = PENDENTES.with(|m| {
            let mut m = m.borrow_mut();
            m.get(&id).is_some_and(|p| p.vez == vez).then(|| m.remove(&id)).flatten()
        }) else {
            return;
        };
        if focar || comando.is_some() {
            if let Some(w) = &webview {
                let _ = w.set_focus();
            }
        }
        unsafe {
            if let Some(c) = comando.filter(|c| p.comandos.contains(c)) {
                let _ = p.args.SetSelectedCommandId(c);
            }
            let _ = p.adiamento.Complete();
        }
    })
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn rotulo_sem_tecla_de_acesso() {
        assert_eq!(sem_acesso("&Voltar"), "Voltar");
        assert_eq!(sem_acesso("Salvar &como..."), "Salvar como...");
        assert_eq!(sem_acesso("Preto && branco"), "Preto & branco");
        assert_eq!(sem_acesso("Copiar"), "Copiar");
    }
}
