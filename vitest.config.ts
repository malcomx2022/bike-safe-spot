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
    // Le premier test de chaque fichier paie le démarrage de jsdom, Radix et user-event :
    // jusqu'à ~6 s sur un poste chargé, au-delà des 5 s par défaut (Q-7). Le backend
    // fixe déjà 30 s.
    testTimeout: 15000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
