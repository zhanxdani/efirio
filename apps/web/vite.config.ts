/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import type { Plugin } from "vite";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const VENDOR_TYPES: Record<string, string> = {
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
};

/** Dev only: onnxruntime-web imports its wasm glue at runtime (`import(url)`); the dev server rewrites that to
 *  `?import`, which a public file refuses. Serve /vendor/* as plain files, as the production host does. */
function vendorFiles(): Plugin {
  const root = join(__dirname, "public", "vendor");
  return {
    name: "efirio-vendor-files",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (!path.startsWith("/vendor/")) return next();
        const file = normalize(join(root, path.slice("/vendor/".length)));
        if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader("Content-Type", VENDOR_TYPES[extname(file)] ?? "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [
    vendorFiles(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Lefiria",
        short_name: "Lefiria",
        description: "Голосовой помощник для блогеров",
        lang: "ru",
        display: "standalone",
        orientation: "any",
        start_url: "/",
        scope: "/",
        theme_color: "#FFB0C8",
        background_color: "#FFB0C8",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      // The service worker caches the app shell only (SPEC N-3): no runtime caching of API calls.
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // Voice and camera runtimes (tens of MB) load on demand, never into the shell cache.
        globIgnores: ["vendor/**"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/functions\//, /^\/rest\//, /^\/auth\/v1\//, /^\/vendor\//],
        runtimeCaching: [],
      },
    }),
  ],
  server: { host: true, port: 5173 },
  build: { target: "es2020", chunkSizeWarningLimit: 600 },
  // The voice and camera libraries are imported lazily; pre-bundle them up front so the dev server does not
  // discover them mid-session and reload the page. Their wasm comes from /vendor (wasmPaths, FilesetResolver).
  optimizeDeps: { include: ["@ricky0123/vad-web", "@mediapipe/tasks-vision"] },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], exclude: ["e2e/**", "node_modules/**"], setupFiles: ["src/test/setup.ts"], globals: false },
});
