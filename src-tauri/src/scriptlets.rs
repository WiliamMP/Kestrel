// Anuncios do YouTube: o YouTube manda o anuncio junto com os dados do video, pelo proprio
// player, entao barrar enderecos (bloqueio.rs) nao pega. Aqui rodam os scriptlets do uBlock
// Origin, o mesmo codigo e as mesmas regras que o uBlock Origin Lite usa: entram na pagina antes
// dos scripts dela e tiram os anuncios dos dados que o player recebe.
// - Os tres arquivos (as funcoes, as regras da lista "uBlock filters" e o fim) sao baixados do
//   repositorio do uBlock Origin Lite no GitHub ao abrir e de novo todo dia, e guardados em
//   <pasta do bloqueio>/scriptlets. Os tres tem que ser da mesma versao (o id no fim de cada um).
// - So nas paginas do YouTube: a aba registra o script no WebView2 quando comeca a navegar para
//   o YouTube e tira quando vai para outro site (nativo.rs, NavigationStarting). As outras abas
//   nao carregam nada a mais.
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
    time::{Duration, SystemTime},
};

use webview2_com::{AddScriptToExecuteOnDocumentCreatedCompletedHandler, Microsoft::Web::WebView2::Win32::*};
use windows::core::HSTRING;

const BASE: &str = "https://raw.githubusercontent.com/uBlockOrigin/uBOL-home/main/chromium/rulesets/scripting/scriptlet/main/";
/// Na ordem em que rodam
const ARQUIVOS: [&str; 3] = ["scriptlet-begin.js", "ublock-filters.js", "scriptlet-end.js"];
/// Marca de cada arquivo: o que se espera que ele seja
const MARCAS: [&str; 3] = ["(function uBOL_scriptletFrameworkBegin(", "(function uBOL_scriptlets(", "(function uBOL_scriptletFrameworkEnd("];
/// Sites com os scriptlets (e os subdominios deles)
const SITES: [&str; 3] = ["youtube.com", "youtube-nocookie.com", "youtubekids.com"];
/// O uBlock Origin Lite sai de novo a cada poucos dias quando o YouTube muda
const VALIDADE: Duration = Duration::from_secs(24 * 60 * 60);

/// O script pronto e um numero que muda quando ele muda (a aba registra de novo)
static SCRIPT: RwLock<Option<(u64, Arc<String>)>> = RwLock::new(None);

fn host(url: &str) -> Option<String> {
    tauri::Url::parse(url).ok()?.host_str().map(|h| h.trim_end_matches('.').to_ascii_lowercase())
}

pub fn do_youtube(url: &str) -> bool {
    host(url).is_some_and(|h| SITES.iter().any(|s| h == *s || h.strip_suffix(s).is_some_and(|r| r.ends_with('.'))))
}

/// Id da versao: o texto de `})("<id>");` no fim do arquivo. Muda a cada versao do uBlock Origin
/// Lite e e o mesmo nos tres arquivos dela.
fn id_da_versao(js: &str) -> Option<&str> {
    let i = js.rfind("})(\"")? + 4;
    let id = &js[i..i + js[i..].find('"')?];
    (id.len() >= 16 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')).then_some(id)
}

/// Os tres arquivos sao o que se espera e da mesma versao
pub fn validos(arquivos: &[String]) -> bool {
    let Some(id) = arquivos.first().and_then(|a| id_da_versao(a)) else { return false };
    arquivos.len() == ARQUIVOS.len()
        && arquivos.iter().zip(MARCAS).all(|(a, m)| a.contains(m) && id_da_versao(a) == Some(id))
}

fn juntar(arquivos: &[String]) -> String {
    arquivos.join("\n;\n")
}

fn pasta_dos(pasta: &Path) -> PathBuf {
    pasta.join("scriptlets")
}

fn ler(pasta: &Path) -> Option<Vec<String>> {
    let p = pasta_dos(pasta);
    let arquivos: Vec<String> = ARQUIVOS.iter().map(|a| fs::read_to_string(p.join(a))).collect::<Result<_, _>>().ok()?;
    validos(&arquivos).then_some(arquivos)
}

fn usar(arquivos: &[String]) {
    let mut s = SCRIPT.write().unwrap();
    let versao = s.as_ref().map_or(0, |(v, _)| *v) + 1;
    *s = Some((versao, Arc::new(juntar(arquivos))));
}

/// Abre os arquivos guardados (ao abrir o navegador)
pub fn carregar(pasta: &Path) {
    if let Some(a) = ler(pasta) {
        usar(&a);
    }
}

fn vencidos(pasta: &Path, agora: SystemTime) -> bool {
    let p = pasta_dos(pasta);
    ARQUIVOS.iter().any(|a| {
        fs::metadata(p.join(a))
            .and_then(|m| m.modified())
            .map_or(true, |t| agora.duration_since(t).unwrap_or_default() > VALIDADE)
    })
}

/// Baixa de novo se passou da validade. Ficam os anteriores se algum falhar ou nao bater.
pub async fn atualizar(pasta: &Path) {
    if !vencidos(pasta, SystemTime::now()) {
        return;
    }
    let Ok((cliente, _)) = crate::loja::cliente() else { return };
    let mut novos = Vec::new();
    for a in ARQUIVOS {
        match crate::bloqueio::baixar_texto(&cliente, &format!("{BASE}{a}")).await {
            Ok(t) => novos.push(t),
            Err(e) => {
                eprintln!("scriptlets: {a}: {e}");
                return;
            }
        }
    }
    if !validos(&novos) {
        eprintln!("scriptlets: arquivos de versoes diferentes ou estranhos");
        return;
    }
    let p = pasta_dos(pasta);
    let _ = fs::create_dir_all(&p);
    let iguais = ler(pasta).is_some_and(|velhos| velhos == novos);
    for (nome, texto) in ARQUIVOS.iter().zip(&novos) {
        let destino = p.join(nome);
        if iguais {
            // Iguais: so marca a data (nao baixa de novo antes da validade)
            let _ = fs::File::options().append(true).open(&destino).and_then(|f| f.set_modified(SystemTime::now()));
        } else {
            let temp = destino.with_extension("novo");
            if fs::write(&temp, texto).is_err() || fs::rename(&temp, &destino).is_err() {
                return;
            }
        }
    }
    if !iguais {
        usar(&novos);
    }
}

// ---------- na aba ----------

/// O script registrado no WebView2 de uma aba
#[derive(Default)]
pub struct Registro {
    /// Versao do script registrado ou a caminho (0 = nenhum)
    versao: u64,
    /// Id que o WebView2 deu ao script (chega no fim do registro)
    id: Option<String>,
}

/// A aba comeca a navegar para `url` (NavigationStarting): registra o script se for o YouTube
/// e tira se nao for. O registro vale do documento novo em diante, inclusive este (o WebView2
/// so cria o documento depois de responder ao NavigationStarting).
pub fn navegando(core: &ICoreWebView2, registro: &Arc<Mutex<Registro>>, url: &str, ligado: bool) {
    let quer = if ligado && do_youtube(url) { SCRIPT.read().unwrap().clone() } else { None };
    let versao = quer.as_ref().map_or(0, |(v, _)| *v);
    let mut r = registro.lock().unwrap();
    if r.versao == versao {
        return;
    }
    if let Some(id) = r.id.take() {
        unsafe {
            let _ = core.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(id));
        }
    }
    r.versao = versao;
    let Some((versao, js)) = quer else { return };
    let (reg, c) = (registro.clone(), core.clone());
    let feito = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |resultado, id| {
        let mut r = reg.lock().unwrap();
        if resultado.is_err() {
            if r.versao == versao {
                r.versao = 0; // tenta de novo na proxima navegacao
            }
        } else if r.versao == versao && r.id.is_none() {
            r.id = Some(id);
        } else {
            // A aba ja foi para outro site enquanto registrava
            let _ = unsafe { c.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(id)) };
        }
        Ok(())
    }));
    if unsafe { core.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(js.as_str()), &feito) }.is_err() {
        r.versao = 0;
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn so_o_youtube() {
        assert!(do_youtube("https://www.youtube.com/watch?v=x"));
        assert!(do_youtube("https://youtube.com/"));
        assert!(do_youtube("https://m.youtube.com/"));
        assert!(do_youtube("https://music.youtube.com/"));
        assert!(do_youtube("https://www.youtube-nocookie.com/embed/x"));
        assert!(do_youtube("https://www.youtubekids.com/"));
        assert!(do_youtube("https://WWW.YouTube.com./"));
        assert!(!do_youtube("https://notyoutube.com/"));
        assert!(!do_youtube("https://youtube.com.example.org/"));
        assert!(!do_youtube("https://example.org/?u=youtube.com"));
        assert!(!do_youtube("about:blank"));
    }

    fn arquivo(i: usize, id: &str) -> String {
        format!("/* GPL */\n{}$SECRET_ID$) {{\nconst x = 1;\n}})(\"{id}\");\n\nvoid 0;\n", MARCAS[i])
    }

    #[test]
    fn mesma_versao() {
        let id = "a05782b8-d754-4cc6-bab1-a2aa122effc5";
        let bons: Vec<String> = (0..3).map(|i| arquivo(i, id)).collect();
        assert!(validos(&bons));
        assert_eq!(id_da_versao(&bons[1]), Some(id));
        // Um arquivo de outra versao
        let mut misturados = bons.clone();
        misturados[2] = arquivo(2, "0b0b0b0b-d754-4cc6-bab1-a2aa122effc5");
        assert!(!validos(&misturados));
        // Fora de ordem, faltando, ou pagina de erro
        assert!(!validos(&[bons[1].clone(), bons[0].clone(), bons[2].clone()]));
        assert!(!validos(&bons[..2]));
        assert!(!validos(&["404: Not Found".to_string(), bons[1].clone(), bons[2].clone()]));
        // Id que nao parece id
        assert!(!validos(&(0..3).map(|i| arquivo(i, "x\");alert(1);(\"")).collect::<Vec<_>>()));
    }

    #[test]
    fn guardados_e_vencidos() {
        let pasta = std::env::temp_dir().join(format!("kestrel-scriptlets-teste-{}", std::process::id()));
        let _ = fs::remove_dir_all(&pasta);
        assert!(vencidos(&pasta, SystemTime::now()));
        assert!(ler(&pasta).is_none());
        fs::create_dir_all(pasta_dos(&pasta)).unwrap();
        let id = "a05782b8-d754-4cc6-bab1-a2aa122effc5";
        for (i, nome) in ARQUIVOS.iter().enumerate() {
            fs::write(pasta_dos(&pasta).join(nome), arquivo(i, id)).unwrap();
        }
        assert!(!vencidos(&pasta, SystemTime::now()));
        assert!(vencidos(&pasta, SystemTime::now() + VALIDADE + Duration::from_secs(60)));
        let lidos = ler(&pasta).expect("arquivos guardados");
        let js = juntar(&lidos);
        assert!(js.find(MARCAS[0]) < js.find(MARCAS[1]) && js.find(MARCAS[1]) < js.find(MARCAS[2]));
        let _ = fs::remove_dir_all(&pasta);
    }
}
