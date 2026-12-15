// Modo leitura (leitura.rs): tema e letra que a pessoa escolheu no modo leitura, guardados pela
// barra para a proxima vez.

export type PrefLeitura = { tema: string; tamanho: number };
export const CHAVE_PREF_LEITURA = "leitura-pref";

/** Preferencia guardada; sem nada (ou estragada), o tema do sistema e letra 19 */
export function lerPrefLeitura(texto: string | null): PrefLeitura {
  let v: Record<string, unknown> | null = null;
  try {
    const j: unknown = JSON.parse(texto ?? "");
    if (j && typeof j === "object" && !Array.isArray(j)) v = j as Record<string, unknown>;
  } catch {
    v = null;
  }
  const tema = typeof v?.tema === "string" && ["claro", "sepia", "escuro"].includes(v.tema) ? v.tema : "auto";
  const tamanho = typeof v?.tamanho === "number" && v.tamanho >= 14 && v.tamanho <= 30 ? Math.round(v.tamanho) : 19;
  return { tema, tamanho };
}
