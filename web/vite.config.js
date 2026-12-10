import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base relativa: o painel funciona no GitHub Pages (/J-Afiliados/) e em qualquer outro host.
export default defineConfig({
  plugins: [react()],
  base: "./",
});
