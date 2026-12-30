import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const serverPath = path.join(projectRoot, "app", "server.mjs");

async function getAvailablePort(): Promise<number> {
  const probe = createServer();

  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });

  const address = probe.address();

  if (!address || typeof address === "string") {
    throw new Error("Could not determine an available local test port.");
  }

  await new Promise<void>((resolve, reject) => {
    probe.close((error) => error ? reject(error) : resolve());
  });

  return address.port;
}

test("rejects repeated failed administrator authentication attempts", async () => {
  const port = await getAvailablePort();
  const adminKey = "isolated-rate-limit-test-admin-key";

  const child = spawn(process.execPath, [serverPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY: adminKey,
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: ":memory:",
      NODE_ENV: "test",
      TEST_EVIDENCE_RELEASE_GATE_ENABLE_SAMPLE_API: "true"
    },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });

  const exitPromise = once(child, "exit");
  let stderr = "";

  const stderrStream = child.stderr;

  if (!stderrStream) {
    throw new Error("Could not capture isolated server stderr.");
  }

  stderrStream.setEncoding("utf8");
  stderrStream.on("data", (chunk) => {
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

    expect(ready, stderr).toBe(true);

    for (let attempt = 0; attempt < 30; attempt += 1) {
      const response = await fetch(
        `${baseUrl}/api/test-evidence-release-gate/projects`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer test-evidence-release-gate-invalid-admin-credential",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            name: `Invalid Authentication Attempt ${attempt}`
          })
        }
      );

      expect(response.status).toBe(401);
    }

    const blocked = await fetch(
      `${baseUrl}/api/test-evidence-release-gate/projects`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer test-evidence-release-gate-invalid-admin-credential",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: "Blocked Authentication Attempt"
        })
      }
    );

    expect(blocked.status).toBe(429);

    const retryAfterHeader = Number(blocked.headers.get("retry-after"));
    const responseBody = await blocked.json();

    expect(Number.isInteger(retryAfterHeader)).toBe(true);
    expect(retryAfterHeader).toBeGreaterThan(0);
    expect(retryAfterHeader).toBeLessThanOrEqual(900);
    expect(responseBody.retryAfterSeconds).toBe(retryAfterHeader);
    expect(responseBody.error).toBe(
      "Too many failed administrator authentication attempts."
    );
  } finally {
    if (child.exitCode === null) {
      child.send({ type: "shutdown" });
      await exitPromise;
    }
  }
});