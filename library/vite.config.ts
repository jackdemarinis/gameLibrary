import { resolve } from "node:path";
import { defineConfig } from "vite";

// The site shell: home page, account page, icons, manifest and service worker. Builds to
// ./dist, which scripts/buildAll.py uses as the site root before adding each game's folder.
export default defineConfig({
  base: "./",
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    // The account page talks to the FastAPI server (uvicorn on :8000).
    proxy: { "/api": "http://localhost:8000" },
  },
  build: {
    rollupOptions: {
      input: {
        home: resolve(__dirname, "index.html"),
        account: resolve(__dirname, "account/index.html"),
      },
    },
  },
});
