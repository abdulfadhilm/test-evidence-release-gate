import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const report = JSON.parse(
  await readFile("test-evidence-release-gate-results.json", "utf8")
);

assert.equal(report.status, "passed");
const retryResults = report.results.filter(
  ({ title }) => /Test Evidence Release Gate preserves failed retry evidence/.test(title)
);

assert.equal(retryResults.length, 1);

const [result] = retryResults;

assert.match(result.title, /Test Evidence Release Gate preserves failed retry evidence/);
assert.equal(result.status, "passed");
assert.equal(result.retry, 1);

assert.deepEqual(
  result.attempts.map(({ retry, status }) => ({ retry, status })),
  [
    { retry: 0, status: "failed" },
    { retry: 1, status: "passed" }
  ]
);

console.log("Retry evidence verified.");
console.log("Attempt 0: failed intentionally.");
console.log("Attempt 1: passed.");
console.log("Final test result: passed.");
console.log("Playwright classification: flaky (expected for a recovered retry).");