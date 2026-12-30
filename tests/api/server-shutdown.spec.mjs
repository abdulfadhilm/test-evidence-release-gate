import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request } from "node:http";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const serverPath = path.join(projectRoot, "app", "server.mjs");
const adminKey = "test-evidence-release-gate-shutdown-test-admin-key";

async function getAvailablePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine an available local port.");
  }
  await new Promise((resolve, reject) => {
    probe.close((error) => error ? reject(error) : resolve());
  });
  return address.port;
}

test("finishes an active request before closing the database on shutdown", async () => {
  const port = await getAvailablePort();
  const child = spawn(process.execPath, [serverPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: adminKey,
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: ":memory:"
    },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;

  try {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (child.exitCode !== null) break;

      try {
        const response = await fetch(`${baseUrl}/api/health`, {
          signal: AbortSignal.timeout(1000)
        });
        if (response.status === 200) {
          ready = true;
          break;
        }
      } catch {
        await delay(100);
      }
    }

    assert.equal(ready, true, stderr);

    const payload = JSON.stringify({ name: "Graceful Shutdown Project" });
    const splitAt = Math.floor(payload.length / 2);

    const responsePromise = new Promise((resolve, reject) => {
      const outgoing = request({
        host: "127.0.0.1",
        port,
        path: "/api/test-evidence-release-gate/projects",
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminKey}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload)
        }
      }, (incoming) => {
        let body = "";
        incoming.setEncoding("utf8");
        incoming.on("data", (chunk) => {
          body += chunk;
        });
        incoming.on("end", () => {
          resolve({ statusCode: incoming.statusCode, body });
        });
      });

      outgoing.on("error", reject);
      outgoing.write(payload.slice(0, splitAt));

      setTimeout(() => {
        child.send({ type: "shutdown" });
        setTimeout(() => {
          outgoing.end(payload.slice(splitAt));
        }, 100);
      }, 100);
    });

    const response = await responsePromise;
    assert.equal(response.statusCode, 201, response.body);
    assert.equal(JSON.parse(response.body).name, "Graceful Shutdown Project");

    const [exitCode] = await once(child, "exit");
    assert.equal(exitCode, 0, stderr);
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  }
});
