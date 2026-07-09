import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // Heavy libraries (mapbox-gl ~1.6 MB, recharts) are code-split via dynamic
    // imports (lazy Map + lazy route pages), so they never load on first paint.
    // mapbox-gl is inherently large; keep the warning meaningful for the rest.
    chunkSizeWarningLimit: 1700,
  },
}));
