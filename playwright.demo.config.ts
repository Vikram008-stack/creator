import { defineConfig } from "@playwright/test";

// Records the captioned demo video (docs/demo/glowleaf-demo.webm). TEST MODE, in-memory database,
// mock email + mock Gemini: nothing real is sent. Run: npm run build && npx playwright test -c playwright.demo.config.ts
export default defineConfig({
  testDir: "tests/demo",
  outputDir: "test-results/demo-run",
  timeout: 1_200_000,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3402",
    channel: "chrome",
    viewport: { width: 1280, height: 800 },
    video: "off",
    launchOptions: { slowMo: 0 },
  },
  webServer: {
    command: "npx next start --port 3402",
    url: "http://localhost:3402/dashboard",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      APP_MODE: "test",
      AI_PROVIDER: "mock",
      PGLITE_MEMORY: "1",
      DATABASE_URL: "",
      RESEND_API_KEY: "",
      GEMINI_API_KEY: "",
      GOOGLE_CLIENT_ID: "",
      ALLOW_INSECURE_COOKIE: "1",
      DEFAULT_MANAGER_EMAIL: "manager@glowleaf.test",
      OPEN_ACCESS: "true",
    },
  },
});
