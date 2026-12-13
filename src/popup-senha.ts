// Lista de contas embaixo do campo de login. E uma webview do navegador por cima da aba,
// entao o site nao ve quais contas existem. Escolher uma preenche (o Rust confere o site de novo).
// Teclado: seta para baixo no campo traz o foco para ca; setas escolhem, Enter preenche,
// Esc ou Tab voltam para o campo.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./popup-senha.css";

type Estado = { aba: string; contas: { id: string; usuario: string }[] };

const lista = document.getElementById("contas")!;
let estado: Estado = { aba: "", contas: [] };
let selecionada = -1;
/** O foco veio para a lista (seta no campo); so assim perder o foco fecha a lista */
let comTeclado = false;

function marcar(i: number) {
  selecionada = i;
  [...lista.children].forEach((li, j) => li.classList.toggle("selecionada", j === i));
  lista.children[i]?.scrollIntoView({ block: "nearest" });
}

function preencher(i: number) {
  invoke("preencher", { id: estado.aba, conta: estado.contas[i].id });
}

function desenhar(e: Estado) {
  estado = e;
  selecionada = -1;
  comTeclado = false;
  lista.replaceChildren(
    ...e.contas.map((c, i) => {
      const li = document.createElement("li");
      const usuario = document.createElement("span");
      usuario.className = "usuario";
      usuario.textContent = c.usuario || "(sem usuário)";
      const pontos = document.createElement("span");
      pontos.className = "pontos";
      pontos.textContent = "••••••••";
      li.append(usuario, pontos);
      // pointerdown e nao click: ao apertar, o campo da pagina perde o foco e a lista some
      li.onpointerdown = (ev) => {
        ev.preventDefault();
        preencher(i);
      };
      return li;
    }),
  );
}

document.getElementById("gerenciar")!.onpointerdown = (ev) => {
  ev.preventDefault();
  invoke("abrir_senhas");
};

addEventListener("keydown", (e) => {
  const n = estado.contas.length;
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
