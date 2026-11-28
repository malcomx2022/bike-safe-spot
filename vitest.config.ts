import { defineConfig } from "vitest/config";
import path from "path";

// Fuseau figé pour que les dates formatées (fr-FR) ne dépendent pas du poste (Q-6).
// Posé avant le lancement des workers, qui héritent de l'environnement.
process.env.TZ = "UTC";

// Unit/component tests (jsdom). End-to-end tests live in e2e/ and run under Playwright
// (`npm run test:e2e`), so they are excluded here.
export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["e2e/**", "node_modules/**"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
