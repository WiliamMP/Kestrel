// Enderecos salvos (nome, endereco, CEP, telefone, e-mail) para preencher um formulario inteiro
// num clique. Ficam num arquivo cifrado com DPAPI ao lado do cofre das senhas: so o mesmo usuario
// do Windows abre. Quem ve o que:
// - a pagina diz onde esta o campo de endereco clicado (enderecos.js) e recebe so o endereco que
//   a pessoa escolher na lista;
// - a lista embaixo do campo e a da senha (popup-senha), por cima da aba: o site nao ve quais
//   enderecos existem;
// - a janela Enderecos lista, edita e apaga.
// Abas anonimas nao recebem o script: nao salvam nem preenchem.
use std::{collections::HashMap, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use webview2_com::ExecuteScriptCompletedHandler;
use windows::core::HSTRING;

use crate::escuro::Ambiente;
use crate::{aba, janelas, nativo, senhas};

/// Roda em toda pagina das abas (menos as anonimas)
pub const SCRIPT: &str = concat!("(", include_str!("enderecos.js"), ")(null)");
const JANELA: &str = "enderecos";
/// Campo maior que isso nao e endereco (pagina mandando lixo)
const TAMANHO_MAXIMO: usize = 200;
/// Mais que isso a pagina nao cadastra (o resto e lixo de alguma pagina)
const MAXIMO: usize = 100;

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, Default)]
#[serde(default)]
pub struct Endereco {
    pub id: String,
    pub nome: String,
    pub telefone: String,
    pub email: String,
    pub cep: String,
    pub rua: String,
    pub numero: String,
    pub complemento: String,
    pub bairro: String,
    pub cidade: String,
    pub estado: String,
    pub alterado: u64,
}

/// O que a lista embaixo do campo e a barra mostram de um endereco
#[derive(Clone, Serialize, PartialEq, Debug)]
pub struct Resumo {
    pub id: String,
    pub titulo: String,
    pub detalhe: String,
}

#[derive(Default)]
pub struct Enderecos {
    /// None = ainda nao lido do disco
    lista: Mutex<Option<Vec<Endereco>>>,
    /// Aba -> endereco enviado num formulario, esperando o "Salvar?" da barra
    pendentes: Mutex<HashMap<String, Endereco>>,
}

/// Pedido para a barra perguntar se salva
#[derive(Clone, Serialize)]
struct Pedido {
    id: String,
    texto: String,
}

// ---------- regras (puras, testadas) ----------

/// Sem espaco sobrando e no tamanho maximo; CEP so com os digitos formatados (00000-000)
pub fn limpo(mut e: Endereco) -> Endereco {
    for c in [
        &mut e.nome, &mut e.telefone, &mut e.email, &mut e.cep, &mut e.rua, &mut e.numero,
        &mut e.complemento, &mut e.bairro, &mut e.cidade, &mut e.estado,
    ] {
        let t: String = c.split_whitespace().collect::<Vec<_>>().join(" ");
        *c = t.chars().take(TAMANHO_MAXIMO).collect();
    }
    let d = digitos(&e.cep);
    if d.len() == 8 {
        e.cep = format!("{}-{}", &d[..5], &d[5..]);
    }
    e
}

/// Endereco que vale guardar: rua ou CEP
pub fn valido(e: &Endereco) -> bool {
    !e.rua.is_empty() || !e.cep.is_empty()
}

fn digitos(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit()).collect()
}

/// Para comparar: minusculo, sem acento, so letras e digitos ("Av. São João, 12" = "avsaojoao12")
fn normal(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            c => c,
        })
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Mesmo lugar: rua e numero (juntos: um site pode ter um campo so para os dois), complemento e
/// CEP (quando os dois tem)
pub fn mesmo_lugar(a: &Endereco, b: &Endereco) -> bool {
    let (ca, cb) = (digitos(&a.cep), digitos(&b.cep));
    normal(&format!("{}{}", a.rua, a.numero)) == normal(&format!("{}{}", b.rua, b.numero))
        && normal(&a.complemento) == normal(&b.complemento)
        && (ca.is_empty() || cb.is_empty() || ca == cb)
}

/// "Rua das Flores, 12 - ap 3"
pub fn linha_da_rua(e: &Endereco) -> String {
    let mut s = e.rua.clone();
    if !e.numero.is_empty() {
        s = if s.is_empty() { e.numero.clone() } else { format!("{s}, {}", e.numero) };
    }
    if !e.complemento.is_empty() {
        s = if s.is_empty() { e.complemento.clone() } else { format!("{s} - {}", e.complemento) };
    }
    s
}

/// "Rua das Flores, 12 · Centro, Campinas - SP"
pub fn resumo(e: &Endereco) -> Resumo {
    let rua = linha_da_rua(e);
    let cidade = match (e.cidade.is_empty(), e.estado.is_empty()) {
        (false, false) => format!("{} - {}", e.cidade, e.estado),
        (false, true) => e.cidade.clone(),
        (true, false) => e.estado.clone(),
        (true, true) => String::new(),
    };
    let lugar = [e.bairro.as_str(), cidade.as_str()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(", ");
    let detalhe = [rua.as_str(), lugar.as_str(), e.cep.as_str()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(" · ");
    let titulo = if !e.nome.is_empty() { e.nome.clone() } else if !rua.is_empty() { rua.clone() } else { e.cep.clone() };
    Resumo { id: e.id.clone(), titulo, detalhe }
}

/// Mais recente primeiro
fn ordenar(lista: &mut [Endereco]) {
    lista.sort_by(|a, b| b.alterado.cmp(&a.alterado));
}

/// Guarda um endereco novo, ou troca o do mesmo id. Devolve o id.
pub fn gravar(lista: &mut Vec<Endereco>, e: Endereco, quando: u64) -> Result<String, String> {
    let mut e = limpo(e);
    if !valido(&e) {
        return Err("informe a rua ou o CEP".into());
    }
    e.alterado = quando;
    if let Some(x) = lista.iter_mut().find(|x| !e.id.is_empty() && x.id == e.id) {
        *x = e.clone();
    } else {
        if lista.len() >= MAXIMO {
            return Err(format!("o Kestrel guarda até {MAXIMO} endereços"));
        }
        e.id = novo_id();
        lista.push(e.clone());
    }
    ordenar(lista);
    Ok(e.id)
}

fn novo_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    format!("{:x}{:x}", agora_ms(), N.fetch_add(1, Ordering::Relaxed))
}

fn agora_ms() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn agora() -> u64 {
    (agora_ms() / 1000) as u64
}

/// Script que preenche o formulario com o endereco (roda na aba)
pub fn script_preencher(e: &Endereco) -> String {
    format!("({})({})", include_str!("enderecos.js"), serde_json::to_string(e).unwrap_or_else(|_| "null".into()))
}

// ---------- no disco (DPAPI) ----------

fn arquivo(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(senhas::arquivo(app)?.with_extension("enderecos"))
}

/// Mexe na lista com ela trancada. Se o arquivo existe e nao abre, devolve erro e nao grava
/// nada (nunca troca um arquivo ilegivel por um vazio).
fn com_enderecos<R>(app: &AppHandle, gravar: bool, f: impl FnOnce(&mut Vec<Endereco>) -> R) -> Result<R, String> {
    let estado = app.state::<Enderecos>();
    let mut guarda = estado.lista.lock().unwrap();
    if guarda.is_none() {
        let lista = match std::fs::read(arquivo(app)?) {
            Ok(cifrado) => serde_json::from_slice(&senhas::abrir(&cifrado)?).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.to_string()),
        };
        *guarda = Some(lista);
    }
    let lista = guarda.as_mut().unwrap();
    let r = f(lista);
    if gravar {
        let caminho = arquivo(app)?;
        std::fs::create_dir_all(caminho.parent().unwrap()).map_err(|e| e.to_string())?;
        if lista.is_empty() {
            let _ = std::fs::remove_file(&caminho);
        } else {
            senhas::gravar_cifrado(&caminho, &serde_json::to_vec(lista).map_err(|e| e.to_string())?)?;
        }
    }
    Ok(r)
}

// ---------- mensagens da aba ----------

/// Mensagem de uma aba (enderecos.js). false = nao e daqui.
pub fn mensagem(app: &AppHandle, aba_id: &str, texto: &str) -> bool {
    if !texto.contains("\"navegadorCampoEndereco\"") && !texto.contains("\"navegadorEndereco\"") {
        return false;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(texto) else { return false };
    if let Some(c) = v.get("navegadorCampoEndereco") {
        let Ok(Some(campo)) = serde_json::from_value::<Option<senhas::Campo>>(c.clone()) else {
            senhas::campo_saiu(app);
            return true;
        };
        let Ok(lista) = com_enderecos(app, false, |l| l.iter().map(resumo).collect::<Vec<_>>()) else { return true };
        if lista.is_empty() {
            senhas::esconder_popup(app);
        } else {
            senhas::mostrar_lista(app, aba_id, &campo, senhas::EstadoPopup::de_enderecos(aba_id, lista));
        }
        return true;
    }
    if let Some(Ok(e)) = v.get("navegadorEndereco").map(|e| serde_json::from_value::<Endereco>(e.clone())) {
        capturou(app, aba_id, e);
        return true;
    }
    false
}

/// Formulario enviado com endereco: se ainda nao esta salvo, a barra pergunta
fn capturou(app: &AppHandle, aba_id: &str, e: Endereco) {
    let e = limpo(Endereco { id: String::new(), alterado: 0, ..e });
    if !valido(&e) {
        return;
    }
    let Ok(ja) = com_enderecos(app, false, |l| l.iter().any(|x| mesmo_lugar(x, &e))) else { return };
    if ja {
        return;
    }
    let texto = linha_da_rua(&e);
    app.state::<Enderecos>().pendentes.lock().unwrap().insert(aba_id.into(), e);
    janelas::emitir_na_aba(app, aba_id, "endereco-capturado", Pedido { id: aba_id.into(), texto });
}

pub fn esquecer_aba(app: &AppHandle, aba_id: &str) {
    app.state::<Enderecos>().pendentes.lock().unwrap().remove(aba_id);
}

// ---------- comandos ----------

/// A pessoa escolheu um endereco na lista embaixo do campo: preenche o formulario da aba
#[tauri::command]
pub async fn preencher_endereco(app: AppHandle, id: String, endereco: String) -> Result<(), String> {
    let script = com_enderecos(&app, false, |l| l.iter().find(|x| x.id == endereco).map(script_preencher))?.ok_or("endereço não existe")?;
    let w = aba(&app, &id)?;
    nativo::com_core(&w, move |core| unsafe {
        let _ = core.ExecuteScript(&HSTRING::from(script), &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))));
    });
    let _ = w.set_focus();
    senhas::esconder_popup(&app);
    Ok(())
}

#[tauri::command]
pub async fn salvar_endereco_pendente(app: AppHandle, id: String) -> Result<(), String> {
    let e = app.state::<Enderecos>().pendentes.lock().unwrap().remove(&id).ok_or("nada para salvar")?;
    com_enderecos(&app, true, |l| gravar(l, e, agora()))?.map(|_| ())
}

#[tauri::command]
pub async fn descartar_endereco_pendente(app: AppHandle, id: String) -> Result<(), String> {
    esquecer_aba(&app, &id);
    Ok(())
}

#[tauri::command]
pub async fn abrir_enderecos(app: AppHandle) -> Result<(), String> {
    senhas::esconder_popup(&app);
    if let Some(j) = app.get_webview_window(JANELA) {
        let _ = j.unminimize();
        return j.set_focus().map_err(|e| e.to_string());
    }
    // Fundo antes da pagina pintar: o mesmo --fundo do pagina-historico.css em cada tema
    let claro = janelas::principal(&app).and_then(|j| j.theme().ok()) == Some(tauri::Theme::Light);
    let mut janela = WebviewWindowBuilder::new(&app, JANELA, WebviewUrl::App("enderecos.html".into()));
    if let Some(p) = crate::pasta_do_espaco(&app, crate::ESPACO_PADRAO)? {
        janela = janela.data_directory(p); // so no teste (NAVEGADOR_PERFIL)
    }
    janela
        .ambiente() // igual as abas (mesma pasta do WebView2)
        .title("Endereços")
        .theme(crate::tema_da_janela())
        .inner_size(760.0, 600.0)
        .min_inner_size(480.0, 360.0)
        .background_color(if claro {
            tauri::webview::Color(245, 245, 247, 255)
        } else {
            tauri::webview::Color(28, 28, 30, 255)
        })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn listar_enderecos(app: AppHandle) -> Result<Vec<Endereco>, String> {
    com_enderecos(&app, false, |l| l.clone())
}

/// Sem id cria; com id troca
#[tauri::command]
pub async fn salvar_endereco(app: AppHandle, endereco: Endereco) -> Result<String, String> {
    com_enderecos(&app, true, |l| gravar(l, endereco, agora()))?
}

#[tauri::command]
pub async fn excluir_endereco(app: AppHandle, id: String) -> Result<(), String> {
    com_enderecos(&app, true, |l| l.retain(|x| x.id != id))
}

#[cfg(test)]
mod testes {
    use super::*;

    fn casa() -> Endereco {
        Endereco {
            nome: "Ana Souza".into(),
            telefone: "(11) 98765-4321".into(),
            cep: "01310100".into(),
            rua: "Avenida  Paulista ".into(),
            numero: "1000".into(),
            complemento: "ap 12".into(),
            bairro: "Bela Vista".into(),
            cidade: "São Paulo".into(),
            estado: "SP".into(),
            ..Default::default()
        }
    }

    #[test]
    fn limpa_e_valida() {
        let e = limpo(casa());
        assert_eq!(e.rua, "Avenida Paulista");
        assert_eq!(e.cep, "01310-100");
        assert!(valido(&e));
        assert!(!valido(&limpo(Endereco { nome: "So nome".into(), ..Default::default() })));
        let grande = limpo(Endereco { rua: "x".repeat(500), ..Default::default() });
        assert_eq!(grande.rua.chars().count(), TAMANHO_MAXIMO);
    }

    #[test]
    fn mesmo_lugar_com_rua_e_numero_juntos() {
        let a = limpo(casa());
        // Site com um campo so para rua e numero, sem acento e com outra pontuacao
        let b = Endereco { rua: "avenida paulista 1000".into(), complemento: "AP 12".into(), cep: "01310-100".into(), ..Default::default() };
        assert!(mesmo_lugar(&a, &b));
        // Sem CEP de um lado: compara o resto
        assert!(mesmo_lugar(&a, &Endereco { cep: String::new(), ..b.clone() }));
        assert!(!mesmo_lugar(&a, &Endereco { complemento: "ap 13".into(), ..b.clone() }));
        assert!(!mesmo_lugar(&a, &Endereco { cep: "01310-200".into(), ..b }));
    }

    #[test]
    fn resumo_da_lista() {
        let r = resumo(&limpo(casa()));
        assert_eq!(r.titulo, "Ana Souza");
        assert_eq!(r.detalhe, "Avenida Paulista, 1000 - ap 12 · Bela Vista, São Paulo - SP · 01310-100");
        let sem_nome = resumo(&Endereco { rua: "Rua A".into(), numero: "5".into(), ..Default::default() });
        assert_eq!(sem_nome.titulo, "Rua A, 5");
        assert_eq!(sem_nome.detalhe, "Rua A, 5");
    }

    #[test]
    fn gravar_novo_e_trocar() {
        let mut l = Vec::new();
        let id = gravar(&mut l, casa(), 10).unwrap();
        assert!(!id.is_empty());
        let outro = gravar(&mut l, Endereco { rua: "Rua B".into(), ..Default::default() }, 20).unwrap();
        assert_ne!(id, outro);
        assert_eq!(l[0].id, outro, "mais recente primeiro");
        gravar(&mut l, Endereco { id: id.clone(), rua: "Rua C".into(), ..Default::default() }, 30).unwrap();
        assert_eq!(l.len(), 2);
        assert_eq!(l[0].rua, "Rua C");
        assert!(gravar(&mut l, Endereco { nome: "sem rua".into(), ..Default::default() }, 40).is_err());
    }

    #[test]
    fn script_leva_o_endereco_como_json() {
        let s = script_preencher(&Endereco { rua: "Rua \"A\" </script>".into(), ..Default::default() });
        assert!(s.ends_with(r#""rua":"Rua \"A\" </script>","numero":"","complemento":"","bairro":"","cidade":"","estado":"","alterado":0})"#));
        assert!(SCRIPT.starts_with("(// Enderecos") && SCRIPT.ends_with(")(null)"));
    }
}
