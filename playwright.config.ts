import { defineConfig } from "@playwright/test";

// E2E runs against the production build (`npm run build` first) in TEST MODE with an
// in-memory database, so nothing touches real data or sends real email. Uses installed Chrome.
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results/playwright-artifacts",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "test-results/playwright-results.json" }]],
  use: { baseURL: "http://localhost:3401", channel: "chrome", trace: "off", viewport: { width: 1440, height: 900 } },
  webServer: {
    command: "npx next start --port 3401",
    url: "http://localhost:3401/login",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      APP_MODE: "test",
      AI_PROVIDER: "mock",
      PGLITE_MEMORY: "1",
      DATABASE_URL: "",
      RESEND_API_KEY: "",
      GEMINI_API_KEY: "",
      ALLOW_INSECURE_COOKIE: "1",
      DEFAULT_MANAGER_EMAIL: "manager@glowleaf.test",
      OPEN_ACCESS: "false",
    },
  },
});
