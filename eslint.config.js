import js from "@eslint/js";
import nextVitals from "eslint-config-next/core-web-vitals";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/node_modules/",
    "**/.next/",
    "**/.turbo/",
    "**/dist/",
    "**/coverage/",
    "**/playwright-report/",
    "**/test-results/",
    "**/next-env.d.ts",
    "packages/db/migrations/",
    // Worktrees de las sesiones en paralelo (ADR 0012): cada uno se revisa desde su carpeta.
    ".claude/worktrees/",
  ]),
  js.configs.recommended,
  {
    files: ["apps/erp/**/*.{ts,tsx,js,mjs}"],
    extends: [nextVitals],
    settings: { next: { rootDir: "apps/erp" } },
  },
  {
    // Va después de Next para que el parser de typescript-eslint (con tipos) quede activo.
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      // Regla de oro 2: dinero nunca en float.
      "no-restricted-globals": [
        "error",
        { name: "parseFloat", message: "No uses parseFloat: el dinero usa aritmética decimal." },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Number",
          property: "parseFloat",
          message: "No uses Number.parseFloat: el dinero usa aritmética decimal (core/dinero).",
        },
      ],
    },
  },
  {
    // Regla de oro 1: las apps no tocan la base de datos directamente; pasan por @aspire/core.
    files: ["apps/erp/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["@aspire/db", "@aspire/db/*"], message: "Usa @aspire/core." }] },
      ],
    },
  },
  {
    // Las e2e del pedido web crean el pedido con el rol de la API y lo pagan con el de la app,
    // como en producción: solo cambian de conexión (`cerrarDb`, `leerUrlApi`); no leen tablas.
    files: ["apps/erp/e2e/pedido-web.ts"],
    rules: { "no-restricted-imports": "off" },
  },
]);
