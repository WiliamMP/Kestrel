// Gerenciador de tarefas: o que a janela mostra de cada processo (tarefas.rs manda a lista)

export type Tarefa = {
  pid: number;
  tipo: "kestrel" | "navegador" | "gpu" | "utilitario" | "abas" | "app" | "extensao" | "segundo-plano";
  abas: string[];
  nomes: string[];
  memoriaMb: number;
  cpu: number;
  encerravel: boolean;
  padrao: boolean;
};

export type Ordem = { coluna: "nome" | "memoria" | "cpu" | "pid"; desc: boolean };

const FIXOS: Record<string, string> = {
  kestrel: "Kestrel",
  gpu: "Placa de vídeo (GPU)",
  utilitario: "Serviço do navegador",
  "segundo-plano": "Segundo plano",
};

/** Etiqueta (Aba, Extensão), nome e um detalhe pequeno ("e mais 2 abas") */
export function descrever(t: Tarefa): { etiqueta: string; nome: string; detalhe: string } {
  if (t.tipo === "abas") {
    const nome = t.nomes.find((n) => n.trim()) ?? "Página sem título";
    const outras = t.abas.length - 1;
    return { etiqueta: t.abas.length > 1 ? "Abas" : "Aba", nome, detalhe: outras > 0 ? `e mais ${outras} aba${outras > 1 ? "s" : ""}` : "" };
  }
  if (t.tipo === "extensao") return { etiqueta: "Extensão", nome: t.nomes.join(", "), detalhe: "" };
  // Barra e paineis do proprio Kestrel (Senhas, Sincronizacao, este; folha.rs)
  if (t.tipo === "app") {
    const janelas = t.nomes.filter((n) => n !== "Barra" && n.trim());
    const barra = t.nomes.includes("Barra");
    if (barra) return { etiqueta: "", nome: "Barra do Kestrel", detalhe: janelas.length ? `e ${janelas.join(", ")}` : "" };
    return { etiqueta: "Painel", nome: janelas.join(", ") || "Kestrel", detalhe: "" };
  }
  if (t.tipo === "navegador") return { etiqueta: "", nome: "Navegador", detalhe: t.padrao ? "" : "outro espaço" };
  if (t.tipo === "segundo-plano") return { etiqueta: "", nome: FIXOS[t.tipo], detalhe: "extensões e sites" };
  return { etiqueta: "", nome: FIXOS[t.tipo] ?? t.tipo, detalhe: "" };
}

/** Texto da dica: todas as abas do processo, uma por linha */
export function dica(t: Tarefa): string {
  if (t.tipo === "abas") return t.nomes.map((n) => n.trim() || "Página sem título").join("\n");
  if (t.tipo === "segundo-plano") return "Extensões e sites trabalhando sem página aberta (service workers)";
  if (t.tipo === "utilitario") return "Rede, armazenamento, áudio e outros serviços do WebView2";
  return descrever(t).nome;
}

const numero = (n: number, casas: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

export const mb = (v: number) => (v >= 1024 ? `${numero(v / 1024, 1)} GB` : `${numero(v, 0)} MB`);
export const porcento = (v: number) => `${numero(v, 1)}%`;

/** Ordem da tabela; empate fica pelo nome e depois pelo processo */
export function ordenar(lista: Tarefa[], o: Ordem): Tarefa[] {
  const nome = (t: Tarefa) => {
    const d = descrever(t);
    return `${d.etiqueta} ${d.nome}`.trim().toLocaleLowerCase("pt-BR");
  };
  const valor = (t: Tarefa) => (o.coluna === "memoria" ? t.memoriaMb : o.coluna === "cpu" ? t.cpu : t.pid);
  return [...lista].sort((a, b) => {
    const c = o.coluna === "nome" ? nome(a).localeCompare(nome(b), "pt-BR") : valor(a) - valor(b);
    return (o.desc ? -c : c) || nome(a).localeCompare(nome(b), "pt-BR") || a.pid - b.pid;
  });
}
