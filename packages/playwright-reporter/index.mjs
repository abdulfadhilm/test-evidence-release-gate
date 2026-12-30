import { randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { RESULT_SCHEMA_VERSION } from "../schema/constants.mjs";
import { validateTestRun } from "../schema/validate.mjs";
import { createProvenanceFromEnvironment } from "../schema/provenance.mjs";
import { createStableTestId, normalizeProjectName } from "./identity.mjs";
import { uploadTestRun } from "./upload.mjs";

function normalizeStatus(status) {
  if (["passed", "failed", "skipped", "timedOut", "interrupted"].includes(status)) {
    return status;
  }
  return "interrupted";
}

function normalizeRunStatus(status) {
  if (status === "passed") return "passed";
  if (status === "failed") return "failed";
  if (status === "timedout") return "timedOut";
  return "interrupted";
}

function safeErrorMessage(result) {
  const message = result?.error?.message;
  if (typeof message !== "string" || message.length === 0) return undefined;
  return message.slice(0, 4096);
}

export default class TestEvidenceReleaseGateReporter {
  constructor(options = {}) {
    this.startedAt = new Date().toISOString();
    this.tests = new Map();
    this.testIds = new Map();
    this.outputPath = options.outputFile ?? process.env.TEST_EVIDENCE_RELEASE_GATE_OUTPUT ?? "test-evidence-release-gate-results.json";
    this.apiUrl = process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
    this.projectToken = process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;
    this.projectId = process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID ?? "local";
    this.runId = process.env.TEST_EVIDENCE_RELEASE_GATE_RUN_ID ?? randomUUID();
    this.commitSha = process.env.TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "local";
    this.branch = process.env.TEST_EVIDENCE_RELEASE_GATE_BRANCH ?? process.env.GITHUB_REF_NAME ?? "local";
    this.provenance = createProvenanceFromEnvironment(process.env, `${process.platform}/${process.arch}`);

    if (Boolean(this.apiUrl) !== Boolean(this.projectToken)) {
      throw new Error("Configure both TEST_EVIDENCE_RELEASE_GATE_API_URL and TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN to enable upload.");
    }

    if (this.apiUrl) {
      if (!process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID || this.projectId === "local") {
        throw new Error("TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID is required when uploading to Test Evidence Release Gate.");
      }
      if (this.commitSha === "local" || this.branch === "local") {
        throw new Error("Set TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA and TEST_EVIDENCE_RELEASE_GATE_BRANCH, or provide GITHUB_SHA and GITHUB_REF_NAME, when uploading.");
      }
    }
  }

  onBegin(_config, suite) {
    this.startedAt = new Date().toISOString();
    this.tests.clear();
    this.testIds.clear();

    const occurrences = new Map();
    for (const test of suite.allTests()) {
      const projectName = normalizeProjectName(test.parent.project()?.name);
      const relativeFile = path.relative(process.cwd(), test.location.file);
      const titlePath = test.titlePath();
      const baseId = createStableTestId(projectName, relativeFile, titlePath);
      const occurrence = occurrences.get(baseId) ?? 0;
      occurrences.set(baseId, occurrence + 1);
      this.testIds.set(
        test,
        occurrence === 0
          ? baseId
          : createStableTestId(projectName, relativeFile, titlePath, occurrence)
      );
    }
  }

  onTestEnd(test, result) {
    const projectName = normalizeProjectName(test.parent.project()?.name);
    const relativeFile = path.relative(process.cwd(), test.location.file);
    const testId = this.testIds.get(test) ?? createStableTestId(projectName, relativeFile, test.titlePath());
    let collected = this.tests.get(testId);

    if (!collected) {
      collected = {
        testId,
        title: test.titlePath().join(" > "),
        file: relativeFile.replace(/\\/g, "/"),
        project: projectName,
        attempts: []
      };
      this.tests.set(testId, collected);
    }

    const errorMessage = safeErrorMessage(result);
    collected.attempts.push({
      retry: result.retry,
      status: normalizeStatus(result.status),
      durationMs: result.duration,
      ...(errorMessage === undefined ? {} : { errorMessage })
    });
  }

  async onEnd(result) {
    const failureStatus = result.status === "passed" ? "failed" : result.status;

    try {
      const completedAt = new Date().toISOString();
      const results = Array.from(this.tests.values()).map(test => {
        const attempts = [...test.attempts].sort((a, b) => a.retry - b.retry);
        const finalAttempt = attempts[attempts.length - 1];
        return {
          testId: test.testId,
          title: test.title,
          file: test.file,
          project: test.project,
          status: finalAttempt.status,
          durationMs: attempts.reduce((total, attempt) => total + attempt.durationMs, 0),
          retry: finalAttempt.retry,
          ...(finalAttempt.errorMessage === undefined ? {} : { errorMessage: finalAttempt.errorMessage }),
          attempts
        };
      });

      const run = {
        schemaVersion: RESULT_SCHEMA_VERSION,
        status: normalizeRunStatus(result.status),
        runId: this.runId,
        projectId: this.projectId,
        commitSha: this.commitSha,
        branch: this.branch,
        startedAt: this.startedAt,
        completedAt,
        provenance: this.provenance,
        results
      };

      const validation = validateTestRun(run);
      if (!validation.valid) {
        throw new Error(`Test Evidence Release Gate report validation failed: ${JSON.stringify(validation.issues)}`);
      }

      const absolutePath = path.resolve(this.outputPath);
      await mkdir(path.dirname(absolutePath), { recursive: true });
      const temporaryPath = `${absolutePath}.${process.pid}.${randomUUID()}.tmp`;

      try {
        await writeFile(temporaryPath, `${JSON.stringify(validation.data, null, 2)}\n`, {
          encoding: "utf8",
          flag: "wx"
        });
        await rename(temporaryPath, absolutePath);
      } finally {
        await unlink(temporaryPath).catch(() => undefined);
      }

      process.stdout.write(`Test Evidence Release Gate report written: ${absolutePath} (${results.length} tests)\n`);

      if (this.apiUrl && this.projectToken) {
        try {
          const uploaded = await uploadTestRun(validation.data, {
            apiUrl: this.apiUrl,
            token: this.projectToken
          });
          process.stdout.write(`Test Evidence Release Gate upload accepted: ${uploaded.runId} (${uploaded.resultCount} tests)\n`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`Test Evidence Release Gate upload failed: ${message}`);
          return { status: failureStatus };
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Test Evidence Release Gate reporter failed: ${message}`);
      return { status: failureStatus };
    }
  }
}
