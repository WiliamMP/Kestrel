// Importar do Chrome, do Edge e do Firefox (importar.rs). A pagina de Configuracoes pede a lista de perfis e
// a importacao pela barra (localStorage, como extensoes.ts); a barra junta favoritos e historico
// no localStorage do app, e as senhas vao direto do Rust para o cofre.

export type Navegador = "chrome" | "edge" | "firefox";
export type PerfilExterno = { navegador: Navegador; nome_navegador: string; pasta: string; nome: string; senhas: boolean };
export type Escolha = { navegador: Navegador; pasta: string; favoritos: boolean; historico: boolean; senhas: boolean };
export type Resultado = { favoritos: number; historico: number; senhas: number; senhasPresas: number; erros: string[] };

export type PedidoImportar = { acao: "perfis" } | ({ acao: "importar" } & Escolha);
export type RespostaImportar = { perfis: PerfilExterno[] } | { resultado: Resultado };

export const PEDIDO_IMPORTAR = "importar-pedido";
export const RESPOSTA_IMPORTAR = "importar-resposta";

const objeto = (texto: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(texto ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const navegador = (v: unknown): v is Navegador => v === "chrome" || v === "edge" || v === "firefox";

/** Onde exportar as senhas que o Kestrel nao le direto (o CSV entra na pagina de senhas) */
export function ajudaSenhas(n: Navegador): string {
  if (n === "firefox")
    return "O Firefox guarda as senhas com uma chave dele. Exporte em about:logins (menu ⋯, Exportar senhas) e importe o arquivo na página de senhas do Kestrel.";
  return "O Chrome não deixa outros programas lerem as senhas dele. Exporte em chrome://password-manager/settings (Exportar senhas) e importe o arquivo na página de senhas do Kestrel.";
}
const numero = (v: unknown) => (typeof v === "number" && v >= 0 ? v : 0);

export const gravarPedidoImportar = (p: PedidoImportar) => JSON.stringify({ ...p, t: Date.now() });
export const gravarRespostaImportar = (r: RespostaImportar) => JSON.stringify({ ...r, t: Date.now() });

export function lerPedidoImportar(texto: string | null): PedidoImportar | null {
  const v = objeto(texto);
  if (v?.acao === "perfis") return { acao: "perfis" };
  if (v?.acao !== "importar" || !navegador(v.navegador) || typeof v.pasta !== "string") return null;
  return { acao: "importar", navegador: v.navegador, pasta: v.pasta, favoritos: v.favoritos === true, historico: v.historico === true, senhas: v.senhas === true };
}

export function lerRespostaImportar(texto: string | null): RespostaImportar | null {
  const v = objeto(texto);
  if (Array.isArray(v?.perfis))
    return {
      perfis: v.perfis.filter(
        (p): p is PerfilExterno =>
          navegador(p?.navegador) && typeof p.pasta === "string" && typeof p.nome === "string" && typeof p.nome_navegador === "string" && typeof p.senhas === "boolean",
      ),
    };
  const r = v?.resultado as Record<string, unknown> | undefined;
  if (r && typeof r === "object")
    return {
      resultado: {
        favoritos: numero(r.favoritos),
        historico: numero(r.historico),
        senhas: numero(r.senhas),
        senhasPresas: numero(r.senhasPresas),
        erros: Array.isArray(r.erros) ? r.erros.filter((e): e is string => typeof e === "string") : [],
      },
    };
  return null;
}

/** "12 favoritos, 300 endereços do histórico e 4 senhas importados" */
export function resumo(r: Resultado, escolha: Pick<Escolha, "favoritos" | "historico" | "senhas">): string {
  const partes: string[] = [];
  const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;
  if (escolha.favoritos) partes.push(n(r.favoritos, "favorito novo", "favoritos novos"));
  if (escolha.historico) partes.push(n(r.historico, "endereço novo no histórico", "endereços novos no histórico"));
  if (escolha.senhas) partes.push(n(r.senhas, "senha", "senhas"));
  const lista = partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}` : (partes[0] ?? "Nada");
  let texto = `Importado: ${lista}.`;
  if (r.senhasPresas) texto += ` ${n(r.senhasPresas, "senha não abriu", "senhas não abriram")}: exporte do navegador em CSV e importe na página de senhas.`;
  if (r.erros.length) texto += ` Não deu certo: ${r.erros.join("; ")}`;
  return texto;
}
