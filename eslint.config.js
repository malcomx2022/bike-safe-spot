import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "playwright-report", "test-results", "server"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": "off",
      // The API contract is intentionally dynamic (snake_case JSON), so `any`
      // is pervasive; keep it visible as a warning rather than a hard error.
      "@typescript-eslint/no-explicit-any": "warn",
      // Config files (tailwind, etc.) legitimately use require().
      "@typescript-eslint/no-require-imports": "off",
      // shadcn/ui generated components use empty extending interfaces.
      "@typescript-eslint/no-empty-object-type": "off",
    },
  },
  {
    // shadcn/ui generated components colocate a component with its variant helpers
    // (e.g. buttonVariants), and hooks colocate a provider with its hook. Both are
    // intentional patterns that trip react-refresh's single-export rule.
    files: ["src/components/ui/**/*.{ts,tsx}", "src/hooks/**/*.{ts,tsx}"],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },
  {
    // Node-run files: tests and build config (not browser code).
    files: ["e2e/**/*.ts", "**/*.config.ts", "playwright.config.ts"],
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
