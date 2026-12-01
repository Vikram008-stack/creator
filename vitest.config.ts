import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
      "server-only": path.resolve(__dirname, "tests/support/server-only-stub.ts"),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts", "tests/rubric/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: { APP_MODE: "test", AI_PROVIDER: "mock", DATABASE_URL: "", PGLITE_MEMORY: "1", SESSION_SECRET: "test-session-secret-at-least-32-chars!!", CRON_SECRET: "test-cron-secret", RESEND_API_KEY: "", GEMINI_API_KEY: "" },
    reporters: ["default", "json"],
    outputFile: { json: "test-results/vitest-results.json" },
  },
});
