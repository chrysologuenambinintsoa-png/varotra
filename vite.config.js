/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
// https://vitejs.dev/config/
export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: { "@": path.resolve(__dirname, "src") }
    },
    // Configuration requise par Tauri v2
    clearScreen: false,
    server: {
        port: 1420,
        strictPort: true,
        watch: { ignored: ["**/src-tauri/**", "**/varotra-core/**", "**/target/**"] }
    },
    envPrefix: ["VITE_", "TAURI_"],
    build: {
        target: "chrome105",
        minify: "esbuild",
        sourcemap: false,
        chunkSizeWarningLimit: 1500
    },
    test: {
        globals: true,
        environment: "node"
    }
});
