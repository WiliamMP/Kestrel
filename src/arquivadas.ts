// Abas arquivadas: a aba que fica sem uso pelo tempo das Configuracoes (Abas > Arquivar abas
// sem uso) fecha sozinha e vai para esta lista (menu de tres pontos > Abas arquivadas), de onde
// reabre. Fica no localStorage da barra, valendo para todas as janelas; a janela anonima nao usa.
import { guardavel } from "./historico.ts";

export const CHAVE = "abas-arquivadas";
const MAX = 100;
/** De quanto em quanto tempo a barra procura abas paradas */
export const VERIFICAR_MS = 5 * 60_000;

export type Arquivada = { url: string; titulo: string; favicon?: string; espaco?: string; quando: number };

/** O que a aba precisa ter para a escolha (App.tsx: Aba) */
export type AbaParada = {
  id: string;
  url: string;
  /** Quando a pessoa usou a aba pela ultima vez (ms): ativou ou saiu dela */
  usada?: number;
  fixada?: boolean;
  anonima?: boolean;
  som?: boolean;
  recarregarCada?: number;
  travou?: string;
};

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function ler(gravado: string | null): Arquivada[] {
  let v: unknown;
  try {
    v = JSON.parse(gravado ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const vistas = new Set<string>();
  return v
    .flatMap((x): Arquivada[] => {
      const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
      const url = texto(o.url, 4000);
      if (!guardavel(url) || vistas.has(url)) return [];
      vistas.add(url);
      const favicon = texto(o.favicon, 4000);
      const espaco = texto(o.espaco, 100);
      return [{
        url,
        titulo: texto(o.titulo, 300),
        ...(favicon ? { favicon } : {}),
        ...(espaco ? { espaco } : {}),
        quando: typeof o.quando === "number" && Number.isFinite(o.quando) ? o.quando : 0,
      }];
    })
    .sort((a, b) => b.quando - a.quando)
    .slice(0, MAX);
}

/** Poe na lista, a mais nova primeiro; o mesmo endereco fica so uma vez (o novo) */
export function arquivar(l: Arquivada[], novas: Arquivada[]): Arquivada[] {
  const urls = new Set(novas.map((a) => a.url));
  return [...novas.filter((a) => guardavel(a.url)), ...l.filter((a) => !urls.has(a.url))].sort((a, b) => b.quando - a.quando).slice(0, MAX);
}

export const tirar = (l: Arquivada[], url: string) => l.filter((a) => a.url !== url);

/** Abas que ficaram sem uso por `limiteMs` ou mais. Ficam: a ativa e as da tela dividida, as
 *  fixadas, as anonimas (nada delas fica guardado), as que tocam som, as que recarregam sozinhas,
 *  as que travaram e as que nao sao paginas da web (nova aba, paginas do Kestrel). Aba sem a
 *  hora do uso conta como usada agora. */
export function paradas(abas: AbaParada[], naTela: string[], limiteMs: number, agora: number): string[] {
  if (limiteMs <= 0) return [];
  return abas
    .filter((a) => !naTela.includes(a.id) && !a.fixada && !a.anonima && !a.som && !a.recarregarCada && !a.travou && guardavel(a.url))
    .filter((a) => a.usada !== undefined && agora - a.usada >= limiteMs)
    .map((a) => a.id);
}

/** "agora", "há 5 minutos", "há 3 horas", "ontem", "há 4 dias" */
export function haQuanto(quando: number, agora: number): string {
  const min = Math.floor((agora - quando) / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} minuto${min === 1 ? "" : "s"}`;
  const horas = Math.floor(min / 60);
  if (horas < 24) return `há ${horas} hora${horas === 1 ? "" : "s"}`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "ontem" : `há ${dias} dias`;
}
