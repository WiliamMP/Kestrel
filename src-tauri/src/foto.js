// Abas em foto (foto.rs): marca que a pessoa digitou algo na pagina. Aba assim nao fecha
// sozinha para liberar memoria (o texto se perderia); so dorme.
addEventListener("input", (e) => {
  if (e.isTrusted) window.__kestrelDigitou = true;
}, true);
