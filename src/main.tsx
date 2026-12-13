import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./styles.css";

// Sem StrictMode: o efeito duplo dele abriria duas abas iniciais
createRoot(document.getElementById("root")!).render(<App />);
