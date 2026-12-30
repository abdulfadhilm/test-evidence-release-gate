import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { compareRuns } from "../../packages/core/comparison.js";
import { createTestRun } from "./fixture.js";

describe("Run comparison", () => {
  it("identifies new failures and recovered tests", () => {
    const baseline = createTestRun({
      runId: "run-before",
      results: [
        {
          testId: "login",
          title: "Login",
          file: "login.spec.ts",
          project: "chromium",
          status: "passed",
          durationMs: 100,
          retry: 0
        },
        {
          testId: "checkout",
          title: "Checkout",
          file: "checkout.spec.ts",
          project: "chromium",
          status: "failed",
          durationMs: 200,
          retry: 0
        }
      ]
    });

    const current = createTestRun({
      runId: "run-after",
      results: [
        {
          testId: "login",
          title: "Login",
          file: "login.spec.ts",
          project: "chromium",
          status: "failed",
          durationMs: 120,
          retry: 0
        },
        {
          testId: "checkout",
          title: "Checkout",
          file: "checkout.spec.ts",
          project: "chromium",
          status: "passed",
          durationMs: 190,
          retry: 0
        }
      ]
    });

    const comparison = compareRuns(baseline, current);

    assert.equal(comparison.newFailures.length, 1);
    assert.equal(comparison.newFailures[0].testId, "login");
    assert.equal(comparison.recovered.length, 1);
    assert.equal(comparison.recovered[0].testId, "checkout");
  });

  it("rejects comparisons across different projects", () => {
    const baseline = createTestRun();

    const current = createTestRun({
      projectId: "another-project"
    });

    assert.throws(
      () => compareRuns(baseline, current),
      /different projects/
    );
  });

  it("rejects comparisons across different branches", () => {
    const baseline = createTestRun({
      branch: "main"
    });

    const current = createTestRun({
      branch: "feature/checkout"
    });

    assert.throws(
      () => compareRuns(baseline, current),
      /different branches/
    );
  });
});
