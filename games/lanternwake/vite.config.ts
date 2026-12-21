import { defineConfig } from "vite";

// Self-contained game: builds to ./dist, which scripts/buildAll.py copies to /lanternwake/ on the site.
export default defineConfig({
  // Relative asset URLs so the build works from any folder.
  base: "./",
  // Cloud saves go to the FastAPI app at the repo root (uvicorn on :8000).
  server: { host: "0.0.0.0", port: 5175, strictPort: true, proxy: { "/api": "http://localhost:8000" } },
});
