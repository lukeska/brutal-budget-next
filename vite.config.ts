import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: "./src/client/routes",
      generatedRouteTree: "./src/client/routeTree.gen.ts",
    }),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["icons/apple-touch-icon.png", "icons/favicon.svg"],
      manifest: {
        name: "Brutal Budget",
        short_name: "Budget",
        description: "Every expense, typed by hand. A household budget for two.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#fbfbfe",
        theme_color: "#6d4ae4",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // App shell only: hashed assets and the SPA entry. Data always comes from the network.
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,ico,wasm}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
      },
    }),
    // Local app development uses simulated bindings. Exercise Workers AI on a test deployment.
    cloudflare({ viteEnvironment: { name: "worker" }, remoteBindings: false }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src/client"),
      "@client": "/src/client",
      "@shared": "/src/shared",
    },
  },
  environments: {
    worker: { build: { sourcemap: true } },
  },
});
