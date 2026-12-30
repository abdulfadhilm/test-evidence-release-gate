import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { tmpdir } from "node:os";
import TestEvidenceReleaseGateReporter from "../../packages/playwright-reporter/index.mjs";
import { validateTestRun } from "../../packages/schema/validate.mjs";

test("Playwright reporter writes schema 2.1 evidence with provenance and all retry attempts", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "test-evidence-release-gate-reporter-"));
  const outputFile = path.join(directory, "test-evidence-release-gate-results.json");
  const testCase = {
    parent: { project: () => ({ name: "chromium" }) },
    location: { file: path.join(directory, "tests", "account.spec.ts") },
    titlePath: () => ["account", "loads profile"]
  };
  const previousGithubActions = process.env.GITHUB_ACTIONS;
  process.env.GITHUB_ACTIONS = "false";

  try {
    const reporter = new TestEvidenceReleaseGateReporter({ outputFile });
    reporter.onBegin({}, { allTests: () => [testCase] });
    reporter.onTestEnd(testCase, {
      retry: 0,
      status: "failed",
      duration: 100,
      error: { message: "Temporary connection failure" }
    });
    reporter.onTestEnd(testCase, {
      retry: 1,
      status: "passed",
      duration: 150
    });

    const result = await reporter.onEnd({ status: "passed" });
    assert.equal(result, undefined);

    const run = JSON.parse(await readFile(outputFile, "utf8"));
    const validation = validateTestRun(run);
    assert.equal(validation.valid, true);
    assert.equal(run.schemaVersion, "2.1");
    assert.equal(run.provenance.provider, "local");
    assert.equal(run.results.length, 1);
    assert.equal(run.results[0].status, "passed");
    assert.equal(run.results[0].retry, 1);
    assert.equal(run.results[0].durationMs, 250);
    assert.deepEqual(run.results[0].attempts.map(attempt => attempt.status), ["failed", "passed"]);
  } finally {
    if (previousGithubActions === undefined) {
      delete process.env.GITHUB_ACTIONS;
    } else {
      process.env.GITHUB_ACTIONS = previousGithubActions;
    }
    await rm(directory, { recursive: true, force: true });
  }
});


test("normalizes skipped, timed-out and interrupted reporter outcomes", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "test-evidence-release-gate-reporter-status-"));
  const outputFile = path.join(directory, "test-evidence-release-gate-results.json");
  const makeTest = (name) => ({
    parent: { project: () => ({ name: "firefox" }) },
    location: { file: path.join(directory, "tests", "status.spec.ts") },
    titlePath: () => ["status", name]
  });
  const skippedTest = makeTest("is skipped");
  const timedOutTest = makeTest("times out");
  const interruptedTest = makeTest("is interrupted");
  const reporter = new TestEvidenceReleaseGateReporter({ outputFile });

  try {
    reporter.onBegin({}, {
      allTests: () => [skippedTest, timedOutTest, interruptedTest]
    });
    reporter.onTestEnd(skippedTest, {
      retry: 0,
      status: "skipped",
      duration: 0
    });
    reporter.onTestEnd(timedOutTest, {
      retry: 0,
      status: "timedOut",
      duration: 5000,
      error: { message: "x".repeat(5000) }
    });
    reporter.onTestEnd(interruptedTest, {
      retry: 0,
      status: "interrupted",
      duration: 0
    });

    await reporter.onEnd({ status: "timedout" });
    const run = JSON.parse(await readFile(outputFile, "utf8"));

    assert.equal(run.status, "timedOut");
    assert.deepEqual(
      run.results.map((result) => result.status),
      ["skipped", "timedOut", "interrupted"]
    );
    assert.equal(run.results[1].errorMessage.length, 4096);
    assert.equal(validateTestRun(run).valid, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
