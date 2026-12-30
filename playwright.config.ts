import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [
    ["list"],
    ["./packages/playwright-reporter/index.mjs", {
      outputFile: "test-evidence-release-gate-results.json"
    }]
  ],
  use: {
    baseURL: `http://127.0.0.1:${process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || "4173"}`
  },
  webServer: {
    command: "node app/server.mjs",
    url: `http://127.0.0.1:${process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || "4173"}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: {
      PORT: process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || "4173",
      HOST: "127.0.0.1",
      TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: "test-evidence-release-gate-test-admin-key",
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: ":memory:",
      NODE_ENV: "test",
      TEST_EVIDENCE_RELEASE_GATE_ENABLE_SAMPLE_API: "true"
    }
  },
  projects: [
    {
      name: "api",
      testMatch: "**/api/**/*.spec.ts"
    }
  ]
});