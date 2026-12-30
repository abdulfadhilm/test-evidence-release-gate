import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const serverPath = path.join(projectRoot, "app", "server.mjs");

test("refuses to expose the API over an unencrypted non-loopback interface", async () => {
  const child = spawn(process.execPath, [serverPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      HOST: "0.0.0.0",
      PORT: "4173",
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: ":memory:"
    },
    stdio: ["ignore", "ignore", "pipe"]
  });

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  const [code] = await once(child, "exit");

  assert.equal(code, 1);
  assert.match(stderr, /only binds to loopback addresses/);
});


test("does not expose the unrelated sample users API", async () => {
  const portProbe = createServer();
  await new Promise((resolve, reject) => {
    portProbe.once("error", reject);
    portProbe.listen(0, "127.0.0.1", resolve);
  });
  const address = portProbe.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not reserve a local test port.");
  }
  await new Promise((resolve, reject) => {
    portProbe.close((error) => error ? reject(error) : resolve());
  });

  const child = spawn(process.execPath, [serverPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(address.port),
      TEST_EVIDENCE_RELEASE_GATE_DB_PATH: ":memory:"
    },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  const baseUrl = `http://127.0.0.1:${address.port}`;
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

    const response = await fetch(`${baseUrl}/api/users`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Not found" });
  } finally {
    if (child.exitCode === null) {
      child.send({ type: "shutdown" });
      await once(child, "exit");
    }
  }
});
