// Painel por cima do site (folha.rs): o X e o Esc fecham, depois de o cartao descer (folha.css).
// As paginas Sincronizacao, Senhas, Enderecos e Gerenciador de tarefas importam este arquivo.
import { invoke } from "@tauri-apps/api/core";
import "./folha.css";

let fechando = false;

export function fechar() {
  if (fechando) return;
  fechando = true;
  const pronto = () => invoke("fechar_folha").catch((e) => console.warn("fechar painel:", e));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return void pronto();
  document.body.classList.add("saindo");
  document.body.addEventListener("animationend", pronto, { once: true });
  setTimeout(pronto, 400); // se a animacao nao rodar
}

const x = document.createElement("button");
x.type = "button";
x.className = "fechar-folha";
x.title = "Fechar (Esc)";
x.setAttribute("aria-label", "Fechar");
x.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
x.onclick = fechar;
document.body.append(x);

// Esc fecha, menos quando a pagina usou a tecla (campo com lista aberta, edicao)
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.defaultPrevented && !e.repeat && !document.querySelector("dialog[open]")) fechar();
});
