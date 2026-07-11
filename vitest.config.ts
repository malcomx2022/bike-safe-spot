import { defineConfig } from "vitest/config";
import path from "path";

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
