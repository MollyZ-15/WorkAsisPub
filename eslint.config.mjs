import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  globalIgnores([
    ".next/**", ".next-old/**", "next-env.d.ts", "node_modules/**",
    "data/**", "vault/**", "output/**", "server/ignis/**",
    ".codex-finalizer/**", ".docx-build/**", ".pptx-build/**",
    ".playwright-mcp/**", "workasis-sharing-pack/**",
  ]),
]);
