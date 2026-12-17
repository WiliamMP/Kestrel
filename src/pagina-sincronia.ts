// Janela Sincronizacao: desligada, escolhe a pasta e a senha; ligada, mostra os computadores e o
// que sincroniza. A senha vai direto para o Rust (sincronia.rs), nunca para o localStorage.
// Nomes de computador e caminhos: so textContent.
import { invoke } from "@tauri-apps/api/core";
import "./folha.ts"; // abre por cima do site, com X e Esc
import { listen } from "@tauri-apps/api/event";
import type { Estado, Tipos } from "./sincronia.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const secaoLigar = $<HTMLElement>("ligar");
const secaoLigada = $<HTMLElement>("ligada");
const pasta = $<HTMLInputElement>("pasta");
const senha = $<HTMLInputElement>("senha");
const confirmar = $<HTMLInputElement>("confirmar");
const ajudaSenha = $<HTMLElement>("ajuda-senha");
const botaoLigar = $<HTMLButtonElement>("botao-ligar");
const aviso = $<HTMLParagraphElement>("aviso");

const TIPOS: [keyof Tipos, string, string][] = [
  ["favoritos", "Favoritos", "Com as pastas e a ordem; junto vão a lista de leitura e os grupos salvos"],
  ["historico", "Histórico", "Endereços visitados e a linha do tempo dos últimos 90 dias"],
  ["senhas", "Senhas", "Ligar pede o Windows Hello"],
  ["abas", "Abas abertas", "As abas de um computador aparecem na nova aba e na paleta (Ctrl+K) do outro"],
];
const TODOS: Tipos = { favoritos: true, historico: true, senhas: true, abas: true };
let tiposLigar: Tipos = { ...TODOS };
let estado: Estado | null = null;
/** A pasta escolhida ja tem a sincronizacao de outro computador */
let usada = false;

function avisar(texto: string) {
  aviso.textContent = texto;
  aviso.hidden = !texto;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe = "", texto = "") {
  const e = document.createElement(tag);
  e.className = classe;
  e.textContent = texto;
  return e;
}

/** "agora há pouco", "há 5 min", "há 3 h", "em 12/12 às 14:30" */
function quando(ms: number) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "agora há pouco";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  const d = new Date(ms);
  return `em ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

function desenharTipos(ul: HTMLElement, tipos: Tipos, mudou: (t: Tipos) => void) {
  ul.replaceChildren(
    ...TIPOS.map(([chave, nome, ajuda]) => {
      const li = el("li", "item");
      const id = `${ul.id}-${chave}`;
      const rotulo = el("label");
      rotulo.htmlFor = id;
      rotulo.append(nome, el("small", "", ajuda));
      const chaveador = el("input");
      chaveador.type = "checkbox";
      chaveador.setAttribute("role", "switch");
      chaveador.id = id;
      chaveador.checked = tipos[chave];
      chaveador.onchange = () => mudou({ ...tipos, [chave]: chaveador.checked });
      li.append(rotulo, chaveador);
      return li;
    }),
  );
}

function desenhar(e: Estado) {
  // Acabou de desligar: a pasta continua no campo, para religar
  if (!e.ligada && estado?.ligada && !pasta.value) {
    pasta.value = estado.pasta;
    conferirPasta();
  }
  estado = e;
  secaoLigar.hidden = e.ligada;
  secaoLigada.hidden = !e.ligada;
  if (!e.ligada) {
    desenharTipos($("tipos-ligar"), tiposLigar, (t) => ((tiposLigar = t), desenhar(e)));
    return;
  }
  $("nome").textContent = e.nome;
  $("onde").textContent = e.pasta;
  $("quando").textContent = e.ultima ? `Sincronizado ${quando(e.ultima)}` : "Sincronizando…";
  const erro = $("erro");
  erro.textContent = e.erro ? `Problema: ${e.erro}` : "";
  erro.hidden = !e.erro;
  const outros = $("outros");
  outros.replaceChildren(
    ...(e.outros.length
      ? e.outros.map((o) => {
          const li = el("li", "item");
          const t = el("span", "texto", o.nome);
          t.append(el("small", "", `Mudou ${quando(o.quando)}`));
          li.append(t);
          return li;
        })
      : [
          (() => {
            const li = el("li", "item");
            const t = el("span", "texto", "Nenhum outro computador ainda");
            t.append(el("small", "", "Ligue a sincronização no outro computador com a mesma pasta e a mesma senha."));
            li.append(t);
            return li;
          })(),
        ]),
  );
  desenharTipos($("tipos-ligada"), e.tipos ?? TODOS, async (t) => {
    avisar("");
    try {
      desenhar(await invoke<Estado>("sincronia_tipos", { tipos: t }));
    } catch (err) {
      avisar(String(err));
      desenhar(e); // volta a chave que nao mudou
    }
  });
}

/** Pasta nova pede a senha duas vezes; pasta ja usada pede a do outro computador */
async function conferirPasta() {
  const p = pasta.value.trim();
  usada = p ? await invoke<boolean>("sincronia_pasta_usada", { pasta: p }).catch(() => false) : false;
  confirmar.hidden = usada;
  senha.placeholder = usada ? "Senha de sincronização do outro computador" : "Crie uma senha de sincronização";
  ajudaSenha.textContent = usada
    ? "Esta pasta já tem a sincronização de outro computador: digite a mesma senha usada nele."
    : "Pelo menos 8 caracteres. Você vai digitar a mesma nos outros computadores. Ela não tem como ser recuperada: guarde num lugar seguro.";
  botaoLigar.textContent = usada ? "Entrar na sincronização" : "Ligar a sincronização";
}

let espera = 0;
pasta.oninput = () => {
  clearTimeout(espera);
  espera = window.setTimeout(conferirPasta, 300);
};

$<HTMLButtonElement>("escolher").onclick = async () => {
  try {
    const p = await invoke<string | null>("sincronia_escolher", { inicial: pasta.value.trim() || null });
    if (p) {
      pasta.value = p;
      await conferirPasta();
    }
  } catch (e) {
    avisar(String(e));
  }
};

botaoLigar.onclick = async () => {
  avisar("");
  if (!pasta.value.trim()) return avisar("Escolha a pasta de sincronização.");
  if (senha.value.length < 8) return avisar("A senha de sincronização precisa de pelo menos 8 caracteres.");
  if (!usada && senha.value !== confirmar.value) return avisar("As duas senhas não são iguais.");
  botaoLigar.disabled = true;
  const texto = botaoLigar.textContent;
  botaoLigar.textContent = "Ligando…";
  try {
    const e = await invoke<Estado>("sincronia_ligar", { pasta: pasta.value.trim(), senha: senha.value, tipos: tiposLigar });
    senha.value = confirmar.value = "";
    desenhar(e);
  } catch (e) {
    avisar(String(e));
  }
  botaoLigar.disabled = false;
  botaoLigar.textContent = texto;
};

$<HTMLButtonElement>("agora").onclick = () => invoke("sincronia_agora");
$<HTMLButtonElement>("abrir-pasta").onclick = () => invoke("sincronia_abrir_pasta").catch((e) => avisar(String(e)));

const desligar = $<HTMLButtonElement>("desligar");
let confirmando = 0;
desligar.onclick = async () => {
  if (Date.now() - confirmando > 4000) {
    confirmando = Date.now();
    desligar.textContent = "Confirmar? O que já veio dos outros fica aqui";
    desligar.classList.add("perigo");
    setTimeout(() => {
      desligar.textContent = "Desligar neste computador";
      desligar.classList.remove("perigo");
    }, 4000);
    return;
  }
  try {
    desenhar(await invoke<Estado>("sincronia_desligar"));
  } catch (e) {
    avisar(String(e));
  }
};

async function iniciar() {
  desenhar(await invoke<Estado>("sincronia_estado"));
  const sugestoes = await invoke<[string, string][]>("sincronia_pastas").catch(() => []);
  const caixa = $("sugestoes");
  caixa.replaceChildren(
    ...sugestoes.map(([nome, caminho]) => {
      const b = el("button", "botao chip", nome);
      b.type = "button";
      b.title = caminho;
      b.onclick = async () => {
        pasta.value = caminho;
        await conferirPasta();
        senha.focus();
      };
      return b;
    }),
  );
  if (!pasta.value && sugestoes.length) pasta.value = sugestoes[0][1];
  await conferirPasta();
}

listen<Estado>("sincronia-estado", ({ payload }) => desenhar(payload));
// "ha 5 min" anda sozinho
setInterval(() => estado?.ligada && desenhar(estado), 30_000);
iniciar();
