import type { TestRun } from "../schema/types.js";

export type RunSummary = {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  timedOut: number;
  interrupted: number;
  durationMs: number;
  passRate: number;
};

export type TestChange = {
  testId: string;
  title: string;
  previousStatus: string | null;
  currentStatus: string;
};

export type RunComparison = {
  baselineRunId: string;
  currentRunId: string;
  newFailures: TestChange[];
  recovered: TestChange[];
  persistentFailures: TestChange[];
  newTests: TestChange[];
  removedTests: TestChange[];
  comparable: boolean;
};

export type ReleasePolicy = {
  failOnTestFailure: boolean;
  failOnNewFailures: boolean;
  minimumPassRate: number;
  requiredProjects: string[];
};

export type PolicyResult = {
  outcome: "pass" | "fail" | "inconclusive";
  reasons: string[];
};

export declare function summarizeRun(run: TestRun): RunSummary;

export declare function compareRuns(
  baseline: TestRun,
  current: TestRun
): RunComparison;

export declare function evaluateReleasePolicy(
  run: TestRun,
  policy: ReleasePolicy,
  newFailureCount?: number
): PolicyResult;
export declare function normalizeReleasePolicy(value?: unknown): ReleasePolicy;
