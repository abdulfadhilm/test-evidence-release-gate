import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const cli = path.join(root, "app", "cli.mjs");
const fixture = path.join(root, "examples", "reports", "baseline.json");
const currentFixture = path.join(root, "examples", "reports", "current.json");
const policyFixture = path.join(root, "examples", "test-evidence-release-gate.policy.json");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 10000
  });
}

test("hash command writes a stable machine-readable SHA-256 fingerprint", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "test-evidence-release-gate-hash-"));
  try {
    const output = path.join(directory, "hash.json");
    const result = run(["hash", fixture, "--json", output]);
    assert.equal(result.status, 0, result.stderr);
    const value = JSON.parse(await readFile(output, "utf8"));
    assert.match(value.digest, /^[a-f0-9]{64}$/);
    assert.equal(value.algorithm, "sha256");
    assert.equal(value.canonicalization, "test-evidence-release-gate-json-v1");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("verify-hash accepts matching evidence and rejects changed evidence", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "test-evidence-release-gate-hash-verify-"));
  try {
    const output = path.join(directory, "hash.json");
    const generated = run(["hash", fixture, "--json", output]);
    assert.equal(generated.status, 0, generated.stderr);
    const { digest } = JSON.parse(await readFile(output, "utf8"));

    const verified = run(["verify-hash", fixture, digest]);
    assert.equal(verified.status, 0, verified.stderr);
    assert.match(verified.stdout, /VERIFIED/);

    const changed = JSON.parse(await readFile(fixture, "utf8"));
    changed.runId = `${changed.runId}-changed`;
    const changedPath = path.join(directory, "changed.json");
    await writeFile(changedPath, JSON.stringify(changed));
    const mismatch = run(["verify-hash", changedPath, digest]);
    assert.equal(mismatch.status, 2);
    assert.match(mismatch.stderr, /does not match/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("check output includes reproducible evidence, baseline, policy and decision fingerprints", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "test-evidence-release-gate-decision-"));
  try {
    const output = path.join(directory, "decision.json");
    const result = run(["check", currentFixture, "--baseline", fixture, "--policy", policyFixture, "--json", output]);
    assert.equal(result.status, 1, result.stderr);
    const decision = JSON.parse(await readFile(output, "utf8"));
    assert.match(decision.evidenceHash.digest, /^[a-f0-9]{64}$/);
    assert.match(decision.baselineHash.digest, /^[a-f0-9]{64}$/);
    assert.match(decision.policyHash.digest, /^[a-f0-9]{64}$/);
    assert.match(decision.decisionHash.digest, /^[a-f0-9]{64}$/);
    assert.equal(decision.outcome, "fail");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
