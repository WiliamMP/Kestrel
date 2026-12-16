import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1430, strictPort: true },
  // A barra (index), as paginas que abrem numa aba (historico, nova aba, favoritos), as janelas Senhas e Sincronizacao, o popup de contas, Configuracoes
  build: { rollupOptions: { input: { index: "index.html", historico: "historico.html", senhas: "senhas.html", sincronia: "sincronia.html", popup: "popup-senha.html", novaaba: "novaaba.html", configuracoes: "configuracoes.html", favoritos: "favoritos.html", tarefas: "tarefas.html", enderecos: "enderecos.html" } } },
});
