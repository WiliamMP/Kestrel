// Lista de contas embaixo do campo de login. E uma webview do navegador por cima da aba,
// entao o site nao ve quais contas existem. Escolher uma preenche (o Rust confere o site de novo).
// No campo de senha de cadastro, a lista oferece uma senha forte: o site so ve a senha se a
// pessoa usar.
// Teclado: seta para baixo no campo traz o foco para ca; setas escolhem, Enter preenche,
// Esc ou Tab voltam para o campo.
// Num campo de endereco (enderecos.rs) a mesma lista mostra os enderecos salvos: escolher um
// preenche o formulario inteiro.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Endereco = { id: string; titulo: string; detalhe: string };
type Estado = { aba: string; contas: { id: string; usuario: string }[]; sugestao?: string | null; enderecos?: Endereco[] };

const lista = document.getElementById("contas")!;
const gerenciar = document.getElementById("gerenciar")!;
let estado: Estado = { aba: "", contas: [] };
const enderecos = () => estado.enderecos ?? [];
/** Itens da lista: a senha sugerida (cadastro), os enderecos ou as contas */
const itens = () => (estado.sugestao ? 1 : enderecos().length || estado.contas.length);
let selecionada = -1;
/** O foco veio para a lista (seta no campo); so assim perder o foco fecha a lista */
let comTeclado = false;

function marcar(i: number) {
  selecionada = i;
  [...lista.children].forEach((li, j) => li.classList.toggle("selecionada", j === i));
  lista.children[i]?.scrollIntoView({ block: "nearest" });
}

function preencher(i: number) {
  if (estado.sugestao) invoke("usar_senha_forte", { id: estado.aba });
  else if (enderecos().length) invoke("preencher_endereco", { id: estado.aba, endereco: enderecos()[i].id });
  else invoke("preencher", { id: estado.aba, conta: estado.contas[i].id });
}

function linha(titulo: string, detalhe: string, classe = "") {
  const li = document.createElement("li");
  li.className = classe;
  const t = document.createElement("span");
  t.className = "usuario";
  t.textContent = titulo;
  const d = document.createElement("span");
  d.className = "pontos";
  d.textContent = detalhe;
  li.append(t, d);
  return li;
}

function desenhar(e: Estado) {
  estado = e;
  selecionada = -1;
  comTeclado = false;
  const linhas = e.sugestao
    ? [linha("Usar senha forte", e.sugestao, "sugestao")]
    : e.enderecos?.length
      ? e.enderecos.map((d) => linha(d.titulo, d.detalhe, "endereco"))
      : e.contas.map((c) => linha(c.usuario || "(sem usuário)", "••••••••"));
  if (e.enderecos?.length) linhas.forEach((li, i) => (li.title = e.enderecos![i].detalhe));
  gerenciar.textContent = e.enderecos?.length ? "Gerenciar endereços" : "Gerenciar senhas";
  if (e.sugestao) linhas[0].title = "O Kestrel salva a senha nas Senhas";
  linhas.forEach((li, i) => {
    // pointerdown e nao click: ao apertar, o campo da pagina perde o foco e a lista some
    li.onpointerdown = (ev) => {
      ev.preventDefault();
      preencher(i);
    };
  });
  lista.replaceChildren(...linhas);
}

gerenciar.onpointerdown = (ev) => {
  ev.preventDefault();
  invoke(enderecos().length ? "abrir_enderecos" : "abrir_senhas");
};

addEventListener("keydown", (e) => {
  const n = itens();
  if (e.key === "ArrowDown") marcar(Math.min(selecionada + 1, n - 1));
  else if (e.key === "ArrowUp") marcar(Math.max(selecionada - 1, 0));
  else if (e.key === "Enter" && selecionada >= 0) preencher(selecionada);
  else if (e.key === "Escape" || e.key === "Tab") invoke("sair_da_lista", { id: estado.aba, voltar: true });
  else return;
  e.preventDefault();
});
// Clicou fora (na pagina, na barra): a lista some sem puxar o foco de volta
addEventListener("blur", () => {
  if (comTeclado) invoke("sair_da_lista", { id: estado.aba, voltar: false });
  comTeclado = false;
});

listen<Estado>("popup-contas", ({ payload }) => desenhar(payload));
listen("popup-tecla", () => {
  comTeclado = true;
  marcar(0);
});
invoke<Estado>("popup_contas").then(desenhar);
