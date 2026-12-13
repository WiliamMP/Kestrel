// Atualizacao do navegador: procura versao nova no GitHub (latest.json da ultima release,
// endereco e chave publica no tauri.conf.json), baixa e instala. A barra mostra um icone ao
// lado do minimizar enquanto ha versao nova; clicar nele instala (o Windows fecha o navegador,
// roda o instalador e abre de novo, e a sessao volta com as abas).
import { useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";

export type EstadoAtualizacao =
  | { fase: "disponivel"; versao: string }
  /** progresso de 0 a 1; null = o servidor nao disse o tamanho */
  | { fase: "baixando"; versao: string; progresso: number | null }
  | { fase: "pronta"; versao: string }
  | { fase: "instalando"; versao: string }
  | { fase: "erro"; versao: string; mensagem: string }
  /** Procurou pelo menu e nao tinha nada: some sozinho em alguns segundos */
  | { fase: "em-dia" };

/** Espera um pouco ao abrir (a sessao carrega primeiro) e procura de novo de tempos em tempos */
const ESPERA_INICIAL = 5_000;
const INTERVALO = 6 * 60 * 60 * 1000;

/** Texto do botao (title) para cada fase */
export function descrever(e: EstadoAtualizacao): string {
  switch (e.fase) {
    case "disponivel": return `Versão ${e.versao} disponível. Clique para baixar e instalar`;
    case "baixando": return `Baixando a versão ${e.versao}` + (e.progresso === null ? "…" : ` (${Math.round(e.progresso * 100)}%)`);
    case "pronta": return `Versão ${e.versao} pronta. Clique para reiniciar e atualizar`;
    case "instalando": return `Instalando a versão ${e.versao}…`;
    case "erro": return `Falha ao atualizar para ${e.versao}: ${e.mensagem}. Clique para tentar de novo`;
    case "em-dia": return "O navegador está na versão mais recente";
  }
}

/** ligado: false na janela anonima (a normal ja cuida). sozinho: baixa sem perguntar. */
export function useAtualizacao(ligado: boolean, sozinho: boolean) {
  const [estado, setEstado] = useState<EstadoAtualizacao | null>(null);
  const update = useRef<Update | null>(null);
  const baixada = useRef(false);
  const ocupado = useRef(false);
  const sozinhoAgora = useRef(sozinho);
  sozinhoAgora.current = sozinho;
  const timerEmDia = useRef(0);

  async function baixar(u: Update) {
    let total = 0;
    let recebido = 0;
    setEstado({ fase: "baixando", versao: u.version, progresso: null });
    await u.download((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      else if (ev.event === "Progress") {
        recebido += ev.data.chunkLength;
        if (total) setEstado({ fase: "baixando", versao: u.version, progresso: Math.min(recebido / total, 1) });
      }
    });
    baixada.current = true;
    setEstado({ fase: "pronta", versao: u.version });
  }

  /** manual: pelo menu/paleta (avisa quando ja esta em dia e mostra o erro) */
  async function procurar(manual = false) {
    if (ocupado.current) return;
    // Ja achou uma versao: nao procura de novo, so retoma o que faltou
    if (update.current) {
      if (manual && !baixada.current) return clicar();
      return;
    }
    ocupado.current = true;
    try {
      const u = await check();
      if (!u) {
        if (manual) {
          setEstado({ fase: "em-dia" });
          clearTimeout(timerEmDia.current);
          timerEmDia.current = window.setTimeout(() => setEstado((e) => (e?.fase === "em-dia" ? null : e)), 4000);
        }
        return;
      }
      update.current = u;
      if (sozinhoAgora.current) await baixar(u);
      else setEstado({ fase: "disponivel", versao: u.version });
    } catch (e) {
      // Sem internet ou GitHub fora: tenta de novo na proxima rodada, sem incomodar
      const u = update.current;
      if (u) setEstado({ fase: "erro", versao: u.version, mensagem: String(e) });
      else if (manual) console.warn("atualizacao:", e);
    } finally {
      ocupado.current = false;
    }
  }

  /** Clique no icone: baixa (se ainda nao baixou) e instala */
  async function clicar() {
    const u = update.current;
    if (!u || ocupado.current) return;
    ocupado.current = true;
    try {
      if (!baixada.current) await baixar(u);
      setEstado({ fase: "instalando", versao: u.version });
      await u.install(); // no Windows o navegador fecha aqui e o instalador abre ele de novo
    } catch (e) {
      setEstado({ fase: "erro", versao: u.version, mensagem: String(e) });
    } finally {
      ocupado.current = false;
    }
  }

  useEffect(() => {
    if (!ligado) return;
    const primeira = setTimeout(() => procurar(), ESPERA_INICIAL);
    const depois = setInterval(() => procurar(), INTERVALO);
    return () => {
      clearTimeout(primeira);
      clearInterval(depois);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ligado]);

  return { estado, procurar, clicar };
}
