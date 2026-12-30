import type { TestRun } from "../../packages/schema/types.js";

export function createTestRun(
  overrides: Partial<TestRun> = {}
): TestRun {
  return {
    schemaVersion: "2.0",
    status: "passed",
    runId: "run-current",
    projectId: "project-demo",
    commitSha: "abcdef123456",
    branch: "main",
    startedAt: "2026-12-24T09:00:00.000Z",
    completedAt: "2026-12-24T09:01:00.000Z",
    results: [
      {
        testId: "test-login",
        title: "allows a valid login",
        file: "tests/login.spec.ts",
        project: "chromium",
        status: "passed",
        durationMs: 1200,
        retry: 0
      },
      {
        testId: "test-checkout",
        title: "completes checkout",
        file: "tests/checkout.spec.ts",
        project: "chromium",
        status: "passed",
        durationMs: 2200,
        retry: 0
      }
    ],
    ...overrides
  };
}
