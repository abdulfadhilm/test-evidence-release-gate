export { RESULT_SCHEMA_VERSION } from "./constants.mjs";

export type TestStatus =
  | "passed"
  | "failed"
  | "skipped"
  | "timedOut"
  | "interrupted";

export type TestAttempt = {
  retry: number;
  status: TestStatus;
  durationMs: number;
  errorMessage?: string;
};

export type TestResult = {
  testId: string;
  title: string;
  file: string;
  project: string;
  status: TestStatus;
  durationMs: number;
  retry: number;
  errorMessage?: string;
  attempts?: TestAttempt[];
};

export type RunStatus =
  | "passed"
  | "failed"
  | "timedOut"
  | "interrupted";

export type RunProvenance = {
  provider: "local" | "github-actions" | "gitlab-ci" | "jenkins" | "circleci" | "azure-pipelines" | "buildkite" | "other";
  repository?: string;
  repositoryUrl?: string;
  workflow?: string;
  job?: string;
  runUrl?: string;
  actor?: string;
  environment?: string;
  runner?: string;
  trigger?: "push" | "pull_request" | "merge_request" | "schedule" | "manual" | "workflow_dispatch" | "unknown";
  runNumber?: string;
};

export type TestRun = {
  schemaVersion: string;
  status: RunStatus;
  runId: string;
  projectId: string;
  commitSha: string;
  branch: string;
  startedAt: string;
  completedAt: string;
  provenance?: RunProvenance;
  results: TestResult[];
};

export type ValidationIssue = {
  path: string;
  message: string;
};

export type ValidationResult =
  | {
      valid: true;
      data: TestRun;
      issues: [];
    }
  | {
      valid: false;
      data: null;
      issues: ValidationIssue[];
    };