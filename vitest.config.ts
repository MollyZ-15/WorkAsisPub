import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, ".") },
  },
  test: {
    environment: "node",
    // Windows runners pay more for filesystem/SQLite and native worker startup.
    // Keep all assertions and suites; cap competing workers and give I/O bounded headroom.
    ...(process.platform === "win32" ? { maxWorkers: 4, testTimeout: 30_000, hookTimeout: 30_000 } : {}),
    // Auth.js imports Next's extensionless subpaths; resolve them through Vite.
    server: { deps: { inline: ["next-auth"] } },
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
  },
});
