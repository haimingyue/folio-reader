import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores([
    "node_modules/**",
    ".test/**",
    "dist/**",
    "main.js",
    "tests/**",
    "scripts/**",
    "eslint.config.mjs",
  ]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ["src/native.js"] } },
    },
  },
]);
