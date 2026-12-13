// Pagina de Configuracoes. Abre numa aba, na origem do app: grava no localStorage da barra e
// a barra aplica pelo evento storage (a busca, o bloqueio, o tempo de dormir, a lateral e a atualizacao).
import { BUSCAS, type Busca } from "./endereco.ts";
import * as C from "./config.ts";
import "./pagina-historico.css";
import "./pagina-configuracoes.css";

const CHAVE_VERTICAL = "abas-na-lateral";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const busca = $<HTMLSelectElement>("busca");
const dormir = $<HTMLSelectElement>("dormir");
const lateral = $<HTMLInputElement>("lateral");
const bloquear = $<HTMLInputElement>("bloquear");
const atualizar = $<HTMLInputElement>("atualizar");
const restaurar = [...document.querySelectorAll<HTMLInputElement>("input[name=restaurar]")];

for (const [id, b] of Object.entries(BUSCAS)) busca.add(new Option(b.nome, id));
for (const m of C.DORMIR) dormir.add(new Option(m === 0 ? "Nunca" : m < 60 ? `${m} minutos` : "1 hora", String(m)));

function mostrar() {
  const c = C.ler(localStorage.getItem(C.CHAVE));
  busca.value = c.busca;
  dormir.value = String(c.dormirMin);
  bloquear.checked = c.bloquear;
  atualizar.checked = c.atualizarSozinho;
  for (const r of restaurar) r.checked = r.value === (c.restaurar ? "1" : "0");
  lateral.checked = localStorage.getItem(CHAVE_VERTICAL) === "1";
}

function gravar(mudanca: Partial<C.Config>) {
  const c = { ...C.ler(localStorage.getItem(C.CHAVE)), ...mudanca };
  localStorage.setItem(C.CHAVE, JSON.stringify(c));
}

busca.onchange = () => gravar({ busca: busca.value as Busca });
dormir.onchange = () => gravar({ dormirMin: Number(dormir.value) as C.Config["dormirMin"] });
bloquear.onchange = () => gravar({ bloquear: bloquear.checked });
atualizar.onchange = () => gravar({ atualizarSozinho: atualizar.checked });
for (const r of restaurar) r.onchange = () => gravar({ restaurar: r.value === "1" });
lateral.onchange = () => localStorage.setItem(CHAVE_VERTICAL, lateral.checked ? "1" : "0");
// Mudou pela barra (menu de tres pontos) ou noutra aba de Configuracoes
window.addEventListener("storage", mostrar);
mostrar();
