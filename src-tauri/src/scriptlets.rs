// Anuncios do YouTube: o YouTube manda o anuncio junto com os dados do video, pelo proprio
// player, entao barrar enderecos (bloqueio.rs) nao pega. Aqui rodam os scriptlets do uBlock
// Origin, o mesmo codigo e as mesmas regras que o uBlock Origin Lite usa: entram na pagina antes
// dos scripts dela e tiram os anuncios dos dados que o player recebe.
// - Os tres arquivos (as funcoes, as regras da lista "uBlock filters" e o fim) sao baixados do
//   repositorio do uBlock Origin Lite no GitHub ao abrir e de novo todo dia, e guardados em
//   <pasta do bloqueio>/scriptlets. Os tres tem que ser da mesma versao (o id no fim de cada um).
// - So nos sites com regra: o YouTube e os sites que a lista nomeia (uns 13 mil, quase todos por
//   barrarem quem usa bloqueador ou por anuncio que vem por script). A aba registra o script no
//   WebView2 quando comeca a navegar para um deles e tira quando vai para outro site (nativo.rs,
//   NavigationStarting). As outras paginas nao carregam os ~700 KB. As poucas regras que valem
//   para todo site ("*" na lista) ficam de fora nelas: nao pagam o peso.
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
    time::{Duration, SystemTime},
};

use webview2_com::{AddScriptToExecuteOnDocumentCreatedCompletedHandler, ExecuteScriptCompletedHandler, Microsoft::Web::WebView2::Win32::*};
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
/// Os sites com regra na lista do script em uso
static COM_REGRA: RwLock<Option<Arc<Sites>>> = RwLock::new(None);

/// Sites com regra no ublock-filters.js: os nomes ("exemplo.com", que valem tambem para os
/// subdominios), as entidades ("exemplo.*", com qualquer final) e as regras por expressao
/// (o trecho que o nome precisa ter, a expressao do nome e, as vezes, a do caminho; expressao que
/// o Rust nao entenda conta como sim: o proprio script confere de novo na pagina).
#[derive(Default)]
pub struct Sites {
    nomes: HashSet<String>,
    expressoes: Vec<Expressao>,
}

struct Expressao {
    trecho: String,
    nome: Option<regex::Regex>,
    caminho: Option<regex::Regex>,
}

/// A lista `const <nome> = /* N */ [...];` do arquivo (uma linha so, em JSON)
fn lista_do_arquivo(js: &str, nome: &str) -> Option<Vec<serde_json::Value>> {
    let i = js.find(&format!("const {nome} = "))?;
    let resto = &js[i..];
    let ini = resto.find('[')?;
    let fim = resto[ini..].find('\n').map_or(resto.len(), |f| ini + f);
    serde_json::from_str(resto[ini..fim].trim_end().trim_end_matches(';')).ok()
}

pub fn sites_do_arquivo(js: &str) -> Option<Sites> {
    let nomes: HashSet<String> = lista_do_arquivo(js, "scriptletHostnames")?
        .iter()
        .filter_map(|v| v.as_str())
        .map(|n| n.trim_end_matches(">>").to_string()) // ">>": regra para as paginas dentro deste site
        .filter(|n| !n.is_empty() && n != "*")
        .collect();
    let expressoes = lista_do_arquivo(js, "scriptletFromRegexes")
        .unwrap_or_default()
        .iter()
        .filter_map(|v| {
            let re = |k: &str| v.get(k).and_then(|e| e.as_str()).and_then(|e| regex::Regex::new(e).ok());
            Some(Expressao { trecho: v.get("needle")?.as_str()?.to_string(), nome: re("hn"), caminho: re("pn") })
        })
        .collect();
    (!nomes.is_empty()).then_some(Sites { nomes, expressoes })
}

impl Sites {
    /// Como o uBlock procura: o nome e os de cima ("a.b.com", "b.com", "com"), e cada um sem o
    /// fim, rotulo a rotulo ("a.b.*", "a.*", "b.*")
    pub fn tem(&self, host: &str, caminho: &str) -> bool {
        let mut nomes = vec![host];
        let mut h = host;
        while let Some(p) = h.find('.') {
            h = &h[p + 1..];
            nomes.push(h);
        }
        if nomes.iter().any(|n| self.nomes.contains(*n)) {
            return true;
        }
        for n in &nomes {
            let mut e = *n;
            while let Some(p) = e.rfind('.') {
                e = &e[..p];
                if self.nomes.contains(&format!("{e}.*")) {
                    return true;
                }
            }
        }
        self.expressoes.iter().any(|e| {
            e.caminho.as_ref().is_none_or(|re| re.is_match(caminho))
                && nomes.iter().any(|n| n.contains(e.trecho.as_str()) && e.nome.as_ref().is_none_or(|re| re.is_match(n)))
        })
    }
}

/// Site da pagina com regra na lista (o YouTube sempre). As paginas do Kestrel nunca: ficam
/// em tauri.localhost, e a lista tem regra para "localhost".
pub fn com_regra(url: &str) -> bool {
    if do_youtube(url) {
        return true;
    }
    if crate::pagina_do_app(url) {
        return false;
    }
    let Ok(u) = tauri::Url::parse(url) else { return false };
    if !matches!(u.scheme(), "http" | "https") {
        return false;
    }
    let Some(h) = u.host_str().map(|h| h.trim_end_matches('.').to_ascii_lowercase()) else { return false };
    COM_REGRA.read().unwrap().as_ref().is_some_and(|s| s.tem(&h, u.path()))
}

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
    *COM_REGRA.write().unwrap() = arquivos.get(1).and_then(|a| sites_do_arquivo(a)).map(Arc::new);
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

/// A aba comeca a navegar para `url` (NavigationStarting): registra o script se o site tem regra
/// e tira se nao tem. O registro vale do documento novo em diante, inclusive este (o WebView2
/// so cria o documento depois de responder ao NavigationStarting).
pub fn navegando(core: &ICoreWebView2, registro: &Arc<Mutex<Registro>>, url: &str, ligado: bool) {
    registrar(core, registro, url, ligado, None);
}

/// Aba nova, que ja nasce carregando `url`: se precisar do script, para a carga e so carrega de
/// novo quando ele estiver registrado (registrar leva dezenas de ms e um site rapido chegaria antes)
pub fn aba_nova(core: &ICoreWebView2, registro: &Arc<Mutex<Registro>>, url: &str, ligado: bool) {
    let (c, u) = (core.clone(), url.to_string());
    let depois: Box<dyn FnOnce()> = Box::new(move || unsafe {
        let _ = c.ExecuteScript(&HSTRING::from(carregar_de_novo(&u)), &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))));
    });
    if registrar(core, registro, url, ligado, Some(depois)) {
        let _ = unsafe { core.Stop() };
    }
}

/// Carrega de novo a pagina parada para registrar: location.replace (a carga parada nao vira
/// uma entrada a mais no Voltar). Se a pagina ja tinha chegado, recarrega: ir para o mesmo
/// endereco com # seria so um pulo dentro dela, que deixava a pagina parada pela metade (em branco).
fn carregar_de_novo(url: &str) -> String {
    format!(
        "(u => location.href.split('#')[0] === u.split('#')[0] ? location.reload() : location.replace(u))({})",
        serde_json::to_string(url).unwrap_or_default()
    )
}

/// Devolve se comecou um registro (e entao `depois` roda quando ele termina, deu certo ou nao)
fn registrar(core: &ICoreWebView2, registro: &Arc<Mutex<Registro>>, url: &str, ligado: bool, depois: Option<Box<dyn FnOnce()>>) -> bool {
    let quer = if ligado && com_regra(url) { SCRIPT.read().unwrap().clone() } else { None };
    let versao = quer.as_ref().map_or(0, |(v, _)| *v);
    let mut r = registro.lock().unwrap();
    if r.versao == versao {
        return false;
    }
    if let Some(id) = r.id.take() {
        unsafe {
            let _ = core.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(id));
        }
    }
    r.versao = versao;
    let Some((versao, js)) = quer else { return false };
    let (reg, c) = (registro.clone(), core.clone());
    let mut depois = depois;
    let feito = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |resultado, id| {
        let mut r = reg.lock().unwrap();
        // A aba nao foi para outro lugar enquanto isso (se nao registrou, carrega sem o script)
        let atual = r.versao == versao;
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
        drop(r);
        if let (true, Some(f)) = (atual, depois.take()) {
            f();
        }
        Ok(())
    }));
    if unsafe { core.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(js.as_str()), &feito) }.is_err() {
        r.versao = 0;
        return false;
    }
    true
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

    #[test]
    fn paginas_do_kestrel_sem_scriptlets() {
        let js = "const scriptletHostnames = /* 2 */ [\"localhost\",\"g.pl\"];\n";
        *COM_REGRA.write().unwrap() = sites_do_arquivo(js).map(Arc::new);
        assert!(com_regra("https://g.pl/"));
        assert!(com_regra("http://localhost:8080/"), "site do proprio computador segue a lista");
        assert!(!com_regra("http://tauri.localhost/configuracoes.html#secao-limpar"));
        assert!(!com_regra("http://tauri.localhost/novaaba.html"));
    }

    #[test]
    fn carregar_de_novo_sem_pulo_no_mesmo_endereco() {
        let js = carregar_de_novo("https://g.pl/a?b=1#c");
        assert!(js.contains("location.reload()") && js.contains("location.replace(u)"));
        assert!(js.ends_with(r#"("https://g.pl/a?b=1#c")"#));
        assert!(carregar_de_novo("https://g.pl/\"');x").ends_with(r#"("https://g.pl/\"');x")"#), "endereco vai como texto JSON");
    }

    #[test]
    fn sites_com_regra() {
        let js = concat!(
            "(function uBOL_scriptlets($SECRET_ID$) {\n",
            "    const scriptletHostnames = /* 7 */ [\"*\",\"g.pl\",\"3sk.*\",\"exemplo.com.br\",\"embed.tv>>\",\"x.y.z\",\"bc.vc\"];\n",
            "    const arglistRefs = /* 7 */ [\"1\",\"2\"];\n",
            "    const scriptletFromRegexes = /* 4 */ [{\"needle\":\"-embed.com\",\"hn\":\"^moon(?:-[a-z0-9]+)?-embed\\\\.com$\"},\"70,71\",{\"needle\":\".\",\"hn\":\"^[0-9a-z]{5,8}\\\\.(art|cfd)$\"},\"72\"];\n",
            "})(\"a05782b8-d754-4cc6-bab1-a2aa122effc5\");\n",
        );
        let s = sites_do_arquivo(js).expect("lista");
        assert!(s.tem("g.pl", "/") && s.tem("www.g.pl", "/") && s.tem("a.b.g.pl", "/"));
        assert!(!s.tem("og.pl", "/") && !s.tem("google.com", "/"), "o * nao vale (regras genericas ficam de fora)");
        assert!(s.tem("3sk.com", "/") && s.tem("www.3sk.co.uk", "/") && s.tem("3sk.tv", "/"), "entidade: qualquer final");
        assert!(!s.tem("a3sk.com", "/"));
        assert!(s.tem("loja.exemplo.com.br", "/") && !s.tem("exemplo.com", "/"));
        assert!(s.tem("player.embed.tv", "/"), "regra das paginas de dentro (>>) tambem registra");
        assert!(s.tem("moon-abc1-embed.com", "/") && !s.tem("sun-embed.com", "/"), "por expressao");
        assert!(s.tem("abcde.art", "/") && !s.tem("abcdefghijk.art", "/") && !s.tem("abc.art", "/"), "trecho \".\" so com a expressao");
        // Expressao com caminho: so nas paginas dele
        let js2 = concat!(
            "const scriptletHostnames = /* 1 */ [\"g.pl\"];\n",
            r#"const scriptletFromRegexes = /* 2 */ [{"needle":".","hn":"^[0-9a-z]{5,12}\\.[a-z]{3}$","pn":"^\\/e\\/[0-9A-Za-z]{10,15}\\b"},"73"];"#,
            "\n",
        );
        let s2 = sites_do_arquivo(&js2).expect("lista");
        assert!(s2.tem("abcdef.com", "/e/abcdefghijk1") && !s2.tem("abcdef.com", "/"));
        // Sem a lista no arquivo: nada
        assert!(sites_do_arquivo("(function uBOL_scriptlets() {})").is_none());
    }

    /// Com o arquivo baixado de verdade: KESTREL_SCRIPTLETS=<ublock-filters.js> cargo test lista_de_verdade -- --ignored --nocapture
    #[test]
    #[ignore]
    fn lista_de_verdade() {
        let js = fs::read_to_string(std::env::var_os("KESTREL_SCRIPTLETS").expect("defina KESTREL_SCRIPTLETS")).unwrap();
        let t = std::time::Instant::now();
        let s = sites_do_arquivo(&js).expect("lista");
        println!("{} nomes, {} expressoes, montado em {:?}", s.nomes.len(), s.expressoes.len(), t.elapsed());
        let t = std::time::Instant::now();
        let hosts = ["www.google.com", "github.com", "www.uol.com.br", "g1.globo.com", "www.reddit.com", "x.com", "www.twitch.tv", "pt.wikipedia.org"];
        for _ in 0..1000 {
            for h in hosts {
                std::hint::black_box(s.tem(h, "/"));
            }
        }
        println!("8000 consultas em {:?}", t.elapsed());
        for h in hosts {
            println!("{h}: {}", s.tem(h, "/"));
        }
        assert!(s.nomes.len() > 1000);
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
