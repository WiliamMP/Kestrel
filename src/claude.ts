// Claude no Kestrel (claude.rs): o estado que a barra recebe do Rust e grava no localStorage
// para a pagina de Configuracoes (o comando para conectar o Claude Code e se ha um conectado).

export type EstadoClaude = {
  ligado: boolean;
  conectados: number;
  /** Rotulo da janela onde o Claude trabalha */
  janela: string | null;
  /** Abas da pessoa compartilhadas com o Claude */
  compartilhadas: string[];
  /** Comando do Claude Code e trecho do claude_desktop_config.json */
  comando: string;
  desktop: string;
};

export const CHAVE_ESTADO = "claude-estado";

export function lerEstado(texto: string | null): EstadoClaude | null {
  let v: unknown;
  try {
    v = JSON.parse(texto ?? "");
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.ligado !== "boolean" || typeof o.comando !== "string" || typeof o.desktop !== "string") return null;
  return {
    ligado: o.ligado,
    conectados: typeof o.conectados === "number" ? o.conectados : 0,
    janela: typeof o.janela === "string" ? o.janela : null,
    compartilhadas: Array.isArray(o.compartilhadas) ? o.compartilhadas.filter((x): x is string => typeof x === "string") : [],
    comando: o.comando,
    desktop: o.desktop,
  };
}

/** Aba que pode ser compartilhada: so pagina da web, fora da janela do Claude e nao anonima */
export function podeCompartilhar(url: string, anonima: boolean, naJanelaDoClaude: boolean): boolean {
  return !anonima && !naJanelaDoClaude && /^https?:\/\//i.test(url) && !/^https?:\/\/(tauri\.localhost|localhost:1430)\//i.test(url);
}
