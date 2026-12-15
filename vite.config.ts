import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1430, strictPort: true },
  // A barra (index), as paginas que abrem numa aba (historico, nova aba, favoritos), a janela Senhas e o popup de contas, Configuracoes
  build: { rollupOptions: { input: { index: "index.html", historico: "historico.html", senhas: "senhas.html", popup: "popup-senha.html", novaaba: "novaaba.html", configuracoes: "configuracoes.html", favoritos: "favoritos.html" } } },
});
