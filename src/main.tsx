import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { marcarRolagem } from "./rolagem.ts";

marcarRolagem();

// Sem StrictMode: o efeito duplo dele abriria duas abas iniciais
createRoot(document.getElementById("root")!).render(<App />);
