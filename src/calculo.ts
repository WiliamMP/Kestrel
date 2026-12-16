// Calculadora da barra de endereco: "230*0,15" mostra "= 34,5" nas sugestoes, como no Chrome.
// So contas: numeros, + - * / (tambem x, × e ÷), ^ (potencia), % (por cento) e parenteses.
// Data, CEP, telefone, versao e IP nao viram conta.

export type Conta = { expressao: string; resultado: number; texto: string };

type Simbolo = { tipo: "num"; valor: number } | { tipo: "op"; op: string };

/** A virgula e a casa decimal no idioma (pt-BR: "1,5"; en: "1.5")? */
const virgulaDecimal = (idioma: string) => (1.5).toLocaleString(idioma).includes(",");

/** Numero escrito como a pessoa escreve: no pt-BR "1.250,5" (ponto de milhar so antes de 3
 *  digitos, e nunca depois de um 0 sozinho: "0.125" e decimal); no en, "1,250.5" */
function numero(s: string, virgula: boolean): number | null {
  const milhar = virgula ? "." : ",";
  const decimal = virgula ? "," : ".";
  let t = s;
  // Grupos de milhar so valem no formato certo: 1.250 ou 12.500.000
  const comMilhar = new RegExp(`^[1-9]\\d{0,2}(\\${milhar}\\d{3})+(\\${decimal}\\d+)?$`);
  if (comMilhar.test(t)) t = t.split(milhar).join("");
  // O outro separador, sozinho, tambem e casa decimal ("3.5" no pt-BR, como em toda calculadora)
  const partes = t.split(/[.,]/);
  if (partes.length > 2 || partes.some((p) => !/^\d+$/.test(p))) return null;
  const v = Number(partes.join("."));
  return Number.isFinite(v) ? v : null;
}

function simbolos(t: string, virgula: boolean): Simbolo[] | null {
  const lista: Simbolo[] = [];
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === " ") {
      i++;
      continue;
    }
    const num = /^\d[\d.,]*/.exec(t.slice(i));
    if (num) {
      // "2.000,50" junto; a virgula no fim ("3,") nao e numero
      const v = numero(num[0], virgula);
      if (v === null) return null;
      lista.push({ tipo: "num", valor: v });
      i += num[0].length;
      continue;
    }
    const op = ({ "×": "*", x: "*", X: "*", "÷": "/" } as Record<string, string>)[c] ?? c;
    if (!"+-*/^%()".includes(op)) return null;
    lista.push({ tipo: "op", op });
    i++;
  }
  return lista;
}

/** Le a conta (recursiva: + e -, depois * e /, depois ^, sinal, %). Devolve o valor e quantas
 *  operacoes havia (sinal sozinho nao conta: "-5" nao e conta). */
function avaliar(lista: Simbolo[]): { valor: number; operacoes: number } | null {
  let pos = 0;
  let operacoes = 0;
  const olhar = () => lista[pos];
  const eh = (op: string) => {
    const s = olhar();
    return s?.tipo === "op" && s.op === op;
  };
  const soma = (): number | null => {
    let v = produto();
    while (v !== null && (eh("+") || eh("-"))) {
      const op = (lista[pos++] as { op: string }).op;
      const d = produto();
      if (d === null) return null;
      operacoes++;
      v = op === "+" ? v + d : v - d;
    }
    return v;
  };
  const produto = (): number | null => {
    let v = potencia();
    while (v !== null && (eh("*") || eh("/"))) {
      const op = (lista[pos++] as { op: string }).op;
      const d = potencia();
      if (d === null) return null;
      operacoes++;
      v = op === "*" ? v * d : v / d;
    }
    return v;
  };
  const potencia = (): number | null => {
    const base = sinal();
    if (base === null || !eh("^")) return base;
    pos++;
    const exp = potencia(); // 2^3^2 = 2^9
    if (exp === null) return null;
    operacoes++;
    return base ** exp;
  };
  const sinal = (): number | null => {
    if (eh("-") || eh("+")) {
      const menos = eh("-");
      pos++;
      const v = sinal();
      return v === null ? null : menos ? -v : v;
    }
    return porCento();
  };
  const porCento = (): number | null => {
    let v = primario();
    while (v !== null && eh("%")) {
      pos++;
      operacoes++;
      v /= 100;
    }
    return v;
  };
  const primario = (): number | null => {
    const s = lista[pos];
    if (!s) return null;
    if (s.tipo === "num") {
      pos++;
      return s.valor;
    }
    if (s.op === "(") {
      pos++;
      const v = soma();
      if (v === null || !eh(")")) return null;
      pos++;
      return v;
    }
    return null;
  };
  const valor = soma();
  if (valor === null || pos !== lista.length) return null;
  return { valor, operacoes };
}

/** Coisas com numero que nao sao conta: data (16/12/2026), CEP e telefone (01310-100,
 *  99999-9999), versao e IP (1.2.3, 192.168.0.1) */
function naoEConta(t: string): boolean {
  if (/^\d{1,4}([-/.])\d{1,2}\1\d{1,4}$/.test(t)) return true;
  if (/^\d+(-\d+)+$/.test(t) && t.split("-").some((p) => p.length >= 4 || p.startsWith("0"))) return true;
  if (/^\d+(\.\d+){2,}$/.test(t)) return true;
  return false;
}

function formatar(v: number, idioma: string): string {
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e15 || a < 1e-9)) return new Intl.NumberFormat(idioma, { notation: "scientific", maximumFractionDigits: 8 }).format(v);
  return new Intl.NumberFormat(idioma, { maximumFractionDigits: 10 }).format(v);
}

/** O texto da barra e uma conta? Devolve o resultado para mostrar ("= 34,5") */
export function calcular(texto: string, idioma = "pt-BR"): Conta | null {
  const expressao = texto.trim().replace(/^=\s*/, "");
  if (!expressao || expressao.length > 100 || !/\d/.test(expressao) || naoEConta(expressao)) return null;
  if (!/^[\d\s.,+\-*/xX×÷^%()]+$/.test(expressao)) return null;
  const lista = simbolos(expressao, virgulaDecimal(idioma));
  if (!lista) return null;
  const r = avaliar(lista);
  if (!r || r.operacoes === 0 || !Number.isFinite(r.valor)) return null;
  // -0 vira 0
  const resultado = r.valor === 0 ? 0 : r.valor;
  return { expressao, resultado, texto: formatar(resultado, idioma) };
}
