// Traducao da aba: a pagina manda lotes de texto (traduzir.js -> Rust -> evento "traduzir") e a
// barra pede ao Google Tradutor. O endereco precisa estar no connect-src do tauri.conf.json.
const TRADUTOR = "https://translate.googleapis.com/translate_a/t";

/** Idioma do Windows/navegador ("pt-BR" -> "pt"): e para ele que as paginas sao traduzidas */
export function idiomaAlvo(lingua: string | undefined): string {
  return (lingua ?? "").split("-")[0].toLowerCase() || "pt";
}

const base = (s: string) => s.split(/[-_]/)[0].toLowerCase();

/** Vale oferecer a traducao? So quando a pagina declara um idioma e ele e outro. */
export function ofereceTraduzir(idiomaPagina: string | undefined, alvo: string): boolean {
  return !!idiomaPagina && base(idiomaPagina) !== base(alvo);
}

/** "en" -> "inglês" (nome no idioma do alvo); codigo desconhecido fica como veio */
export function nomeDoIdioma(codigo: string, alvo: string): string {
  try {
    return new Intl.DisplayNames([alvo], { type: "language" }).of(codigo) ?? codigo;
  } catch {
    return codigo;
  }
}

export function pedido(textos: string[], alvo: string): { url: string; corpo: URLSearchParams } {
  const corpo = new URLSearchParams();
  for (const t of textos) corpo.append("q", t);
  return { url: `${TRADUTOR}?client=gtx&sl=auto&tl=${encodeURIComponent(alvo)}&format=text`, corpo };
}

/**
 * Resposta do tradutor -> textos na mesma ordem e o idioma detectado. Com sl=auto vem
 * [["traduzido","en"], ...]; um texto so as vezes vem sem a lista de fora. Formato estranho
 * ou quantidade diferente -> null (a pagina fica com o original).
 */
export function lerResposta(json: unknown, quantos: number): { textos: string[]; idioma?: string } | null {
  let itens: unknown[] = Array.isArray(json) ? json : [json];
  if (quantos === 1 && itens.length === 2 && typeof itens[0] === "string" && typeof itens[1] === "string")
    itens = [itens]; // ["traduzido","en"] de um texto so
  if (itens.length !== quantos) return null;
  const textos: string[] = [];
  let idioma: string | undefined;
  for (const i of itens) {
    if (typeof i === "string") textos.push(i);
    else if (Array.isArray(i) && typeof i[0] === "string") {
      textos.push(i[0]);
      if (!idioma && typeof i[1] === "string") idioma = i[1];
    } else return null;
  }
  return { textos, idioma };
}

/** Pede a traducao; tenta de novo uma vez se a rede ou o tradutor falhar */
export async function traduzirTextos(textos: string[], alvo: string): Promise<{ textos: string[]; idioma?: string } | null> {
  const { url, corpo } = pedido(textos, alvo);
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const r = await fetch(url, { method: "POST", body: corpo });
      if (r.ok) return lerResposta(await r.json(), textos.length);
    } catch {
      /* rede: tenta de novo */
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  return null;
}

/** No maximo `limite` pedidos ao mesmo tempo (pagina grande manda dezenas de lotes de uma vez) */
export function fila(limite: number) {
  let rodando = 0;
  const esperando: (() => void)[] = [];
  return async function <T>(tarefa: () => Promise<T>): Promise<T> {
    if (rodando >= limite) await new Promise<void>((ok) => esperando.push(ok));
    rodando++;
    try {
      return await tarefa();
    } finally {
      rodando--;
      esperando.shift()?.();
    }
  };
}
