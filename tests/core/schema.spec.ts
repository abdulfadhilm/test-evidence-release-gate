import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateTestRun } from "../../packages/schema/index.js";
import { createTestRun } from "./fixture.js";

describe("Test Evidence Release Gate result schema", () => {
  it("accepts a valid test run", () => {
    const result = validateTestRun(createTestRun());

    assert.equal(result.valid, true);

    if (result.valid) {
      assert.equal(result.data.results.length, 2);
      assert.equal(result.data.schemaVersion, "2.0");
    }
  });

  it("rejects a non-object payload", () => {
    const result = validateTestRun(null);

    assert.equal(result.valid, false);
  });

  it("rejects an unsupported schema version", () => {
    const result = validateTestRun(
      createTestRun({ schemaVersion: "3.0" })
    );

    assert.equal(result.valid, false);
  });

  it("rejects duplicate test identifiers", () => {
    const run = createTestRun();

    run.results[1].testId = run.results[0].testId;

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
    assert.ok(result.issues.some((issue) =>
      issue.message.includes("unique")
    ));
  });

  it("rejects completion before start", () => {
    const result = validateTestRun(
      createTestRun({
        completedAt: "2026-12-24T08:00:00.000Z"
      })
    );

    assert.equal(result.valid, false);
  });

  it("rejects an invalid test status", () => {
    const run = createTestRun();

    run.results[0].status = "unknown" as never;

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
  });

  it("rejects negative durations", () => {
    const run = createTestRun();

    run.results[0].durationMs = -1;

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
  });

  it("rejects durations greater than one year", () => {
    const run = createTestRun();
    run.results[0].durationMs = Number.MAX_VALUE;

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
    assert.ok(result.issues.some((issue) =>
      issue.path.endsWith("durationMs")
    ));
  });

  it("rejects excessive retry-attempt durations", () => {
    const run = createTestRun();
    run.results[0].attempts = [
      {
        retry: 0,
        status: "passed",
        durationMs: Number.MAX_VALUE
      }
    ];

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
  });

  it("accepts retry attempts and preserves their evidence", () => {
    const run = createTestRun();

    run.results[0].status = "passed";
    run.results[0].retry = 1;
    run.results[0].attempts = [
      {
        retry: 0,
        status: "failed",
        durationMs: 100,
        errorMessage: "Initial attempt failed."
      },
      {
        retry: 1,
        status: "passed",
        durationMs: 120
      }
    ];

    const result = validateTestRun(run);

    assert.equal(result.valid, true);

    if (result.valid) {
      assert.equal(result.data.results[0].attempts?.length, 2);
      assert.equal(result.data.results[0].attempts?.[0].status, "failed");
      assert.equal(result.data.results[0].status, "passed");
    }
  });

  it("rejects attempts when the final attempt status differs from the result", () => {
    const run = createTestRun();

    run.results[0].attempts = [
      {
        retry: 0,
        status: "failed",
        durationMs: 100
      }
    ];

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
    assert.ok(result.issues.some((issue) => issue.message.includes("Final attempt status")));
  });

  it("rejects duplicate retry numbers", () => {
    const run = createTestRun();

    run.results[0].status = "passed";
    run.results[0].retry = 1;
    run.results[0].attempts = [
      {
        retry: 1,
        status: "failed",
        durationMs: 100
      },
      {
        retry: 1,
        status: "passed",
        durationMs: 120
      }
    ];

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
    assert.ok(result.issues.some((issue) => issue.message.includes("unique")));
  });
  it("rejects non-consecutive retry numbers", () => {
    const run = createTestRun();

    run.results[0].status = "passed";
    run.results[0].retry = 2;
    run.results[0].attempts = [
      {
        retry: 0,
        status: "failed",
        durationMs: 100
      },
      {
        retry: 2,
        status: "passed",
        durationMs: 120
      }
    ];

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
    assert.ok(result.issues.some((issue) =>
      issue.message.includes("consecutive")
    ));
  });
  it("rejects excessive result counts", () => {
    const run = createTestRun({
      results: Array.from({ length: 10001 }, (_, index) => ({
        testId: `test-${index}`,
        title: "Test",
        file: "test.spec.ts",
        project: "chromium",
        status: "passed" as const,
        durationMs: 100,
        retry: 0
      }))
    });

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
  });
});
