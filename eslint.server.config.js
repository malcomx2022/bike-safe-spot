// Lot P : lint du serveur (server/) avec les outils déjà installés à la racine — aucune
// dépendance ajoutée au serveur. Règles TypeScript recommandées, environnement Node.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["server/dist/**", "server/node_modules/**", "server/uploads/**"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["server/**/*.ts"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.node },
    },
    rules: {
      // Contrat d'API snake_case sérialisé à la main (serializers.ts) : `any` y est voulu.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      // Les logs passent par `logger.ts` (JSON structuré) : pas de console.log oublié.
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    // Script en ligne de commande : il rend compte de son travail sur la sortie standard.
    files: ["server/prisma/seed.ts"],
    rules: { "no-console": "off" },
  },
);
