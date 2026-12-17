// Painel por cima do site (folha.rs): o X e o Esc fecham, depois de o cartao descer (folha.css).
// Vidro fosco: o site atras e outra webview, que o backdrop-filter nao enxerga; o Rust manda uma
// foto do que a aba mostra e aqui ela e reduzida, desfocada e posta como fundo, alinhada com o
// site, a cada pouco (com a pelicula do tema por cima, no folha.css).
// As paginas Sincronizacao, Senhas, Enderecos e Gerenciador de tarefas importam este arquivo.
import { invoke } from "@tauri-apps/api/core";
import "./folha.css";
import { marcarRolagem } from "./rolagem.ts";

marcarRolagem();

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

type Fundo = { imagem: string; x: number; y: number; largura: number; altura: number };
/** De quanto em quanto tempo o vidro mostra o site de novo */
const VIDRO_MS = 1200;
/** O desfoque roda numa imagem 1/4 do tamanho: 8 px nela sao uns 32 px na tela */
const REDUCAO = 4;
const semVidro = matchMedia("(prefers-reduced-transparency: reduce)");
let pedindo = false;

async function vidro() {
  if (pedindo || fechando || document.hidden || semVidro.matches) return;
  pedindo = true;
  try {
    const f = await invoke<Fundo | null>("fundo_da_folha");
    if (!f) return;
    const img = new Image();
    img.src = f.imagem;
    await img.decode();
    const tela = document.createElement("canvas");
    tela.width = Math.max(1, Math.round(f.largura / REDUCAO));
    tela.height = Math.max(1, Math.round(f.altura / REDUCAO));
    const ctx = tela.getContext("2d");
    if (!ctx) return;
    ctx.filter = "blur(8px) saturate(1.7)";
    // Um pouco maior que a tela: o desfoque nao clareia as bordas
    const sobra = 16;
    ctx.drawImage(img, -sobra, -sobra, tela.width + 2 * sobra, tela.height + 2 * sobra);
    // A imagem nova entra ja decodificada: trocar por uma ainda por abrir deixava o painel um
    // instante sem fundo (piscava)
    // (data: e nao blob:, que o CSP das paginas nao deixa)
    const url = tela.toDataURL("image/jpeg", 0.85);
    const pronta = new Image();
    pronta.src = url;
    await pronta.decode();
    if (fechando) return;
    const raiz = document.documentElement.style;
    raiz.setProperty("--vidro", `url(${url})`);
    raiz.setProperty("--vidro-lugar", `${f.x}px ${f.y}px`);
    raiz.setProperty("--vidro-tamanho", `${f.largura}px ${f.altura}px`);
    document.body.classList.add("vidro");
  } catch {
    // aba dormindo ou fechando: fica o vidro de antes
  } finally {
    pedindo = false;
  }
}
void vidro();
setInterval(vidro, VIDRO_MS);
addEventListener("focus", vidro);
semVidro.addEventListener("change", () => document.body.classList.toggle("vidro", !semVidro.matches && document.body.classList.contains("vidro")));

// Esc fecha, menos quando a pagina usou a tecla (campo com lista aberta, edicao)
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.defaultPrevented && !e.repeat && !document.querySelector("dialog[open]")) fechar();
});
