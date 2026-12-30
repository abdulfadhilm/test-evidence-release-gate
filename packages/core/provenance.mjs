import { createHash, timingSafeEqual } from "node:crypto";

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("Evidence contains a non-finite number.");
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError("Evidence must contain only plain JSON objects.");
    }

    const result = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      const item = value[key];
      if (item === undefined) {
        throw new TypeError(`Evidence contains an undefined value at key "${key}".`);
      }
      result[key] = canonicalize(item);
    }
    return result;
  }

  throw new TypeError("Evidence contains a value that cannot be represented as JSON.");
}

export function canonicalEvidenceJson(evidence) {
  return JSON.stringify(canonicalize(evidence));
}

export function hashJsonValue(value) {
  const canonicalJson = canonicalEvidenceJson(value);
  const digest = createHash("sha256").update(canonicalJson, "utf8").digest("hex");

  return {
    algorithm: "sha256",
    digest,
    canonicalization: "test-evidence-release-gate-json-v1"
  };
}

export function hashEvidence(evidence) {
  return hashJsonValue(evidence);
}

export function hashReleaseDecision({ evidenceHash, baselineHash = null, policyHash, outcome, reasons = [] }) {
  return hashJsonValue({
    format: "test-evidence-release-gate-decision-v1",
    evidenceHash,
    baselineHash,
    policyHash,
    outcome,
    reasons
  });
}

export function verifyEvidenceHash(evidence, expectedDigest) {
  if (typeof expectedDigest !== "string" || !/^[a-f0-9]{64}$/i.test(expectedDigest)) {
    throw new TypeError("Expected SHA-256 digest must contain exactly 64 hexadecimal characters.");
  }

  const actual = Buffer.from(hashEvidence(evidence).digest, "hex");
  const expected = Buffer.from(expectedDigest.toLowerCase(), "hex");

  return timingSafeEqual(actual, expected);
}
