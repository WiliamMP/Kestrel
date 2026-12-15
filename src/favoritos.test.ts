import { test } from "node:test";
import assert from "node:assert/strict";
import {
  editar,
  enderecoValido,
  exportarHtml,
  juntar,
  lerHtmlChrome,
  mover,
  normalizarPasta,
  pastas,
  removerPasta,
  renomearPasta,
  sugerir,
  type Favorito,
} from "./favoritos.ts";
import * as F from "./favoritos.ts";

// Trecho no formato que o Chrome exporta
const EXPORTADO = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1" LAST_MODIFIED="2" PERSONAL_TOOLBAR_FOLDER="true">Barra de favoritos</H3>
    <DL><p>
        <DT><A HREF="http://intranet.exemplo:8088/painel/inicio.php" ADD_DATE="1" ICON="data:image/png;base64,AAA">Minha Vis&#227;o - Painel</A>
        <DT><H3 ADD_DATE="1">Trabalho &amp; Cia</H3>
        <DL><p>
            <DT><A HREF="https://github.com/exemplo/meu-app/pulls?q=is%3Aopen&amp;x=1" ADD_DATE="1">PRs &lt;meu-app&gt;</A>
            <DT><A HREF="javascript:alert(1)" ADD_DATE="1">bookmarklet</A>
        </DL><p>
    </DL><p>
    <DT><H3 ADD_DATE="1">Outros favoritos</H3>
    <DL><p>
        <DT><A HREF="https://pt.wikipedia.org/" ADD_DATE="1"></A>
    </DL><p>
</DL><p>`;

test("le o exportado do Chrome com pastas, entidades e sem bookmarklet", () => {
  assert.deepEqual(lerHtmlChrome(EXPORTADO), [
    { url: "http://intranet.exemplo:8088/painel/inicio.php", titulo: "Minha Visão - Painel", pasta: "" },
    { url: "https://github.com/exemplo/meu-app/pulls?q=is%3Aopen&x=1", titulo: "PRs <meu-app>", pasta: "Trabalho & Cia" },
    { url: "https://pt.wikipedia.org/", titulo: "https://pt.wikipedia.org/", pasta: "Outros favoritos" },
  ]);
});

test("juntar nao repete URL, nem entre os novos", () => {
  const a = { url: "https://a.com/", titulo: "A", pasta: "" };
  const b = { url: "https://b.com/", titulo: "B", pasta: "x" };
  const r = juntar([a], [a, b, b]);
  assert.equal(r.entraram, 1);
  assert.deepEqual(r.lista, [a, b]);
});

test("sugerir exige todos os termos", () => {
  const lista = [
    { url: "https://github.com/exemplo/meu-app", titulo: "meu-app", pasta: "" },
    { url: "https://github.com/exemplo/meu-site", titulo: "meu-site", pasta: "" },
  ];
  assert.deepEqual(sugerir("git app", lista).map((f) => f.titulo), ["meu-app"]);
  assert.deepEqual(sugerir("  ", lista), []);
});

const fav = (url: string, pasta = "", titulo = url): Favorito => ({ url: `https://${url}/`, titulo, pasta });
const urls = (l: Favorito[]) => l.map((f) => f.url.slice(8, -1) + (f.pasta ? `@${f.pasta}` : "")).join(" ");

test("pastas: arvore com as de cima, pai antes dos filhos", () => {
  const l = [fav("a", "Trabalho / Clientes"), fav("b", "casa"), fav("c"), fav("d", "Trabalho"), fav("e", "Trabalho 2")];
  assert.deepEqual(pastas(l), ["casa", "Trabalho", "Trabalho / Clientes", "Trabalho 2"]);
  assert.equal(normalizarPasta(" a/ b //c "), "a / b / c");
  assert.equal(normalizarPasta(" / "), "");
});

test("editar: no mesmo lugar, endereco so http(s) e sem repetir", () => {
  const l = [fav("a"), fav("b"), fav("c")];
  const r = editar(l, "https://b/", { url: "exemplo.com/x", titulo: " Novo ", pasta: "p/q" });
  assert.ok("lista" in r);
  assert.deepEqual(r.lista[1], { url: "https://exemplo.com/x", titulo: "Novo", pasta: "p / q" });
  assert.equal(urls(r.lista).split(" ")[0], "a");
  assert.ok("erro" in editar(l, "https://b/", { url: "https://c/", titulo: "", pasta: "" }));
  assert.ok("erro" in editar(l, "https://b/", { url: "javascript:alert(1)", titulo: "", pasta: "" }));
  assert.ok("erro" in editar(l, "https://zz/", { url: "https://zz/", titulo: "", pasta: "" }));
  // Endereco que ja era dele (mesmo fora do padrao) fica
  assert.ok("lista" in editar([{ url: "http://intranet:8080/", titulo: "", pasta: "" }], "http://intranet:8080/", { url: "http://intranet:8080/", titulo: "x", pasta: "" }));
  assert.equal(enderecoValido("ftp://x"), null);
  assert.equal(enderecoValido("localhost:3000"), null); // "localhost:" parece esquema: nao vira https
  assert.equal(enderecoValido("http://localhost:3000"), "http://localhost:3000/");
});

test("mover: antes de outro (pega a pasta dele) ou no fim da pasta", () => {
  const l = [fav("a"), fav("b", "P"), fav("c", "P"), fav("d")];
  assert.equal(urls(mover(l, "https://d/", { antesDe: "https://c/" })), "a b@P d@P c@P");
  assert.equal(urls(mover(l, "https://a/", { pasta: "P" })), "b@P c@P a@P d");
  assert.equal(urls(mover(l, "https://b/", { pasta: "" })), "a c@P d b");
  assert.equal(urls(mover(l, "https://a/", { pasta: "Nova" })), "b@P c@P d a@Nova");
  assert.equal(mover(l, "https://a/", { antesDe: "https://a/" }), l);
  assert.equal(mover(l, "https://zz/", { pasta: "" }), l);
});

test("renomear e remover pasta levam as de dentro", () => {
  const l = [fav("a", "T"), fav("b", "T / C"), fav("c", "Tx"), fav("d")];
  assert.equal(urls(renomearPasta(l, "T", "Trabalho")), "a@Trabalho b@Trabalho / C c@Tx d");
  assert.equal(renomearPasta(l, "T", " / "), l);
  assert.equal(urls(removerPasta(l, "T")), "c@Tx d");
});

test("exportar: o Chrome le de volta igual (pastas, acentos e caracteres especiais)", () => {
  const l = [
    fav("solto", "", "Sem pasta & cia"),
    { url: "https://exemplo.com/?a=1&b=<2>", titulo: 'Título "com" <tags>', pasta: "Trabalho" },
    fav("sub", "Trabalho / Clientes", "Cliente"),
    fav("casa", "Casa", "Casa"),
  ];
  const html = exportarHtml(l);
  assert.match(html, /^<!DOCTYPE NETSCAPE-Bookmark-file-1>/);
  assert.deepEqual(lerHtmlChrome(html), l);
  assert.deepEqual(lerHtmlChrome(exportarHtml([])), []);
});

test("itens de cada pasta, para a barra de favoritos", () => {
  const lista = [
    { url: "https://a/", titulo: "A", pasta: "" },
    { url: "https://b/", titulo: "B", pasta: "Trabalho" },
    { url: "https://c/", titulo: "C", pasta: "Trabalho / Clientes" },
    { url: "https://d/", titulo: "D", pasta: "Casa / Contas / Luz" },
    { url: "https://e/", titulo: "E", pasta: "" },
  ];
  const topo = F.itensDaPasta(lista, "");
  assert.deepEqual(topo.pastas, ["Casa", "Trabalho"]);
  assert.deepEqual(topo.favoritos.map((f) => f.titulo), ["A", "E"]);
  const trabalho = F.itensDaPasta(lista, "Trabalho");
  assert.deepEqual(trabalho.pastas, ["Trabalho / Clientes"]);
  assert.deepEqual(trabalho.favoritos.map((f) => f.titulo), ["B"]);
  // Pasta so com pasta dentro
  assert.deepEqual(F.itensDaPasta(lista, "Casa"), { pastas: ["Casa / Contas"], favoritos: [] });
  assert.equal(F.nomeDaPasta("Casa / Contas / Luz"), "Luz");
  assert.equal(F.pastaDeCima("Casa / Contas / Luz"), "Casa / Contas");
  assert.equal(F.pastaDeCima("Casa"), "");
});
