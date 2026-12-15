// Quadrado com a inicial do site, cor fixa por site (sem buscar favicon fora): nova aba e Favoritos.

const CORES = ["#007aff", "#5856d6", "#af52de", "#ff2d55", "#ff9500", "#34c759", "#30b0c7", "#8e8e93"];

export function site(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function monograma(url: string) {
  const s = site(url);
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const m = document.createElement("span");
  m.className = "monograma";
  m.textContent = (s.match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase();
  m.style.background = CORES[h % CORES.length];
  return m;
}
