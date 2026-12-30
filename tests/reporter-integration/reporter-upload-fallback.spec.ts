import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

import TestEvidenceReleaseGateReporter from "../../packages/playwright-reporter/index.mjs";

test("preserves the local report when API upload fails", async () => {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "test-evidence-release-gate-upload-fallback-")
  );

  const outputFile = path.join(temporaryDirectory, "report.json");

  let requestCount = 0;

  const server = createServer((_request, response) => {
    requestCount += 1;

    response.writeHead(401, {
      "Content-Type": "application/json"
    });

    response.end(JSON.stringify({
      error: "Invalid project credential."
    }));
  });

  const environmentKeys = {
    TEST_EVIDENCE_RELEASE_GATE_API_URL: process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL,
    TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN: process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN,
    TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID: process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID,
    TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA: process.env.TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA,
    TEST_EVIDENCE_RELEASE_GATE_BRANCH: process.env.TEST_EVIDENCE_RELEASE_GATE_BRANCH,
    GITHUB_SHA: process.env.GITHUB_SHA,
    GITHUB_REF_NAME: process.env.GITHUB_REF_NAME,
    GITHUB_ACTIONS: process.env.GITHUB_ACTIONS
  };

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();

    if (!address || typeof address === "string") {
      throw new Error("Could not determine the temporary API server port.");
    }

    process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL =
      `http://127.0.0.1:${address.port}`;
    process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN =
      `rp_${"a".repeat(43)}`;
    process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID =
      "upload-fallback-project";
    process.env.TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA =
      "a".repeat(40);
    process.env.TEST_EVIDENCE_RELEASE_GATE_BRANCH = "main";

    delete process.env.GITHUB_SHA;
    delete process.env.GITHUB_REF_NAME;
    delete process.env.GITHUB_ACTIONS;

    const reporter = new TestEvidenceReleaseGateReporter({
      outputFile
    });

    reporter.onBegin({} as never, { allTests: () => [] } as never);

    reporter.onTestEnd(
      {
        parent: {
          project: () => ({ name: "chromium" })
        },
        location: {
          file: path.resolve("tests/example.spec.ts")
        },
        titlePath: () => ["upload fallback", "preserves local evidence"]
      } as never,
      {
        retry: 0,
        status: "passed",
        duration: 25
      } as never
    );

    const reporterResult = await reporter.onEnd({ status: "passed" } as never);

    expect(reporterResult).toEqual({ status: "failed" });
    expect(requestCount).toBe(1);

    const reportText = await readFile(outputFile, "utf8");
    const report = JSON.parse(reportText);

    expect(report.schemaVersion).toBe("2.1");
    expect(report.provenance.provider).toBe("local");
    expect(report.status).toBe("passed");
    expect(report.projectId).toBe("upload-fallback-project");
    expect(report.results).toHaveLength(1);
    expect(report.results[0].title).toBe(
      "upload fallback > preserves local evidence"
    );
    expect(report.results[0].status).toBe("passed");
    expect(report.results[0].attempts).toHaveLength(1);
  } finally {
    for (const [key, value] of Object.entries(environmentKeys)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }

    if (server.listening) {
      server.closeAllConnections();

      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    }

    await rm(temporaryDirectory, {
      recursive: true,
      force: true
    });
  }
});

test("replaces an existing report through an atomic file update", async () => {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "test-evidence-release-gate-atomic-report-")
  );
  const outputFile = path.join(temporaryDirectory, "report.json");
  const previousApiUrl = process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
  const previousProjectToken = process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;

  delete process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
  delete process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;

  try {
    await writeFile(outputFile, "previous evidence", "utf8");

    const reporter = new TestEvidenceReleaseGateReporter({ outputFile });
    const testCase = {
      parent: {
        project: () => ({ name: "chromium" })
      },
      location: {
        file: path.resolve("tests/atomic-report.spec.ts")
      },
      titlePath: () => ["atomic report", "writes complete evidence"]
    };

    reporter.onBegin({} as never, { allTests: () => [testCase] } as never);
    reporter.onTestEnd(
      testCase as never,
      {
        retry: 0,
        status: "passed",
        duration: 10
      } as never
    );

    const reporterResult = await reporter.onEnd({ status: "passed" } as never);
    const report = JSON.parse(await readFile(outputFile, "utf8"));

    expect(reporterResult).toBeUndefined();
    expect(report.results).toHaveLength(1);
    expect(report.results[0].title).toBe(
      "atomic report > writes complete evidence"
    );
  } finally {
    if (previousApiUrl === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL = previousApiUrl;
    }

    if (previousProjectToken === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN = previousProjectToken;
    }

    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("fails the Playwright run when the local report cannot be written", async () => {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "test-evidence-release-gate-report-write-failure-")
  );
  const previousApiUrl = process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
  const previousProjectToken = process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;

  delete process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
  delete process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;

  try {
    const reporter = new TestEvidenceReleaseGateReporter({
      outputFile: temporaryDirectory
    });

    reporter.onBegin({} as never, { allTests: () => [] } as never);

    const reporterResult = await reporter.onEnd({ status: "passed" } as never);

    expect(reporterResult).toEqual({ status: "failed" });
  } finally {
    if (previousApiUrl === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL = previousApiUrl;
    }

    if (previousProjectToken === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN = previousProjectToken;
    }

    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("keeps identical test titles as separate evidence records", async () => {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "test-evidence-release-gate-duplicate-identities-")
  );
  const outputFile = path.join(temporaryDirectory, "report.json");
  const previousApiUrl = process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
  const previousProjectToken = process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;

  delete process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
  delete process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;

  const createTestCase = () => ({
    parent: {
      project: () => ({ name: "chromium" })
    },
    location: {
      file: path.resolve("tests/duplicates.spec.ts")
    },
    titlePath: () => ["duplicate suite", "same test title"]
  });

  const firstTest = createTestCase();
  const secondTest = createTestCase();

  try {
    const reporter = new TestEvidenceReleaseGateReporter({ outputFile });

    reporter.onBegin(
      {} as never,
      { allTests: () => [firstTest, secondTest] } as never
    );

    for (const testCase of [firstTest, secondTest]) {
      reporter.onTestEnd(
        testCase as never,
        {
          retry: 0,
          status: "passed",
          duration: 10
        } as never
      );
    }

    await reporter.onEnd({ status: "passed" } as never);

    const report = JSON.parse(await readFile(outputFile, "utf8"));
    const identifiers = report.results.map((result: { testId: string }) => result.testId);

    expect(report.results).toHaveLength(2);
    expect(new Set(identifiers).size).toBe(2);
  } finally {
    if (previousApiUrl === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_API_URL = previousApiUrl;
    }

    if (previousProjectToken === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN = previousProjectToken;
    }

    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
