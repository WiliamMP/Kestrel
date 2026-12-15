// Links das paginas do app (nova aba, historico): quem abre e a barra, a pagina nao navega
// sozinha. Numa aba de espaco ou anonima a pagina roda no perfil padrao (para ler o
// localStorage da barra); navegando ela mesma, o primeiro pedido ao site sairia com os cookies
// do perfil padrao. O Rust (navegar_aba) recria a aba direto no perfil certo.
type WebView = { postMessage(m: string): void };

/** atras: clique do meio ou Ctrl+clique, a aba nova abre sem ir para ela (com Shift, vai) */
function abrir(e: MouseEvent, novaAba: boolean, atras = false) {
  const webview = (window as unknown as { chrome?: { webview?: WebView } }).chrome?.webview;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!webview || !a || !/^https?:$/.test(new URL(a.href).protocol) || new URL(a.href).host === location.host) return;
  e.preventDefault();
  webview.postMessage(JSON.stringify({ navegadorAbrir: a.href, novaAba, atras }));
}

document.addEventListener("click", (e) => e.button === 0 && abrir(e, e.ctrlKey || e.shiftKey || e.metaKey, (e.ctrlKey || e.metaKey) && !e.shiftKey));
document.addEventListener("auxclick", (e) => e.button === 1 && abrir(e, true, !e.shiftKey));
