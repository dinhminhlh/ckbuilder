import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dev server forwards /api to the game API on loopback. `npm run build:web` writes web/dist, which the API serves.
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": { target: "http://127.0.0.1:3010", changeOrigin: false } } },
  build: { outDir: "dist", emptyOutDir: true },
});
