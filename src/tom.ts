// A barra pega a cor da pagina aberta (vem do cor.js, ja validada como #rrggbb no Rust).

/** Quanto da cor da pagina cobre o Mica: o resto deixa a textura do Windows aparecer */
export const OPACIDADE = 0.8;
/** Cor aproximada do Mica sem nada por cima, no tema claro e no escuro */
const MICA = { claro: 243, escuro: 32 };

export type Tom = { fundo: string; escuro: boolean };

/** Fundo da barra e se o texto dela tem de ser claro (fundo escuro). Sem cor: null, barra normal. */
export function tomDaBarra(cor: string | undefined, sistemaEscuro: boolean): Tom | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(cor ?? "");
  if (!m) return null;
  const rgb = m.slice(1).map((h) => parseInt(h, 16));
  const base = sistemaEscuro ? MICA.escuro : MICA.claro;
  // Luminancia relativa (WCAG) da cor que aparece de fato: a da pagina sobre o Mica
  const [r, g, b] = rgb.map((c) => {
    const s = (c * OPACIDADE + base * (1 - OPACIDADE)) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const luminancia = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // 0,179: ponto em que texto branco e preto tem o mesmo contraste
  return { fundo: `rgba(${rgb.join(", ")}, ${OPACIDADE})`, escuro: luminancia < 0.179 };
}
