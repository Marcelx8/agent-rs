import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Tauri expects a fixed port and no browser auto-open.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // The in-app guide reads docs/GUIDE.md from the repository root.
  server: { port: 1430, strictPort: true, fs: { allow: ["../.."] } },
  // The companion orb has its own small page, so the main app never loads in it.
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { main: "index.html", companion: "companion.html" } },
  },
});
