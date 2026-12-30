import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateReleasePolicy, normalizeReleasePolicy } from "../../packages/core/policy.js";
import { createTestRun } from "./fixture.js";

const policy = {
  failOnTestFailure: true,
  failOnNewFailures: true,
  minimumPassRate: 95,
  requiredProjects: ["chromium"]
};

describe("Release policy evaluation", () => {
  it("passes a healthy run", () => {
    const result = evaluateReleasePolicy(
      createTestRun(),
      policy
    );

    assert.equal(result.outcome, "pass");
  });

  it("fails a run containing failed tests", () => {
    const run = createTestRun();

    run.results[0].status = "failed";

    const result = evaluateReleasePolicy(run, policy);

    assert.equal(result.outcome, "fail");
    assert.ok(result.reasons.length > 0);
  });

  it("fails when new failures are present", () => {
    const result = evaluateReleasePolicy(
      createTestRun(),
      policy,
      2
    );

    assert.equal(result.outcome, "fail");
  });

  it("returns inconclusive when required projects are missing", () => {
    const result = evaluateReleasePolicy(
      createTestRun(),
      {
        ...policy,
        requiredProjects: ["chromium", "firefox"]
      }
    );

    assert.equal(result.outcome, "inconclusive");
  });
  it("returns inconclusive when a required project has only skipped or interrupted tests", () => {
    for (const status of ["skipped", "interrupted"] as const) {
      const run = createTestRun();

      run.results[0].project = "chromium";
      run.results[0].status = status;
      run.results[1].project = "firefox";
      run.results[1].status = "passed";

      const result = evaluateReleasePolicy(
        run,
        { ...policy, requiredProjects: ["chromium"] }
      );

      assert.equal(result.outcome, "inconclusive");
      assert.ok(
        result.reasons.some((reason) => reason.includes("chromium"))
      );
    }
  });


  it("returns inconclusive for empty runs", () => {
    const result = evaluateReleasePolicy(
      createTestRun({ results: [] }),
      policy
    );

    assert.equal(result.outcome, "inconclusive");
  });


  it("returns inconclusive when every test is skipped", () => {
    const run = createTestRun();
    run.results.forEach((result) => {
      result.status = "skipped";
    });

    const result = evaluateReleasePolicy(run, policy);

    assert.equal(result.outcome, "inconclusive");
    assert.ok(result.reasons.some((reason) => reason.includes("No tests completed execution")));
  });

  it("returns inconclusive when test execution is interrupted", () => {
    const run = createTestRun();
    run.results[0].status = "interrupted";

    const result = evaluateReleasePolicy(run, policy);

    assert.equal(result.outcome, "inconclusive");
    assert.ok(result.reasons.some((reason) => reason.includes("interrupted")));
  });

  it("does not treat skipped tests as executed tests in the pass rate", () => {
    const run = createTestRun();
    run.results[0].status = "passed";
    run.results[1].status = "skipped";

    const result = evaluateReleasePolicy(
      run,
      { ...policy, minimumPassRate: 100 }
    );

    assert.equal(result.outcome, "pass");
  });
  it("rejects an invalid pass-rate threshold", () => {
    assert.throws(
      () => evaluateReleasePolicy(
        createTestRun(),
        { ...policy, minimumPassRate: 120 }
      ),
      /between 0 and 100/
    );
  });
});


describe("Release policy normalization", () => {
  it("applies safe defaults to an omitted or partial policy", () => {
    assert.deepEqual(normalizeReleasePolicy(), {
      failOnTestFailure: true,
      failOnNewFailures: false,
      minimumPassRate: 0,
      requiredProjects: []
    });

    assert.deepEqual(normalizeReleasePolicy({ minimumPassRate: 90 }), {
      failOnTestFailure: true,
      failOnNewFailures: false,
      minimumPassRate: 90,
      requiredProjects: []
    });
  });

  it("trims required project names consistently", () => {
    assert.deepEqual(
      normalizeReleasePolicy({ requiredProjects: [" chromium ", "firefox"] }).requiredProjects,
      ["chromium", "firefox"]
    );
  });

  it("rejects duplicate required projects after trimming", () => {
    assert.throws(
      () => normalizeReleasePolicy({ requiredProjects: ["chromium", " chromium "] }),
      /must not contain duplicates/
    );
  });

  it("rejects more than twenty required projects", () => {
    assert.throws(
      () => normalizeReleasePolicy({
        requiredProjects: Array.from({ length: 21 }, (_, index) => `project-${index}`)
      }),
      /at most 20/
    );
  });
});
