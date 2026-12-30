import { LEGACY_RESULT_SCHEMA_VERSION, RESULT_SCHEMA_VERSION } from "./constants.mjs";
import { PROVENANCE_PROVIDERS, PROVENANCE_TRIGGERS } from "./provenance.mjs";

const MAX_RESULTS = 10000;
const MAX_STRING_LENGTH = 4096;
const MAX_IDENTITY_LENGTH = 256;
const MAX_ATTEMPTS = 100;
const MAX_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

const RUN_STATUSES = new Set([
  "passed",
  "failed",
  "timedOut",
  "interrupted"
]);

const STATUSES = new Set([
  "passed",
  "failed",
  "skipped",
  "timedOut",
  "interrupted"
]);

function isRecord(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function hasOnlyKeys(value, allowedKeys) {
  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function validString(value, maxLength = MAX_STRING_LENGTH) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

function validTimestamp(value) {
  if (typeof value !== "string") {
    return false;
  }

  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return false;
  }

  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

function addIssue(issues, path, message) {
  issues.push({ path, message });
}

function validateAttempt(value, path, issues) {
  if (!isRecord(value)) {
    addIssue(issues, path, "Each attempt must be an object.");
    return null;
  }

  const allowedKeys = new Set([
    "retry",
    "status",
    "durationMs",
    "errorMessage"
  ]);

  if (!hasOnlyKeys(value, allowedKeys)) {
    addIssue(issues, path, "Attempt contains unsupported fields.");
  }

  if (!Number.isSafeInteger(value.retry) || value.retry < 0) {
    addIssue(
      issues,
      `${path}.retry`,
      "Must be a non-negative integer."
    );
  }

  if (typeof value.status !== "string" || !STATUSES.has(value.status)) {
    addIssue(issues, `${path}.status`, "Unsupported attempt status.");
  }

  if (
    typeof value.durationMs !== "number" ||
    !Number.isFinite(value.durationMs) ||
    value.durationMs < 0 ||
    value.durationMs > MAX_DURATION_MS
  ) {
    addIssue(
      issues,
      `${path}.durationMs`,
      "Must be a non-negative finite number."
    );
  }

  if (
    value.errorMessage !== undefined &&
    (
      typeof value.errorMessage !== "string" ||
      value.errorMessage.length > MAX_STRING_LENGTH
    )
  ) {
    addIssue(
      issues,
      `${path}.errorMessage`,
      "Must be a string within the length limit."
    );
  }

  if (
    !Number.isSafeInteger(value.retry) ||
    value.retry < 0 ||
    typeof value.status !== "string" ||
    !STATUSES.has(value.status) ||
    typeof value.durationMs !== "number" ||
    !Number.isFinite(value.durationMs) ||
    value.durationMs < 0 ||
    value.durationMs > MAX_DURATION_MS ||
    (
      value.errorMessage !== undefined &&
      (
        typeof value.errorMessage !== "string" ||
        value.errorMessage.length > MAX_STRING_LENGTH
      )
    ) ||
    !hasOnlyKeys(value, allowedKeys)
  ) {
    return null;
  }

  return {
    retry: value.retry,
    status: value.status,
    durationMs: value.durationMs,
    ...(value.errorMessage === undefined
      ? {}
      : { errorMessage: value.errorMessage })
  };
}

function validateTestResult(value, index, issues) {
  const path = `results[${index}]`;

  if (!isRecord(value)) {
    addIssue(issues, path, "Each test result must be an object.");
    return null;
  }

  const allowedKeys = new Set([
    "testId",
    "title",
    "file",
    "project",
    "status",
    "durationMs",
    "retry",
    "errorMessage",
    "attempts"
  ]);

  if (!hasOnlyKeys(value, allowedKeys)) {
    addIssue(issues, path, "Test result contains unsupported fields.");
  }

  for (const field of ["testId", "title", "file", "project"]) {
    if (!validString(value[field])) {
      addIssue(
        issues,
        `${path}.${field}`,
        "Must be a non-empty string within the length limit."
      );
    }
  }

  if (typeof value.status !== "string" || !STATUSES.has(value.status)) {
    addIssue(issues, `${path}.status`, "Unsupported test status.");
  }

  if (
    typeof value.durationMs !== "number" ||
    !Number.isFinite(value.durationMs) ||
    value.durationMs < 0 ||
    value.durationMs > MAX_DURATION_MS
  ) {
    addIssue(
      issues,
      `${path}.durationMs`,
      "Must be a non-negative finite number."
    );
  }

  if (!Number.isSafeInteger(value.retry) || value.retry < 0) {
    addIssue(
      issues,
      `${path}.retry`,
      "Must be a non-negative integer."
    );
  }

  if (
    value.errorMessage !== undefined &&
    (
      typeof value.errorMessage !== "string" ||
      value.errorMessage.length > MAX_STRING_LENGTH
    )
  ) {
    addIssue(
      issues,
      `${path}.errorMessage`,
      "Must be a string within the length limit."
    );
  }

  let attempts;

  if (value.attempts !== undefined) {
    if (
      !Array.isArray(value.attempts) ||
      value.attempts.length === 0 ||
      value.attempts.length > MAX_ATTEMPTS
    ) {
      addIssue(
        issues,
        `${path}.attempts`,
        `Must contain between 1 and ${MAX_ATTEMPTS} entries.`
      );
    } else {
      attempts = value.attempts.map((attempt, attemptIndex) =>
        validateAttempt(
          attempt,
          `${path}.attempts[${attemptIndex}]`,
          issues
        )
      );

      if (attempts.every((attempt) => attempt !== null)) {
        const retryNumbers = attempts.map((attempt) => attempt.retry);

        if (new Set(retryNumbers).size !== retryNumbers.length) {
          addIssue(
            issues,
            `${path}.attempts`,
            "Attempt retry numbers must be unique."
          );
        }

        if (retryNumbers.some((retry, position) => retry !== position)) {
          addIssue(
            issues,
            `${path}.attempts`,
            "Attempt retry numbers must be consecutive and start at zero."
          );
        }

        const lastAttempt = attempts[attempts.length - 1];

        if (lastAttempt.status !== value.status) {
          addIssue(
            issues,
            `${path}.attempts`,
            "Final attempt status must match the test result status."
          );
        }

        if (lastAttempt.retry !== value.retry) {
          addIssue(
            issues,
            `${path}.attempts`,
            "Final attempt retry number must match the test result retry."
          );
        }
      } else {
        attempts = undefined;
      }
    }
  }

  if (issues.some((issue) => issue.path === path || issue.path.startsWith(`${path}.`))) {
    return null;
  }

  return {
    testId: value.testId,
    title: value.title,
    file: value.file,
    project: value.project,
    status: value.status,
    durationMs: value.durationMs,
    retry: value.retry,
    ...(value.errorMessage === undefined
      ? {}
      : { errorMessage: value.errorMessage }),
    ...(attempts === undefined ? {} : { attempts })
  };
}

function validateProvenance(value, issues) {
  const path = "provenance";
  if (!isRecord(value)) {
    addIssue(issues, path, "Provenance must be an object.");
    return null;
  }

  const allowedKeys = new Set([
    "provider", "repository", "repositoryUrl", "workflow", "job",
    "runUrl", "actor", "environment", "runner", "trigger", "runNumber"
  ]);
  if (!hasOnlyKeys(value, allowedKeys)) {
    addIssue(issues, path, "Provenance contains unsupported fields.");
  }
  if (typeof value.provider !== "string" || !PROVENANCE_PROVIDERS.has(value.provider)) {
    addIssue(issues, `${path}.provider`, "Unsupported CI provider.");
  }

  const stringLimits = {
    repository: 256, workflow: 512, job: 512, actor: 256,
    environment: 256, runner: 256, runNumber: 128
  };
  for (const [field, maxLength] of Object.entries(stringLimits)) {
    if (value[field] !== undefined && !validString(value[field], maxLength)) {
      addIssue(issues, `${path}.${field}`, `Must be a non-empty string within ${maxLength} characters.`);
    }
  }

  for (const field of ["repositoryUrl", "runUrl"]) {
    if (value[field] !== undefined) {
      if (typeof value[field] !== "string" || value[field].length > 2048) {
        addIssue(issues, `${path}.${field}`, "Must be a valid HTTPS URL within 2048 characters.");
      } else {
        try {
          const url = new URL(value[field]);
          if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
            addIssue(issues, `${path}.${field}`, "Must be an HTTPS URL without credentials, query or fragment.");
          }
        } catch {
          addIssue(issues, `${path}.${field}`, "Must be a valid HTTPS URL.");
        }
      }
    }
  }

  if (value.trigger !== undefined && (typeof value.trigger !== "string" || !PROVENANCE_TRIGGERS.has(value.trigger))) {
    addIssue(issues, `${path}.trigger`, "Unsupported CI trigger.");
  }

  if (issues.some(issue => issue.path === path || issue.path.startsWith(`${path}.`))) {
    return null;
  }

  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

export function validateTestRun(value) {
  const issues = [];

  if (!isRecord(value)) {
    return {
      valid: false,
      data: null,
      issues: [{
        path: "$",
        message: "Test run must be an object."
      }]
    };
  }

  const allowedKeys = new Set([
    "schemaVersion",
    "status",
    "runId",
    "projectId",
    "commitSha",
    "branch",
    "startedAt",
    "completedAt",
    "results",
    "provenance"
  ]);

  if (!hasOnlyKeys(value, allowedKeys)) {
    addIssue(issues, "$", "Test run contains unsupported fields.");
  }

  if (!RUN_STATUSES.has(value.status)) {
    addIssue(issues, "status", "Unsupported run status.");
  }

  if (![LEGACY_RESULT_SCHEMA_VERSION, RESULT_SCHEMA_VERSION].includes(value.schemaVersion)) {
    addIssue(
      issues,
      "schemaVersion",
      `Unsupported schema version. Expected ${LEGACY_RESULT_SCHEMA_VERSION} or ${RESULT_SCHEMA_VERSION}.`
    );
  }

  let provenance;
  if (value.provenance !== undefined) {
    if (value.schemaVersion === LEGACY_RESULT_SCHEMA_VERSION) {
      addIssue(issues, "provenance", "Provenance metadata requires schema version 2.1.");
    } else {
      provenance = validateProvenance(value.provenance, issues);
    }
  }

  for (const field of ["runId", "projectId", "commitSha", "branch"]) {
    if (!validString(value[field], MAX_IDENTITY_LENGTH)) {
      addIssue(
        issues,
        field,
        "Must be a non-empty string within 256 characters."
      );
    }
  }

  if (!validTimestamp(value.startedAt)) {
    addIssue(
      issues,
      "startedAt",
      "Must be a valid ISO 8601 timestamp."
    );
  }

  if (!validTimestamp(value.completedAt)) {
    addIssue(
      issues,
      "completedAt",
      "Must be a valid ISO 8601 timestamp."
    );
  }

  if (
    validTimestamp(value.startedAt) &&
    validTimestamp(value.completedAt) &&
    Date.parse(value.completedAt) < Date.parse(value.startedAt)
  ) {
    addIssue(
      issues,
      "completedAt",
      "Completion cannot precede the start time."
    );
  }

  if (!Array.isArray(value.results)) {
    addIssue(issues, "results", "Results must be an array.");
  } else if (value.results.length > MAX_RESULTS) {
    addIssue(
      issues,
      "results",
      `A run cannot contain more than ${MAX_RESULTS} results.`
    );
  } else {
    const results = value.results.map((result, index) =>
      validateTestResult(result, index, issues)
    );

    if (results.every((result) => result !== null)) {
      const identifiers = results.map((result) => result.testId);

      if (new Set(identifiers).size !== identifiers.length) {
        addIssue(
          issues,
          "results",
          "Test identifiers must be unique within a run."
        );
      }

      if (issues.length === 0) {
        return {
          valid: true,
          data: {
            schemaVersion: value.schemaVersion,
            status: value.status,
            runId: value.runId,
            projectId: value.projectId,
            commitSha: value.commitSha,
            branch: value.branch,
            startedAt: value.startedAt,
            completedAt: value.completedAt,
            ...(provenance === undefined ? {} : { provenance }),
            results
          },
          issues: []
        };
      }
    }
  }

  return {
    valid: false,
    data: null,
    issues
  };
}