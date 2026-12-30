function summarizeRun(run) {
  const counts = {
    passed: 0,
    failed: 0,
    skipped: 0,
    timedOut: 0,
    interrupted: 0
  };

  let durationMs = 0;

  for (const result of run.results) {
    counts[result.status] += 1;
    durationMs += result.durationMs;
  }

  const total = run.results.length;
  const completed = counts.passed + counts.failed + counts.timedOut;

  return {
    total,
    passed: counts.passed,
    failed: counts.failed,
    skipped: counts.skipped,
    timedOut: counts.timedOut,
    interrupted: counts.interrupted,
    durationMs,
    passRate: completed === 0
      ? 0
      : Number((counts.passed / completed * 100).toFixed(2))
  };
}

function compareRuns(baseline, current) {
  if (baseline.projectId !== current.projectId) {
    throw new Error("Cannot compare runs from different projects.");
  }

  if (baseline.branch !== current.branch) {
    throw new Error("Cannot compare runs from different branches.");
  }

  const previous = new Map(
    baseline.results.map((result) => [result.testId, result])
  );

  const latest = new Map(
    current.results.map((result) => [result.testId, result])
  );

  const newFailures = [];
  const recovered = [];
  const persistentFailures = [];
  const newTests = [];
  const removedTests = [];

  for (const result of current.results) {
    const oldResult = previous.get(result.testId);

    if (!oldResult) {
      const change = {
        testId: result.testId,
        title: result.title,
        previousStatus: null,
        currentStatus: result.status
      };

      if (result.status === "failed" || result.status === "timedOut") {
        newFailures.push(change);
      } else {
        newTests.push(change);
      }

      continue;
    }

    const oldFailed =
      oldResult.status === "failed" ||
      oldResult.status === "timedOut";

    const currentFailed =
      result.status === "failed" ||
      result.status === "timedOut";

    const change = {
      testId: result.testId,
      title: result.title,
      previousStatus: oldResult.status,
      currentStatus: result.status
    };

    if (!oldFailed && currentFailed) {
      newFailures.push(change);
    } else if (oldFailed && !currentFailed && result.status === "passed") {
      recovered.push(change);
    } else if (oldFailed && currentFailed) {
      persistentFailures.push(change);
    }
  }

  for (const result of baseline.results) {
    if (!latest.has(result.testId)) {
      removedTests.push({
        testId: result.testId,
        title: result.title,
        previousStatus: result.status,
        currentStatus: "removed"
      });
    }
  }

  return {
    baselineRunId: baseline.runId,
    currentRunId: current.runId,
    newFailures,
    recovered,
    persistentFailures,
    newTests,
    removedTests,
    comparable: true
  };
}

const DEFAULT_RELEASE_POLICY = Object.freeze({
  failOnTestFailure: true,
  failOnNewFailures: false,
  minimumPassRate: 0,
  requiredProjects: []
});

function normalizeReleasePolicy(value = {}) {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error("Release policy must be a JSON object.");
  }

  const allowedKeys = new Set([
    "failOnTestFailure",
    "failOnNewFailures",
    "minimumPassRate",
    "requiredProjects"
  ]);
  const unknownKeys = Object.keys(value).filter((key) => !allowedKeys.has(key));

  if (unknownKeys.length > 0) {
    throw new Error(`Unsupported policy field(s): ${unknownKeys.join(", ")}.`);
  }

  const policy = { ...DEFAULT_RELEASE_POLICY, ...value };

  if (typeof policy.failOnTestFailure !== "boolean") {
    throw new Error("Policy field failOnTestFailure must be a boolean.");
  }

  if (typeof policy.failOnNewFailures !== "boolean") {
    throw new Error("Policy field failOnNewFailures must be a boolean.");
  }

  if (
    typeof policy.minimumPassRate !== "number" ||
    !Number.isFinite(policy.minimumPassRate) ||
    policy.minimumPassRate < 0 ||
    policy.minimumPassRate > 100
  ) {
    throw new Error("Policy field minimumPassRate must be between 0 and 100.");
  }

  if (
    !Array.isArray(policy.requiredProjects) ||
    policy.requiredProjects.length > 20 ||
    policy.requiredProjects.some(
      (project) =>
        typeof project !== "string" ||
        project.trim().length === 0 ||
        project.trim().length > 100
    )
  ) {
    throw new Error(
      "Policy field requiredProjects must contain at most 20 non-empty project names of at most 100 characters each."
    );
  }

  const requiredProjects = policy.requiredProjects.map((project) => project.trim());

  if (new Set(requiredProjects).size !== requiredProjects.length) {
    throw new Error("Policy field requiredProjects must not contain duplicates.");
  }

  return {
    failOnTestFailure: policy.failOnTestFailure,
    failOnNewFailures: policy.failOnNewFailures,
    minimumPassRate: policy.minimumPassRate,
    requiredProjects
  };
}

function evaluateReleasePolicy(run, policy, newFailureCount = 0) {
  policy = normalizeReleasePolicy(policy);
  const reasons = [];

  if (!Number.isSafeInteger(newFailureCount) || newFailureCount < 0) {
    throw new Error("New failure count must be a non-negative integer.");
  }

  if (run.status === "timedOut" || run.status === "interrupted") {
    return {
      outcome: "inconclusive",
      reasons: [`The overall test run ended with status "${run.status}".`]
    };
  }

  if (run.results.length === 0) {
    return {
      outcome: "inconclusive",
      reasons: ["No test results were supplied."]
    };
  }

  if (run.status === "failed") {
    const hasRecordedFailure = run.results.some(
      (result) => result.status === "failed" || result.status === "timedOut"
    );

    if (!hasRecordedFailure) {
      return {
        outcome: "inconclusive",
        reasons: [
          "The overall test run failed, but no corresponding failed or timed-out test result was recorded."
        ]
      };
    }
  }

  const summary = summarizeRun(run);
  const executed = summary.passed + summary.failed + summary.timedOut;

  if (executed === 0) {
    return {
      outcome: "inconclusive",
      reasons: ["No tests completed execution; the run contains no usable execution evidence."]
    };
  }

  const completedProjects = new Set(
    run.results
      .filter((result) =>
        result.status === "passed" ||
        result.status === "failed" ||
        result.status === "timedOut"
      )
      .map((result) => result.project)
  );
  const missingProjects = policy.requiredProjects.filter(
    (project) => !completedProjects.has(project)
  );

  if (missingProjects.length > 0) {
    reasons.push(
      `Required test projects lack completed execution evidence: ${missingProjects.join(", ")}.`
    );
  }

  if (policy.failOnTestFailure && (summary.failed > 0 || summary.timedOut > 0)) {
    reasons.push(
      `The run contains ${summary.failed} failed and ${summary.timedOut} timed-out tests.`
    );
  }

  if (policy.failOnNewFailures && newFailureCount > 0) {
    reasons.push(`${newFailureCount} new test failure(s) were detected.`);
  }

  if (summary.passRate < policy.minimumPassRate) {
    reasons.push(
      `Pass rate ${summary.passRate}% is below the required ${policy.minimumPassRate}%.`
    );
  }

  if (summary.interrupted > 0) {
    reasons.push(
      `The run contains ${summary.interrupted} interrupted test(s); execution evidence is incomplete.`
    );
  }

  if (missingProjects.length > 0 || summary.interrupted > 0) {
    return {
      outcome: "inconclusive",
      reasons
    };
  }

  return {
    outcome: reasons.length > 0 ? "fail" : "pass",
    reasons
  };
}

export {
  summarizeRun,
  compareRuns,
  evaluateReleasePolicy,
  normalizeReleasePolicy
};