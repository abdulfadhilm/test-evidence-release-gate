import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTestRun } from "./fixture.js";
import { evaluateReleasePolicy } from "../../packages/core/policy.js";

const policy = {
  failOnTestFailure: true,
  failOnNewFailures: false,
  minimumPassRate: 0,
  requiredProjects: []
};

describe("Test Evidence Release Gate run-level status", () => {
  it("passes a completed successful run", () => {
    const result = evaluateReleasePolicy(
      createTestRun({ status: "passed" }),
      policy
    );

    assert.equal(result.outcome, "pass");
  });

  it("does not pass an interrupted run", () => {
    const result = evaluateReleasePolicy(
      createTestRun({ status: "interrupted" }),
      policy
    );

    assert.equal(result.outcome, "inconclusive");
  });

  it("does not pass a timed-out run", () => {
    const result = evaluateReleasePolicy(
      createTestRun({ status: "timedOut" }),
      policy
    );

    assert.equal(result.outcome, "inconclusive");
  });

  it("fails a completed run with recorded test failures", () => {
    const run = createTestRun({ status: "failed" });
    run.results[0].status = "failed";

    const result = evaluateReleasePolicy(run, policy);

    assert.equal(result.outcome, "fail");
  });

  it("marks an unexplained failed run inconclusive", () => {
    const result = evaluateReleasePolicy(
      createTestRun({ status: "failed" }),
      policy
    );

    assert.equal(result.outcome, "inconclusive");
  });

  it("keeps an empty successful run inconclusive", () => {
    const result = evaluateReleasePolicy(
      createTestRun({ status: "passed", results: [] }),
      policy
    );

    assert.equal(result.outcome, "inconclusive");
  });
});