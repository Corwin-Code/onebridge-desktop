import { cpSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { codeInspectorPlugin } from "code-inspector-plugin";

export default defineConfig(({ command }) => ({
  root: "src",
  plugins: [
    command === "serve" &&
      codeInspectorPlugin({
        bundler: "vite",
      }),
    react(),
    {
      name: "onebridge-window-assets",
      apply: "build" as const,
      writeBundle({ dir }: { dir?: string }) {
        if (!dir) throw new Error("Missing renderer output directory");
        // The full website prototype stays in source for cross-repo parity.
        // The installed window only needs its brand and bundled typefaces.
        for (const asset of ["brand.svg", "fonts"]) {
          cpSync(
            path.resolve(__dirname, "src/public/window", asset),
            path.resolve(dir, "window", asset),
            { recursive: true },
          );
        }
      },
    },
  ].filter(Boolean),
  base: "./",
  build: {
    outDir: "../dist",
    copyPublicDir: false,
    emptyOutDir: true,
    rollupOptions: {
      // 托盘面板是单独的入口，不加载主界面
      input: {
        main: path.resolve(__dirname, "src/index.html"),
        "tray-panel": path.resolve(__dirname, "src/tray-panel.html"),
      },
    },
  },
  server: {
    port: 3000,
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  envPrefix: ["VITE_", "TAURI_"],
}));
