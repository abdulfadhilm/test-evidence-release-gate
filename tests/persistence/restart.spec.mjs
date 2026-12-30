import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import * as sqlite from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const projectDirectory = process.cwd();
const adminKey = "test-evidence-release-gate-persistence-test-admin-key";
const Database = sqlite.Database ?? sqlite.DatabaseSync;

async function getAvailablePort() {
  const server = createServer();

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const port = server.address().port;

  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });

  return port;
}

async function startApplication(databasePath) {
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const child = spawn(
    process.execPath,
    ["app/server.mjs"],
    {
      cwd: projectDirectory,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: adminKey,
        TEST_EVIDENCE_RELEASE_GATE_DB_PATH: databasePath
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"]
    }
  );

  const exitPromise = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  let output = "";

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");

  child.stdout.on("data", (chunk) => {
    output += chunk;
  });

  child.stderr.on("data", (chunk) => {
    output += chunk;
  });

  const deadline = Date.now() + 10000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited before becoming ready.\n${output}`);
    }

    try {
      const response = await fetch(`${baseUrl}/api/health`, { headers: { Connection: "close" } });

      if (response.ok) {
        return { child, baseUrl, exitPromise };
      }
    } catch {
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  child.kill();

  throw new Error(`Server startup timed out.\n${output}`);
}

async function stopApplication(application) {
  const { child, exitPromise } = application;

  if (child.exitCode !== null) return;

  child.send({ type: "shutdown" });

  const result = await Promise.race([
    exitPromise,
    new Promise((resolve) => {
      setTimeout(() => resolve(null), 5000);
    })
  ]);

  if (result === null && child.exitCode === null) {
    child.kill("SIGKILL");

    const forcedExit = await Promise.race([
      exitPromise,
      new Promise((resolve) => setTimeout(() => resolve(null), 3000))
    ]);

    if (forcedExit === null) {
      throw new Error("Server process did not exit after forced termination.");
    }
  }
}

async function requestJson(baseUrl, route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "Connection": "close",
      ...(options.headers || {})
    }
  });

  const body = await response.json();

  return { status: response.status, body };
}

test(
  "Test Evidence Release Gate persists projects, credentials and runs across server restarts",
  { timeout: 30000 },
  async () => {
    const temporaryDirectory = await mkdtemp(
      path.join(tmpdir(), "test-evidence-release-gate-persistence-")
    );

    const databasePath = path.join(
      temporaryDirectory,
      "nested",
      "data",
      "test-evidence-release-gate.sqlite"
    );

    let firstServer;
    let secondServer;

    const startedAt = "2026-12-24T08:00:00.000Z";
    const completedAt = "2026-12-24T08:01:00.000Z";

    try {

      firstServer = await startApplication(databasePath);

      const projectResponse = await requestJson(
        firstServer.baseUrl,
        "/api/test-evidence-release-gate/projects",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminKey}` },
          body: JSON.stringify({ name: "Persistence Integration Test" })
        }
      );

      assert.equal(projectResponse.status, 201);

      const projectId = projectResponse.body.projectId;
      const credential = projectResponse.body.credential;

      assert.ok(projectId);
      assert.ok(credential.startsWith("rp_"));

      const run = {
        schemaVersion: "2.0",
        status: "passed",
        runId: "persistent-run-001",
        projectId,
        commitSha: "a".repeat(40),
        branch: "main",
        startedAt,
        completedAt,
        results: [
          {
            testId: "persistence-test-001",
            title: "persists test results",
            file: "tests/example.spec.ts",
            project: "chromium",
            status: "passed",
            durationMs: 120,
            retry: 0
          }
        ]
      };

      const uploadResponse = await requestJson(
        firstServer.baseUrl,
        "/api/test-evidence-release-gate/runs",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${credential}` },
          body: JSON.stringify(run)
        }
      );

      assert.equal(uploadResponse.status, 201);
      assert.equal(uploadResponse.body.accepted, true);

      await stopApplication(firstServer);
      firstServer = undefined;


      secondServer = await startApplication(databasePath);

      const historyResponse = await requestJson(
        secondServer.baseUrl,
        "/api/test-evidence-release-gate/runs",
        {
          headers: { Authorization: `Bearer ${credential}` }
        }
      );

      assert.equal(historyResponse.status, 200);
      assert.equal(historyResponse.body.projectId, projectId);
      assert.equal(historyResponse.body.runs.length, 1);
      assert.equal(
        historyResponse.body.runs[0].run_id,
        "persistent-run-001"
      );

      const detailResponse = await requestJson(
        secondServer.baseUrl,
        "/api/test-evidence-release-gate/runs/persistent-run-001",
        {
          headers: { Authorization: `Bearer ${credential}` }
        }
      );

      assert.equal(detailResponse.status, 200);
      assert.equal(detailResponse.body.run.projectId, projectId);
      assert.equal(detailResponse.body.run.results.length, 1);
      assert.equal(
        detailResponse.body.run.results[0].testId,
        "persistence-test-001"
      );


      const duplicateResponse = await requestJson(
        secondServer.baseUrl,
        "/api/test-evidence-release-gate/runs",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${credential}` },
          body: JSON.stringify(run)
        }
      );

      assert.equal(duplicateResponse.status, 409);


      const database = new Database(databasePath);

      try {
        const version = database.prepare(
          "PRAGMA user_version"
        ).get().user_version;

        assert.equal(version, 4);

        const integrity = database.prepare(
          "PRAGMA quick_check"
        ).get().quick_check;

        assert.equal(integrity, "ok");
      } finally {
        database.close();
      }

      console.log("Verified: project survived server restart.");
      console.log("Verified: project credential survived server restart.");
      console.log("Verified: uploaded run survived server restart.");
      console.log("Verified: run detail and history survived restart.");
      console.log("Verified: duplicate upload remained rejected.");
      console.log("Verified: database schema version is 4.");
      console.log("Verified: SQLite integrity check passed.");
    } finally {
      if (firstServer) {
        await stopApplication(firstServer);
      }

      if (secondServer) {
        await stopApplication(secondServer);
      }

      await rm(temporaryDirectory, {
        recursive: true,
        force: true
      });
    }
  }
);