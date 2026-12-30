import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const cli = path.join(root, "app", "cli.mjs");

function createRun(overrides = {}) {
  const results = overrides.results ?? [
    {
      testId: "test-one",
      title: "Homepage loads",
      file: "tests/homepage.spec.ts",
      project: "chromium",
      status: "passed",
      durationMs: 120,
      retry: 0
    }
  ];

  return {
    schemaVersion: "2.0",
    status: overrides.status ?? "passed",
    runId: overrides.runId ?? "run-current",
    projectId: overrides.projectId ?? "test-evidence-release-gate-test",
    commitSha: "abc123",
    branch: overrides.branch ?? "main",
    startedAt: "2026-12-25T08:00:00.000Z",
    completedAt: "2026-12-25T08:01:00.000Z",
    results
  };
}

function execute(args, input) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GITHUB_ACTIONS: "false" },
    ...(input === undefined ? {} : { input })
  });
}

describe("Test Evidence Release Gate CLI", () => {
  let directory;

  function writeJson(name, value) {
    const file = path.join(directory, name);
    writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
    return file;
  }

  it("prints the installed project version", () => {
    const result = execute(["--version"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Test Evidence Release Gate \d+\.\d+\.\d+/);
  });

  it("shows focused help for individual commands", () => {
    const result = execute(["summary", "--help"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Summarise the results/);
    assert.match(result.stdout, /Usage: test-evidence-release-gate summary/);
    assert.doesNotMatch(result.stdout, /Usage:\n  test-evidence-release-gate --help/);
  });

  it("supports the short help flag for release checks", () => {
    const result = execute(["check", "-h"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Evaluate evidence against a deterministic release policy/);
    assert.match(result.stdout, /Exit codes: 0 pass/);
  });

  it("accepts a UTF-8 BOM in report JSON files", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = path.join(directory, "report.json");
      writeFileSync(report, `\uFEFF${JSON.stringify(createRun())}`, "utf8");
      const result = execute(["validate", report]);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /valid/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("validates a valid report", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["validate", report]);

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Valid report: run-current/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("prints a report summary", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["summary", report]);

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Tests:\s+1/);
      assert.match(result.stdout, /Passed:\s+1/);
      assert.match(result.stdout, /Pass rate:\s+100%/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("compares a baseline with the current report", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const baseline = createRun({
        runId: "run-baseline"
      });

      const current = createRun({
        runId: "run-current",
        results: [
          {
            testId: "test-one",
            title: "Homepage loads",
            file: "tests/homepage.spec.ts",
            project: "chromium",
            status: "failed",
            durationMs: 150,
            retry: 0,
            errorMessage: "Expected page title"
          }
        ],
        status: "failed"
      });

      const baselineFile = writeJson("baseline.json", baseline);
      const currentFile = writeJson("current.json", current);
      const result = execute(["compare", baselineFile, currentFile]);

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /New failures:\s+1/);
      assert.match(result.stdout, /NEW FAILURE: Homepage loads/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("passes a healthy release check and writes JSON output", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const output = path.join(directory, "result.json");
      const result = execute(["check", report, "--json", output]);

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Release check: PASS/);

      const saved = JSON.parse(readFileSync(output, "utf8"));
      assert.equal(saved.outcome, "pass");
      assert.equal(saved.runId, "run-current");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("fails when the release policy detects a test failure", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun({
        status: "failed",
        results: [
          {
            testId: "test-one",
            title: "Homepage loads",
            file: "tests/homepage.spec.ts",
            project: "chromium",
            status: "failed",
            durationMs: 150,
            retry: 0,
            errorMessage: "Expected page title"
          }
        ]
      }));

      const result = execute(["check", report]);

      assert.equal(result.status, 1);
      assert.match(result.stdout, /Release check: FAIL/);
      assert.match(result.stdout, /failed/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("returns inconclusive when new-failure detection has no baseline", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        failOnNewFailures: true
      });

      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 3);
      assert.match(result.stdout, /Release check: INCONCLUSIVE/);
      assert.match(result.stdout, /no baseline was supplied/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects an invalid report", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("invalid.json", {
        schemaVersion: "99.0",
        status: "unknown"
      });

      const result = execute(["validate", report]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Report validation failed/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("returns inconclusive when a required project is missing", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        requiredProjects: ["firefox"]
      });

      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 3);
      assert.match(result.stdout, /Release check: INCONCLUSIVE/);
      assert.match(result.stdout, /Required test projects lack completed execution evidence/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("returns inconclusive when test execution is interrupted", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun({
        results: [
          {
            testId: "test-one",
            title: "Homepage loads",
            file: "tests/homepage.spec.ts",
            project: "chromium",
            status: "passed",
            durationMs: 120,
            retry: 0
          },
          {
            testId: "test-two",
            title: "Checkout works",
            file: "tests/checkout.spec.ts",
            project: "chromium",
            status: "interrupted",
            durationMs: 50,
            retry: 0
          }
        ]
      }));

      const result = execute(["check", report]);

      assert.equal(result.status, 3);
      assert.match(result.stdout, /Release check: INCONCLUSIVE/);
      assert.match(result.stdout, /interrupted/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("fails when the configured minimum pass rate is not met", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun({
        status: "failed",
        results: [
          {
            testId: "test-one",
            title: "Homepage loads",
            file: "tests/homepage.spec.ts",
            project: "chromium",
            status: "passed",
            durationMs: 120,
            retry: 0
          },
          {
            testId: "test-two",
            title: "Checkout works",
            file: "tests/checkout.spec.ts",
            project: "chromium",
            status: "failed",
            durationMs: 150,
            retry: 0
          }
        ]
      }));

      const policy = writeJson("policy.json", {
        failOnTestFailure: false,
        minimumPassRate: 100
      });

      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 1);
      assert.match(result.stdout, /Release check: FAIL/);
      assert.match(result.stdout, /below the required 100%/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects an invalid policy threshold", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        minimumPassRate: 120
      });

      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /minimumPassRate/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects comparisons between different projects", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const baseline = writeJson("baseline.json", createRun());
      const current = writeJson("current.json", createRun({
        projectId: "another-project"
      }));

      const result = execute(["compare", baseline, current]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /different projects/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects oversized policy JSON before parsing", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = path.join(directory, "oversized-policy.json");

      writeFileSync(policy, " ".repeat(1024 * 1024 + 1), "utf8");

      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /policy exceeds the 1048576 byte limit/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("rejects oversized report JSON before parsing", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = path.join(directory, "oversized-report.json");

      writeFileSync(report, Buffer.alloc(1));
      truncateSync(report, 64 * 1024 * 1024 + 1);

      const result = execute(["validate", report]);

      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /report exceeds the 67108864 byte limit/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("rejects malformed JSON input", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = path.join(directory, "malformed.json");
      writeFileSync(report, '{"schemaVersion":', "utf8");

      const result = execute(["validate", report]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Invalid JSON/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("returns an error for a missing report file", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = path.join(directory, "missing.json");
      const result = execute(["validate", report]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Cannot read report/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("does not overwrite an existing JSON output file", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const output = path.join(directory, "result.json");
      writeFileSync(output, "preserve this file", "utf8");

      const result = execute(["check", report, "--json", output]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /JSON output already exists/);
      assert.equal(readFileSync(output, "utf8"), "preserve this file");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("rejects comparisons between different branches", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const baseline = writeJson("baseline.json", createRun({
        branch: "main"
      }));

      const current = writeJson("current.json", createRun({
        branch: "feature/checkout"
      }));

      const result = execute(["compare", baseline, current]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /different branches/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects release checks against a baseline from another branch", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const baseline = writeJson("baseline.json", createRun({
        branch: "main"
      }));

      const current = writeJson("current.json", createRun({
        branch: "feature/checkout"
      }));

      const policy = writeJson("policy.json", {
        failOnNewFailures: true
      });

      const result = execute([
        "check",
        current,
        "--baseline",
        baseline,
        "--policy",
        policy
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /different branches/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects unknown check options", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["check", report, "--unknown", "value"]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Unknown option/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects check options without file paths", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["check", report, "--policy"]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /requires a file path/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects duplicate check options", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute([
        "check",
        report,
        "--policy",
        "first.json",
        "--policy",
        "second.json"
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /supplied more than once/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects unsupported policy fields", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        failOnTestFailure: true,
        unexpectedSetting: true
      });
      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Unsupported policy field/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects non-boolean policy settings", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        failOnTestFailure: "true"
      });
      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /must be a boolean/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects invalid required project entries", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        requiredProjects: ["chromium", ""]
      });
      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /requiredProjects/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("accepts a UTF-8 BOM in policy JSON files", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = path.join(directory, "policy.json");
      writeFileSync(
        policy,
        `\uFEFF${JSON.stringify({ minimumPassRate: 90 })}`,
        "utf8"
      );
      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects duplicate required project names after trimming", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const policy = writeJson("policy.json", {
        requiredProjects: ["chromium", " chromium "]
      });
      const result = execute(["check", report, "--policy", policy]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /must not contain duplicates/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("imports JUnit XML into a validated Test Evidence Release Gate report", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-junit-"));

    try {
      const input = path.join(directory, "junit.xml");
      const output = path.join(directory, "test-evidence-release-gate-report.json");

      writeFileSync(
        input,
        `<testsuites><testsuite name="API"><testcase classname="Users" name="creates user" time="0.25"/><testcase classname="Users" name="rejects invalid user"><failure message="Expected 400">Expected 400</failure></testcase></testsuite></testsuites>`,
        "utf8"
      );

      const result = execute([
        "import-junit",
        input,
        "--output", output,
        "--project-id", "project-123",
        "--project", "api-tests",
        "--branch", "main",
        "--commit-sha", "abc123",
        "--run-id", "run-junit-001",
        "--started-at", "2026-12-25T10:00:00.000Z",
        "--completed-at", "2026-12-25T10:01:00.000Z"
      ]);

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /JUnit import: SUCCESS/);
      assert.match(result.stdout, /Results:\s+2/);

      const report = JSON.parse(readFileSync(output, "utf8"));
      assert.equal(report.runId, "run-junit-001");
      assert.equal(report.status, "failed");
      assert.equal(report.results.length, 2);
      assert.equal(report.results[0].durationMs, 250);
      assert.equal(report.schemaVersion, "2.1");
      assert.equal(report.provenance.provider, "local");

      const validation = execute(["validate", output]);
      assert.equal(validation.status, 0, validation.stderr);
      assert.match(validation.stdout, /Valid report: run-junit-001/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("requires all explicit JUnit run metadata", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-junit-"));

    try {
      const input = path.join(directory, "junit.xml");
      const output = path.join(directory, "report.json");

      writeFileSync(input, `<testsuite><testcase name="sample"/></testsuite>`, "utf8");

      const result = execute([
        "import-junit",
        input,
        "--output", output
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Missing import-junit option/);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("does not overwrite an existing JUnit report", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-junit-"));

    try {
      const input = path.join(directory, "junit.xml");
      const output = path.join(directory, "report.json");

      writeFileSync(input, `<testsuite><testcase name="sample"/></testsuite>`, "utf8");
      writeFileSync(output, "preserve this file", "utf8");

      const result = execute([
        "import-junit",
        input,
        "--output", output,
        "--project-id", "project-123",
        "--project", "api-tests",
        "--branch", "main",
        "--commit-sha", "abc123",
        "--run-id", "run-junit-002",
        "--started-at", "2026-12-25T10:00:00.000Z",
        "--completed-at", "2026-12-25T10:01:00.000Z"
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Report output already exists/);
      assert.equal(readFileSync(output, "utf8"), "preserve this file");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects malformed JUnit XML without creating a report", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-junit-"));

    try {
      const input = path.join(directory, "junit.xml");
      const output = path.join(directory, "report.json");

      writeFileSync(input, `<testsuite><testcase></testsuite>`, "utf8");

      const result = execute([
        "import-junit",
        input,
        "--output", output,
        "--project-id", "project-123",
        "--project", "api-tests",
        "--branch", "main",
        "--commit-sha", "abc123",
        "--run-id", "run-junit-003",
        "--started-at", "2026-12-25T10:00:00.000Z",
        "--completed-at", "2026-12-25T10:01:00.000Z"
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /Malformed XML/);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes validation output as machine-readable JSON", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const output = path.join(directory, "validation.json");
      const result = execute(["validate", report, "--json", output]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(readFileSync(output, "utf8"));
      assert.equal(saved.valid, true);
      assert.equal(saved.runId, "run-current");
      assert.equal(saved.resultCount, 1);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes summary output as machine-readable JSON", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const output = path.join(directory, "summary.json");
      const result = execute(["summary", report, "--json", output]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(readFileSync(output, "utf8"));
      assert.equal(saved.runId, "run-current");
      assert.equal(saved.total, 1);
      assert.equal(saved.passRate, 100);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("does not overwrite an existing machine-readable output file", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const output = path.join(directory, "summary.json");
      writeFileSync(output, "preserve this file", "utf8");
      const result = execute(["summary", report, "--json", output]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /already exists/);
      assert.equal(readFileSync(output, "utf8"), "preserve this file");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes baseline comparison output as machine-readable JSON", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const baseline = writeJson("baseline.json", createRun({ runId: "baseline" }));
      const current = writeJson("current.json", createRun({
        runId: "current",
        status: "failed",
        results: [{
          testId: "test-one",
          title: "Homepage loads",
          file: "tests/homepage.spec.ts",
          project: "chromium",
          status: "failed",
          durationMs: 120,
          retry: 0,
          errorMessage: "Expected page title"
        }]
      }));
      const output = path.join(directory, "comparison.json");
      const result = execute(["compare", baseline, current, "--json", output]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(readFileSync(output, "utf8"));
      assert.equal(saved.newFailures.length, 1);
      assert.equal(saved.newFailures[0].testId, "test-one");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes validation JSON to stdout without human-readable noise", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["validate", report, "--json", "-"]);

      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, "");
      const saved = JSON.parse(result.stdout);
      assert.equal(saved.valid, true);
      assert.equal(saved.runId, "run-current");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes summary JSON to stdout without human-readable noise", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["summary", report, "--json", "-"]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(result.stdout);
      assert.equal(saved.runId, "run-current");
      assert.equal(saved.total, 1);
      assert.equal(saved.passRate, 100);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes comparison JSON to stdout without human-readable noise", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const baseline = writeJson("baseline.json", createRun({ runId: "baseline" }));
      const current = writeJson("current.json", createRun({ runId: "current" }));
      const result = execute(["compare", baseline, current, "--json", "-"]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(result.stdout);
      assert.equal(saved.baselineRunId, "baseline");
      assert.equal(saved.currentRunId, "current");
      assert.equal(saved.newFailures.length, 0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes release-check JSON to stdout without human-readable noise", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["check", report, "--json", "-"]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(result.stdout);
      assert.equal(saved.outcome, "pass");
      assert.equal(saved.runId, "run-current");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes evidence-hash JSON to stdout without human-readable noise", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun());
      const result = execute(["hash", report, "--json", "-"]);

      assert.equal(result.status, 0, result.stderr);
      const saved = JSON.parse(result.stdout);
      assert.equal(saved.runId, "run-current");
      assert.match(saved.digest, /^[a-f0-9]{64}$/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes failed release decisions as JSON while preserving the failure exit code", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-cli-"));

    try {
      const report = writeJson("report.json", createRun({
        status: "failed",
        results: [{
          testId: "test-one",
          title: "Homepage loads",
          file: "tests/homepage.spec.ts",
          project: "chromium",
          status: "failed",
          durationMs: 150,
          retry: 0,
          errorMessage: "Expected page title"
        }]
      }));
      const result = execute(["check", report, "--json", "-"]);

      assert.equal(result.status, 1);
      const saved = JSON.parse(result.stdout);
      assert.equal(saved.outcome, "fail");
      assert.equal(saved.runId, "run-current");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reads report JSON from stdin", () => {
    const result = execute(["validate", "-"], JSON.stringify(createRun()));

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Valid report: run-current/);
  });

  it("supports stdin input and JSON stdout in one summary workflow", () => {
    const result = execute(
      ["summary", "-", "--json", "-"],
      JSON.stringify(createRun())
    );

    assert.equal(result.status, 0, result.stderr);
    const saved = JSON.parse(result.stdout);
    assert.equal(saved.runId, "run-current");
    assert.equal(saved.total, 1);
  });

  it("supports stdin input and JSON stdout in a release check", () => {
    const result = execute(
      ["check", "-", "--json", "-"],
      JSON.stringify(createRun())
    );

    assert.equal(result.status, 0, result.stderr);
    const saved = JSON.parse(result.stdout);
    assert.equal(saved.outcome, "pass");
    assert.equal(saved.runId, "run-current");
  });

  it("rejects commands that try to consume stdin more than once", () => {
    const result = execute(["compare", "-", "-", "--json", "-"], "{}");

    assert.equal(result.status, 2);
    assert.match(result.stderr, /Only one input can be read from stdin/);
    assert.equal(result.stdout, "");
  });

  it("rejects invalid UTF-8 in JUnit input", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-junit-utf8-"));

    try {
      const input = path.join(directory, "invalid.xml");
      const output = path.join(directory, "report.json");
      writeFileSync(input, Buffer.from([0x3c, 0x74, 0x65, 0x73, 0x74, 0x73, 0x75, 0x69, 0x74, 0x65, 0x3e, 0xff, 0x3c, 0x2f, 0x74, 0x65, 0x73, 0x74, 0x73, 0x75, 0x69, 0x74, 0x65, 0x3e]));

      const result = execute([
        "import-junit",
        input,
        "--output", output,
        "--project-id", "project-123",
        "--project", "api-tests",
        "--branch", "main",
        "--commit-sha", "abc123",
        "--run-id", "run-junit-invalid-utf8",
        "--started-at", "2026-12-25T10:00:00.000Z",
        "--completed-at", "2026-12-25T10:01:00.000Z"
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /not valid UTF-8/);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects oversized JUnit input before parsing", () => {
    directory = mkdtempSync(path.join(os.tmpdir(), "test-evidence-release-gate-junit-"));

    try {
      const input = path.join(directory, "oversized.xml");
      const output = path.join(directory, "report.json");

      writeFileSync(
        input,
        `<testsuite>${" ".repeat(10 * 1024 * 1024)}</testsuite>`,
        "utf8"
      );

      const result = execute([
        "import-junit",
        input,
        "--output", output,
        "--project-id", "project-123",
        "--project", "api-tests",
        "--branch", "main",
        "--commit-sha", "abc123",
        "--run-id", "run-junit-oversized",
        "--started-at", "2026-12-25T10:00:00.000Z",
        "--completed-at", "2026-12-25T10:01:00.000Z"
      ]);

      assert.equal(result.status, 2);
      assert.match(result.stderr, /exceeds the 10485760 byte limit/);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
