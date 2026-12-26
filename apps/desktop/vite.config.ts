import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** What the main window loads before anything shows, in gzipped kB. The Studio's
 *  viewers, 3D and the beat maker load when they're opened; an import that pulls
 *  one of them into the start fails the build here. */
const START_LIMIT = 240;
const startLimit = (): Plugin => ({
  name: "start-limit",
  apply: "build",
  generateBundle(_, bundle) {
    const seen = new Set<string>();
    const add = (file: string) => {
      const c = bundle[file];
      if (seen.has(file) || c?.type !== "chunk") return;
      seen.add(file);
      c.imports.forEach(add);
    };
    for (const c of Object.values(bundle)) if (c.type === "chunk" && c.isEntry && c.name === "main") add(c.fileName);
    const kb = [...seen].reduce((n, f) => n + gzipSync((bundle[f] as { code: string }).code).length, 0) / 1000;
    if (!seen.size || kb > START_LIMIT) this.error(`The main window loads ${kb.toFixed(1)} kB at start, over its limit of ${START_LIMIT}. Load the new part with lazy() or import().`);
    this.info(`start: ${kb.toFixed(1)} of ${START_LIMIT} kB`);
  },
});

// Tauri expects a fixed port and no browser auto-open.
export default defineConfig({
  plugins: [react(), tailwindcss(), startLimit()],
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
