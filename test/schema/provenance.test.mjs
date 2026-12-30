import test from "node:test";
import assert from "node:assert/strict";
import { createProvenanceFromEnvironment } from "../../packages/schema/provenance.mjs";
import { validateTestRun } from "../../packages/schema/validate.mjs";

const baseRun = {
  schemaVersion: "2.1",
  status: "passed",
  runId: "run-123",
  projectId: "project-123",
  commitSha: "a".repeat(40),
  branch: "main",
  startedAt: "2026-12-25T10:00:00.000Z",
  completedAt: "2026-12-25T10:01:00.000Z",
  results: [{
    testId: "test-1", title: "loads account", file: "tests/account.spec.ts",
    project: "chromium", status: "passed", durationMs: 10, retry: 0
  }]
};

test("accepts schema 2.1 with GitHub Actions provenance", () => {
  const provenance = createProvenanceFromEnvironment({
    GITHUB_ACTIONS: "true",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "example/payments",
    GITHUB_RUN_ID: "123456",
    GITHUB_RUN_NUMBER: "88",
    GITHUB_WORKFLOW: "CI",
    GITHUB_JOB: "test",
    GITHUB_ACTOR: "octocat",
    GITHUB_EVENT_NAME: "pull_request",
    RUNNER_OS: "Linux"
  }, "linux/x64");
  const result = validateTestRun({ ...baseRun, provenance });
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.data.provenance.provider, "github-actions");
    assert.equal(result.data.provenance.repository, "example/payments");
    assert.equal(result.data.provenance.trigger, "pull_request");
    assert.equal(result.data.provenance.runUrl, "https://github.com/example/payments/actions/runs/123456");
  }
});

test("accepts legacy schema 2.0 without provenance", () => {
  const result = validateTestRun({ ...baseRun, schemaVersion: "2.0" });
  assert.equal(result.valid, true);
  if (result.valid) assert.equal(result.data.schemaVersion, "2.0");
});

test("rejects provenance on legacy schema 2.0", () => {
  const result = validateTestRun({ ...baseRun, schemaVersion: "2.0", provenance: { provider: "local" } });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(issue => issue.message.includes("requires schema version 2.1")));
});

test("rejects unknown provenance keys and providers", () => {
  const result = validateTestRun({ ...baseRun, provenance: { provider: "unknown-ci", token: "secret" } });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(issue => issue.path === "provenance.provider"));
  assert.ok(result.issues.some(issue => issue.path === "provenance"));
});

test("rejects repository URLs with credentials or query parameters", () => {
  const result = validateTestRun({
    ...baseRun,
    provenance: { provider: "github-actions", repositoryUrl: "https://test-user:test-password@example.invalid/example/repo?token=test-token" }
  });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(issue => issue.path === "provenance.repositoryUrl"));
});

test("local provenance records platform without copying environment secrets", () => {
  const provenance = createProvenanceFromEnvironment({
    TEST_EVIDENCE_RELEASE_GATE_ENVIRONMENT: "staging",
    API_TOKEN: "must-not-be-copied"
  }, "win32/x64");
  assert.deepEqual(provenance, { provider: "local", environment: "staging", runner: "win32/x64" });
  assert.equal(JSON.stringify(provenance).includes("must-not-be-copied"), false);
});

test("maps GitLab merge request metadata without storing unrelated variables", () => {
  const provenance = createProvenanceFromEnvironment({
    GITLAB_CI: "true",
    CI_PROJECT_PATH: "group/service",
    CI_PROJECT_URL: "https://gitlab.com/group/service",
    CI_PIPELINE_URL: "https://gitlab.com/group/service/-/pipelines/123",
    CI_PIPELINE_SOURCE: "merge_request_event",
    CI_JOB_NAME: "test",
    GITLAB_USER_LOGIN: "maintainer",
    CI_PIPELINE_IID: "45",
    PRIVATE_TOKEN: "do-not-copy"
  }, "linux/x64");
  assert.equal(provenance.provider, "gitlab-ci");
  assert.equal(provenance.trigger, "merge_request");
  assert.equal(provenance.runNumber, "45");
  assert.equal(JSON.stringify(provenance).includes("do-not-copy"), false);
});

test("does not retain credentials from Jenkins git remotes", () => {
  const provenance = createProvenanceFromEnvironment({
    JENKINS_URL: "https://jenkins.example.com/",
    GIT_URL: "https://test-user:test-password@example.invalid/example/payments.git",
    BUILD_URL: "https://jenkins.example.com/job/payments/42/",
    JOB_NAME: "payments",
    BUILD_NUMBER: "42"
  }, "linux/x64");
  assert.equal(provenance.provider, "jenkins");
  assert.equal(provenance.repositoryUrl, undefined);
  assert.equal(JSON.stringify(provenance).includes("test-password"), false);
});
