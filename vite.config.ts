import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import pkg from "./package.json";

export default defineConfig(({ mode }) => ({
  base: process.env.VITE_BASE ?? "/",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  plugins: [
    react(),
    // dist/versao.txt: o server.mjs confere na subida se o dist commitado é da mesma versão do package.json
    { name: "versao-dist", generateBundle() { this.emitFile({ type: "asset", fileName: "versao.txt", source: pkg.version + "\n" }); } },
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      disable: mode === "demo",
      includeAssets: ["icons/*.png", "icons/*.svg"],
      manifest: {
        id: "/",
        name: "Técnica Engenharia — Gestão de Obras",
        short_name: "Técnica",
        description: "Gestão de obras, RDO, orçamentos, laudos e vistorias da Técnica Engenharia.",
        lang: "pt-BR",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        theme_color: "#09090B",
        background_color: "#09090B",
        categories: ["business", "productivity"],
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "Novo RDO", url: "/obras?acao=rdo", icons: [{ src: "icons/icon-192.png", sizes: "192x192" }] },
          { name: "Agenda", url: "/agenda", icons: [{ src: "icons/icon-192.png", sizes: "192x192" }] },
        ],
      },
      workbox: {
        // Só assets versionados vão para o cache. Dados (/api) sempre da rede.
        globPatterns: ["**/*.{js,css,html,woff2,png,svg}"],
        globIgnores: ["config.js"], // config de runtime nunca vai para o cache
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/health/, /^\/version\.json/, /^\/config\.js/],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [],
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 900,
    reportCompressedSize: false, // o cálculo de gzip no fim do build gasta memória e tempo à toa no servidor
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          charts: ["recharts"],
          pdf: ["jspdf", "jspdf-autotable"],
        },
      },
    },
  },
}));
