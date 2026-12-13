import { test } from "node:test";
import assert from "node:assert/strict";
import { juntar, lerHtmlChrome, sugerir } from "./favoritos.ts";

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
