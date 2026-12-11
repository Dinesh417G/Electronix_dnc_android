import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// ElectronIx Cloud web app. In development Vite serves the app and proxies the
// API to a local ex-api (default EX_API_ADDR 127.0.0.1:8780), so the browser sees
// one origin and no CORS is needed. In production ex-api serves the built app
// itself (EX_WEB_DIST), so the same relative /api paths keep working.
const api = process.env.EX_API_URL || "http://127.0.0.1:8780";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      "/api": api,
      "/healthz": api,
    },
  },
});
