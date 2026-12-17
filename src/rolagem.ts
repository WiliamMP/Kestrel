// Barra de rolagem fina (Configuracoes > Aparencia; escuro.rs): com ela, a barra fica por cima da
// pagina e nao ocupa lugar. As listas do Kestrel que afinavam a do Windows (scrollbar-width) voltam
// ao normal para a fina valer nelas tambem: "rolagem-fina" no <html>, pelo que o navegador faz de
// verdade (a escolha so vale ao reabrir).
export function marcarRolagem() {
  const d = document.createElement("div");
  d.style.cssText = "position:absolute;top:-200px;width:100px;height:100px;overflow:scroll;visibility:hidden";
  document.documentElement.append(d);
  const fina = d.offsetWidth - d.clientWidth === 0;
  d.remove();
  document.documentElement.classList.toggle("rolagem-fina", fina);
}
