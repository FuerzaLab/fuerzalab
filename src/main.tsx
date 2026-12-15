import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/global.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Service worker (public/sw.js): permite instalar la app como ícono y usarla
// sin conexión. Solo en la versión publicada; en "npm run dev" no se
// registra, para no interferir mientras se programa.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      // Modo sin conexión: que guarde (o actualice) la copia de la app publicada.
      .then((reg) => reg.active?.postMessage({ type: "precache" }))
      .catch(() => {
        /* si el navegador no lo permite, la app funciona igual (solo con conexión) */
      });
  });
}
