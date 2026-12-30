import test from 'node:test';
import assert from 'node:assert/strict';
import { assessNodeRuntime } from '../../packages/core/runtime-support.mjs';

test('accepts the documented minimum on Node 22', () => {
  const result = assessNodeRuntime('22.13.0');
  assert.equal(result.supported, true);
  assert.equal(result.securityCurrent, false);
  assert.equal(result.status, 'security-update-required');
});

test('accepts the reviewed security baseline on Node 22', () => {
  const result = assessNodeRuntime('22.24.0');
  assert.equal(result.supported, true);
  assert.equal(result.securityCurrent, true);
});

test('accepts the reviewed security baseline on Node 24', () => {
  const result = assessNodeRuntime('24.24.0');
  assert.equal(result.supported, true);
  assert.equal(result.securityCurrent, true);
});

test('requires the critical Node 26.15.1 security fix', () => {
  assert.equal(assessNodeRuntime('26.15.0').securityCurrent, false);
  assert.equal(assessNodeRuntime('26.15.1').securityCurrent, true);
});

test('rejects unsupported odd-numbered and alpha release lines', () => {
  for (const version of ['23.11.1', '25.9.0', '27.0.0']) {
    assert.equal(assessNodeRuntime(version).status, 'unsupported-major');
  }
});

test('rejects versions below the minimum supported patch', () => {
  const result = assessNodeRuntime('22.12.9');
  assert.equal(result.supported, false);
  assert.equal(result.status, 'below-minimum');
});

test('rejects malformed version strings', () => {
  for (const version of ['', '22', 'v22.16.0', '22.16', 'latest']) {
    assert.equal(assessNodeRuntime(version).status, 'invalid-version');
  }
});
