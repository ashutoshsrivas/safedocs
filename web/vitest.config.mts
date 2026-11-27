import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      APP_URL: "https://verify.example.edu",
      DATABASE_URL: "postgres://localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-test-session-secret",
      STORAGE_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      HASH_PEPPER: "test-pepper-test-pepper-test-pepper-0000",
      LEDGER_DRIVER: "dev",
    },
  },
});
