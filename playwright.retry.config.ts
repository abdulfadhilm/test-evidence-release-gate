import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/reporter-integration",
  fullyParallel: false,
  forbidOnly: true,
  retries: 1,
  workers: 1,
  reporter: [
    ["list"],
    ["./packages/playwright-reporter/index.mjs"]
  ],
  outputDir: process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_OUTPUT_DIR ?? "test-results/reporter-integration",
  use: {
    baseURL: `http://127.0.0.1:${process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || "4176"}`,
    trace: "off",
    screenshot: "off",
    video: "off"
  },
  projects: [
    {
      name: "reporter-integration",
      testMatch: "**/*.spec.ts"
    }
  ],
  webServer: {
    command: "node app/server.mjs",
    url: `http://127.0.0.1:${process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || "4176"}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: {
      PORT: process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || "4176",
      HOST: "127.0.0.1",
      TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: "test-evidence-release-gate-test-admin-key",
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: ":memory:"
    }
  }
});