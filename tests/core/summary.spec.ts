import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { summarizeRun } from "../../packages/core/summary.js";
import { createTestRun } from "./fixture.js";

describe("Test-run summary", () => {
  it("calculates status totals and pass rate", () => {
    const run = createTestRun();

    run.results.push({
      testId: "test-failed",
      title: "fails intentionally",
      file: "tests/example.spec.ts",
      project: "chromium",
      status: "failed",
      durationMs: 500,
      retry: 0
    });

    const summary = summarizeRun(run);

    assert.equal(summary.total, 3);
    assert.equal(summary.passed, 2);
    assert.equal(summary.failed, 1);
    assert.equal(summary.passRate, 66.67);
    assert.equal(summary.durationMs, 3900);
  });

  it("handles empty runs", () => {
    const summary = summarizeRun(
      createTestRun({ results: [] })
    );

    assert.equal(summary.total, 0);
    assert.equal(summary.passRate, 0);
  });
});
