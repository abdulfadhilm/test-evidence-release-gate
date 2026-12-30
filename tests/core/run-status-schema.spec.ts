import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { validateTestRun } from "../../packages/schema/index.js";
import { createTestRun } from "./fixture.js";

describe("Test Evidence Release Gate run status schema", () => {
  for (const status of ["passed", "failed", "timedOut", "interrupted"] as const) {
    it(`accepts run status ${status}`, () => {
      const result = validateTestRun(createTestRun({ status }));
      assert.equal(result.valid, true);
    });
  }

  it("rejects an unsupported run status", () => {
    const result = validateTestRun(
      createTestRun({ status: "unknown" as never })
    );

    assert.equal(result.valid, false);
    assert.ok(result.issues.some((issue) => issue.path === "status"));
  });

  it("rejects a run without an overall status", () => {
    const run = createTestRun();
    delete (run as Partial<typeof run>).status;

    const result = validateTestRun(run);

    assert.equal(result.valid, false);
  });
});