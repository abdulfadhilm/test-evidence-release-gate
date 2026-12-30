import test from "node:test";
import assert from "node:assert/strict";
import { canonicalEvidenceJson, hashEvidence, hashReleaseDecision, verifyEvidenceHash } from "../../packages/core/provenance.mjs";

const evidence = {
  schemaVersion: "2.0",
  runId: "run-1",
  results: [{ testId: "test-1", status: "passed", durationMs: 12 }]
};

test("canonical JSON sorts object keys without changing array order", () => {
  assert.equal(canonicalEvidenceJson({ z: 1, a: { y: 2, b: 3 } }), '{"a":{"b":3,"y":2},"z":1}');
});

test("evidence hash is stable when object key order changes", () => {
  const first = hashEvidence(evidence);
  const reordered = hashEvidence({
    results: [{ durationMs: 12, status: "passed", testId: "test-1" }],
    runId: "run-1",
    schemaVersion: "2.0"
  });
  assert.equal(first.digest, reordered.digest);
  assert.equal(first.algorithm, "sha256");
});

test("evidence hash changes when evidence content changes", () => {
  const first = hashEvidence(evidence).digest;
  const changed = hashEvidence({ ...evidence, runId: "run-2" }).digest;
  assert.notEqual(first, changed);
});

test("verifies a matching SHA-256 digest", () => {
  const digest = hashEvidence(evidence).digest;
  assert.equal(verifyEvidenceHash(evidence, digest), true);
});

test("returns false for a different SHA-256 digest", () => {
  const digest = hashEvidence(evidence).digest;
  const other = hashEvidence({ ...evidence, runId: "other" }).digest;
  assert.equal(verifyEvidenceHash(evidence, other), false);
  assert.notEqual(digest, other);
});

test("rejects malformed digests", () => {
  assert.throws(() => verifyEvidenceHash(evidence, "not-a-hash"), /64 hexadecimal/);
});

test("rejects non-JSON values", () => {
  assert.throws(() => canonicalEvidenceJson({ value: undefined }), /undefined value/);
  assert.throws(() => canonicalEvidenceJson({ value: Number.NaN }), /non-finite number/);
});

test("release decision fingerprint is deterministic and input-sensitive", () => {
  const record = { evidenceHash: "evidence", baselineHash: "baseline", policyHash: "policy", outcome: "fail", reasons: ["new failure"] };
  const first = hashReleaseDecision(record);
  const second = hashReleaseDecision({ ...record, reasons: ["new failure"] });
  const changed = hashReleaseDecision({ ...record, outcome: "pass" });
  assert.equal(first.digest, second.digest);
  assert.notEqual(first.digest, changed.digest);
});
