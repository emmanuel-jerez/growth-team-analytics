import { defineConfig, globalIgnores } from "eslint/config";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import projectRules from "./eslint-rules/index.js";

const eslintConfig = defineConfig([
  {
    plugins: { js },
    extends: ["js/recommended"],
  },
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    plugins: {
      local: projectRules,
    },
    rules: {
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "local/react-hooks-prefix": "error",
      "local/require-clsx": "error",
      "local/require-react-types-prefix": "error",
    },
  },
  {
    files: ["app/**/*.{ts,tsx}"],
    rules: {
      "local/require-standalone-return-type": "error",
      "local/server-only-db-imports": "error",
    },
  },
  {
    // Plain-JS scripts run on Node, which provides the web-standard globals.
    // TypeScript files get these from lib.dom/undici typings instead, and
    // typescript-eslint disables no-undef for them.
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: { fetch: "readonly", URLSearchParams: "readonly" },
    },
  },
  {
    files: ["eslint-rules/**", "eslint.config.mjs", "postcss.config.mjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  globalIgnores([".react-router/**", "build/**"]),
  eslintConfigPrettier,
]);

export default eslintConfig;
