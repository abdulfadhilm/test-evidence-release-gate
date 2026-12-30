#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateTestRun } from '../packages/schema/validate.mjs';
import {
  compareRuns,
  evaluateReleasePolicy,
  normalizeReleasePolicy,
  summarizeRun
} from '../packages/core/runtime.mjs';

async function loadRun(file) {
  const value = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
  const result = validateTestRun(value);
  assert.equal(result.valid, true, `${file} must satisfy the evidence schema`);
  return result.data;
}

const baseline = await loadRun('../examples/reports/baseline.json');
const current = await loadRun('../examples/reports/current.json');
const provenance = await loadRun('../examples/reports/ci-provenance.json');
const policyValue = JSON.parse(
  await readFile(new URL('../examples/test-evidence-release-gate.policy.json', import.meta.url), 'utf8')
);

assert.equal(summarizeRun(baseline).passRate, 100);
assert.equal(summarizeRun(current).failed, 1);

const comparison = compareRuns(baseline, current);
assert.equal(comparison.newFailures.length, 1);
assert.equal(comparison.newFailures[0].testId, 'storefront-cart-add-item');
assert.equal(comparison.recovered.length, 0);

const checkout = current.results.find((result) => result.testId === 'storefront-checkout-submit');
assert.equal(checkout.status, 'passed');
assert.equal(checkout.attempts.length, 2);
assert.deepEqual(checkout.attempts.map((attempt) => attempt.status), ['failed', 'passed']);

const policy = normalizeReleasePolicy(policyValue);
const decision = evaluateReleasePolicy(current, policy, comparison.newFailures.length);
assert.equal(decision.outcome, 'fail');
assert.equal(provenance.schemaVersion, '2.1');
assert.equal(provenance.provenance.provider, 'github-actions');
assert.equal(provenance.provenance.runNumber, '1842');

console.log('PASS example evidence schema validation');
console.log('PASS baseline/current summary');
console.log('PASS new-failure comparison');
console.log('PASS retry-attempt preservation');
console.log('PASS deterministic release-policy rejection');
console.log('PASS schema 2.1 CI provenance example');
