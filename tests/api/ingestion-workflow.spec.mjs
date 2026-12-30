import { spawn } from "node:child_process";
import { chmod, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

let server;
let baseUrl;
let temporaryDirectory;
const adminKey = "test-evidence-release-gate-ingestion-test-admin-key!@#";

async function availablePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function request(method, route, payload, token) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) })
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`${method} ${route} failed (${response.status}): ${body.error}`);
  return body;
}

before(async () => {
  temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "test-evidence-release-gate-ingestion-flow-"));
  const port = await availablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const databasePath = path.join(temporaryDirectory, "test-evidence-release-gate.sqlite");
  if (process.platform !== "win32") {
    await writeFile(databasePath, "");
    await chmod(databasePath, 0o644);
  }
  server = spawn(process.execPath, ["app/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      NODE_ENV: "test",
      TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: adminKey,
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: databasePath
    },
    stdio: "ignore"
  });

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Ingestion workflow server exited with ${server.exitCode}.`);
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return;
    } catch {
      await delay(100);
    }
  }
  throw new Error("Ingestion workflow server did not become ready.");
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => server.once("exit", resolve)),
      delay(5000)
    ]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
});

test("supports project creation, run ingestion, history, summaries, comparisons and release gates", async () => {
  const project = await request(
    "POST",
    "/api/test-evidence-release-gate/projects",
    { name: "Ingestion workflow test" },
    adminKey
  );
  assert.ok(project.projectId);
  assert.match(project.credential, /^rp_/);

  const rotated = await request(
    "POST",
    `/api/test-evidence-release-gate/projects/${project.projectId}/rotate`,
    {},
    adminKey
  );
  assert.match(rotated.credential, /^rp_/);
  const revokedCredentialResponse = await fetch(`${baseUrl}/api/test-evidence-release-gate/runs`, {
    headers: { Authorization: `Bearer ${project.credential}` }
  });
  assert.equal(revokedCredentialResponse.status, 401);
  project.credential = rotated.credential;

  const base = {
    schemaVersion: "2.0",
    projectId: project.projectId,
    commitSha: "a".repeat(40),
    branch: "main",
    results: [{
      testId: "stable-test-id",
      title: "Checkout completes",
      file: "tests/checkout.spec.ts",
      project: "chromium",
      status: "passed",
      durationMs: 120,
      retry: 0,
      attempts: [{ retry: 0, status: "passed", durationMs: 120 }]
    }]
  };

  const baseline = {
    ...base,
    status: "passed",
    runId: "baseline-run",
    startedAt: "2026-01-01T10:00:00.000Z",
    completedAt: "2026-01-01T10:00:10.000Z"
  };
  const current = {
    ...base,
    status: "failed",
    runId: "current-run",
    startedAt: "2026-01-01T11:00:00.000Z",
    completedAt: "2026-01-01T11:00:10.000Z",
    results: [{
      ...base.results[0],
      status: "failed",
      errorMessage: "Expected 200 but received 500",
      attempts: [{ retry: 0, status: "failed", durationMs: 140, errorMessage: "Expected 200 but received 500" }]
    }]
  };

  await request("POST", "/api/test-evidence-release-gate/runs", baseline, project.credential);
  await request("POST", "/api/test-evidence-release-gate/runs", current, project.credential);

  const history = await request("GET", "/api/test-evidence-release-gate/runs?limit=100", undefined, project.credential);
  assert.equal(history.runs.length, 2);
  assert.equal(history.runs[0].run_id, "current-run");
  assert.equal(history.runs[0].status, "failed");
  assert.equal(history.runs[0].summary.failed, 1);
  assert.match(history.runs[0].evidenceHash.digest, /^[a-f0-9]{64}$/);

  const detail = await request("GET", "/api/test-evidence-release-gate/runs/current-run", undefined, project.credential);
  assert.equal(detail.run.results[0].attempts.length, 1);
  assert.match(detail.evidenceHash.digest, /^[a-f0-9]{64}$/);
  assert.equal(detail.evidenceHash.algorithm, "sha256");

  const summary = await request("GET", "/api/test-evidence-release-gate/runs/current-run/summary", undefined, project.credential);
  assert.equal(summary.summary.failed, 1);
  assert.equal(summary.summary.passRate, 0);
  assert.equal(summary.evidenceHash.digest, detail.evidenceHash.digest);

  const comparison = await request("GET", "/api/test-evidence-release-gate/runs/current-run/comparison", undefined, project.credential);
  assert.equal(comparison.newFailures.length, 1);
  assert.equal(comparison.newFailures[0].testId, "stable-test-id");

  const evaluation = await request("POST", "/api/test-evidence-release-gate/runs/current-run/evaluate", {
    failOnTestFailure: false,
    failOnNewFailures: true,
    minimumPassRate: 0,
    requiredProjects: ["chromium"]
  }, project.credential);
  assert.equal(evaluation.outcome, "fail");
  assert.equal(evaluation.newFailureCount, 1);
  assert.equal(evaluation.evidenceHash.digest, detail.evidenceHash.digest);
  assert.match(evaluation.baselineHash.digest, /^[a-f0-9]{64}$/);
  assert.match(evaluation.policyHash.digest, /^[a-f0-9]{64}$/);
  assert.match(evaluation.decisionHash.digest, /^[a-f0-9]{64}$/);
});

test("rejects malformed UTF-8 request bytes without replacement decoding", async () => {
  const malformedUtf8 = Buffer.from([
    0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22,
    0xc3, 0x28,
    0x22, 0x7d
  ]);
  const response = await fetch(`${baseUrl}/api/test-evidence-release-gate/projects`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${adminKey}`,
      "Content-Type": "application/json"
    },
    body: malformedUtf8
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid JSON" });
});


if (process.platform !== "win32") {
  test("restricts SQLite database and sidecar permissions", async () => {
    for (const filePath of [
      path.join(temporaryDirectory, "test-evidence-release-gate.sqlite"),
      path.join(temporaryDirectory, "test-evidence-release-gate.sqlite-wal"),
      path.join(temporaryDirectory, "test-evidence-release-gate.sqlite-shm")
    ]) {
      const file = await stat(filePath);
      assert.equal(file.mode & 0o077, 0, `${path.basename(filePath)} must not be accessible by group or other users`);
    }
  });
}


test("rejects an oversized declared JSON body before reading its payload", async () => {
  const response = await new Promise((resolve, reject) => {
    const outgoing = httpRequest({
      host: "127.0.0.1",
      port: Number(new URL(baseUrl).port),
      path: "/api/test-evidence-release-gate/projects",
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminKey}`,
        "Content-Type": "application/json",
        "Content-Length": String(1024 * 1024 + 1)
      }
    }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk) => { body += chunk; });
      incoming.on("end", () => resolve({
        statusCode: incoming.statusCode,
        headers: incoming.headers,
        body
      }));
    });
    outgoing.setTimeout(5000, () => outgoing.destroy(new Error("Oversized request was not rejected promptly.")));
    outgoing.on("error", reject);
    outgoing.end();
  });

  assert.equal(response.statusCode, 413);
  assert.equal(response.headers.connection, "close");
  assert.deepEqual(JSON.parse(response.body), { error: "Request body is too large" });
});


if (process.platform !== "win32") {
  test("creates new SQLite directories and files with owner-only permissions", async () => {
    const nestedRoot = path.join(temporaryDirectory, "new-private", "nested");
    const databasePath = path.join(nestedRoot, "test-evidence-release-gate.sqlite");
    const port = await availablePort();
    const child = spawn(process.execPath, ["app/server.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: adminKey,
        TEST_EVIDENCE_RELEASE_GATE_DB_PATH: databasePath
      },
      stdio: "ignore"
    });
    const localUrl = `http://127.0.0.1:${port}`;

    try {
      let ready = false;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if (child.exitCode !== null) {
          throw new Error(`Private-directory server exited with ${child.exitCode}.`);
        }
        try {
          if ((await fetch(`${localUrl}/api/health`)).ok) {
            ready = true;
            break;
          }
        } catch {
          await delay(100);
        }
      }
      assert.equal(ready, true);

      for (const directory of [
        path.join(temporaryDirectory, "new-private"),
        nestedRoot
      ]) {
        const entry = await stat(directory);
        assert.equal(entry.mode & 0o077, 0, `${path.basename(directory)} must be owner-only`);
      }

      for (const filePath of [
        databasePath,
        `${databasePath}-wal`,
        `${databasePath}-shm`
      ]) {
        const entry = await stat(filePath);
        assert.equal(entry.mode & 0o077, 0, `${path.basename(filePath)} must be owner-only`);
      }
    } finally {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await Promise.race([
          new Promise((resolve) => child.once("exit", resolve)),
          delay(5000)
        ]);
        if (child.exitCode === null) child.kill("SIGKILL");
      }
    }
  });
}


test("rejects oversized chunked JSON bodies while streaming", async () => {
  const response = await new Promise((resolve, reject) => {
    const outgoing = httpRequest({
      host: "127.0.0.1",
      port: Number(new URL(baseUrl).port),
      path: "/api/test-evidence-release-gate/projects",
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminKey}`,
        "Content-Type": "application/json",
        "Transfer-Encoding": "chunked"
      }
    }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk) => { body += chunk; });
      incoming.on("end", () => resolve({
        statusCode: incoming.statusCode,
        headers: incoming.headers,
        body
      }));
    });
    outgoing.setTimeout(5000, () => outgoing.destroy(new Error("Chunked oversized request was not rejected promptly.")));
    outgoing.on("error", reject);
    outgoing.end(Buffer.alloc(1024 * 1024 + 1, 0x61));
  });

  assert.equal(response.statusCode, 413);
  assert.equal(response.headers.connection, "close");
  assert.deepEqual(JSON.parse(response.body), { error: "Request body is too large" });
});


test("throttles repeated failed administrator authentication attempts", async () => {
  const invalidCredential = "test-evidence-release-gate-invalid-admin-credential";

  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await fetch(`${baseUrl}/api/test-evidence-release-gate/projects`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${invalidCredential}`
      }
    });
    assert.equal(response.status, 401);
    await response.arrayBuffer();
  }

  const throttled = await fetch(`${baseUrl}/api/test-evidence-release-gate/projects`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${invalidCredential}`
    }
  });
  assert.equal(throttled.status, 429);
  assert.ok(Number(throttled.headers.get("retry-after")) >= 1);
  assert.match((await throttled.json()).error, /Too many failed administrator authentication attempts/);

  const validButThrottled = await fetch(`${baseUrl}/api/test-evidence-release-gate/projects`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${adminKey}`
    }
  });
  assert.equal(validButThrottled.status, 429);
  await validButThrottled.arrayBuffer();
});
